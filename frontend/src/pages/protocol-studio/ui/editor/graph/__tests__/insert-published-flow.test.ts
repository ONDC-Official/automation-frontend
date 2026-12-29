import type { FlowEntry } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import {
    getMenuContent,
    type MenuContext,
} from "@pages/protocol-studio/ui/editor/graph/menu-content";
import type {
    GraphMenuState,
    PublishedFlows,
    StudioGraph,
    StudioGraphActions,
} from "@pages/protocol-studio/ui/editor/types";

/**
 * R2: inserting a published flow is ALWAYS a disjoint append — there is no
 * "merge vs disjoint" choice dialog any more. The right-click item routes
 * straight to the disjoint insert (`ctx.insertFlow`), and the appended fragment
 * is unchanged from the pre-R2 disjoint behaviour.
 *
 * (Merge became a separate, dormant activation; its engine + panel are kept but
 * are no longer reachable from import, so there is nothing to choose at insert.)
 */

// A representative published v1 flow, in the FlowEntry shape `toPublishedFlow`
// consumes (the repo ships published flows only from the live spec at runtime).
const STATION_CODE_FLOW: FlowEntry = {
    type: "flow",
    flowId: "STATION_CODE_ORDER",
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: "Book a metro ticket by station code.",
    config: {
        meta: { flowName: "Station code order" },
        steps: [
            { api: "search", action_id: "search", owner: "BAP" },
            { api: "on_search", action_id: "on_search", owner: "BPP", responseFor: "search" },
            { api: "select", action_id: "select", owner: "BAP" },
            { api: "on_select", action_id: "on_select", owner: "BPP", responseFor: "select" },
        ],
    } as FlowEntry["config"],
};

const flow = toPublishedFlow(STATION_CODE_FLOW);
const AT = { x: 120, y: 40 };
const EMPTY_GRAPH: StudioGraph = { nodes: [], edges: [] };

const makePublished = (): PublishedFlows => ({
    flows: [flow],
    byKey: new Map([[flow.key, flow]]),
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
});

/** A full MenuContext with spies; only `insertFlow` is asserted on here. */
const makeContext = (insertFlow: jest.Mock): MenuContext => ({
    graph: EMPTY_GRAPH,
    inGroup: false,
    published: makePublished(),
    actions: {} as StudioGraphActions,
    addNode: jest.fn(),
    addGroup: jest.fn(),
    openGroupDialog: jest.fn(),
    beginPairwiseMerge: jest.fn(),
    insertFlow,
    duplicateNode: jest.fn(),
    copyNode: jest.fn(),
    cutNode: jest.fn(),
    selectedNodeIds: [],
    paste: jest.fn(),
    canPaste: false,
    selectAll: jest.fn(),
    editNode: jest.fn(),
    selectEdge: jest.fn(),
    fitView: jest.fn(),
    tidy: jest.fn(),
});

const PANE_MENU: GraphMenuState = {
    target: { type: "pane" },
    anchor: { x: 10, y: 10 },
    at: AT,
};

describe("insert a published flow (R2: always disjoint, no dialog)", () => {
    it("shows the published flow under its own section as a single item", () => {
        const content = getMenuContent(PANE_MENU, makeContext(jest.fn()));
        const section = content?.sections.find((s) => s.id === "published");
        expect(section?.title).toBe("Insert a published flow");
        // Exactly one item per flow — no "merge vs disjoint" choice to make.
        expect(section?.items).toHaveLength(1);
        expect(section?.items[0]?.id).toBe(`published:${flow.key}`);
        expect(section?.items[0]?.label).toBe(flow.title);
    });

    it("routes the item straight to the disjoint insert with the drop position", () => {
        const insertFlow = jest.fn();
        const content = getMenuContent(PANE_MENU, makeContext(insertFlow));
        const item = content?.sections
            .find((s) => s.id === "published")
            ?.items.find((i) => i.id === `published:${flow.key}`);
        expect(item).toBeDefined();

        item?.onSelect();

        // Selecting inserts immediately — no intermediate choice / dialog step.
        expect(insertFlow).toHaveBeenCalledTimes(1);
        expect(insertFlow).toHaveBeenCalledWith(flow, AT);
    });

    it("regression: the disjoint append produces the same self-contained fragment", () => {
        const fragment = toGraphFragment(flow, AT, new Set<string>());

        // One node per step, ids preserved from the step action ids.
        expect(fragment.nodes.map((n) => n.id)).toEqual([
            "search",
            "on_search",
            "select",
            "on_select",
        ]);
        // First node's top-left sits at the drop origin.
        expect(fragment.nodes[0]?.position).toEqual(AT);

        // Wired in step order, and DISJOINT: every edge endpoint is inside the
        // fragment — nothing reaches onto the existing graph.
        const ids = new Set(fragment.nodes.map((n) => n.id));
        expect(fragment.edges).toHaveLength(3);
        for (const edge of fragment.edges) {
            expect(ids.has(edge.from)).toBe(true);
            expect(ids.has(edge.to)).toBe(true);
        }
        // A request → its own callback is a `response` edge.
        expect(fragment.edges[0]).toMatchObject({
            from: "search",
            to: "on_search",
            kind: "response",
        });
    });

    it("regression: ids are de-duped against the existing graph, staying disjoint", () => {
        // "search" already on the graph: the inserted copy must not collide.
        const fragment = toGraphFragment(flow, AT, new Set<string>(["search"]));
        expect(fragment.nodes[0]?.id).toBe("search_2");
        expect(fragment.nodes.map((n) => n.id)).not.toContain("search");
    });
});
