import {
    getMenuContent,
    type MenuContext,
} from "@pages/protocol-studio/ui/editor/graph/menu-content";
import type {
    GraphMenuItem,
    GraphMenuState,
    StudioGraph,
    StudioNode,
} from "@pages/protocol-studio/ui/editor/types";

/**
 * Light wiring test for R4: the "Merge with…" item that sits beside "Group
 * with…" in the node menu. It exercises `getMenuContent` directly (no React
 * render) to confirm the item's enabled/disabled state tracks eligibility and
 * that invoking it opens the pairwise merge on the selected pair.
 */

const node = (id: string, fields: Partial<StudioNode> = {}): StudioNode =>
    ({
        id,
        api: "on_search",
        owner: "BPP",
        kind: "callback",
        responseFor: "search",
        description: "",
        position: { x: 0, y: 0 },
        ...fields,
    }) as StudioNode;

const graphWith = (nodes: StudioNode[]): StudioGraph =>
    ({ nodes, edges: [] }) as unknown as StudioGraph;

const nodeMenu = (id: string): GraphMenuState => ({
    target: { type: "node", id },
    anchor: { x: 0, y: 0 },
    at: { x: 0, y: 0 },
});

/** A MenuContext stub — only the pieces the node menu reads while building. */
const makeCtx = (
    graph: StudioGraph,
    selectedNodeIds: string[],
    beginPairwiseMerge: MenuContext["beginPairwiseMerge"]
): MenuContext =>
    ({
        graph,
        inGroup: false,
        published: { isLoading: false, isError: false, flows: [], refetch: () => {} },
        actions: {} as MenuContext["actions"],
        addNode: () => {},
        addGroup: () => {},
        openGroupDialog: () => {},
        beginPairwiseMerge,
        insertFlow: () => {},
        duplicateNode: () => {},
        copyNode: () => {},
        cutNode: () => {},
        selectedNodeIds,
        paste: () => {},
        canPaste: false,
        selectAll: () => {},
        editNode: () => {},
        selectEdge: () => {},
        fitView: () => {},
        tidy: () => {},
    }) as unknown as MenuContext;

const findMerge = (menu: GraphMenuState, ctx: MenuContext): GraphMenuItem | undefined =>
    getMenuContent(menu, ctx)
        ?.sections.flatMap((section) => section.items)
        .find((item) => item.id === "node:merge");

describe("Merge menu item (R4)", () => {
    const duplicates = () => [
        node("on_search"),
        node("on_search_2"),
        node("search", { api: "search", owner: "BAP", kind: "request", responseFor: null }),
    ];

    it("offers an ENABLED Merge item beside Group when two same-role nodes are selected", () => {
        const graph = graphWith(duplicates());
        const spy = jest.fn();
        const ctx = makeCtx(graph, ["on_search", "on_search_2"], spy);

        const merge = findMerge(nodeMenu("on_search"), ctx);
        expect(merge).toBeDefined();
        expect(merge?.disabled).toBe(false);

        merge?.onSelect();
        expect(spy).toHaveBeenCalledWith("on_search", "on_search_2");
    });

    it("DISABLES Merge when only one node is selected", () => {
        const graph = graphWith(duplicates());
        const ctx = makeCtx(graph, ["on_search"], jest.fn());

        const merge = findMerge(nodeMenu("on_search"), ctx);
        expect(merge).toBeDefined();
        expect(merge?.disabled).toBe(true);
    });

    it("DISABLES Merge when the two selected nodes have different match keys", () => {
        const graph = graphWith(duplicates());
        const ctx = makeCtx(graph, ["on_search", "search"], jest.fn());

        const merge = findMerge(nodeMenu("on_search"), ctx);
        expect(merge?.disabled).toBe(true);
    });

    it("DISABLES Merge on a node that is not part of the mergeable pair", () => {
        const graph = graphWith(duplicates());
        const ctx = makeCtx(graph, ["on_search", "on_search_2"], jest.fn());

        // The pair is eligible, but the menu was opened on `search`.
        const merge = findMerge(nodeMenu("search"), ctx);
        expect(merge?.disabled).toBe(true);
    });
});
