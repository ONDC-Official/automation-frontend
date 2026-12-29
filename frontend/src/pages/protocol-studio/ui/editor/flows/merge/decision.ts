import { applyAcceptedNode } from "@pages/protocol-studio/ui/editor/flows/merge/apply";
import type {
    MergeNodeState,
    MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import {
    createNode,
    DECISION_TEMPLATE,
    getUniqueNodeId,
} from "@pages/protocol-studio/ui/editor/graph/catalog";
import type { StudioGraphActions, StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * T8 — "keep unmerged" (defer) spawns an editable decision block.
 *
 * When the reviewer chooses to KEEP a divergence unmerged, the two variants
 * should be joined by a real decision node the reviewer can then edit — never
 * silently overwritten. This module turns a *deferred* {@link MergeNodeState}
 * into that decision node and wires the existing and incoming variants as its
 * two branches, then leaves the CONDITION (the `decide` body) and the case
 * names for the reviewer to fill in. Nothing auto-resolves: the decision is
 * created with the generic {@link DECISION_TEMPLATE} placeholder, so the
 * existing decision inspector (`inspector/decision-properties.tsx` +
 * `decide.ts`) edits it the moment it exists — no new decision-editing UI.
 *
 * Like `apply.ts` (T7) it is deliberately free of React, of the store and of any
 * IO: it reads the node's proposal and mutates the graph ONLY through the passed
 * {@link StudioGraphActions}. Going through the actions is a hard rule — it is
 * what keeps undo/redo and history coherent (each change is a normal undo step)
 * and what makes the result an ordinary, editable decision node afterwards.
 *
 * ── Topology it creates (for a deferred `matched` / `conflict` node) ──
 *
 *   1. A fresh decision node D (from {@link DECISION_TEMPLATE} via `createNode`),
 *      with the template's default cases and placeholder `decide` left intact.
 *   2. The incoming variant node V' — the published flow's version of the step —
 *      added to the graph under a fresh, collision-free id (the existing variant
 *      keeps its own id, which is already on the graph).
 *   3. D and V' are added together in ONE `addFragment` (one node-add undo step).
 *   4. Two branch wires out of D, via `actions.connect`:
 *        - `connect(D, existingId, "branch", cases[0])`  → the existing variant
 *        - `connect(D, incomingId, "branch", cases[1])`  → the incoming variant
 *
 * What feeds D, where the branches reconverge, the real condition and the case
 * names are all left for the reviewer — the data model does not say how a
 * deferred step should re-join the surrounding flow, so this does not guess.
 */

/** How far above the existing variant the decision node is placed (graph units). */
const DECISION_DY = 160;
/** How far to the right of the existing variant the incoming variant is placed. */
const INCOMING_DX = 260;

/** The outcome of spawning a decision at a deferred divergence. */
export interface DeferredDecisionResult {
    /** The id of the decision node created at the divergence. */
    decisionId: string;
    /** The existing variant (already on the graph) wired to the first branch. */
    existingId: string;
    /** The incoming variant (freshly added) wired to the second branch. */
    incomingId: string;
    /** The two case pins the branches were wired on, in order `[existing, incoming]`. */
    cases: [string, string];
}

/**
 * Spawns an editable decision block for a deferred node and wires the existing
 * and incoming variants as its two branches. Returns the ids it created/wired,
 * or `null` when there is no divergence to join (a `new` node has no existing
 * variant, so there is nothing for a decision to choose between — the caller
 * should still record the defer; this simply spawns nothing).
 *
 * `takenIds` are the ids already in use across the whole graph (e.g.
 * `getAllNodeIds(root)`); they keep the decision node's and the incoming
 * variant's ids collision-free. `version` is forwarded to `createNode` (the
 * decision template ignores it, but it keeps the call identical to the editor's
 * own node creation).
 *
 * Mutates the graph ONLY via `actions`: one `addFragment` (decision + incoming
 * variant) then two `connect` calls (one per branch). Must be called only for a
 * node the reviewer chose to keep unmerged.
 */
export const spawnDeferredDecision = (
    node: MergeNodeState,
    takenIds: ReadonlySet<string>,
    actions: StudioGraphActions,
    version?: string
): DeferredDecisionResult | null => {
    const { proposal } = node;
    const existing = proposal.existing;
    // A `new` node has no existing variant: there is no divergence for a
    // decision to sit on. Nothing to spawn — flag it to the caller with `null`.
    if (!existing) return null;

    const incoming = proposal.incoming.node;

    // Collision-free ids. The decision takes an id first; the incoming variant
    // then avoids the decision's id AND the existing variant's id (a key match
    // can give the incoming node the SAME id as the existing one).
    const taken = new Set<string>(takenIds);
    const decisionId = getUniqueNodeId(DECISION_TEMPLATE.api, taken);
    taken.add(decisionId);
    const incomingId = getUniqueNodeId(incoming.id, taken);

    const decisionNode = createNode(
        DECISION_TEMPLATE,
        decisionId,
        { x: existing.position.x, y: existing.position.y - DECISION_DY },
        version
    );

    // Two branches need two case pins. The template always has them (yes/no),
    // but read them off the created node so the wiring follows the template
    // rather than a hard-coded pair; guard defensively for a future template
    // with fewer than two cases (nothing is spawned in that unreachable case).
    const cases = decisionNode.decision?.cases ?? [];
    if (cases.length < 2) return null;
    const branchCases: [string, string] = [cases[0], cases[1]];

    // The incoming variant, faithful but for a fresh id and a tidy position.
    // Its content (files, saveData, flags, responseFor) is kept as imported so
    // the reviewer edits the real variant; the surrounding wiring is theirs.
    const incomingVariant: StudioNode = {
        ...incoming,
        id: incomingId,
        position: { x: existing.position.x + INCOMING_DX, y: existing.position.y },
    };

    // One fragment: both new nodes, no edges (the branches are wired below via
    // `connect`, so a decision's one-wire-per-pin rule is honoured).
    actions.addFragment({ nodes: [decisionNode, incomingVariant], edges: [] });

    // Wire the two branches out of the decision. Out of a decision node a wire
    // leaves `branchCase`'s pin; the kind is `branch`.
    actions.connect(decisionId, existing.id, "branch", branchCases[0]);
    actions.connect(decisionId, incomingId, "branch", branchCases[1]);

    return { decisionId, existingId: existing.id, incomingId, cases: branchCases };
};

/** The outcome of copying a kept change across sibling variants. */
export interface CopyAcrossResult {
    /** The source node id whose kept change was copied. */
    sourceId: string;
    /** The existing graph node ids the change was written onto. */
    targetIds: string[];
}

/**
 * SHOULD-HAVE — copy a kept change across sibling variants.
 *
 * DOCUMENTED SEMANTICS (the data model leaves "sibling variants" underspecified,
 * so this is the simplest defensible reading the task asks for): a *sibling
 * variant* of `source` is another node IN THE SAME merge session whose proposal
 * shares the source's `matchKey` (the `api|owner|responseFor` identity) AND that
 * lines up with an existing graph node (status `matched` / `conflict`). The
 * source must itself be an ACCEPTED node — the "kept change" is the resolution
 * the reviewer took. This writes the SOURCE's incoming step content — honouring
 * a reviewer `override` on the payload, and only the scopes the source's own
 * diff changed — onto each sibling's EXISTING graph node. It is the reviewer's
 * explicit choice (one click) to resolve a repeated step the same way wherever
 * it recurs.
 *
 * It reuses T7's {@link applyAcceptedNode} unchanged by building a synthetic
 * node per sibling: the sibling's existing target, but the source's incoming
 * value, diff and override. So the scope → action mapping, the override handling
 * and the "only changed scopes" rule are exactly T7's — no duplicated mapping,
 * and `apply.ts` is not modified.
 *
 * Pure of React/IO; mutates the graph ONLY through `actions`; every write is a
 * normal, undoable edit. A source that is not accepted, is not `matched` /
 * `conflict`, or has no siblings writes nothing and returns an empty
 * `targetIds`.
 */
export const copyKeptChangeAcrossVariants = (
    source: MergeNodeState,
    session: MergeSessionState,
    actions: StudioGraphActions
): CopyAcrossResult => {
    const sourceId = source.proposal.incoming.node.id;
    const result: CopyAcrossResult = { sourceId, targetIds: [] };

    // Only an accepted change is a "kept change"; a `new` source has no existing
    // step whose change could be mirrored onto siblings.
    if (source.decision !== "accepted" || source.proposal.status === "new") return result;

    const siblings = session.nodes.filter(
        (candidate) =>
            candidate.proposal.incoming.node.id !== sourceId &&
            candidate.proposal.matchKey === source.proposal.matchKey &&
            candidate.proposal.existing !== null
    );

    for (const sibling of siblings) {
        const existing = sibling.proposal.existing;
        if (!existing) continue; // Defensive: the filter already required one.
        // Sibling's existing target, SOURCE's incoming value / diff / override:
        // applyAcceptedNode then writes the source's kept change onto this node.
        const synthetic: MergeNodeState = {
            proposal: {
                ...sibling.proposal,
                incoming: source.proposal.incoming,
                diff: source.proposal.diff,
            },
            decision: "accepted",
            dirty: true,
            ...(source.override !== undefined ? { override: source.override } : {}),
        };
        applyAcceptedNode(synthetic, actions);
        result.targetIds.push(existing.id);
    }

    return result;
};
