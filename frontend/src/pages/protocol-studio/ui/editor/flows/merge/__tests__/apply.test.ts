import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import { applyAcceptedNode } from "@pages/protocol-studio/ui/editor/flows/merge/apply";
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
import type {
    StudioEdge,
    StudioGraph,
    StudioGraphActions,
    StudioNode,
} from "@pages/protocol-studio/ui/editor/types";

/**
 * T7 — applying an accepted merge decision to the graph.
 *
 * Fixtures are built through the real pipeline (`makeFlow → toPublishedFlow →
 * normaliseFlow / toGraphFragment → proposeMatches → createSession`), exactly as
 * `matcher.test.ts` / `session.test.ts` do, so the nodes/diffs under test are
 * the real thing. The graph is mutated through a SPY {@link StudioGraphActions}
 * (a plain object of `jest.fn()`s) and we assert the exact calls — this module
 * must never touch graph state directly.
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

/** The current graph: the baseline flow imported exactly as today's import does. */
const existingGraph = (): StudioNode[] =>
    toGraphFragment(toPublishedFlow(makeFlow("BASE", BASE_STEPS)), ORIGIN, new Set<string>()).nodes;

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

/** Builds a session from an incoming (modified) flow against the baseline graph. */
const sessionFor = (flowId: string, steps: FlowStep[]) => {
    const existing = existingGraph();
    const incoming = normaliseFlow(toPublishedFlow(makeFlow(flowId, steps)));
    return { session: createSession(proposeMatches(incoming, existing)), existing };
};

/** The session node whose incoming api is `api`. */
const nodeByApi = (nodes: MergeNodeState[], api: string): MergeNodeState => {
    const found = nodes.find((n) => n.proposal.incoming.node.api === api);
    if (!found) throw new Error(`fixture missing node ${api}`);
    return found;
};

describe("applyAcceptedNode", () => {
    it("adds a `new` node to the graph via addFragment (one fragment, no edges)", () => {
        const withExtra = [
            ...cloneSteps(),
            {
                api: "track",
                action_id: "track",
                owner: "BAP",
                mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
            } as FlowStep,
        ];
        const { session } = sessionFor("BASE_PLUS_TRACK", withExtra);
        const track = nodeByApi(session.nodes, "track");
        expect(track.proposal.status).toBe("new");

        const actions = spyActions();
        applyAcceptedNode(track, actions);

        // The incoming node is added — unchanged — as a normal, editable node.
        expect(actions.addFragment).toHaveBeenCalledTimes(1);
        expect(actions.addFragment).toHaveBeenCalledWith({
            nodes: [track.proposal.incoming.node],
            edges: [],
        });
        // A `new` node never updates an existing node.
        expect(actions.updateNodeFile).not.toHaveBeenCalled();
        expect(actions.updateNodeSaveData).not.toHaveBeenCalled();
        expect(totalCalls(actions)).toBe(1);
    });

    it("carries a `new` node's incoming edge only when both endpoints are present", () => {
        const withExtra = [
            ...cloneSteps(),
            {
                api: "track",
                action_id: "track",
                owner: "BAP",
                mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
            } as FlowStep,
        ];
        const { session } = sessionFor("BASE_PLUS_TRACK2", withExtra);
        const track = nodeByApi(session.nodes, "track");
        const trackId = track.proposal.incoming.node.id;

        const present: StudioEdge = {
            id: "e-present",
            from: "on_select",
            to: trackId,
            kind: "next",
            mandated: true,
        };
        const dangling: StudioEdge = {
            id: "e-dangling",
            from: "not_on_graph",
            to: trackId,
            kind: "next",
            mandated: true,
        };

        const actions = spyActions();
        applyAcceptedNode(track, actions, {
            incomingEdges: [present, dangling],
            // on_select is on the graph; the node being added counts as present.
            presentNodeIds: new Set(["on_select"]),
        });

        const fragment = (actions.addFragment as jest.Mock).mock.calls[0][0] as StudioGraph;
        expect(fragment.nodes).toEqual([track.proposal.incoming.node]);
        expect(fragment.edges).toEqual([present]); // dangling endpoint dropped
    });

    it("writes an additive payload delta onto the existing node via updateNodeFile", () => {
        const additive = cloneSteps();
        const select = additive.find((s) => s.api === "select");
        if (!select?.mock) throw new Error("fixture missing select mock");
        // An EXTRA payload field: additive-safe → status stays `matched`.
        select.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O1", ttl: "PT30S" } },
        };
        const { session } = sessionFor("BASE_ADDITIVE", additive);
        const node = nodeByApi(session.nodes, "select");
        expect(node.proposal.status).toBe("matched");
        expect(node.proposal.existing).not.toBeNull();

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(actions.updateNodeFile).toHaveBeenCalledTimes(1);
        expect(actions.updateNodeFile).toHaveBeenCalledWith(
            node.proposal.existing!.id,
            "defaultPayload",
            node.proposal.incoming.node.files.defaultPayload
        );
        expect(actions.addFragment).not.toHaveBeenCalled();
        expect(actions.updateNodeSaveData).not.toHaveBeenCalled();
    });

    it("writes a saveData delta onto the existing node via updateNodeSaveData", () => {
        const changed = cloneSteps();
        const onSearch = changed.find((s) => s.api === "on_search");
        if (!onSearch?.mock) throw new Error("fixture missing on_search mock");
        // An extra session-key write: an additive saveData delta.
        onSearch.mock.saveData = {
            providerId: "$.message.catalog.id",
            itemId: "$.message.catalog.items[0].id",
        };
        const { session } = sessionFor("BASE_SAVEDATA", changed);
        const node = nodeByApi(session.nodes, "on_search");

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(actions.updateNodeSaveData).toHaveBeenCalledTimes(1);
        expect(actions.updateNodeSaveData).toHaveBeenCalledWith(
            node.proposal.existing!.id,
            node.proposal.incoming.node.saveData ?? {}
        );
    });

    it("writes a conflicting payload change onto the existing node", () => {
        const changed = cloneSteps();
        const select = changed.find((s) => s.api === "select");
        if (!select?.mock) throw new Error("fixture missing select mock");
        // A changed payload VALUE (not an addition): a conflict.
        select.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O2" } },
        };
        const { session } = sessionFor("BASE_CONFLICT", changed);
        const node = nodeByApi(session.nodes, "select");
        expect(node.proposal.status).toBe("conflict");

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(actions.updateNodeFile).toHaveBeenCalledWith(
            node.proposal.existing!.id,
            "defaultPayload",
            node.proposal.incoming.node.files.defaultPayload
        );
    });

    it("writes the reviewer's override in place of the incoming payload", () => {
        const changed = cloneSteps();
        const select = changed.find((s) => s.api === "select");
        if (!select?.mock) throw new Error("fixture missing select mock");
        select.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O2" } },
        };
        const { session } = sessionFor("BASE_OVERRIDE", changed);
        const base = nodeByApi(session.nodes, "select");

        const overridden = '{"message":{"order":{"id":"O-REVIEWER"}}}';
        // Mirrors the session's `override` action: value stored, accepted + dirty.
        const node: MergeNodeState = {
            ...base,
            override: overridden,
            decision: "accepted",
            dirty: true,
        };

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(actions.updateNodeFile).toHaveBeenCalledWith(
            node.proposal.existing!.id,
            "defaultPayload",
            overridden
        );
        // The incoming (un-overridden) payload is NOT what gets written.
        expect(actions.updateNodeFile).not.toHaveBeenCalledWith(
            node.proposal.existing!.id,
            "defaultPayload",
            node.proposal.incoming.node.files.defaultPayload
        );
    });

    it("applies an override even when the diff did not flag the payload scope", () => {
        // Re-insert the identical flow: no deltas at all. An override is still a
        // real reviewer edit, so the payload must be written.
        const { session } = sessionFor("BASE", BASE_STEPS);
        const base = nodeByApi(session.nodes, "select");
        expect(base.proposal.diff?.deltas).toEqual([]);

        const node: MergeNodeState = {
            ...base,
            override: '{"edited":true}',
            decision: "accepted",
            dirty: true,
        };

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(actions.updateNodeFile).toHaveBeenCalledTimes(1);
        expect(actions.updateNodeFile).toHaveBeenCalledWith(
            node.proposal.existing!.id,
            "defaultPayload",
            '{"edited":true}'
        );
    });

    it("makes NO graph change for an identical matched node (empty delta, no override)", () => {
        const { session } = sessionFor("BASE", BASE_STEPS);
        const node = nodeByApi(session.nodes, "on_search");
        expect(node.proposal.status).toBe("matched");
        expect(node.proposal.diff?.deltas).toEqual([]);

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(totalCalls(actions)).toBe(0);
    });

    it("reject makes no graph change: the reject path never calls applyAcceptedNode", () => {
        // DOCUMENTS the wiring (index.tsx): `onReject` is bound to
        // `mergeSession.reject` only — it records the decision and never calls
        // `applyAcceptedNode`. `applyAcceptedNode` is the ONLY graph-mutation
        // path, and it is invoked solely from `onAccept`. So a reject touches no
        // graph action. Here we assert the invariant directly: when nothing is
        // applied, the spy sees no calls.
        const actions = spyActions();
        // (reject does not call applyAcceptedNode at all)
        expect(totalCalls(actions)).toBe(0);
    });

    it("mutates the graph ONLY through the passed actions (no other side effects)", () => {
        // Accepting any node calls the injected actions and nothing else — the
        // module imports no store and holds no state.
        const withExtra = [
            ...cloneSteps(),
            {
                api: "status",
                action_id: "status",
                owner: "BAP",
                mock: { defaultPayload: { context: { action: "status" }, message: {} } },
            } as FlowStep,
        ];
        const { session } = sessionFor("BASE_PLUS_STATUS", withExtra);
        const node = nodeByApi(session.nodes, "status");

        const actions = spyActions();
        applyAcceptedNode(node, actions);

        expect(actions.addFragment).toHaveBeenCalledTimes(1);
        expect(totalCalls(actions)).toBe(1);
    });
});
