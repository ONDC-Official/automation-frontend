import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * A stable key that identifies the *role* a node plays, so the same call can be
 * lined up across published flows. Two nodes with the same key are the same
 * message from the same actor, answering the same request — the eligibility the
 * native pairwise merge gesture requires (`getMergePair`).
 *
 * It is built from three real `StudioNode` fields:
 * - `api` — the API being called (e.g. `search`, `on_search`).
 * - `owner` — `"BAP"` or `"BPP"`: who sends it.
 * - `responseFor` — the id of the request this node answers (`null` for a
 *   request / unsolicited node).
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
