import { fireEvent, render, screen } from "@testing-library/react";

import { MultiSelection } from "@pages/protocol-studio/ui/editor/inspector/multi-selection";
import type { IMultiSelectionActions, StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * TASK A — the inspector's multi-selection "Merge" action, which reuses the
 * native pairwise merge gesture. It sits below "Group" and is enabled ONLY when
 * the selection is exactly two mergeable (same owner/api/responseFor) nodes;
 * more than two, or a pair with different roles, leaves it visible but disabled.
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

const noopActions = (): IMultiSelectionActions => ({
    onDuplicate: jest.fn(),
    onCopy: jest.fn(),
    onGroup: jest.fn(),
    onMerge: jest.fn(),
    onDelete: jest.fn(),
});

const renderWith = (nodes: StudioNode[], actions = noopActions()) => {
    render(<MultiSelection nodes={nodes} {...actions} />);
    return actions;
};

const mergeButton = () => screen.getByRole("button", { name: /merge/i });

describe("MultiSelection merge action (TASK A)", () => {
    it("is present and ENABLED for a two-node same-role selection, invoking onMerge on click", () => {
        const actions = renderWith([node("on_search"), node("on_search_2")]);

        const button = mergeButton();
        expect(button).toBeInTheDocument();
        expect(button).toBeEnabled();

        fireEvent.click(button);
        expect(actions.onMerge).toHaveBeenCalledTimes(1);
    });

    it("renders Merge directly below Group", () => {
        renderWith([node("on_search"), node("on_search_2")]);
        const buttons = screen.getAllByRole("button");
        const groupIdx = buttons.findIndex((b) => /group/i.test(b.textContent ?? ""));
        const mergeIdx = buttons.findIndex((b) => /merge/i.test(b.textContent ?? ""));
        expect(groupIdx).toBeGreaterThanOrEqual(0);
        expect(mergeIdx).toBe(groupIdx + 1);
    });

    it("is DISABLED when more than two nodes are selected", () => {
        renderWith([node("on_search"), node("on_search_2"), node("on_search_3")]);
        expect(mergeButton()).toBeDisabled();
    });

    it("is DISABLED when the two selected nodes are not a mergeable (different-role) pair", () => {
        renderWith([
            node("on_search"),
            node("search", { api: "search", owner: "BAP", kind: "request", responseFor: null }),
        ]);
        expect(mergeButton()).toBeDisabled();
    });
});
