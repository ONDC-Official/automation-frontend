import type { MergeNodeState } from "@pages/protocol-studio/ui/editor/flows/merge/session";
import type { DeltaScope, StepDelta } from "@pages/protocol-studio/ui/editor/flows/merge/types";
import type {
    StudioEdge,
    StudioGraphActions,
    StudioNode,
} from "@pages/protocol-studio/ui/editor/types";

/**
 * T7 — write an accepted merge decision into the graph.
 *
 * The diff panel's accept/reject/defer only RECORD the reviewer's decision in
 * the merge session (T4/T6). This module is the one place that turns an
 * *accepted* node into an actual graph change, and it does so ONLY through the
 * editor's own {@link StudioGraphActions} — never by touching the graph state
 * directly. Going through the actions is a hard rule: it is what keeps undo and
 * history coherent (every change becomes an undo step like any other edit) and
 * what makes the result a normal, editable graph node afterwards.
 *
 * It is deliberately free of React, of the store, and of any IO: it reads the
 * node's proposal and calls the passed `actions`. Nothing is applied unless the
 * human accepted it — this function is only ever called for a node the reviewer
 * accepted; it decides nothing on its own.
 *
 * `reject`/`defer` are intentionally NOT handled here: they make no graph
 * change (reject discards the incoming value, defer keeps the divergence for a
 * later decision block — T8). The caller simply does not call this for them.
 *
 * ── How a {@link StepDelta}'s `scope` maps to a {@link StudioGraphActions} call
 * (for a `matched` / `conflict` node that was accepted) ──
 *
 *   | delta scope | graph action                                              |
 *   |-------------|-----------------------------------------------------------|
 *   | `payload`   | `updateNodeFile(id, "defaultPayload", <incoming value>)`  |
 *   | `inputs`    | `updateNodeFile(id, "inputs", <incoming value>)`          |
 *   | `generate`  | `updateNodeFile(id, "generate", <incoming value>)`        |
 *   | `validate`  | `updateNodeFile(id, "validate", <incoming value>)`        |
 *   | `saveData`  | `updateNodeSaveData(id, <incoming saveData>)`             |
 *
 * Only the scopes the delta actually changed (classification other than
 * `no-change`) are written — a `matched` node whose delta is empty (an identical
 * re-insert) writes nothing. A reviewer `override` (a payload the reviewer
 * edited, stored on the session as `MergeNodeState.override`) replaces the
 * incoming `defaultPayload` value, and is written even when the diff did not
 * flag the payload — the edit is itself the change to apply.
 */

/** Optional context for a `new` node: which incoming edges may come with it. */
export interface ApplyContext {
    /**
     * The incoming (normalised) flow's edges. Only consulted for a `new` node.
     * An edge is carried onto the graph alongside the new node only when BOTH of
     * its endpoints are already present (see {@link presentNodeIds}) — so a wire
     * never dangles. Edges are not part of the merge session, so the editor
     * currently has none to pass here; this keeps the module complete and lets
     * the overlay's edges be carried once they are plumbed through.
     */
    incomingEdges?: readonly StudioEdge[];
    /**
     * The ids already on the target graph. The node being added counts as
     * present too, so an edge between it and an existing node is carried.
     */
    presentNodeIds?: ReadonlySet<string>;
}

/** A fixed, deterministic order in which scopes are written (stable for tests). */
const SCOPE_ORDER: readonly DeltaScope[] = [
    "payload",
    "inputs",
    "saveData",
    "generate",
    "validate",
];

/**
 * The scopes a matched/conflict delta actually changed — anything but a purely
 * cosmetic (`no-change`) difference. An empty or null diff yields an empty set.
 */
const changedScopes = (deltas: readonly StepDelta[]): Set<DeltaScope> => {
    const scopes = new Set<DeltaScope>();
    for (const delta of deltas) {
        if (delta.classification !== "no-change") scopes.add(delta.scope);
    }
    return scopes;
};

/**
 * Writes one scope's incoming value onto the existing node via `actions`.
 * `payload` honours a reviewer `override` in place of the incoming value.
 */
const applyScope = (
    scope: DeltaScope,
    existingId: string,
    incoming: StudioNode,
    override: string | undefined,
    actions: StudioGraphActions
): void => {
    switch (scope) {
        case "payload":
            actions.updateNodeFile(
                existingId,
                "defaultPayload",
                override ?? incoming.files.defaultPayload
            );
            return;
        case "inputs":
            actions.updateNodeFile(existingId, "inputs", incoming.files.inputs);
            return;
        case "generate":
            actions.updateNodeFile(existingId, "generate", incoming.files.generate);
            return;
        case "validate":
            actions.updateNodeFile(existingId, "validate", incoming.files.validate);
            return;
        case "saveData":
            actions.updateNodeSaveData(existingId, incoming.saveData ?? {});
            return;
        default:
            return assertScopeNever(scope);
    }
};

/**
 * Compile-time exhaustiveness guard for {@link DeltaScope}: referenced (not a
 * bare unused `const`) so `noUnusedLocals` is satisfied and adding a scope
 * without handling it stops type-checking. Unreachable for a valid scope.
 */
const assertScopeNever = (value: never): never => {
    throw new Error(`Unhandled scope: ${JSON.stringify(value)}`);
};

/**
 * Applies one accepted {@link MergeNodeState} to the graph through `actions`.
 * MUST be called only for a node the reviewer accepted.
 *
 * - `new`  → the incoming node is ADDED (`addFragment`), becoming a normal,
 *   editable graph node. With an {@link ApplyContext}, incoming edges whose both
 *   endpoints are already present are added with it, in the same fragment (so
 *   the add is one undo step).
 * - `matched` / `conflict` → the EXISTING node is updated to take the incoming
 *   step's content, scope by scope, per the table in this module's doc comment;
 *   a reviewer `override` replaces the incoming payload.
 *
 * Mutates the graph ONLY via `actions`; never touches graph state directly.
 */
export const applyAcceptedNode = (
    node: MergeNodeState,
    actions: StudioGraphActions,
    context: ApplyContext = {}
): void => {
    const { proposal, override } = node;
    const incoming = proposal.incoming.node;

    switch (proposal.status) {
        case "new": {
            // A brand-new node: add it (and any incoming edge both of whose
            // endpoints are already present) as a single fragment.
            const present = new Set<string>(context.presentNodeIds ?? []);
            present.add(incoming.id);
            const edges = (context.incomingEdges ?? []).filter(
                (edge) => present.has(edge.from) && present.has(edge.to)
            );
            actions.addFragment({ nodes: [incoming], edges });
            return;
        }
        case "matched":
        case "conflict": {
            // An existing node the reviewer accepted the incoming content for.
            const existing = proposal.existing;
            if (!existing) return; // Defensive: matched/conflict always has one.
            const scopes = changedScopes(proposal.diff?.deltas ?? []);
            // An override is a reviewer-edited payload: apply it even if the diff
            // did not flag the payload scope, since the edit is itself a change.
            if (override !== undefined) scopes.add("payload");
            for (const scope of SCOPE_ORDER) {
                if (scopes.has(scope)) {
                    applyScope(scope, existing.id, incoming, override, actions);
                }
            }
            return;
        }
        default:
            return assertStatusNever(proposal.status);
    }
};

/** Exhaustiveness guard for {@link MergeNodeState}'s status; referenced above. */
const assertStatusNever = (value: never): never => {
    throw new Error(`Unhandled match status: ${JSON.stringify(value)}`);
};
