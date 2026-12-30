import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { NO_FILES } from "@pages/protocol-studio/ui/editor/graph/catalog";
import {
    PairwiseMergePanel,
    type PairwiseMergeResult,
} from "@pages/protocol-studio/ui/editor/graph/pairwise-merge-panel";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * The panel is exercised over two genuine same-role nodes (D3): identical api,
 * a differing payload field, and a differing generate body. We assert the
 * differing fields render with A/B choices, that choosing B flows into the
 * merged result + preview, that skip hides a field, and that Merge hands the
 * resolved step to `onApply`.
 */

const makeNode = (id: string, payloadId: string, generateBody: string): StudioNode => ({
    id,
    api: "select",
    owner: "BAP",
    kind: "request",
    responseFor: null,
    description: "",
    files: {
        ...NO_FILES,
        defaultPayload: JSON.stringify({ message: { order: { id: payloadId } } }),
        generate: generateBody,
    },
    position: { x: 0, y: 0 },
});

const NODE_A = makeNode("select", "A1", "return 1;");
const NODE_B = makeNode("select_2", "B1", "return 2;");

const renderPanel = (overrides: Partial<Parameters<typeof PairwiseMergePanel>[0]> = {}) => {
    const onApply = overrides.onApply ?? jest.fn();
    const onCancel = overrides.onCancel ?? jest.fn();
    const { container } = render(
        <PairwiseMergePanel
            aId="select"
            bId="select_2"
            nodes={[NODE_A, NODE_B]}
            onApply={onApply}
            onCancel={onCancel}
            {...overrides}
        />
    );
    return { onApply, onCancel, container };
};

/** The only <pre> elements are in the merged-result preview; this joins their text. */
const previewText = (container: HTMLElement): string =>
    Array.from(container.querySelectorAll("pre"))
        .map((pre) => pre.textContent ?? "")
        .join("\n");

/** The field row whose mono element label matches `element`. */
const fieldRow = (element: string): HTMLElement => {
    const label = screen.getByText(element);
    const row = label.closest("li");
    if (!row) throw new Error(`no row for ${element}`);
    return row;
};

describe("PairwiseMergePanel", () => {
    it("shows each differing field with A/B choices, header count and preview defaulting to A", () => {
        const { container } = renderPanel();

        // The panel header names both sides by their (unique) node id.
        expect(screen.getByText(/A select/)).toBeInTheDocument();
        expect(screen.getByText(/B select_2/)).toBeInTheDocument();

        // The differing payload field renders with its A/B toggle.
        const row = fieldRow("message.order.id");
        expect(within(row).getByRole("button", { name: "A" })).toBeInTheDocument();
        expect(within(row).getByRole("button", { name: "B" })).toBeInTheDocument();
        // A's value is the default (no pick yet) — shown in the row.
        expect(within(row).getByText('"A1"')).toBeInTheDocument();
        expect(within(row).getByText('"B1"')).toBeInTheDocument();

        // The generate code scope offers a whole-body A/B pick.
        expect(screen.getAllByText("Generate").length).toBeGreaterThan(0);
        expect(screen.getByText("whole body")).toBeInTheDocument();

        // Preview defaults to A (nothing picked) — A1, not B1.
        fireEvent.click(screen.getByRole("button", { name: /preview merged result/i }));
        expect(previewText(container)).toContain("A1");
        expect(previewText(container)).not.toContain("B1");
    });

    it("updates the previewed merged result when B is chosen for a field", () => {
        const { container } = renderPanel();
        fireEvent.click(screen.getByRole("button", { name: /preview merged result/i }));
        expect(previewText(container)).toContain("A1");

        // Choose B for the payload field.
        fireEvent.click(within(fieldRow("message.order.id")).getByRole("button", { name: "B" }));

        // The preview now carries B1 (the merged payload re-serialised with B's value).
        expect(previewText(container)).toContain("B1");
        expect(previewText(container)).not.toContain("A1");
    });

    it("hands the resolved merged step + choices to onApply on Merge (base A, chosen-B overrides)", () => {
        const { onApply } = renderPanel();

        // Choose B for the payload field, then Merge.
        fireEvent.click(within(fieldRow("message.order.id")).getByRole("button", { name: "B" }));
        fireEvent.click(screen.getByRole("button", { name: "Merge" }));

        expect(onApply).toHaveBeenCalledTimes(1);
        const result = (onApply as jest.Mock).mock.calls[0][0] as PairwiseMergeResult;
        expect(result.aId).toBe("select");
        expect(result.bId).toBe("select_2");
        expect(JSON.parse(result.merged.payload!)).toEqual({
            message: { order: { id: "B1" } },
        });
        expect(result.choices.payload["message.order.id"]).toBe("b");
        // Generate was left untouched → stays A.
        expect(result.merged.generate).toBe("return 1;");
    });

    it("skips a field (hiding it) and lists it under the skipped disclosure, then un-skips", () => {
        renderPanel();

        // The field is visible, nothing skipped yet.
        expect(screen.getByText("message.order.id")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /field.*skipped/i })).toBeNull();

        // Skip it → the compare row is gone and the disclosure appears.
        fireEvent.click(
            within(fieldRow("message.order.id")).getByRole("button", {
                name: /skip message\.order\.id/i,
            })
        );
        expect(screen.queryByText("message.order.id")).toBeNull();
        const disclosure = screen.getByRole("button", { name: /1 field skipped/i });

        // Open the disclosure and un-skip → the field returns to the compare.
        fireEvent.click(disclosure);
        fireEvent.click(screen.getByRole("button", { name: /un-skip/i }));
        expect(screen.getByText("message.order.id")).toBeInTheDocument();
    });

    it("cancels with no apply when Cancel is clicked", () => {
        const { onApply, onCancel } = renderPanel();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onApply).not.toHaveBeenCalled();
    });

    it("collapses and re-expands the Payload scope section on its header click (TASK B)", () => {
        renderPanel();

        // The Payload section is expanded by default — its differing field shows.
        const header = screen.getByRole("button", { name: /payload/i });
        expect(header).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByText("message.order.id")).toBeInTheDocument();

        // Collapse: the field is gone and the header reports collapsed.
        fireEvent.click(header);
        expect(header).toHaveAttribute("aria-expanded", "false");
        expect(screen.queryByText("message.order.id")).toBeNull();

        // Re-expand: the field returns.
        fireEvent.click(header);
        expect(header).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByText("message.order.id")).toBeInTheDocument();
    });

    it("toggles a scope section from the keyboard (header is a real button) (TASK B)", async () => {
        const user = userEvent.setup();
        renderPanel();

        const header = screen.getByRole("button", { name: /payload/i });
        header.focus();
        expect(header).toHaveFocus();

        await user.keyboard("{Enter}");
        expect(header).toHaveAttribute("aria-expanded", "false");
        expect(screen.queryByText("message.order.id")).toBeNull();

        await user.keyboard(" ");
        expect(header).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByText("message.order.id")).toBeInTheDocument();
    });
});
