import { fireEvent, render, screen, within } from "@testing-library/react";

import {
    deriveImportedFlows,
    dropReclaimedImports,
    ImportedFlowsList,
    type ImportedFlow,
    type ImportedFlowRecord,
} from "@pages/protocol-studio/ui/editor/graph/imported-flows";

const record = (
    importId: string,
    flowKey: string,
    title: string,
    nodeIds: string[]
): ImportedFlowRecord => ({ importId, flowKey, title, nodeIds });

describe("deriveImportedFlows", () => {
    it("lists one entry per import, with only the nodes still present", () => {
        const records = [
            record("i1", "TRV11::search", "Search & book", ["a1", "a2", "a3"]),
            record("i2", "TRV11::cancel", "Cancel booking", ["b1", "b2"]),
        ];
        const present = new Set(["a1", "a2", "a3", "b1", "b2"]);

        const list = deriveImportedFlows(records, present);

        expect(list.map((f) => f.flowKey)).toEqual(["TRV11::search", "TRV11::cancel"]);
        expect(list[0]).toMatchObject({
            importId: "i1",
            title: "Search & book",
            presentNodeIds: ["a1", "a2", "a3"],
            remaining: 3,
            inserted: 3,
        });
        expect(list[1].remaining).toBe(2);
    });

    it("shrinks an entry as its nodes are removed, then drops it when all are gone", () => {
        const records = [record("i1", "k", "Flow", ["a1", "a2", "a3"])];

        // All three present.
        expect(deriveImportedFlows(records, new Set(["a1", "a2", "a3"]))[0]).toMatchObject({
            remaining: 3,
            inserted: 3,
            presentNodeIds: ["a1", "a2", "a3"],
        });

        // One removed (e.g. folded into a merge) — the entry shrinks but stays.
        const shrunk = deriveImportedFlows(records, new Set(["a1", "a3"]));
        expect(shrunk).toHaveLength(1);
        expect(shrunk[0]).toMatchObject({
            remaining: 2,
            inserted: 3,
            presentNodeIds: ["a1", "a3"],
        });

        // All removed — the entry disappears.
        expect(deriveImportedFlows(records, new Set<string>())).toEqual([]);
    });

    it("keeps the same flow imported twice as two distinct rows", () => {
        const records = [
            record("i1", "k", "Flow", ["a1", "a2"]),
            record("i2", "k", "Flow", ["a3", "a4"]),
        ];
        const list = deriveImportedFlows(records, new Set(["a1", "a2", "a3", "a4"]));

        expect(list.map((f) => f.importId)).toEqual(["i1", "i2"]);
        expect(list[0].presentNodeIds).toEqual(["a1", "a2"]);
        expect(list[1].presentNodeIds).toEqual(["a3", "a4"]);
    });
});

describe("dropReclaimedImports (import → delete → import regression)", () => {
    it("drops a record whose ids a new import reclaimed, keeping non-overlapping ones", () => {
        const records = [
            record("i1", "k", "Old flow", ["search", "on_search"]),
            record("i2", "other", "Untouched", ["cancel"]),
        ];
        // A re-import reuses the freed ids search / on_search.
        const kept = dropReclaimedImports(records, new Set(["search", "on_search"]));
        expect(kept.map((r) => r.importId)).toEqual(["i2"]);
    });

    it("returns the list unchanged when nothing overlaps", () => {
        const records = [record("i1", "k", "Flow", ["a1", "a2"])];
        expect(dropReclaimedImports(records, new Set(["z9"]))).toEqual(records);
    });

    it("without pruning, a deleted import RESURRECTS once its ids are reused (the bug)", () => {
        // The record for a deleted flow lingers; deriveImportedFlows matches live
        // nodes by id, so when a new import re-creates search / on_search the stale
        // record reappears as a ghost row sharing those nodes with the new flow.
        const stale = record("i1", "k", "Deleted flow", ["search", "on_search"]);
        const reimported = record("i2", "k2", "New flow", ["search", "on_search", "select"]);
        const present = new Set(["search", "on_search", "select"]);

        const ghosted = deriveImportedFlows([stale, reimported], present);
        expect(ghosted).toHaveLength(2); // two rows, both claiming search / on_search

        // Pruning the reclaimed record on import leaves exactly the new flow.
        const pruned = [...dropReclaimedImports([stale], new Set(reimported.nodeIds)), reimported];
        const fixed = deriveImportedFlows(pruned, present);
        expect(fixed).toHaveLength(1);
        expect(fixed[0]).toMatchObject({
            importId: "i2",
            presentNodeIds: ["search", "on_search", "select"],
        });
    });
});

const FLOWS: ImportedFlow[] = [
    {
        importId: "i1",
        flowKey: "TRV11::search",
        title: "Search & book",
        presentNodeIds: ["a1", "a2"],
        remaining: 2,
        inserted: 3,
    },
    {
        importId: "i2",
        flowKey: "TRV11::cancel",
        title: "Cancel booking",
        presentNodeIds: ["b1"],
        remaining: 1,
        inserted: 1,
    },
];

describe("ImportedFlowsList", () => {
    it("renders nothing when no flows are imported", () => {
        const { container } = render(
            <ImportedFlowsList flows={[]} onJump={jest.fn()} onRemove={jest.fn()} />
        );
        expect(container).toBeEmptyDOMElement();
        expect(screen.queryByRole("region", { name: /imported flows/i })).toBeNull();
    });

    it("lists the imported flows with their surviving-node counts", () => {
        render(<ImportedFlowsList flows={FLOWS} onJump={jest.fn()} onRemove={jest.fn()} />);

        expect(screen.getByRole("region", { name: /imported flows/i })).toBeInTheDocument();
        expect(screen.getByText("Search & book")).toBeInTheDocument();
        expect(screen.getByText("Cancel booking")).toBeInTheDocument();
        // "2/3 nodes" (shrunk) and "1 node" (whole) read off remaining/inserted.
        expect(screen.getByText(/2\/3 nodes/)).toBeInTheDocument();
        expect(screen.getByText(/^1 node$/)).toBeInTheDocument();
    });

    it("fires onJump with the flow when its jump affordance is used", () => {
        const onJump = jest.fn();
        render(<ImportedFlowsList flows={FLOWS} onJump={onJump} onRemove={jest.fn()} />);

        fireEvent.click(screen.getByRole("button", { name: "Jump to Search & book" }));

        expect(onJump).toHaveBeenCalledTimes(1);
        expect(onJump).toHaveBeenCalledWith(FLOWS[0]);
    });

    it("fires onRemove with the flow when its remove affordance is used", () => {
        const onRemove = jest.fn();
        render(<ImportedFlowsList flows={FLOWS} onJump={jest.fn()} onRemove={onRemove} />);

        fireEvent.click(screen.getByRole("button", { name: "Remove Cancel booking" }));

        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove).toHaveBeenCalledWith(FLOWS[1]);
    });

    it("gives each row its own jump and remove controls", () => {
        render(<ImportedFlowsList flows={FLOWS} onJump={jest.fn()} onRemove={jest.fn()} />);

        const rows = screen.getAllByRole("listitem");
        expect(rows).toHaveLength(2);
        // Each row carries exactly one jump and one remove button.
        for (const row of rows) {
            expect(within(row).getByRole("button", { name: /^Jump to / })).toBeInTheDocument();
            expect(within(row).getByRole("button", { name: /^Remove / })).toBeInTheDocument();
        }
    });
});
