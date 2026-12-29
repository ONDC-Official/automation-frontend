import { act, renderHook } from "@testing-library/react";

import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { normaliseFlow } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import {
    proposeMatches,
    type FlowMatchProposal,
} from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import {
    createSession,
    dirtyNodes,
    isSettled,
    mergeReducer,
    unresolved,
    type MergeAction,
    type MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import { useMergeSession } from "@pages/protocol-studio/hooks/use-merge-session";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * Fixtures are built the way `matcher.test.ts` does: an inline `FlowEntry`
 * through `toPublishedFlow` → `normaliseFlow` → `proposeMatches`, with the
 * existing-graph side from `toGraphFragment`. We never hand-craft a proposal —
 * the model is exercised against what the real pipeline produces.
 */
const ORIGIN = { x: 0, y: 0 };

const makeFlow = (flowId: string, steps: FlowStep[]): FlowEntry => ({
    type: "flow",
    flowId,
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: "A metro booking flow.",
    config: { meta: { flowName: flowId }, steps } as FlowEntry["config"],
});

const BASE_STEPS: FlowStep[] = [
    {
        api: "search",
        action_id: "search",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "search" }, message: { intent: "T1" } } },
    },
    {
        api: "on_search",
        action_id: "on_search",
        owner: "BPP",
        responseFor: "search",
        mock: {
            defaultPayload: {
                context: { action: "on_search" },
                message: { catalog: { id: "C1" } },
            },
            saveData: { providerId: "$.message.catalog.id" },
        },
    },
    {
        api: "select",
        action_id: "select",
        owner: "BAP",
        mock: {
            defaultPayload: { context: { action: "select" }, message: { order: { id: "O1" } } },
        },
    },
    {
        api: "on_select",
        action_id: "on_select",
        owner: "BPP",
        responseFor: "select",
        mock: {
            defaultPayload: {
                context: { action: "on_select" },
                message: { quote: { price: "100" } },
            },
        },
    },
];

const cloneSteps = (): FlowStep[] => JSON.parse(JSON.stringify(BASE_STEPS)) as FlowStep[];

const existingGraph = (): StudioNode[] =>
    toGraphFragment(toPublishedFlow(makeFlow("BASE", BASE_STEPS)), ORIGIN, new Set<string>()).nodes;

/** The baseline proposal: the same flow re-inserted — every node a clean key match. */
const baseProposal = (): FlowMatchProposal =>
    proposeMatches(normaliseFlow(toPublishedFlow(makeFlow("BASE", BASE_STEPS))), existingGraph());

/**
 * A proposal that holds a `conflict` (select payload changed) and a `new` node
 * (an added `track` action), so the `unresolved` selector has something to find.
 */
const mixedProposal = (): FlowMatchProposal => {
    const steps = cloneSteps();
    const select = steps.find((s) => s.api === "select");
    if (!select?.mock) throw new Error("fixture missing select mock");
    select.mock.defaultPayload = {
        context: { action: "select" },
        message: { order: { id: "O2" } },
    };
    steps.push({
        api: "track",
        action_id: "track",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
    } as FlowStep);
    return proposeMatches(
        normaliseFlow(toPublishedFlow(makeFlow("BASE_MIXED", steps))),
        existingGraph()
    );
};

/** The incoming node id used to address an action (same id the model keys on). */
const idAt = (state: MergeSessionState, index: number): string =>
    state.nodes[index].proposal.incoming.node.id;

const apply = (state: MergeSessionState, ...actions: MergeAction[]): MergeSessionState =>
    actions.reduce(mergeReducer, state);

describe("createSession", () => {
    it("starts every node pending, clean and without an override", () => {
        const state = createSession(baseProposal());

        expect(state.sourceFlowKey).toBe("TRV11::BASE");
        expect(state.nodes).toHaveLength(BASE_STEPS.length);
        expect(state.nodes.every((n) => n.decision === "pending")).toBe(true);
        expect(state.nodes.every((n) => n.dirty === false)).toBe(true);
        expect(state.nodes.every((n) => n.override === undefined)).toBe(true);
        // The proposal is carried through unchanged.
        expect(state.nodes[0].proposal.incoming.node.api).toBe("search");
    });
});

describe("mergeReducer transitions", () => {
    it("accept → accepted + dirty", () => {
        const state = createSession(baseProposal());
        const next = mergeReducer(state, { type: "accept", nodeId: idAt(state, 0) });

        expect(next.nodes[0].decision).toBe("accepted");
        expect(next.nodes[0].dirty).toBe(true);
        expect(next.nodes[0].override).toBeUndefined();
    });

    it("reject → rejected, clean, and clears any override", () => {
        const state = createSession(baseProposal());
        const id = idAt(state, 0);
        // Override first (which accepts + dirties + stores a value), then reject.
        const next = apply(
            state,
            { type: "override", nodeId: id, value: '{"edited":true}' },
            { type: "reject", nodeId: id }
        );

        expect(next.nodes[0].decision).toBe("rejected");
        expect(next.nodes[0].dirty).toBe(false);
        expect(next.nodes[0].override).toBeUndefined();
        expect("override" in next.nodes[0]).toBe(false);
    });

    it("defer → deferred + clean (records the deferral, writes nothing)", () => {
        const state = createSession(baseProposal());
        const next = mergeReducer(state, { type: "defer", nodeId: idAt(state, 0) });

        expect(next.nodes[0].decision).toBe("deferred");
        expect(next.nodes[0].dirty).toBe(false);
    });

    it("override → accepted + dirty + stores the value", () => {
        const state = createSession(baseProposal());
        const next = mergeReducer(state, {
            type: "override",
            nodeId: idAt(state, 1),
            value: '{"message":{"catalog":{"id":"C9"}}}',
        });

        expect(next.nodes[1].decision).toBe("accepted");
        expect(next.nodes[1].dirty).toBe(true);
        expect(next.nodes[1].override).toBe('{"message":{"catalog":{"id":"C9"}}}');
    });

    it("clearOverride → removes the value but keeps the decision and dirtiness", () => {
        const state = createSession(baseProposal());
        const id = idAt(state, 1);
        const next = apply(
            state,
            { type: "override", nodeId: id, value: "edited" },
            { type: "clearOverride", nodeId: id }
        );

        expect(next.nodes[1].override).toBeUndefined();
        expect(next.nodes[1].decision).toBe("accepted");
        expect(next.nodes[1].dirty).toBe(true);
    });

    it("reset → back to pending, clean, no override", () => {
        const state = createSession(baseProposal());
        const id = idAt(state, 2);
        const next = apply(
            state,
            { type: "override", nodeId: id, value: "edited" },
            { type: "reset", nodeId: id }
        );

        expect(next.nodes[2].decision).toBe("pending");
        expect(next.nodes[2].dirty).toBe(false);
        expect(next.nodes[2].override).toBeUndefined();
    });

    it("setProposal restarts the session from a fresh proposal", () => {
        const state = apply(createSession(baseProposal()), {
            type: "accept",
            nodeId: idAt(createSession(baseProposal()), 0),
        });

        const fresh = mixedProposal();
        const next = mergeReducer(state, { type: "setProposal", proposal: fresh });

        expect(next.sourceFlowKey).toBe("TRV11::BASE_MIXED");
        expect(next.nodes).toHaveLength(fresh.nodes.length);
        // Every node is back to the pristine start — no prior decision survives.
        expect(next.nodes.every((n) => n.decision === "pending")).toBe(true);
        expect(next.nodes.every((n) => n.dirty === false)).toBe(true);
    });

    it("an action for one node leaves the others untouched", () => {
        const state = createSession(baseProposal());
        const next = mergeReducer(state, { type: "accept", nodeId: idAt(state, 0) });

        expect(next.nodes[0].decision).toBe("accepted");
        // All other nodes are the exact same objects — nothing else moved.
        for (let i = 1; i < state.nodes.length; i++) {
            expect(next.nodes[i]).toBe(state.nodes[i]);
            expect(next.nodes[i].decision).toBe("pending");
            expect(next.nodes[i].dirty).toBe(false);
        }
    });

    it("never auto-resolves a conflict: a conflict node stays pending until named", () => {
        const proposal = mixedProposal();
        const conflictIndex = proposal.nodes.findIndex((p) => p.status === "conflict");
        expect(conflictIndex).toBeGreaterThanOrEqual(0);

        const state = createSession(proposal);
        // Act on a DIFFERENT node; the conflict must not move.
        const other = proposal.nodes.findIndex((p) => p.status !== "conflict");
        const next = mergeReducer(state, { type: "accept", nodeId: idAt(state, other) });

        expect(next.nodes[conflictIndex].decision).toBe("pending");
        expect(next.nodes[conflictIndex].dirty).toBe(false);
    });

    it("does not mutate the input state (pure reducer)", () => {
        const state = createSession(baseProposal());
        const snapshot = JSON.parse(JSON.stringify(state));
        mergeReducer(state, { type: "accept", nodeId: idAt(state, 0) });
        expect(state).toEqual(snapshot);
    });
});

describe("selectors", () => {
    it("dirtyNodes returns only accepted/overridden nodes, in order", () => {
        const state = createSession(baseProposal());
        const next = apply(
            state,
            { type: "accept", nodeId: idAt(state, 0) },
            { type: "override", nodeId: idAt(state, 2), value: "edited" },
            { type: "defer", nodeId: idAt(state, 1) }
        );

        const dirty = dirtyNodes(next);
        expect(dirty.map((n) => n.proposal.incoming.node.api)).toEqual(["search", "select"]);
    });

    it("isSettled is false while any node is pending, true once all are decided", () => {
        const state = createSession(baseProposal());
        expect(isSettled(state)).toBe(false);

        const decided = state.nodes.reduce<MergeSessionState>(
            (acc, node) =>
                mergeReducer(acc, { type: "defer", nodeId: node.proposal.incoming.node.id }),
            state
        );
        expect(isSettled(decided)).toBe(true);
    });

    it("unresolved returns conflict/new nodes still pending, and shrinks as they are decided", () => {
        const proposal = mixedProposal();
        const state = createSession(proposal);

        const stillOpen = unresolved(state);
        // The changed select (conflict) and the added track (new) both need a decision.
        const openApis = stillOpen.map((n) => n.proposal.incoming.node.api).sort();
        expect(openApis).toEqual(["select", "track"]);
        // A clean matched node is never "unresolved".
        expect(stillOpen.some((n) => n.proposal.status === "matched")).toBe(false);

        // Decide the conflict; only the `new` node remains unresolved.
        const conflictId = stillOpen.find((n) => n.proposal.status === "conflict")!.proposal
            .incoming.node.id;
        const next = mergeReducer(state, { type: "accept", nodeId: conflictId });
        expect(unresolved(next).map((n) => n.proposal.incoming.node.api)).toEqual(["track"]);
    });
});

describe("useMergeSession hook", () => {
    it("wires the reducer to React and round-trips a decision", () => {
        const proposal = baseProposal();
        const { result } = renderHook(() => useMergeSession(proposal));

        expect(result.current.session.nodes).toHaveLength(BASE_STEPS.length);
        expect(result.current.isSettled()).toBe(false);

        const id = result.current.session.nodes[0].proposal.incoming.node.id;
        act(() => result.current.accept(id));

        expect(result.current.session.nodes[0].decision).toBe("accepted");
        expect(result.current.session.nodes[0].dirty).toBe(true);
        expect(result.current.dirtyNodes()).toHaveLength(1);
    });

    it("override through the hook stores the value and dirties; reject clears it", () => {
        const { result } = renderHook(() => useMergeSession(baseProposal()));
        const id = result.current.session.nodes[1].proposal.incoming.node.id;

        act(() => result.current.override(id, "edited"));
        expect(result.current.session.nodes[1].override).toBe("edited");
        expect(result.current.session.nodes[1].dirty).toBe(true);

        act(() => result.current.reject(id));
        expect(result.current.session.nodes[1].override).toBeUndefined();
        expect(result.current.session.nodes[1].dirty).toBe(false);
        expect(result.current.dirtyNodes()).toHaveLength(0);
    });

    it("starts with an empty session when no proposal is given", () => {
        const { result } = renderHook(() => useMergeSession());
        expect(result.current.session.nodes).toHaveLength(0);
        // An empty session has no pending node, so it is vacuously settled.
        expect(result.current.isSettled()).toBe(true);
    });
});
