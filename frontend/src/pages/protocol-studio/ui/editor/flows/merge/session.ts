import type {
    FlowMatchProposal,
    NodeMatchProposal,
} from "@pages/protocol-studio/ui/editor/flows/merge/matcher";

/**
 * T4 — Merge-session model + dirty tracking.
 *
 * A PURE, plain-data model of an in-progress merge over the current graph. It
 * records what a human reviewer decided about each incoming node of a
 * {@link FlowMatchProposal} and which of those decisions have produced a change
 * that must be written to the graph (its `dirty` flag).
 *
 * It is deliberately inert: it RESOLVES NOTHING on its own. There is no
 * auto-accept, no conflict auto-resolution, and no transition ever touches a
 * node the action did not name. It also does NOT apply anything to the graph —
 * that is T7; this model only records the reviewer's intent so T7 can act on it.
 *
 * No React, no store, no IO lives here — the reducer is a pure function so the
 * state round-trips through it and survives the diff panel being minimised. The
 * thin React wrapper is {@link useMergeSession} (hooks/use-merge-session.ts).
 */

/**
 * The reviewer's decision for one incoming node.
 * - `pending`  — not yet decided; the default for every node.
 * - `accepted` — take the incoming change; it becomes {@link MergeNodeState.dirty}.
 * - `rejected` — discard the incoming change; nothing is written, any override cleared.
 * - `deferred` — keep the divergence unmerged; it will become a decision block
 *   later. It is RECORDED, not resolved — nothing is written to the graph now.
 */
export type NodeDecision = "pending" | "accepted" | "rejected" | "deferred";

/** The per-node state the session tracks for one {@link NodeMatchProposal}. */
export interface MergeNodeState {
    /** The matcher's proposal for this node — carried through unchanged. */
    proposal: NodeMatchProposal;
    /** What the reviewer decided about this node. Starts `pending`. */
    decision: NodeDecision;
    /**
     * A reviewer-edited value that replaces the proposed one. Present only when
     * the reviewer edited the value (which also implies acceptance). Absent
     * otherwise.
     */
    override?: string;
    /**
     * This node has an accepted change that must be written to the graph and
     * reviewed at final compile. Set only by `accept`/`override`; cleared by
     * `reject`/`defer`/`reset`.
     */
    dirty: boolean;
}

/** The whole in-progress merge: the proposal's identity plus per-node state. */
export interface MergeSessionState {
    /** The inserted flow's key (`<usecase>::<flowId>`), from the proposal. */
    sourceFlowKey: string;
    /** The inserted flow's display title, from the proposal. */
    title: string;
    /** One {@link MergeNodeState} per incoming node, in the proposal's order. */
    nodes: MergeNodeState[];
}

/**
 * The reducer's actions. A discriminated union on `type`. Every action but
 * `setProposal` names a single node by its incoming node id
 * (`proposal.incoming.node.id`) and affects only that node.
 */
export type MergeAction =
    /** Take the incoming change → `accepted`, `dirty`. */
    | { type: "accept"; nodeId: string }
    /** Discard the incoming change → `rejected`, not dirty, override cleared. */
    | { type: "reject"; nodeId: string }
    /** Keep the divergence for a later decision block → `deferred`, not dirty. */
    | { type: "defer"; nodeId: string }
    /** Edit the value → stores `override` AND implies accept (`accepted`, `dirty`). */
    | { type: "override"; nodeId: string; value: string }
    /** Remove the override, keeping the current decision. */
    | { type: "clearOverride"; nodeId: string }
    /** Back to the initial state for the node → `pending`, not dirty, no override. */
    | { type: "reset"; nodeId: string }
    /** Restart the session from a fresh proposal (e.g. a re-run overlay). */
    | { type: "setProposal"; proposal: FlowMatchProposal };

/** The id a node is addressed by in every per-node action. */
const nodeIdOf = (node: MergeNodeState): string => node.proposal.incoming.node.id;

/**
 * Builds a fresh session from a proposal: every node starts `pending`, not
 * dirty, with no override. Pure — it reads the proposal and mutates nothing.
 */
export const createSession = (proposal: FlowMatchProposal): MergeSessionState => ({
    sourceFlowKey: proposal.sourceFlowKey,
    title: proposal.title,
    nodes: proposal.nodes.map((nodeProposal) => ({
        proposal: nodeProposal,
        decision: "pending",
        dirty: false,
    })),
});

/**
 * Applies `update` to the node whose id is `nodeId` and leaves every other node
 * exactly as it was. The guarantee that an action touches only the node it
 * names lives here. A `nodeId` that matches nothing is a no-op.
 */
const updateNode = (
    state: MergeSessionState,
    nodeId: string,
    update: (node: MergeNodeState) => MergeNodeState
): MergeSessionState => ({
    ...state,
    nodes: state.nodes.map((node) => (nodeIdOf(node) === nodeId ? update(node) : node)),
});

/**
 * Compile-time exhaustiveness guard: if a new {@link MergeAction} type is added
 * and left unhandled above, this call stops type-checking (its argument is no
 * longer `never`). Unreachable for a valid, typed dispatch.
 */
const assertNever = (action: never): never => {
    throw new Error(`Unhandled merge action: ${JSON.stringify(action)}`);
};

/**
 * The pure merge reducer. Given the current state and an action, returns the
 * next state; it never mutates its input. It resolves nothing by itself: a
 * `conflict` is never auto-resolved, and no node changes unless an action names
 * it (or `setProposal` restarts the whole session).
 */
export const mergeReducer = (state: MergeSessionState, action: MergeAction): MergeSessionState => {
    switch (action.type) {
        case "accept":
            // Take the incoming change: it must now be written to the graph.
            return updateNode(state, action.nodeId, (node) => ({
                ...node,
                decision: "accepted",
                dirty: true,
            }));

        case "reject":
            // Discard the change: nothing to write, and any edit is thrown away.
            return updateNode(state, action.nodeId, (node) => {
                const { override: _dropped, ...rest } = node;
                return { ...rest, decision: "rejected", dirty: false };
            });

        case "defer":
            // Keep the divergence for a later decision block: recorded, nothing
            // written. The override (if any) stays — it is part of what gets
            // carried into that decision block.
            return updateNode(state, action.nodeId, (node) => ({
                ...node,
                decision: "deferred",
                dirty: false,
            }));

        case "override":
            // The reviewer edited the value, which means they are taking it:
            // store the value and imply acceptance.
            return updateNode(state, action.nodeId, (node) => ({
                ...node,
                override: action.value,
                decision: "accepted",
                dirty: true,
            }));

        case "clearOverride":
            // Drop the edited value but leave the decision (and dirtiness) as-is.
            return updateNode(state, action.nodeId, (node) => {
                const { override: _dropped, ...rest } = node;
                return { ...rest };
            });

        case "reset":
            // Back to the untouched state for this node.
            return updateNode(state, action.nodeId, (node) => ({
                proposal: node.proposal,
                decision: "pending",
                dirty: false,
            }));

        case "setProposal":
            // Restart from a fresh proposal (e.g. the overlay was re-run). Every
            // prior decision is intentionally dropped — a new proposal is a new
            // thing to review.
            return createSession(action.proposal);

        default:
            // Exhaustiveness: an unhandled action type is a compile error.
            return assertNever(action);
    }
};

// ─────────────────────────────── selectors ──────────────────────────────────

/**
 * The nodes with an accepted change that must be written to the graph and
 * reviewed at final compile (their `dirty` flag). Pure; preserves order.
 */
export const dirtyNodes = (state: MergeSessionState): MergeNodeState[] =>
    state.nodes.filter((node) => node.dirty);

/**
 * The nodes that still need the reviewer's attention: a `conflict` or `new`
 * proposal still left `pending`. A `matched` node needs no decision to be
 * consistent, and a node the reviewer already acted on (accepted / rejected /
 * deferred) is no longer unresolved. Pure; preserves order.
 */
export const unresolved = (state: MergeSessionState): MergeNodeState[] =>
    state.nodes.filter(
        (node) =>
            node.decision === "pending" &&
            (node.proposal.status === "conflict" || node.proposal.status === "new")
    );

/**
 * True when no node is still `pending` — every node has been decided (accepted,
 * rejected or deferred). The reviewer has been through the whole proposal. Pure.
 */
export const isSettled = (state: MergeSessionState): boolean =>
    state.nodes.every((node) => node.decision !== "pending");
