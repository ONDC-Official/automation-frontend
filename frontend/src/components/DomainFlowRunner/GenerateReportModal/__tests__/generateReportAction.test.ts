import { renderHook } from "@testing-library/react";
import { useGenerateReportAction } from "@components/DomainFlowRunner/GenerateReportModal/useGenerateReportAction";
import type { Flow } from "@/types/flow-types";
import type { SessionCache } from "@/types/session-types";

const mockGenerate = jest.fn();
jest.mock("@store/api", () => ({
    useLazyGetTransactionDataQuery: () => [
        async ({ transactionId }: { transactionId: string }) => ({
            data: { apiList: [{ payloadId: `p-${transactionId}` }] },
        }),
    ],
    useGenerateReportMutation: () => [mockGenerate],
}));
jest.mock("@components/DomainFlowRunner/constants", () => ({
    TRACKED_TAGS: ["REPORTABLE", "MANDATORY", "OPTIONAL"],
}));

const flow = (id: string) => ({ id, tags: ["MANDATORY", "REPORTABLE"] }) as unknown as Flow;

it("sends the GCR cases with the normal flows, and leaves them out of the mandatory numbers", async () => {
    mockGenerate.mockReturnValue({
        unwrap: async () => ({ data: { html: "<p/>" } }),
    });
    const { result } = renderHook(() => useGenerateReportAction());
    const session = {
        flowMap: { Discovery: "t1", GCR_S01: "t2" },
    } as unknown as SessionCache;

    const outcome = await result.current.generate(
        [flow("Discovery"), flow("Order"), flow("GCR_S01"), flow("GCR_S02")],
        session,
        "https://np.example",
        "s1"
    );

    expect(outcome).toEqual({ status: "html", html: "<p/>" });
    expect(mockGenerate.mock.calls[0][0]).toMatchObject({
        body: { Discovery: ["p-t1"], GCR_S01: ["p-t2"] },
        flowSummary: {
            MANDATORY: { total: 2, completed: 1 },
            REPORTABLE: { total: 2, completed: 1 },
        },
    });
});
