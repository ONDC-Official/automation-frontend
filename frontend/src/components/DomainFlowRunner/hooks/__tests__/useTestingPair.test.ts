import { act, renderHook } from "@testing-library/react";
import {
    stepToProceed,
    TestingPairError,
    useTestingPair,
} from "@components/DomainFlowRunner/hooks/useTestingPair";
import type { MappedStep } from "@/types/flow-state-type";

const mockCalls: [string, unknown][] = [];
let mockSession: Record<string, unknown>;
let mockSequence: Partial<MappedStep>[];

jest.mock("@store/api", () => {
    const endpoint = (name: string, answer: () => unknown) => () => [
        (arg: unknown) => {
            mockCalls.push([name, arg]);
            const result = Promise.resolve().then(answer);
            return Object.assign(result, { unwrap: () => result });
        },
    ];
    return {
        useLazyGetSessionByIdQuery: endpoint("getSession", () => {
            if (!mockSession) throw new Error("Session not found");
            return mockSession;
        }),
        useLazyGetMappedFlowQuery: endpoint("getMappedFlow", () => ({ sequence: mockSequence })),
        useNewFlowMutation: endpoint("newFlow", () => ({ inputs: ["city"] })),
        useProceedFlowMutation: endpoint("proceedFlow", () => ({})),
        usePutCacheDataMutation: endpoint("putCacheData", () => ({})),
        useClearFlowDataMutation: endpoint("clearFlowData", () => ({})),
        useDeleteExpectationMutation: endpoint("deleteExpectation", () => ({})),
        useAddFlowToSessionInDBMutation: endpoint("addFlow", () => ({})),
    };
});

const FLOW = "GCR_S02_X";
const named = (name: string) => mockCalls.filter(([n]) => n === name).map(([, arg]) => arg);
const step = (status: MappedStep["status"], extra: Partial<MappedStep> = {}) =>
    ({ status, actionId: status, ...extra }) as MappedStep;
const setup = (isRunning = false) =>
    renderHook(() => useTestingPair("other", FLOW, isRunning)).result.current!;

beforeEach(() => {
    mockCalls.length = 0;
    mockSession = {
        npType: "BAP",
        subscriberUrl: "https://wb/buyer",
        activeFlow: null,
        flowMap: {},
    };
    mockSequence = [];
});

describe("stepToProceed", () => {
    const done = step("COMPLETE");
    it.each([
        ["an unsolicited call", [done, step("INPUT-REQUIRED", { input: [] })], true],
        ["a second call in a row", [done, step("RESPONDING", { force_proceed: true })], true],
        ["a reply being sent", [done, step("RESPONDING")], false],
        ["a call it waits for", [done, step("LISTENING")], false],
        ["the first step, which the user starts", [step("INPUT-REQUIRED")], false],
        ["a finished flow", [done], false],
        ["no steps", [], false],
        // a later step must not overtake the one the flow stands on
        ["a step behind another", [done, step("LISTENING"), step("INPUT-REQUIRED")], false],
    ])("for %s", (_, steps, isMoved) => {
        expect(Boolean(stepToProceed({ sequence: steps }))).toBe(isMoved);
    });
});

describe("useTestingPair", () => {
    it("is nothing without a linked session", () => {
        expect(renderHook(() => useTestingPair(undefined, FLOW, true)).result.current).toBe(
            undefined
        );
    });

    it("refuses a session that runs another flow or has expired", async () => {
        mockSession.activeFlow = "Discovery";
        mockSession.flowConfigs = { Discovery: { title: "Discovery flow" } };
        await expect(setup().ready()).rejects.toThrow('The other tab is running "Discovery flow"');
        mockSession = undefined as never;
        await expect(setup().ready()).rejects.toBeInstanceOf(TestingPairError);
    });

    it("starts a new run there and passes on the inputs it asks for", async () => {
        mockSession.flowMap = { [FLOW]: "old" };
        const pair = setup();
        await expect(pair.start(await pair.ready())).resolves.toEqual({ inputs: ["city"] });
        expect(named("clearFlowData")).toEqual([{ sessionId: "other", flowId: FLOW }]);
        expect(named("putCacheData")).toEqual([{ sessionId: "other", data: { activeFlow: FLOW } }]);
        expect(named("newFlow")).toEqual([
            expect.objectContaining({ sessionId: "other", flowId: FLOW }),
        ]);
    });

    it("stops only its own flow there", async () => {
        mockSession.activeFlow = "Discovery";
        await setup().stop();
        expect(named("putCacheData")).toEqual([]);
        mockSession.activeFlow = FLOW;
        await setup().stop();
        expect(named("putCacheData")).toEqual([
            { sessionId: "other", data: { activeFlow: "NONE" } },
        ]);
    });

    it("moves the other session on once per step while the case runs", async () => {
        jest.useFakeTimers();
        mockSession = { ...mockSession, activeFlow: FLOW, flowMap: { [FLOW]: "tx" } };
        mockSequence = [step("COMPLETE"), step("INPUT-REQUIRED")];
        setup(true);
        await act(() => jest.advanceTimersByTimeAsync(6500));
        expect(named("proceedFlow")).toEqual([
            { sessionId: "other", transactionId: "tx", inputs: {} },
        ]);
        jest.useRealTimers();
    });
});
