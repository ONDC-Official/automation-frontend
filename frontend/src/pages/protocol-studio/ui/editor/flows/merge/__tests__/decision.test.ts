import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    copyKeptChangeAcrossVariants,
    spawnDeferredDecision,
} from "@pages/protocol-studio/ui/editor/flows/merge/decision";
import { proposeMatches } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import { normaliseFlow } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import {
    createSession,
    type MergeNodeState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { DEFAULT_CASES } from "@pages/protocol-studio/ui/editor/graph/decision";
import type {
    StudioGraph,
    StudioGraphActions,
    StudioNode,
} from "@pages/protocol-studio/ui/editor/types";

/**
 * T8 — keep-unmerged (defer) spawns an editable decision block, and the
 * should-have copy-across.
 *
 * Fixtures are built through the REAL pipeline (`makeFlow → toPublishedFlow →
 * normaliseFlow / toGraphFragment → proposeMatches → createSession`), exactly as
 * `apply.test.ts` / `matcher.test.ts` do, so the nodes/proposals under test are
 * the real thing. The graph is mutated through a SPY {@link StudioGraphActions}
 * (a plain object of `jest.fn()`s) and we assert the exact create + wire calls:
 * these modules must never touch graph state directly.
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

const cloneSteps = (steps: FlowStep[] = BASE_STEPS): FlowStep[] =>
    JSON.parse(JSON.stringify(steps)) as FlowStep[];

/** The current graph: a flow imported exactly as today's import does. */
const existingGraph = (steps: FlowStep[] = BASE_STEPS): StudioNode[] =>
    toGraphFragment(toPublishedFlow(makeFlow("BASE", steps)), ORIGIN, new Set<string>()).nodes;

/** A spy {@link StudioGraphActions}: every method a bare `jest.fn()`. */
const spyActions = (): StudioGraphActions => ({
    addFragment: jest.fn(),
    updateNode: jest.fn(),
    updateNodeFile: jest.fn(),
    updateNodeSaveData: jest.fn(),
    renameNode: jest.fn(),
    moveNodes: jest.fn(),
    removeNode: jest.fn(),
    removeNodes: jest.fn(),
    connect: jest.fn(),
    updateDecision: jest.fn(),
    updateEdge: jest.fn(),
    removeEdge: jest.fn(),
    disconnectNode: jest.fn(),
    groupNodes: jest.fn(),
    ungroup: jest.fn(),
    updateGroup: jest.fn(),
    enterGroup: jest.fn(),
    exitToLevel: jest.fn(),
    openLevel: jest.fn(),
});

/** Total number of calls across every mutating method of the spy. */
const totalCalls = (actions: StudioGraphActions): number =>
    Object.values(actions as unknown as Record<string, jest.Mock>).reduce(
        (sum, fn) => sum + fn.mock.calls.length,
        0
    );

/** Builds a session from an incoming flow against a baseline graph. */
const sessionFor = (
    flowId: string,
    incomingSteps: FlowStep[],
    baselineSteps: FlowStep[] = BASE_STEPS
) => {
    const existing = existingGraph(baselineSteps);
    const incoming = normaliseFlow(toPublishedFlow(makeFlow(flowId, incomingSteps)));
    return { session: createSession(proposeMatches(incoming, existing)), existing };
};

/** The session node whose incoming node id is `id`. */
const nodeById = (nodes: MergeNodeState[], id: string): MergeNodeState => {
    const found = nodes.find((n) => n.proposal.incoming.node.id === id);
    if (!found) throw new Error(`fixture missing node ${id}`);
    return found;
};

/** All ids on the graph, as the editor passes to `spawnDeferredDecision`. */
const takenIdsOf = (nodes: StudioNode[]): ReadonlySet<string> => new Set(nodes.map((n) => n.id));

/** A conflict-on-`select` session: the incoming flow changes select's payload value. */
const conflictSession = (flowId = "BASE_CONFLICT") => {
    const changed = cloneSteps();
    const select = changed.find((s) => s.api === "select");
    if (!select?.mock) throw new Error("fixture missing select mock");
    select.mock.defaultPayload = {
        context: { action: "select" },
        message: { order: { id: "O2" } },
    };
    return sessionFor(flowId, changed);
};

describe("spawnDeferredDecision", () => {
    it("adds a decision + the incoming variant, and wires both as branches", () => {
        const { session, existing } = conflictSession();
        const node = nodeById(session.nodes, "select");
        expect(node.proposal.status).toBe("conflict");
        expect(node.proposal.existing).not.toBeNull();

        const actions = spyActions();
        const result = spawnDeferredDecision(node, takenIdsOf(existing), actions, "2.0.0");
        if (!result) throw new Error("expected a decision to be spawned");

        // One fragment: the decision node + the incoming variant, no edges (the
        // branches are wired by `connect`, honouring one-wire-per-case-pin).
        expect(actions.addFragment).toHaveBeenCalledTimes(1);
        const fragment = (actions.addFragment as jest.Mock).mock.calls[0][0] as StudioGraph;
        expect(fragment.edges).toEqual([]);
        expect(fragment.nodes).toHaveLength(2);

        const [decisionNode, incomingVariant] = fragment.nodes;
        expect(decisionNode.id).toBe(result.decisionId);
        expect(decisionNode.kind).toBe("decision");
        expect(incomingVariant.id).toBe(result.incomingId);

        // Two branch wires out of the decision, one per default case pin.
        expect(actions.connect).toHaveBeenCalledTimes(2);
        expect(actions.connect).toHaveBeenNthCalledWith(
            1,
            result.decisionId,
            result.existingId,
            "branch",
            result.cases[0]
        );
        expect(actions.connect).toHaveBeenNthCalledWith(
            2,
            result.decisionId,
            result.incomingId,
            "branch",
            result.cases[1]
        );

        // The existing variant is the graph node it matched; the branches use the
        // decision's two cases, in [existing, incoming] order.
        expect(result.existingId).toBe(node.proposal.existing!.id);
        expect(result.cases).toEqual([DEFAULT_CASES[0], DEFAULT_CASES[1]]);

        // addFragment (1) + connect (2) and nothing else.
        expect(totalCalls(actions)).toBe(3);
    });

    it("creates the decision from DECISION_TEMPLATE, leaving the condition/cases for the reviewer", () => {
        const { session, existing } = conflictSession("BASE_CONFLICT_TEMPLATE");
        const node = nodeById(session.nodes, "select");

        const actions = spyActions();
        spawnDeferredDecision(node, takenIdsOf(existing), actions);
        const fragment = (actions.addFragment as jest.Mock).mock.calls[0][0] as StudioGraph;
        const decisionNode = fragment.nodes[0];

        // The template's default (placeholder) cases — renamed by the reviewer in
        // the decision inspector — and a generic `decide` body, left unset.
        expect(decisionNode.decision?.cases).toEqual(DEFAULT_CASES);
        expect(decisionNode.decision?.decide).toContain("function decide");
        // Nothing auto-resolved: no bespoke description/condition was written.
        expect(decisionNode.description).toBe("");
    });

    it("gives the incoming variant a fresh id (not the existing variant's) and keeps its content", () => {
        const { session, existing } = conflictSession("BASE_CONFLICT_ID");
        const node = nodeById(session.nodes, "select");
        const incoming = node.proposal.incoming.node;

        const actions = spyActions();
        const result = spawnDeferredDecision(node, takenIdsOf(existing), actions);
        if (!result) throw new Error("expected a decision to be spawned");

        // A key match gives the incoming node the SAME id as the existing one, so
        // the variant must be renamed to avoid a collision on the graph.
        expect(incoming.id).toBe(node.proposal.existing!.id);
        expect(result.incomingId).not.toBe(result.existingId);
        expect(takenIdsOf(existing).has(result.incomingId)).toBe(false);
        expect(result.decisionId).not.toBe(result.incomingId);
        expect(takenIdsOf(existing).has(result.decisionId)).toBe(false);

        // The variant is faithful but for id + position: its step content is kept.
        const incomingVariant = (actions.addFragment as jest.Mock).mock.calls[0][0]
            .nodes[1] as StudioNode;
        expect(incomingVariant.files).toEqual(incoming.files);
        expect(incomingVariant.api).toBe(incoming.api);
    });

    it("spawns nothing and returns null for a `new` node (no existing variant to join)", () => {
        const withExtra = [
            ...cloneSteps(),
            {
                api: "track",
                action_id: "track",
                owner: "BAP",
                mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
            } as FlowStep,
        ];
        const { session, existing } = sessionFor("BASE_PLUS_TRACK", withExtra);
        const track = nodeById(session.nodes, "track");
        expect(track.proposal.status).toBe("new");

        const actions = spyActions();
        const result = spawnDeferredDecision(track, takenIdsOf(existing), actions);

        expect(result).toBeNull();
        expect(totalCalls(actions)).toBe(0);
    });

    it("mutates the graph ONLY through addFragment + connect (undoable editor actions)", () => {
        const { session, existing } = conflictSession("BASE_CONFLICT_ONLY");
        const node = nodeById(session.nodes, "select");

        const actions = spyActions();
        spawnDeferredDecision(node, takenIdsOf(existing), actions);

        // No decision auto-editing, no edge removal, no node patching — just the
        // node-add and the two branch wires.
        expect(actions.updateDecision).not.toHaveBeenCalled();
        expect(actions.updateNode).not.toHaveBeenCalled();
        expect(actions.updateNodeFile).not.toHaveBeenCalled();
        expect(actions.removeEdge).not.toHaveBeenCalled();
        expect(actions.renameNode).not.toHaveBeenCalled();
    });
});

/** Two sibling `status` steps (same owner/api → same matchKey, distinct ids). */
const STATUS_STEPS = (state: string): FlowStep[] => [
    {
        api: "status",
        action_id: "status",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "status" }, message: { order: { state } } } },
    },
    {
        api: "status",
        action_id: "status_retry",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "status" }, message: { order: { state } } } },
    },
];

describe("copyKeptChangeAcrossVariants", () => {
    /** Session where both `status` variants conflict with the baseline. */
    const twinStatusSession = (flowId = "STATUS_TWIN") =>
        sessionFor(flowId, STATUS_STEPS("B"), STATUS_STEPS("A"));

    it("writes the accepted source's change onto a sibling variant's existing node", () => {
        const { session } = twinStatusSession();
        const base = nodeById(session.nodes, "status");
        const sibling = nodeById(session.nodes, "status_retry");
        expect(base.proposal.matchKey).toBe(sibling.proposal.matchKey);
        expect(base.proposal.status).toBe("conflict");

        // The reviewer accepted the source (its "kept change").
        const source: MergeNodeState = { ...base, decision: "accepted", dirty: true };

        const actions = spyActions();
        const result = copyKeptChangeAcrossVariants(source, session, actions);

        // The change lands on the SIBLING's existing graph node only.
        expect(result.targetIds).toEqual([sibling.proposal.existing!.id]);
        expect(actions.updateNodeFile).toHaveBeenCalledTimes(1);
        expect(actions.updateNodeFile).toHaveBeenCalledWith(
            sibling.proposal.existing!.id,
            "defaultPayload",
            source.proposal.incoming.node.files.defaultPayload
        );
        // The source's own existing node is never rewritten by copy-across.
        expect(actions.updateNodeFile).not.toHaveBeenCalledWith(
            base.proposal.existing!.id,
            "defaultPayload",
            expect.anything()
        );
    });

    it("honours a reviewer override when copying across", () => {
        const { session } = twinStatusSession("STATUS_TWIN_OVERRIDE");
        const base = nodeById(session.nodes, "status");
        const sibling = nodeById(session.nodes, "status_retry");
        const overridden = '{"message":{"order":{"state":"REVIEWER"}}}';
        const source: MergeNodeState = {
            ...base,
            decision: "accepted",
            dirty: true,
            override: overridden,
        };

        const actions = spyActions();
        copyKeptChangeAcrossVariants(source, session, actions);

        expect(actions.updateNodeFile).toHaveBeenCalledWith(
            sibling.proposal.existing!.id,
            "defaultPayload",
            overridden
        );
    });

    it("copies nothing when the source is not accepted", () => {
        const { session } = twinStatusSession("STATUS_TWIN_PENDING");
        const source = nodeById(session.nodes, "status"); // decision stays `pending`

        const actions = spyActions();
        const result = copyKeptChangeAcrossVariants(source, session, actions);

        expect(result.targetIds).toEqual([]);
        expect(totalCalls(actions)).toBe(0);
    });

    it("copies nothing when there is no sibling variant (unique matchKey)", () => {
        const { session } = conflictSession("COPY_NO_SIBLING");
        const base = nodeById(session.nodes, "select");
        const source: MergeNodeState = { ...base, decision: "accepted", dirty: true };

        const actions = spyActions();
        const result = copyKeptChangeAcrossVariants(source, session, actions);

        expect(result.targetIds).toEqual([]);
        expect(totalCalls(actions)).toBe(0);
    });
});
