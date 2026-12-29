import { flattenGraph } from "@pages/protocol-studio/ui/editor/graph/flatten";
import { countProblems, lintProtocol } from "@pages/protocol-studio/ui/editor/graph/lint";
import {
    dirtyNodes,
    isSettled,
    unresolved,
    type MergeNodeState,
    type MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import type { ProtocolProblem, StudioGraph } from "@pages/protocol-studio/ui/editor/types";

/**
 * T10 — final compile / dirty-flag review.
 *
 * A PURE function that, given a {@link MergeSessionState} and the current graph,
 * produces a review summary BEFORE the consolidated graph is treated as final.
 * It gathers every dirty node, every unresolved divergence and the result of the
 * EXISTING graph validation, and says whether finalising is blocked.
 *
 * It resolves nothing and applies nothing: like the rest of the merge engine it
 * only REPORTS, so a human can review and sign off. Nothing is auto-finalised —
 * a block is only ever lifted by an explicit reviewer override
 * ({@link canFinalize}). No React, no store, no IO lives here.
 *
 * The session selectors ({@link dirtyNodes}, {@link unresolved}, {@link isSettled})
 * and the graph validation (`lintProtocol` + `flattenGraph` + `countProblems`)
 * are REUSED, not reimplemented.
 */

/** Error / warning counts of the graph validation, from {@link countProblems}. */
export interface MergeValidationCounts {
    errors: number;
    warnings: number;
}

/** The review summary a reviewer signs off before the merge is treated as final. */
export interface MergeCompileSummary {
    /**
     * The dirty nodes (from {@link dirtyNodes}): accepted changes that will be
     * written to / reviewed on the graph. Order preserved.
     */
    dirty: MergeNodeState[];
    /**
     * The unresolved divergences (from {@link unresolved}): `conflict` / `new`
     * proposals the reviewer has left `pending`. A non-empty list blocks
     * finalise. Order preserved.
     */
    unresolved: MergeNodeState[];
    /**
     * Nodes the reviewer kept unmerged (decision `deferred`) — informational. A
     * decision block was (or will be) spawned for each; its condition is the
     * reviewer's, so these never block finalise. Order preserved.
     */
    deferred: MergeNodeState[];
    /** The raw result of the existing graph validation (`lintProtocol`). */
    lint: ProtocolProblem[];
    /** Error / warning counts of {@link lint}, from `countProblems`. */
    validation: MergeValidationCounts;
    /**
     * True when every node has been decided (from {@link isSettled}): the
     * reviewer has been through the whole proposal.
     */
    settled: boolean;
    /**
     * True when finalise should be BLOCKED: there is at least one unresolved
     * divergence, or the graph validation reports an error. The reviewer may
     * still finalise over a block, but only explicitly — see {@link canFinalize}.
     */
    blocked: boolean;
}

/** The reviewer's explicit intent at finalise time. */
export interface FinalizeOptions {
    /**
     * When true, the reviewer has explicitly chosen to finalise despite a block.
     * The override is the human's and must be explicit; it defaults to false.
     */
    override?: boolean;
}

/**
 * Compiles a merge session into a {@link MergeCompileSummary} against `graph`
 * (the current, consolidated graph). Pure — reads both inputs and mutates
 * nothing. The graph is validated by the EXISTING `lintProtocol` over a
 * `flattenGraph(graph)`, exactly as the console's Problems tab does.
 */
export const compileMergeSession = (
    session: MergeSessionState,
    graph: StudioGraph
): MergeCompileSummary => {
    const lint = lintProtocol(graph, flattenGraph(graph));
    const validation = countProblems(lint);
    const unresolvedNodes = unresolved(session);

    return {
        dirty: dirtyNodes(session),
        unresolved: unresolvedNodes,
        deferred: session.nodes.filter((node) => node.decision === "deferred"),
        lint,
        validation,
        settled: isSettled(session),
        blocked: unresolvedNodes.length > 0 || validation.errors > 0,
    };
};

/**
 * Whether the reviewer may finalise the merge. A summary that is not blocked can
 * always be finalised. A blocked summary can be finalised ONLY with an explicit
 * `override` — the decision to ship over unresolved conflicts or validation
 * errors is the human's, and is never implied.
 */
export const canFinalize = (summary: MergeCompileSummary, options: FinalizeOptions = {}): boolean =>
    !summary.blocked || options.override === true;
