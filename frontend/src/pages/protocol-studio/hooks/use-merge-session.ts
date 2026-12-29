import { useCallback, useReducer } from "react";

import type { FlowMatchProposal } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import {
    createSession,
    dirtyNodes as selectDirtyNodes,
    isSettled as selectIsSettled,
    mergeReducer,
    type MergeNodeState,
    type MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";

/**
 * The thin React wrapper around the pure merge-session model
 * ({@link mergeReducer} and friends in `flows/merge/session.ts`).
 *
 * It wires the model to React with `useReducer` and nothing more: every method
 * is a thin dispatch of the matching {@link import("...session").MergeAction}
 * or a call of a pure selector. NO business logic lives here — the model
 * decides everything, so the merge rules stay in one pure, testable place.
 *
 * Because the state lives in the reducer (not in a child component's local
 * state), it survives the diff panel being minimised: the panel can unmount its
 * view and remount it without losing the session, as long as this hook stays
 * mounted on the owner that renders the panel.
 */
export interface UseMergeSession {
    /** The current session state. */
    session: MergeSessionState;
    /** Take the incoming change for a node → accepted + dirty. */
    accept: (nodeId: string) => void;
    /** Discard the incoming change for a node → rejected, clean, override cleared. */
    reject: (nodeId: string) => void;
    /** Keep a node's divergence for a later decision block → deferred, clean. */
    defer: (nodeId: string) => void;
    /** Store a reviewer-edited value for a node → override + accepted + dirty. */
    override: (nodeId: string, value: string) => void;
    /** Remove a node's override, keeping its decision. */
    clearOverride: (nodeId: string) => void;
    /** Reset a node back to pending, clean, no override. */
    reset: (nodeId: string) => void;
    /** Restart the whole session from a fresh proposal (e.g. a re-run overlay). */
    setProposal: (proposal: FlowMatchProposal) => void;
    /** The nodes with an accepted change still to be written to the graph. */
    dirtyNodes: () => MergeNodeState[];
    /** True when every node has been decided (none still pending). */
    isSettled: () => boolean;
}

/**
 * An empty session, used when the hook is mounted before any proposal exists.
 */
const EMPTY_PROPOSAL: FlowMatchProposal = { sourceFlowKey: "", title: "", nodes: [] };

export const useMergeSession = (initialProposal?: FlowMatchProposal): UseMergeSession => {
    const [session, dispatch] = useReducer(
        mergeReducer,
        initialProposal ?? EMPTY_PROPOSAL,
        createSession
    );

    const accept = useCallback((nodeId: string) => dispatch({ type: "accept", nodeId }), []);
    const reject = useCallback((nodeId: string) => dispatch({ type: "reject", nodeId }), []);
    const defer = useCallback((nodeId: string) => dispatch({ type: "defer", nodeId }), []);
    const override = useCallback(
        (nodeId: string, value: string) => dispatch({ type: "override", nodeId, value }),
        []
    );
    const clearOverride = useCallback(
        (nodeId: string) => dispatch({ type: "clearOverride", nodeId }),
        []
    );
    const reset = useCallback((nodeId: string) => dispatch({ type: "reset", nodeId }), []);
    const setProposal = useCallback(
        (proposal: FlowMatchProposal) => dispatch({ type: "setProposal", proposal }),
        []
    );

    const dirtyNodes = useCallback(() => selectDirtyNodes(session), [session]);
    const isSettled = useCallback(() => selectIsSettled(session), [session]);

    return {
        session,
        accept,
        reject,
        defer,
        override,
        clearOverride,
        reset,
        setProposal,
        dirtyNodes,
        isSettled,
    };
};

export default useMergeSession;
