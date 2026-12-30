import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

import { canMergePair, getMergePair } from "@pages/protocol-studio/ui/editor/flows/merge/pairwise";

/**
 * A bare graph node carrying only what the eligibility predicate reads
 * (`getNodeMatchKey`: owner, api, responseFor) plus the id it is selected by.
 * The rest of `StudioNode` is irrelevant here, so it is cast in.
 */
const node = (id: string, fields: Partial<StudioNode> = {}): StudioNode =>
    ({
        id,
        api: "search",
        owner: "BAP",
        kind: "request",
        responseFor: null,
        ...fields,
    }) as StudioNode;

describe("getMergePair (R4 native pairwise merge eligibility)", () => {
    it("returns the ordered pair when exactly two nodes share a match key", () => {
        // Two duplicate on_search callbacks: same owner + api + responseFor.
        const nodes = [
            node("search"),
            node("on_search", { api: "on_search", owner: "BPP", responseFor: "search" }),
            node("on_search_2", { api: "on_search", owner: "BPP", responseFor: "search" }),
        ];

        expect(getMergePair(nodes, ["on_search", "on_search_2"])).toEqual({
            aId: "on_search",
            bId: "on_search_2",
        });
        // Selection order is preserved (a → b).
        expect(getMergePair(nodes, ["on_search_2", "on_search"])).toEqual({
            aId: "on_search_2",
            bId: "on_search",
        });
        expect(canMergePair(nodes, ["on_search", "on_search_2"])).toBe(true);
    });

    it("is NOT eligible when the two nodes have different match keys", () => {
        const nodes = [
            node("search", { api: "search", owner: "BAP" }),
            node("on_search", { api: "on_search", owner: "BPP", responseFor: "search" }),
        ];

        expect(getMergePair(nodes, ["search", "on_search"])).toBeNull();
        expect(canMergePair(nodes, ["search", "on_search"])).toBe(false);
    });

    it("distinguishes same api but different owner / responseFor", () => {
        const nodes = [
            // Same api + owner, but answering different requests → different key.
            node("on_status", { api: "on_status", owner: "BPP", responseFor: "status" }),
            node("on_status_2", { api: "on_status", owner: "BPP", responseFor: "track" }),
            // Same api + responseFor, different owner → different key.
            node("confirm", { api: "confirm", owner: "BAP" }),
            node("confirm_echo", { api: "confirm", owner: "BPP" }),
        ];

        expect(getMergePair(nodes, ["on_status", "on_status_2"])).toBeNull();
        expect(getMergePair(nodes, ["confirm", "confirm_echo"])).toBeNull();
    });

    it("is NOT eligible for one node, three-plus nodes, or an empty selection", () => {
        const nodes = [
            node("a", { api: "on_search", owner: "BPP", responseFor: "search" }),
            node("b", { api: "on_search", owner: "BPP", responseFor: "search" }),
            node("c", { api: "on_search", owner: "BPP", responseFor: "search" }),
        ];

        expect(getMergePair(nodes, [])).toBeNull();
        expect(getMergePair(nodes, ["a"])).toBeNull();
        expect(getMergePair(nodes, ["a", "b", "c"])).toBeNull();
    });

    it("is NOT eligible when the same id is selected twice, or an id is not on the graph", () => {
        const nodes = [node("a", { api: "on_search", owner: "BPP", responseFor: "search" })];

        expect(getMergePair(nodes, ["a", "a"])).toBeNull();
        expect(getMergePair(nodes, ["a", "ghost"])).toBeNull();
    });
});
