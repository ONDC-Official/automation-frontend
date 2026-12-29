import type { Flow } from "@/types/flow-types";
import type { SessionCache } from "@/types/session-types";

/** GCR compliance cases are flows of the session, told apart by their flow IDs. */
export const isGcrFlow = (flow: Pick<Flow, "id">) => flow.id.startsWith("GCR_");

const byCaseOrder = (a: Flow, b: Flow) => (a.meta?.order ?? 0) - (b.meta?.order ?? 0);

/**
 * The session's GCR cases in sheet order: `own` are those of the app under test. A
 * `https://testing` session also has `counterpart`: the other tab's, whose app it plays.
 */
export const splitGcrFlows = (session: Pick<SessionCache, "flowConfigs" | "npType"> | null) => {
    const role = session?.npType === "BPP" ? "seller" : "buyer";
    const flows = Object.values(session?.flowConfigs ?? {})
        .filter(isGcrFlow)
        .sort(byCaseOrder);
    return {
        own: flows.filter((flow) => flow.meta?.gcr?.role === role),
        counterpart: flows.filter((flow) => flow.meta?.gcr?.role !== role),
    };
};
