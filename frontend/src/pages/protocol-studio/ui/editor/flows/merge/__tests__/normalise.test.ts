import { getNodeMatchKey } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * `getNodeMatchKey` is the sole eligibility rule behind the native pairwise
 * merge gesture: two nodes may be merged iff their keys are equal. The key is
 * `owner::api::(responseFor ?? "")`, so it distinguishes a request, its
 * callback (keyed by the request it answers) and an unsolicited push.
 */
const node = (fields: Partial<StudioNode>): Pick<StudioNode, "api" | "owner" | "responseFor"> => ({
    api: "search",
    owner: "BAP",
    responseFor: null,
    ...fields,
});

describe("getNodeMatchKey", () => {
    it("keys a request from owner + api, with an empty responseFor segment", () => {
        expect(getNodeMatchKey(node({ api: "search", owner: "BAP", responseFor: null }))).toBe(
            "BAP::search::"
        );
    });

    it("includes the answered request id for a callback", () => {
        expect(
            getNodeMatchKey(node({ api: "on_search", owner: "BPP", responseFor: "search" }))
        ).toBe("BPP::on_search::search");
    });

    it("treats a null responseFor (request / unsolicited) as an empty segment", () => {
        expect(getNodeMatchKey(node({ api: "on_status", owner: "BPP", responseFor: null }))).toBe(
            "BPP::on_status::"
        );
    });

    it("distinguishes nodes that differ only by owner", () => {
        const bap = getNodeMatchKey(node({ api: "search", owner: "BAP", responseFor: null }));
        const bpp = getNodeMatchKey(node({ api: "search", owner: "BPP", responseFor: null }));
        expect(bap).not.toBe(bpp);
    });

    it("distinguishes two callbacks of the same api that answer different requests", () => {
        const first = getNodeMatchKey(
            node({ api: "on_search", owner: "BPP", responseFor: "search" })
        );
        const second = getNodeMatchKey(
            node({ api: "on_search", owner: "BPP", responseFor: "search_2" })
        );
        expect(first).not.toBe(second);
    });

    it("gives two same-role nodes the identical key (so they are mergeable)", () => {
        const a = getNodeMatchKey(node({ api: "on_search", owner: "BPP", responseFor: "search" }));
        const b = getNodeMatchKey(node({ api: "on_search", owner: "BPP", responseFor: "search" }));
        expect(a).toBe(b);
    });
});
