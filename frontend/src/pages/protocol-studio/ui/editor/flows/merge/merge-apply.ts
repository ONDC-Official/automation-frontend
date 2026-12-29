import type { PairwiseMergeResult } from "@pages/protocol-studio/ui/editor/graph/pairwise-merge-panel";
import { getUniqueNodeId, makeEdgeId } from "@pages/protocol-studio/ui/editor/graph/catalog";
import type { StudioEdge, StudioGraph, StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * R6 — the PURE planner behind the native pairwise merge apply.
 *
 * R5's panel resolves two SAME-role nodes into one {@link PairwiseMergeResult}
 * (base A, each chosen-B field overriding). This module turns that result into a
 * concrete, applyable graph change — product decision D1: the two originals are
 * folded into ONE NEW merged block that REPLACES both, with every edge that
 * touched either original re-pointed at the new node.
 *
 * It is deliberately free of React, of the store, and of any IO: it reads the
 * passed graph and result and returns a plan. The thin applier in the editor
 * (`index.tsx`'s `applyPairwiseMerge`) is the one place that touches the graph,
 * and it does so ONLY through {@link StudioGraphActions} so undo/history stay
 * coherent. This planner mutates nothing — not the graph, not its nodes, not its
 * edges — so it is total and unit-testable.
 *
 * ── How the new node is built ──
 * A and B share owner / api / responseFor (the same match key the R4 gesture
 * required), so the merged block's identity is A's: we clone A as the template,
 * give it a FRESH unique id (so it can never collide with A, B or any other node
 * — `addFragment` does NOT rename on collision), position it at the midpoint of
 * A and B, overlay the four merged file scopes (payload → `defaultPayload`,
 * `inputs`, `generate`, `validate`) and set its `saveData` from the merge. The
 * template carries every OTHER field A had (kind, description, match/exit/…
 * files, repeat, flags) unchanged — those are not part of the merge.
 *
 * ── How edges are rewired ──
 * Every edge with an endpoint in {aId, bId} is re-pointed to the new node id,
 * keeping its kind, case and label. An edge that becomes a self-loop (one that
 * ran directly between A and B, or a pre-existing self-loop on either) is
 * DROPPED. Two rewired edges that collapse to the same (from, to, kind, case)
 * are DE-DUPED to one. Edges that touch neither original are left untouched and
 * are NOT part of the plan — they stay on the graph as they are.
 *
 * ── Node pointers (responseFor / repeat.resetOn) ──
 * A node's identity-pointers name a node by id, NOT by edge: `responseFor` (the
 * request a callback answers) and `repeat.resetOn` (the node a repeat-until
 * resets on). `removeNodes` would NULL any such pointer that names A or B (its
 * `repointAll(…, null)`), silently losing the link — e.g. a later action that
 * resets on one of the two merged callbacks. So the plan also lists every OTHER
 * node whose `responseFor` / `resetOn` names a merged original, and the applier
 * re-points them at the new node BEFORE the remove, so nothing is left naming A
 * or B for `removeNodes` to null. The new node's OWN cloned pointers into the
 * pair would become self-references, so they are dropped (see below).
 */

/** Which identity-pointer field of a node names another node by id. */
export type NodePointerField = "responseFor" | "resetOn";

/** One node pointer the apply must re-point from a merged original to the new node. */
export interface PairwiseRepoint {
    nodeId: string;
    field: NodePointerField;
}

/** The graph change a pairwise merge makes: add the new node + rewired edges, drop the pair. */
export interface PairwiseMergePlan {
    /** The new merged block that replaces A and B. */
    newNode: StudioNode;
    /** The rewired edges (fresh ids) that pointed at A or B, now at the new node. */
    edges: StudioEdge[];
    /** The two originals to remove: `[aId, bId]`. */
    removeIds: string[];
    /**
     * Other nodes whose `responseFor` / `resetOn` names A or B: re-point each at
     * the new node before the remove, one entry per field per node. Empty when
     * nothing points at the pair.
     */
    repoint: PairwiseRepoint[];
}

/** The midpoint of two node positions — where the merged block sits. */
const midpoint = (a: StudioNode, b: StudioNode): StudioNode["position"] => ({
    x: (a.position.x + b.position.x) / 2,
    y: (a.position.y + b.position.y) / 2,
});

/**
 * Builds the new merged node from A (the template) and the resolved merge. Every
 * field defaults to A; only the four merged scopes and `saveData` are overlaid.
 * The `?? A` fallbacks keep the node total even though the resolver only emits a
 * scope it has a value for — falling back to the base (A) is the correct default.
 */
const buildMergedNode = (
    template: StudioNode,
    newId: string,
    position: StudioNode["position"],
    merged: PairwiseMergeResult["merged"],
    pairIds: ReadonlySet<string>
): StudioNode => {
    const node: StudioNode = {
        ...template,
        id: newId,
        position,
        files: {
            ...template.files,
            defaultPayload: merged.payload ?? template.files.defaultPayload,
            inputs: merged.inputs ?? template.files.inputs,
            generate: merged.generate ?? template.files.generate,
            validate: merged.validate ?? template.files.validate,
        },
    };
    // `saveData` is the merge of A's (base) and B's chosen keys. The resolver
    // emits it exactly when A had session writes (or B keys were picked), so an
    // undefined merge means A had none either — drop the key so the node is clean
    // and `saveData` equals the merge. Assigning conditionally (not `...A`) means
    // A's own `saveData` can never leak past an undefined merge.
    if (merged.saveData !== undefined) node.saveData = merged.saveData;
    else delete node.saveData;
    // The cloned node inherits A's own identity-pointers. If one named A or B
    // (the merged pair), it now points at the new node — a self-reference — so
    // drop it: `responseFor` → null, and `repeat.resetOn` removed (keeping the
    // rest of `repeat`). A pointer at any OTHER node is kept unchanged.
    if (node.responseFor !== null && pairIds.has(node.responseFor)) node.responseFor = null;
    if (node.repeat?.resetOn !== undefined && pairIds.has(node.repeat.resetOn)) {
        const { resetOn: _dropped, ...repeat } = node.repeat;
        node.repeat = repeat;
    }
    return node;
};

/** A stable identity for an edge, for de-duping rewired edges that collapse together. */
const edgeKey = (edge: StudioEdge): string =>
    `${edge.from}\u0000${edge.to}\u0000${edge.kind}\u0000${edge.case ?? ""}`;

/**
 * Plans the pairwise merge: the new merged block, the rewired edges, and the ids
 * to remove. PURE — the input `graph` and its nodes/edges are not mutated.
 *
 * Throws only if a selected id is not on the graph (the panel guards this before
 * it ever calls apply, so it is a defensive invariant, not a user path).
 */
export const planPairwiseMerge = (
    graph: StudioGraph,
    result: PairwiseMergeResult
): PairwiseMergePlan => {
    const { aId, bId, merged } = result;
    const nodeA = graph.nodes.find((node) => node.id === aId);
    const nodeB = graph.nodes.find((node) => node.id === bId);
    if (!nodeA || !nodeB) {
        throw new Error(`planPairwiseMerge: both nodes must be on the graph (a=${aId}, b=${bId})`);
    }

    const pairIds: ReadonlySet<string> = new Set([aId, bId]);
    const taken = new Set(graph.nodes.map((node) => node.id));
    const newId = getUniqueNodeId(aId, taken);
    const newNode = buildMergedNode(nodeA, newId, midpoint(nodeA, nodeB), merged, pairIds);

    // Re-point every edge that touched A or B at the new node; drop the ones that
    // become a self-loop (an A↔B edge, or a pre-existing self-loop); de-dupe the
    // rest. Fresh ids so a rewired edge can never collide with the original it
    // replaces during the brief window both are on the graph (add-then-remove).
    const seen = new Set<string>();
    const edges: StudioEdge[] = [];
    for (const edge of graph.edges) {
        const fromInPair = edge.from === aId || edge.from === bId;
        const toInPair = edge.to === aId || edge.to === bId;
        if (!fromInPair && !toInPair) continue;
        const from = fromInPair ? newId : edge.from;
        const to = toInPair ? newId : edge.to;
        if (from === to) continue; // self-loop (A↔B, or a loop on A/B) — drop it
        const rewired: StudioEdge = { ...edge, id: makeEdgeId(), from, to };
        const key = edgeKey(rewired);
        if (seen.has(key)) continue; // collapses onto an already-kept edge — de-dupe
        seen.add(key);
        edges.push(rewired);
    }

    // List every OTHER node whose identity-pointers name a merged original, so
    // the applier re-points them at the new node before the remove nulls them.
    // One entry per field per node; A and B themselves are skipped (they go).
    const repoint: PairwiseRepoint[] = [];
    for (const node of graph.nodes) {
        if (node.id === aId || node.id === bId) continue;
        if (node.responseFor !== null && pairIds.has(node.responseFor)) {
            repoint.push({ nodeId: node.id, field: "responseFor" });
        }
        if (node.repeat?.resetOn !== undefined && pairIds.has(node.repeat.resetOn)) {
            repoint.push({ nodeId: node.id, field: "resetOn" });
        }
    }

    return { newNode, edges, removeIds: [aId, bId], repoint };
};
