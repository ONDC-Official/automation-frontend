import type {
    FlowMatchProposal,
    NodeMatchProposal,
} from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import { hasConflict, hasSemanticChange } from "@pages/protocol-studio/ui/editor/flows/merge/types";

/**
 * T12 — Re-runnable overlay: surface ONLY the delta.
 *
 * {@link proposeMatches} (T3) already lines an inserted flow up against the
 * CURRENT graph and classifies every incoming node (`matched` / `conflict` /
 * `new`, each with a {@link StepDiff}). This module turns that full proposal
 * into the view that surfaces ONLY what actually changed:
 *
 * - re-inserting a flow that is already consolidated surfaces nothing, and
 * - a flow that changed by one action surfaces exactly that one element.
 *
 * That is what makes the whole migration re-runnable from the base — a second
 * pass surfaces just the new delta.
 *
 * PURE: no React, no store, no IO. It REUSES the existing classification and
 * selectors ({@link hasSemanticChange}, {@link hasConflict}) rather than
 * recomputing any diff or re-running the matcher, and it never mutates its
 * input — {@link overlayDelta} returns a new proposal object. It only FILTERS;
 * the surviving delta is still surfaced FOR THE REVIEWER to confirm — nothing
 * is auto-resolved.
 */

/**
 * Exhaustiveness guard for the {@link NodeMatchProposal} status union. Referenced
 * (not just declared) so `noUnusedLocals` is satisfied and a future status is a
 * compile error here.
 */
const assertNever = (value: never): never => {
    throw new Error(`Unhandled match status: ${String(value)}`);
};

/**
 * Whether a single node represents a REAL change the reviewer should see:
 * - `new` — not on the graph yet → always keep,
 * - `conflict` — a disagreement to resolve → keep (confirmed via {@link hasConflict}),
 * - `matched` — keep only when its semantic delta is non-empty
 *   ({@link hasSemanticChange}); an additive-safe change IS a change, so it is
 *   kept, while an identical / `no-change`-only match is dropped.
 */
const isActionable = (node: NodeMatchProposal): boolean => {
    switch (node.status) {
        case "new":
            return true;
        case "conflict":
            return node.diff !== null && hasConflict(node.diff);
        case "matched":
            return node.diff !== null && hasSemanticChange(node.diff);
        default:
            return assertNever(node.status);
    }
};

/**
 * Filters a full match proposal down to only the nodes that represent a real
 * change. The result keeps the same shape as the input — `sourceFlowKey` and
 * `title` are carried through unchanged, and every surviving node keeps its
 * confidence and diff untouched (only the list is filtered). A new object is
 * returned; the input is not mutated.
 */
export const overlayDelta = (proposal: FlowMatchProposal): FlowMatchProposal => ({
    sourceFlowKey: proposal.sourceFlowKey,
    title: proposal.title,
    nodes: proposal.nodes.filter(isActionable),
});

/**
 * True when nothing actionable remains — i.e. a re-run of a flow that is already
 * fully consolidated (every node `matched` with an empty / `no-change`-only
 * delta). Equivalent to `overlayDelta(proposal).nodes.length === 0`.
 */
export const isNoopOverlay = (proposal: FlowMatchProposal): boolean =>
    !proposal.nodes.some(isActionable);
