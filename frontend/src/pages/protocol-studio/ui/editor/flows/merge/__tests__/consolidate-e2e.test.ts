import type { MockPlaygroundConfigV2Type } from "@ondc/automation-mock-runner";

import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import type { StudioProjectContent } from "@pages/protocol-studio/persistence/project-file";
import { applyAcceptedNode } from "@pages/protocol-studio/ui/editor/flows/merge/apply";
import {
    canFinalize,
    compileMergeSession,
} from "@pages/protocol-studio/ui/editor/flows/merge/compile";
import {
    proposeMatches,
    type NodeMatchProposal,
} from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import {
    getNodeMatchKey,
    normaliseFlow,
} from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import { isNoopOverlay, overlayDelta } from "@pages/protocol-studio/ui/editor/flows/merge/overlay";
import {
    createMemoryTarget,
    persistConsolidation,
    roundTripConsolidation,
    serializeConsolidation,
} from "@pages/protocol-studio/ui/editor/flows/merge/persist";
import {
    createSession,
    mergeReducer,
    type MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import { toPublishedFlow } from "@pages/protocol-studio/ui/editor/flows/published-flow";
import type {
    StudioGraph,
    StudioGraphActions,
    StudioNode,
} from "@pages/protocol-studio/ui/editor/types";

/**
 * T13 — end-to-end integration test for the "consolidate published flows"
 * feature. It drives the WHOLE merge engine (normalise → match → overlay →
 * session/decisions → apply → compile → persist) across several overlapping
 * TRV11 flows, exactly the way a reviewer would consolidate v1 flows into one
 * graph, and asserts the full loop.
 *
 * Fixtures are built the way every other merge test does — an inline
 * `FlowEntry` → `toPublishedFlow` → `normaliseFlow` — so the nodes/diffs under
 * test are the real pipeline's output, not hand-written. The graph is mutated
 * ONLY through a {@link StudioGraphActions} harness (the one rule `apply.ts`
 * enforces); unlike the pure spy in `apply.test.ts`, this harness also APPLIES
 * each mutation to a mutable in-memory graph, so the consolidation genuinely
 * accumulates and can be re-matched at each step.
 *
 * Nothing auto-resolves: every accept / override below is an explicit reviewer
 * action dispatched through the real `mergeReducer`.
 *
 * ── The flow set and its overlap (shapes matter; names are illustrative) ──
 *   ORDER            search·on_search·select·on_select·init·on_init·confirm·on_confirm
 *   CANCEL_TECHNICAL = ORDER head (identical) + cancel·on_cancel         (new terminal pair)
 *   CANCEL_DELAYED   = ORDER head (identical) but on_confirm diverges     (→ conflict)
 *                      + update·on_update                                 (new settlement leg)
 *   CATALOG          = search (identical) + on_search with ONE extra      (→ matched, additive-safe)
 *                      payload field
 */
const makeFlow = (flowId: string, steps: FlowStep[]): FlowEntry => ({
    type: "flow",
    flowId,
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: "A TRV11 metro booking flow.",
    config: { meta: { flowName: flowId }, steps } as FlowEntry["config"],
});

// ──────────────────────────── the flow fixtures ─────────────────────────────

/** The base order flow: search → on_confirm happy path, each payload distinct. */
const ORDER_STEPS: FlowStep[] = [
    {
        api: "search",
        action_id: "search",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "search" }, message: { intent: "metro" } } },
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
    {
        api: "init",
        action_id: "init",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "init" }, message: { order: { id: "O1" } } } },
    },
    {
        api: "on_init",
        action_id: "on_init",
        owner: "BPP",
        responseFor: "init",
        mock: {
            defaultPayload: {
                context: { action: "on_init" },
                message: { order: { payment: { status: "NOT-PAID" } } },
            },
        },
    },
    {
        api: "confirm",
        action_id: "confirm",
        owner: "BAP",
        mock: {
            defaultPayload: { context: { action: "confirm" }, message: { order: { id: "O1" } } },
        },
    },
    {
        api: "on_confirm",
        action_id: "on_confirm",
        owner: "BPP",
        responseFor: "confirm",
        mock: {
            defaultPayload: {
                context: { action: "on_confirm" },
                message: { order: { state: "ACCEPTED" } },
            },
        },
    },
];

/** Deep clone so a variant can tweak one step without disturbing the base. */
const cloneOrder = (): FlowStep[] => JSON.parse(JSON.stringify(ORDER_STEPS)) as FlowStep[];

/** The technical-cancellation variant: the full ORDER head + a new cancel pair. */
const CANCEL_TECHNICAL_STEPS: FlowStep[] = [
    ...cloneOrder(),
    {
        api: "cancel",
        action_id: "cancel",
        owner: "BAP",
        mock: {
            defaultPayload: {
                context: { action: "cancel" },
                message: { order_id: "O1", cancellation_reason_id: "001" },
            },
        },
    },
    {
        api: "on_cancel",
        action_id: "on_cancel",
        owner: "BPP",
        responseFor: "cancel",
        mock: {
            defaultPayload: {
                context: { action: "on_cancel" },
                message: { order: { state: "CANCELLED" } },
            },
        },
    },
];

/**
 * The delayed-cancellation variant: the same ORDER head, but on_confirm settles
 * to a DIFFERENT order state (→ a conflict on the shared on_confirm), plus its
 * own post-confirm settlement leg (update → on_update) that is new to the graph.
 */
const CANCEL_DELAYED_STEPS: FlowStep[] = (() => {
    const steps = cloneOrder();
    const onConfirm = steps.find((s) => s.api === "on_confirm");
    if (!onConfirm?.mock) throw new Error("fixture missing on_confirm mock");
    // Same api/owner/responseFor (→ key match) but a changed value: a conflict.
    onConfirm.mock.defaultPayload = {
        context: { action: "on_confirm" },
        message: { order: { state: "IN_PROGRESS" } },
    };
    return [
        ...steps,
        {
            api: "update",
            action_id: "update",
            owner: "BAP",
            mock: {
                defaultPayload: {
                    context: { action: "update" },
                    message: { order: { id: "O1" } },
                },
            },
        },
        {
            api: "on_update",
            action_id: "on_update",
            owner: "BPP",
            responseFor: "update",
            mock: {
                // Deliberately distinct from on_cancel (a different state plus a
                // settlement block) so it is a genuinely NEW node, not a semantic
                // near-match of the existing on_cancel.
                defaultPayload: {
                    context: { action: "on_update" },
                    message: { order: { state: "UPDATED", settlement: { status: "PROCESSED" } } },
                },
            },
        },
    ];
})();

/**
 * The catalog variant: shares search/on_search, but on_search carries ONE extra
 * payload field (a descriptor). Everything it shares is byte-identical, so the
 * extra field reads as additive-safe, not a conflict.
 */
const CATALOG_STEPS: FlowStep[] = (() => {
    const head = cloneOrder().slice(0, 2); // search + on_search only
    const onSearch = head.find((s) => s.api === "on_search");
    if (!onSearch?.mock) throw new Error("fixture missing on_search mock");
    onSearch.mock.defaultPayload = {
        context: { action: "on_search" },
        // The two original fields, untouched, PLUS one new field.
        message: { catalog: { id: "C1", descriptor: { name: "Metro Network" } } },
    };
    return head;
})();

// ────────────────────────── the in-memory graph harness ─────────────────────

interface GraphHarness {
    graph: StudioGraph;
    actions: StudioGraphActions;
}

/**
 * A {@link StudioGraphActions} that actually applies `addFragment` /
 * `updateNodeFile` / `updateNodeSaveData` to a mutable in-memory graph — the
 * three methods `apply.ts` ever calls. Every other method is an inert stub (the
 * merge engine never calls them). This is the apply.test.ts spy, made to also
 * mutate so the consolidation accumulates across steps.
 */
const makeGraphHarness = (): GraphHarness => {
    const graph: StudioGraph = { nodes: [], edges: [] };
    const find = (id: string): StudioNode | undefined => graph.nodes.find((n) => n.id === id);
    const noop = (): void => {};
    const nullFn = () => null;

    const actions: StudioGraphActions = {
        addFragment: (fragment) => {
            graph.nodes.push(...fragment.nodes);
            graph.edges.push(...fragment.edges);
        },
        updateNodeFile: (nodeId, file, value) => {
            const node = find(nodeId);
            if (node) node.files = { ...node.files, [file]: value };
        },
        updateNodeSaveData: (nodeId, saveData) => {
            const node = find(nodeId);
            if (node) node.saveData = { ...saveData };
        },
        updateNode: noop,
        renameNode: nullFn,
        moveNodes: noop,
        removeNode: noop,
        removeNodes: noop,
        connect: nullFn,
        updateDecision: noop,
        updateEdge: noop,
        removeEdge: noop,
        disconnectNode: noop,
        groupNodes: nullFn,
        ungroup: noop,
        updateGroup: noop,
        enterGroup: noop,
        exitToLevel: noop,
        openLevel: noop,
    };

    return { graph, actions };
};

// ──────────────────────────────── small helpers ─────────────────────────────

const apiOf = (p: NodeMatchProposal): string => p.incoming.node.api;
const idSet = (graph: StudioGraph): Set<string> => new Set(graph.nodes.map((n) => n.id));

/** Accept a node in the session by its incoming-node id (an explicit reviewer click). */
const accept = (session: MergeSessionState, nodeId: string): MergeSessionState =>
    mergeReducer(session, { type: "accept", nodeId });

/** Override a node's value in the session (an explicit reviewer edit → accepted). */
const override = (session: MergeSessionState, nodeId: string, value: string): MergeSessionState =>
    mergeReducer(session, { type: "override", nodeId, value });

/**
 * Applies every ACCEPTED node of `session` to the graph through the harness,
 * in the session's (incoming) order. `new` nodes carry only their OWN incoming
 * edge (both endpoints must already be present), so the consolidated graph is
 * wired exactly like the source flows, with no duplicated edges.
 */
const applyAccepted = (
    session: MergeSessionState,
    flowEdges: StudioGraph["edges"],
    harness: GraphHarness
): void => {
    for (const node of session.nodes) {
        if (node.decision !== "accepted") continue;
        const id = node.proposal.incoming.node.id;
        applyAcceptedNode(node, harness.actions, {
            incomingEdges: flowEdges.filter((e) => e.to === id),
            presentNodeIds: idSet(harness.graph),
        });
    }
};

/** A minimal but JSON-faithful config for the project-file loader's `meta` check. */
const consolidatedConfig = {
    meta: { flowName: "TRV11 consolidated", domain: "ONDC:TRV11" },
} as unknown as MockPlaygroundConfigV2Type;

describe("consolidate published flows — end-to-end across overlapping TRV11 flows", () => {
    it("drives the whole merge loop: ORDER → cancel variants → catalog → re-run → persist", async () => {
        const harness = makeGraphHarness();

        // ── Loop step 1 — consolidate the base ORDER flow into an empty graph ──
        const orderFlow = normaliseFlow(toPublishedFlow(makeFlow("ORDER", ORDER_STEPS)));
        const orderProposal = proposeMatches(orderFlow, harness.graph.nodes);

        // An empty graph → every incoming node is brand new.
        expect(orderProposal.sourceFlowKey).toBe("TRV11::ORDER");
        expect(orderProposal.nodes).toHaveLength(8);
        expect(orderProposal.nodes.every((p) => p.status === "new")).toBe(true);
        // A first insert is never a no-op.
        expect(isNoopOverlay(orderProposal)).toBe(false);
        expect(overlayDelta(orderProposal).nodes).toHaveLength(8);

        // Reviewer accepts every node, then applies — the graph now holds ORDER.
        let orderSession = createSession(orderProposal);
        for (const node of orderProposal.nodes) {
            orderSession = accept(orderSession, node.incoming.node.id);
        }
        applyAccepted(orderSession, orderFlow.edges, harness);

        expect(harness.graph.nodes.map((n) => n.id)).toEqual([
            "search",
            "on_search",
            "select",
            "on_select",
            "init",
            "on_init",
            "confirm",
            "on_confirm",
        ]);
        // ORDER is a single linear chain: 7 edges wired, none duplicated.
        expect(harness.graph.edges).toHaveLength(7);

        const orderSummary = compileMergeSession(orderSession, harness.graph);
        expect(orderSummary.settled).toBe(true);
        expect(orderSummary.unresolved).toEqual([]);
        expect(orderSummary.validation.errors).toBe(0);
        expect(orderSummary.blocked).toBe(false);
        expect(canFinalize(orderSummary)).toBe(true);

        // ── Loop step 2 — overlay CANCEL_TECHNICAL: only the new cancel pair ──
        const cancelTechFlow = normaliseFlow(
            toPublishedFlow(makeFlow("CANCEL_TECHNICAL", CANCEL_TECHNICAL_STEPS))
        );
        const cancelTechProposal = proposeMatches(cancelTechFlow, harness.graph.nodes);

        // 8 shared nodes line up by key (matched, identical), 2 are new.
        const matched = cancelTechProposal.nodes.filter((p) => p.status === "matched");
        const brandNew = cancelTechProposal.nodes.filter((p) => p.status === "new");
        expect(matched).toHaveLength(8);
        expect(brandNew.map(apiOf)).toEqual(["cancel", "on_cancel"]);
        // Each shared node matched EXACTLY ONE existing node — nothing duplicated.
        expect(matched.every((p) => p.strategy === "key")).toBe(true);
        expect(matched.every((p) => p.diff !== null && p.diff.deltas.length === 0)).toBe(true);
        const claimed = matched.map((p) => p.existing?.id);
        expect(new Set(claimed).size).toBe(8);
        expect(new Set(claimed)).toEqual(idSet(harness.graph)); // all 8 ORDER nodes, once each

        // The overlay drops the identical shared head and surfaces ONLY the delta.
        const cancelTechOverlay = overlayDelta(cancelTechProposal);
        expect(cancelTechOverlay.nodes.map(apiOf)).toEqual(["cancel", "on_cancel"]);
        expect(isNoopOverlay(cancelTechProposal)).toBe(false);
        expect(cancelTechOverlay.nodes[0].matchKey).toBe(
            getNodeMatchKey(cancelTechOverlay.nodes[0].incoming.node)
        );
        expect(cancelTechOverlay.nodes[0].matchKey).toBe("BAP::cancel::");
        expect(cancelTechOverlay.nodes[1].matchKey).toBe("BPP::on_cancel::cancel");

        // Reviewer accepts the two new nodes; the graph grows by EXACTLY those.
        let cancelTechSession = createSession(cancelTechOverlay);
        cancelTechSession = accept(cancelTechSession, "cancel");
        cancelTechSession = accept(cancelTechSession, "on_cancel");
        applyAccepted(cancelTechSession, cancelTechFlow.edges, harness);

        expect(harness.graph.nodes).toHaveLength(10);
        expect(idSet(harness.graph).has("cancel")).toBe(true);
        expect(idSet(harness.graph).has("on_cancel")).toBe(true);

        // ── Loop step 3 — overlay CANCEL_DELAYED: on_confirm CONFLICT + new leg ─
        const cancelDelayedFlow = normaliseFlow(
            toPublishedFlow(makeFlow("CANCEL_DELAYED", CANCEL_DELAYED_STEPS))
        );
        const cancelDelayedProposal = proposeMatches(cancelDelayedFlow, harness.graph.nodes);
        const cancelDelayedOverlay = overlayDelta(cancelDelayedProposal);

        // The identical head (search…confirm) is dropped; what remains is the
        // on_confirm conflict and the new update/on_update settlement leg.
        expect(cancelDelayedOverlay.nodes.map(apiOf)).toEqual([
            "on_confirm",
            "update",
            "on_update",
        ]);
        const onConfirmDelta = cancelDelayedOverlay.nodes.find((p) => apiOf(p) === "on_confirm")!;
        expect(onConfirmDelta.status).toBe("conflict");
        expect(onConfirmDelta.strategy).toBe("key");
        expect(onConfirmDelta.diff?.summary.intentConflict).toBeGreaterThanOrEqual(1);
        expect(cancelDelayedOverlay.nodes.filter((p) => p.status === "new").map(apiOf)).toEqual([
            "update",
            "on_update",
        ]);

        const delayedSession = createSession(cancelDelayedOverlay);

        // While the on_confirm conflict (and the new nodes) are still pending,
        // finalising is BLOCKED and cannot proceed without an explicit override.
        const blockedSummary = compileMergeSession(delayedSession, harness.graph);
        expect(blockedSummary.unresolved.map((n) => n.proposal.incoming.node.id)).toEqual([
            "on_confirm",
            "update",
            "on_update",
        ]);
        expect(blockedSummary.unresolved.length).toBeGreaterThan(0);
        expect(blockedSummary.blocked).toBe(true);
        expect(canFinalize(blockedSummary)).toBe(false);
        expect(canFinalize(blockedSummary, { override: false })).toBe(false);

        // Reviewer resolves every divergence explicitly: keep the base on_confirm
        // (override to its existing value) and take the two new settlement nodes.
        const baseOnConfirm = onConfirmDelta.existing!.files.defaultPayload;
        let resolvedDelayed = override(delayedSession, "on_confirm", baseOnConfirm);
        resolvedDelayed = accept(resolvedDelayed, "update");
        resolvedDelayed = accept(resolvedDelayed, "on_update");

        const resolvedSummary = compileMergeSession(resolvedDelayed, harness.graph);
        expect(resolvedSummary.unresolved).toEqual([]);
        expect(resolvedSummary.validation.errors).toBe(0);
        expect(resolvedSummary.blocked).toBe(false);
        expect(canFinalize(resolvedSummary)).toBe(true);

        applyAccepted(resolvedDelayed, cancelDelayedFlow.edges, harness);

        // The new settlement nodes landed; on_confirm was kept at its base value.
        expect(harness.graph.nodes).toHaveLength(12);
        expect(idSet(harness.graph).has("update")).toBe(true);
        expect(idSet(harness.graph).has("on_update")).toBe(true);
        const graphOnConfirm = harness.graph.nodes.find((n) => n.id === "on_confirm")!;
        expect(graphOnConfirm.files.defaultPayload).toBe(baseOnConfirm);
        // No node was duplicated at any point.
        expect(new Set(harness.graph.nodes.map((n) => n.id)).size).toBe(12);

        // ── Loop step 5 — RE-RUN the unchanged ORDER over the consolidated graph ─
        // Evaluated here, with ORDER's nodes still intact (before CATALOG's
        // additive field below evolves the shared on_search). Re-inserting a
        // flow that is already fully reflected in the graph surfaces NOTHING —
        // this is what makes the whole migration re-runnable from the base.
        const rerunOrder = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("ORDER", ORDER_STEPS))),
            harness.graph.nodes
        );
        expect(rerunOrder.nodes).toHaveLength(8);
        expect(rerunOrder.nodes.every((p) => p.status === "matched")).toBe(true);
        expect(rerunOrder.nodes.every((p) => p.diff !== null && p.diff.deltas.length === 0)).toBe(
            true
        );
        expect(isNoopOverlay(rerunOrder)).toBe(true);
        expect(overlayDelta(rerunOrder).nodes).toEqual([]);
        expect(harness.graph.nodes).toHaveLength(12); // a no-op changed nothing

        // ── Loop step 4 — overlay CATALOG: an additive-safe change on on_search ─
        const catalogFlow = normaliseFlow(toPublishedFlow(makeFlow("CATALOG", CATALOG_STEPS)));
        const catalogProposal = proposeMatches(catalogFlow, harness.graph.nodes);
        const catalogOverlay = overlayDelta(catalogProposal);

        // search is byte-identical (dropped); on_search is matched with a purely
        // additive-safe change — surfaced, but NOT a conflict.
        expect(catalogOverlay.nodes.map(apiOf)).toEqual(["on_search"]);
        const onSearchDelta = catalogOverlay.nodes[0];
        expect(onSearchDelta.status).toBe("matched");
        expect(onSearchDelta.diff?.summary.additiveSafe).toBeGreaterThanOrEqual(1);
        expect(onSearchDelta.diff?.summary.intentConflict).toBe(0);
        expect(isNoopOverlay(catalogProposal)).toBe(false);

        let catalogSession = createSession(catalogOverlay);
        catalogSession = accept(catalogSession, "on_search");
        applyAccepted(catalogSession, catalogFlow.edges, harness);

        // No new node (an additive change edits the existing on_search in place).
        expect(harness.graph.nodes).toHaveLength(12);
        const graphOnSearch = harness.graph.nodes.find((n) => n.id === "on_search")!;
        expect(graphOnSearch.files.defaultPayload).toContain("descriptor");

        // Sanity (engine tracks real divergence, it is not blindly idempotent):
        // now that on_search carries the extra field, re-running the ORIGINAL
        // ORDER correctly surfaces that one node — so the re-run no-op above was
        // a real property of an unchanged graph, not an artefact.
        const rerunAfterCatalog = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("ORDER", ORDER_STEPS))),
            harness.graph.nodes
        );
        expect(isNoopOverlay(rerunAfterCatalog)).toBe(false);
        expect(overlayDelta(rerunAfterCatalog).nodes.map(apiOf)).toEqual(["on_search"]);

        // ── Loop step 6 — finalise: serialize + persist via the MOCK target ─────
        const content: StudioProjectContent = {
            config: consolidatedConfig,
            graph: harness.graph,
            journeys: [],
            helpers: "export const noop = () => {};\n",
        };

        const target = createMemoryTarget();
        const result = await persistConsolidation(content, target);

        // The mock captured the SERIALIZED payload (not the raw content), once.
        expect(target.saved).toHaveLength(1);
        expect(target.saved[0]?.file).toEqual(serializeConsolidation(content).file);
        expect(result).toEqual({
            targetId: "memory",
            status: "saved",
            location: "memory:memory",
            bytes: serializeConsolidation(content).text.length,
        });

        // serialize → parse round-trips the consolidated node/edge set intact.
        const roundTripped = roundTripConsolidation(content);
        expect(roundTripped).toEqual(content);
        expect(roundTripped.graph.nodes.map((n) => n.id)).toEqual(
            harness.graph.nodes.map((n) => n.id)
        );
        expect(roundTripped.graph.edges).toEqual(harness.graph.edges);
        // Every consolidated node is present exactly once, keyed by its role.
        expect(new Set(roundTripped.graph.nodes.map((n) => getNodeMatchKey(n))).size).toBe(12);
    });
});
