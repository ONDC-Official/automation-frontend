import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    canFinalize,
    compileMergeSession,
} from "@pages/protocol-studio/ui/editor/flows/merge/compile";
import { proposeMatches } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import { normaliseFlow } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import {
    createSession,
    mergeReducer,
    type MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { flattenGraph } from "@pages/protocol-studio/ui/editor/graph/flatten";
import { lintProtocol } from "@pages/protocol-studio/ui/editor/graph/lint";
import type { StudioGraph } from "@pages/protocol-studio/ui/editor/types";

/**
 * T10 — final compile / dirty-flag review.
 *
 * Sessions are built through the REAL pipeline (`makeFlow → toPublishedFlow →
 * normaliseFlow / toGraphFragment → proposeMatches → createSession`) and driven
 * with the real `mergeReducer`, exactly as `apply.test.ts` / `decision.test.ts`
 * do — so the proposals and decisions under test are the real thing. The graph
 * passed to the compile is a real {@link StudioGraph} from `toGraphFragment`.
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

const cloneSteps = (steps: FlowStep[] = BASE_STEPS): FlowStep[] =>
    JSON.parse(JSON.stringify(steps)) as FlowStep[];

/** The current graph, imported exactly as today's import does: nodes AND edges. */
const existingGraph = (steps: FlowStep[] = BASE_STEPS): StudioGraph =>
    toGraphFragment(toPublishedFlow(makeFlow("BASE", steps)), ORIGIN, new Set<string>());

/** Builds a session from an incoming flow against a baseline graph. */
const sessionFor = (
    flowId: string,
    incomingSteps: FlowStep[],
    baselineSteps: FlowStep[] = BASE_STEPS
): { session: MergeSessionState; graph: StudioGraph } => {
    const graph = existingGraph(baselineSteps);
    const incoming = normaliseFlow(toPublishedFlow(makeFlow(flowId, incomingSteps)));
    return { session: createSession(proposeMatches(incoming, graph.nodes)), graph };
};

/** A conflict-on-`select` session: the incoming flow changes select's payload value. */
const conflictSession = (flowId = "COMPILE_CONFLICT") => {
    const changed = cloneSteps();
    const select = changed.find((s) => s.api === "select");
    if (!select?.mock) throw new Error("fixture missing select mock");
    select.mock.defaultPayload = {
        context: { action: "select" },
        message: { order: { id: "O2" } },
    };
    return sessionFor(flowId, changed);
};

/** Settles every node of the session as `accepted` via the real reducer. */
const acceptAll = (session: MergeSessionState): MergeSessionState =>
    session.nodes.reduce(
        (acc, node) =>
            mergeReducer(acc, { type: "accept", nodeId: node.proposal.incoming.node.id }),
        session
    );

describe("compileMergeSession", () => {
    it("collects every dirty (accepted) node in the summary", () => {
        const { session, graph } = conflictSession("COMPILE_DIRTY");
        // Accept two nodes: both must appear as dirty, in order.
        let next = mergeReducer(session, { type: "accept", nodeId: "search" });
        next = mergeReducer(next, { type: "accept", nodeId: "select" });

        const summary = compileMergeSession(next, graph);
        expect(summary.dirty.map((n) => n.proposal.incoming.node.id)).toEqual(["search", "select"]);
        expect(summary.dirty.every((n) => n.dirty)).toBe(true);
    });

    it("reports a known unresolved conflict and sets blocked", () => {
        const { session, graph } = conflictSession();
        const summary = compileMergeSession(session, graph);

        // The select conflict is still pending → it is an unresolved divergence.
        expect(summary.unresolved.map((n) => n.proposal.incoming.node.id)).toContain("select");
        expect(summary.unresolved[0]?.proposal.status).toBe("conflict");
        expect(summary.settled).toBe(false);
        expect(summary.blocked).toBe(true);
        // A block can only be lifted by an explicit override.
        expect(canFinalize(summary)).toBe(false);
    });

    it("is not blocked for a fully-settled session over a clean graph", () => {
        const { session, graph } = conflictSession("COMPILE_SETTLED");
        const settled = acceptAll(session);

        const summary = compileMergeSession(settled, graph);
        expect(summary.settled).toBe(true);
        expect(summary.unresolved).toEqual([]);
        expect(summary.validation.errors).toBe(0);
        expect(summary.blocked).toBe(false);
        expect(canFinalize(summary)).toBe(true);
    });

    it("lets the reviewer finalise over a block ONLY via an explicit override", () => {
        const { session, graph } = conflictSession("COMPILE_OVERRIDE");
        const summary = compileMergeSession(session, graph);

        expect(summary.blocked).toBe(true);
        expect(canFinalize(summary)).toBe(false);
        expect(canFinalize(summary, {})).toBe(false);
        expect(canFinalize(summary, { override: false })).toBe(false);
        // Explicit, human override lifts the block.
        expect(canFinalize(summary, { override: true })).toBe(true);
    });

    it("includes the EXISTING graph validation result, and a validation error blocks even when settled", () => {
        const { session, graph } = conflictSession("COMPILE_VALIDATION");
        const settled = acceptAll(session);

        // Mark a node that already has a wire into it as Start — the existing
        // linter flags this as an error ("marked Start but a wire leads into it").
        const broken: StudioGraph = {
            ...graph,
            nodes: graph.nodes.map((n) => (n.id === "on_search" ? { ...n, start: true } : n)),
        };

        const summary = compileMergeSession(settled, broken);

        // The summary carries exactly what the existing lint produces.
        expect(summary.lint).toEqual(lintProtocol(broken, flattenGraph(broken)));
        expect(summary.lint.some((p) => p.level === "error")).toBe(true);
        expect(summary.validation.errors).toBeGreaterThan(0);

        // Settled with no pending divergence, yet a validation error blocks it.
        expect(summary.settled).toBe(true);
        expect(summary.unresolved).toEqual([]);
        expect(summary.blocked).toBe(true);
        expect(canFinalize(summary)).toBe(false);
        expect(canFinalize(summary, { override: true })).toBe(true);
    });

    it("lists deferred nodes informationally without blocking on them", () => {
        const { session, graph } = conflictSession("COMPILE_DEFERRED");
        // Defer the conflicting node: recorded, not resolved, must not block.
        const deferred = mergeReducer(session, { type: "defer", nodeId: "select" });

        const summary = compileMergeSession(deferred, graph);
        expect(summary.deferred.map((n) => n.proposal.incoming.node.id)).toEqual(["select"]);
        // `select` is no longer pending, so it is not an unresolved divergence.
        expect(summary.unresolved).toEqual([]);
        expect(summary.blocked).toBe(false);
        expect(canFinalize(summary)).toBe(true);
    });
});
