import {
    getNodeMatchKey,
    type NodeMatchKey,
    type NormalisedFlow,
    type NormalisedNode,
} from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import { diffSteps } from "@pages/protocol-studio/ui/editor/flows/merge/semantic-diff";
import {
    hasConflict,
    stepFromNode,
    type StepDiff,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * T3 — Matcher and confidence score.
 *
 * Aligns an inserted (normalised) flow's nodes against the nodes already on the
 * graph and, for each incoming node, proposes:
 * - the existing node it lines up with (if any),
 * - a status (`matched` / `new` / `conflict`),
 * - a confidence in 0–1, and
 * - the semantic delta (`StepDiff`) for a matched pair.
 *
 * It is a PURE function: no React, no store, no mutation of its inputs. It only
 * PROPOSES — the confidence is advisory and the matcher applies nothing. A human
 * reviews the proposal and decides; there is deliberately no "autoMerge".
 */

/** How an incoming node relates to the current graph, per the proposal. */
export type MatchStatus =
    /** Lined up with an existing node; the delta carries no intent-conflict. */
    | "matched"
    /** Lined up with an existing node, but the delta has an intent-conflict. */
    | "conflict"
    /** No acceptable existing node to line up with — it would be added. */
    | "new";

/** How a match was found. `null` for a `new` node (no match). */
export type MatchStrategy =
    /** Exact match on {@link getNodeMatchKey} — same actor, api and answered request. */
    | "key"
    /** Fallback: the most semantically similar existing node (via {@link diffSteps}). */
    | "semantic";

/** One incoming node's proposed alignment against the current graph. */
export interface NodeMatchProposal {
    /** The incoming (normalised) node this proposal is about. */
    incoming: NormalisedNode;
    /** The incoming node's match key, for convenience (same as `incoming.matchKey`). */
    matchKey: NodeMatchKey;
    /** The existing graph node it lines up with, or `null` when it is `new`. */
    existing: StudioNode | null;
    /** How the match was found; `null` when `new`. */
    strategy: MatchStrategy | null;
    status: MatchStatus;
    /**
     * Advisory confidence in the match, 0–1. Derived from the match quality
     * (exact key vs. semantic fallback) and the delta size: an identical or
     * additive-only match scores high; a conflict or a weak semantic match
     * scores lower; a `new` node (no match) is 0.
     */
    confidence: number;
    /** The semantic delta for a matched pair; `null` when `new`. */
    diff: StepDiff | null;
}

/** The whole proposal: one {@link NodeMatchProposal} per incoming node, in order. */
export interface FlowMatchProposal {
    /** The inserted flow's key (`<usecase>::<flowId>`), carried through. */
    sourceFlowKey: string;
    /** The inserted flow's display title, carried through (empty when nodes were passed raw). */
    title: string;
    /** One proposal per incoming node, in the incoming order. */
    nodes: NodeMatchProposal[];
}

// ─────────────────────────────── tuning knobs ───────────────────────────────

/** A key match starts from full confidence; the delta only ever lowers it. */
const KEY_MATCH_BASE = 1;
/** A semantic (fallback) match starts lower: the identifying key did NOT line up. */
const SEMANTIC_MATCH_BASE = 0.6;
/** Each intent-conflict in the delta is a real disagreement — it costs the most. */
const CONFLICT_PENALTY = 0.25;
/** Each additive-safe delta is a smaller divergence. */
const ADDITIVE_PENALTY = 0.05;
/** A matched node keeps at least this much confidence, however large the delta. */
const MIN_MATCH_CONFIDENCE = 0.05;
/**
 * The least similarity a semantic-fallback candidate must reach to be accepted
 * as a match rather than treated as `new`. Below it, the incoming node is too
 * different from anything on the graph to be "the same node, renamed".
 */
const SEMANTIC_MATCH_THRESHOLD = 0.5;

// ──────────────────────────────── scoring ───────────────────────────────────

const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value));

/**
 * Confidence in a matched pair, from how it was matched and how large the delta
 * is. Identical key match → 1; each conflict/addition lowers it; a semantic
 * match starts lower because the identifying key did not line up. `no-change`
 * deltas (cosmetic only) never lower it.
 */
const matchConfidence = (strategy: MatchStrategy, diff: StepDiff): number => {
    const base = strategy === "key" ? KEY_MATCH_BASE : SEMANTIC_MATCH_BASE;
    const penalty =
        diff.summary.intentConflict * CONFLICT_PENALTY +
        diff.summary.additiveSafe * ADDITIVE_PENALTY;
    return clamp(base - penalty, MIN_MATCH_CONFIDENCE, 1);
};

/**
 * A 0–1 similarity used to choose, and then accept or reject, a semantic
 * candidate. 1 means identical (or only cosmetic differences); conflicts weigh
 * more than additions. Independent of {@link matchConfidence} so the accept/
 * reject decision does not depend on how confidence happens to be tuned.
 */
const similarity = (diff: StepDiff): number => {
    const penalty = diff.summary.intentConflict * 0.34 + diff.summary.additiveSafe * 0.1;
    return clamp(1 - penalty, 0, 1);
};

// ──────────────────────────────── matching ──────────────────────────────────

interface ExistingState {
    node: StudioNode;
    key: NodeMatchKey;
    claimed: boolean;
}

interface Resolved {
    existing: StudioNode | null;
    strategy: MatchStrategy | null;
    diff: StepDiff | null;
}

const NO_MATCH: Resolved = { existing: null, strategy: null, diff: null };

/** Reads the incoming nodes, whether given a whole flow or a bare node list. */
const incomingNodes = (incoming: NormalisedFlow | NormalisedNode[]): NormalisedNode[] =>
    Array.isArray(incoming) ? incoming : incoming.nodes;

/**
 * Aligns an inserted flow's nodes against the current graph's nodes and returns
 * a per-node proposal. Pure — nothing is mutated or applied.
 *
 * Strategy, in two passes so exact matches always win:
 * 1. **By key** ({@link getNodeMatchKey}): each incoming node claims the first
 *    still-unclaimed existing node with the same key.
 * 2. **Semantic fallback**: each still-unmatched incoming node is compared (via
 *    {@link diffSteps}) against every still-unclaimed existing node; the most
 *    similar is claimed if it clears {@link SEMANTIC_MATCH_THRESHOLD}. This is
 *    how a renamed node (new key, same meaning) still lines up.
 *
 * A matched pair's status is `conflict` when its delta has an intent-conflict
 * ({@link hasConflict}), else `matched`. An incoming node with no acceptable
 * match is `new`.
 */
export const proposeMatches = (
    incoming: NormalisedFlow | NormalisedNode[],
    existing: StudioNode[]
): FlowMatchProposal => {
    const nodes = incomingNodes(incoming);
    const sourceFlowKey = Array.isArray(incoming)
        ? (nodes[0]?.sourceFlowKey ?? "")
        : incoming.sourceFlowKey;
    const title = Array.isArray(incoming) ? "" : incoming.title;

    const existingState: ExistingState[] = existing.map((node) => ({
        node,
        key: getNodeMatchKey(node),
        claimed: false,
    }));

    const resolved = new Array<Resolved>(nodes.length).fill(NO_MATCH);

    // Pass 1 — exact key match.
    nodes.forEach((incomingNode, index) => {
        const candidate = existingState.find(
            (state) => !state.claimed && state.key === incomingNode.matchKey
        );
        if (!candidate) return;
        candidate.claimed = true;
        resolved[index] = {
            existing: candidate.node,
            strategy: "key",
            // Existing graph is the "before", the inserted node the "after", so an
            // addition in the incoming node reads as additive — not a removal.
            diff: diffSteps(stepFromNode(candidate.node), stepFromNode(incomingNode.node)),
        };
    });

    // Pass 2 — semantic fallback for whatever pass 1 left unmatched.
    nodes.forEach((incomingNode, index) => {
        if (resolved[index].existing) return;

        const incomingStep = stepFromNode(incomingNode.node);
        let best: { state: ExistingState; diff: StepDiff; similarity: number } | null = null;

        for (const state of existingState) {
            if (state.claimed) continue;
            // Existing is "before", incoming "after" (same convention as pass 1).
            const diff = diffSteps(stepFromNode(state.node), incomingStep);
            const score = similarity(diff);
            if (!best || score > best.similarity) best = { state, diff, similarity: score };
        }

        if (!best || best.similarity < SEMANTIC_MATCH_THRESHOLD) return;
        best.state.claimed = true;
        resolved[index] = { existing: best.state.node, strategy: "semantic", diff: best.diff };
    });

    return {
        sourceFlowKey,
        title,
        nodes: nodes.map((incomingNode, index) => {
            const { existing: match, strategy, diff } = resolved[index];
            if (!match || !strategy || !diff) {
                return {
                    incoming: incomingNode,
                    matchKey: incomingNode.matchKey,
                    existing: null,
                    strategy: null,
                    status: "new",
                    confidence: 0,
                    diff: null,
                };
            }
            return {
                incoming: incomingNode,
                matchKey: incomingNode.matchKey,
                existing: match,
                strategy,
                status: hasConflict(diff) ? "conflict" : "matched",
                confidence: matchConfidence(strategy, diff),
                diff,
            };
        }),
    };
};
