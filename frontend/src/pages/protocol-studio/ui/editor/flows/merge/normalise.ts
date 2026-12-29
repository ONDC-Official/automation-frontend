import type { XYPosition } from "@xyflow/react";

import { toGraphFragment } from "@pages/protocol-studio/ui/editor/flows/published-flow";
import type { PublishedFlow, StudioEdge, StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * A stable key that identifies the *role* a node plays, so the same call can be
 * lined up across published flows before they are overlaid. Two nodes with the
 * same key are the same message from the same actor, answering the same request.
 *
 * It is built from three real `StudioNode` fields:
 * - `api` — the API being called (e.g. `search`, `on_search`).
 * - `owner` — `"BAP"` or `"BPP"`: who sends it.
 * - `responseFor` — the id of the request this node answers (`null` for a
 *   request / unsolicited node), as `toGraphFragment` resolves it.
 */
export type NodeMatchKey = string;

const MATCH_KEY_SEP = "::";

/** Derives the match key for a node from its api, owner and the request it answers. */
export const getNodeMatchKey = ({
    api,
    owner,
    responseFor,
}: Pick<StudioNode, "api" | "owner" | "responseFor">): NodeMatchKey =>
    [owner, api, responseFor ?? ""].join(MATCH_KEY_SEP);

/**
 * One node of a normalised flow: the `StudioNode` exactly as import
 * (`toGraphFragment`) produces it, tagged with the key it is matched by and the
 * published flow it came from.
 */
export interface NormalisedNode {
    /** The node as `toGraphFragment` built it — unchanged. */
    node: StudioNode;
    /** The key this node is lined up by when flows are overlaid. */
    matchKey: NodeMatchKey;
    /** Provenance: the `key` (`<usecase>::<flowId>`) of the flow this node came from. */
    sourceFlowKey: string;
}

/**
 * A published v1 flow turned into graph fragments ready to overlay: the very
 * same nodes and edges today's import (`toGraphFragment`) produces, with each
 * node carrying its match key and the flow it originated in. Pure data — it
 * decides nothing; a human reviews the overlay.
 */
export interface NormalisedFlow {
    /** The source flow's `key` (`<usecase>::<flowId>`). */
    sourceFlowKey: string;
    /** The source flow's display title (carried through from the flow). */
    title: string;
    /** The flow's nodes, each tagged with its match key and provenance. */
    nodes: NormalisedNode[];
    /** The flow's edges, exactly as `toGraphFragment` produced them. */
    edges: StudioEdge[];
}

/**
 * Every normalised flow is laid out from the same origin: overlay positions are
 * decided later, so a fixed origin keeps normalisation deterministic and makes
 * two flows' nodes directly comparable.
 */
const NORMALISE_ORIGIN: XYPosition = { x: 0, y: 0 };

/**
 * Normalises a published v1 flow into overlay-ready graph fragments.
 *
 * The nodes and edges are produced by the existing `toGraphFragment` (reused
 * as-is, not re-implemented), so a normalised flow's nodes are byte-for-byte
 * what importing the flow onto the graph produces today. On top of that, each
 * node gets a match key (`getNodeMatchKey`) and the source flow's id recorded.
 *
 * Each flow is normalised on its own — ids are made unique only within the
 * flow (an empty `taken` set) — so the result is self-contained and stable.
 */
export const normaliseFlow = (flow: PublishedFlow): NormalisedFlow => {
    const { nodes, edges } = toGraphFragment(flow, NORMALISE_ORIGIN, new Set<string>());

    return {
        sourceFlowKey: flow.key,
        title: flow.title,
        nodes: nodes.map((node) => ({
            node,
            matchKey: getNodeMatchKey(node),
            sourceFlowKey: flow.key,
        })),
        edges,
    };
};
