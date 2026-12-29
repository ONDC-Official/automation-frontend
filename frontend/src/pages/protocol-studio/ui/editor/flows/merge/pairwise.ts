import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

import { getNodeMatchKey } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";

/**
 * The two nodes a native pairwise merge is opened on. The order is the
 * selection order (a → b); R5 presents them and R6 folds them into one new
 * merged block, leaving import always disjoint.
 */
export interface MergePair {
    aId: string;
    bId: string;
}

/**
 * Whether exactly two selected nodes are true duplicates — same role/api — so
 * the native Merge gesture may be offered on them (product decision D3).
 *
 * "Same role/api" is `getNodeMatchKey` equality: two nodes are mergeable iff
 * their `owner::api::(responseFor ?? "")` keys match (reused as-is from the
 * overlay matcher, not re-derived). One node, three-plus nodes, a repeated id,
 * ids not on the graph, or two nodes with different keys are NOT mergeable.
 *
 * Pure — it takes the graph nodes and the selected ids, so the gesture's
 * eligibility is unit-testable without a React render. Returns the ordered
 * pair when eligible, else `null`.
 */
export const getMergePair = (
    nodes: readonly StudioNode[],
    selectedNodeIds: readonly string[]
): MergePair | null => {
    if (selectedNodeIds.length !== 2) return null;
    const [aId, bId] = selectedNodeIds;
    if (aId === bId) return null;

    const a = nodes.find((node) => node.id === aId);
    const b = nodes.find((node) => node.id === bId);
    if (!a || !b) return null;

    if (getNodeMatchKey(a) !== getNodeMatchKey(b)) return null;

    return { aId, bId };
};

/** Whether the current selection is exactly two mergeable (same-role) nodes. */
export const canMergePair = (
    nodes: readonly StudioNode[],
    selectedNodeIds: readonly string[]
): boolean => getMergePair(nodes, selectedNodeIds) !== null;
