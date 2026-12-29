import { fireEvent, render, screen } from "@testing-library/react";

import { InsertFlowChoiceDialog } from "@pages/protocol-studio/ui/editor/graph/insert-flow-choice-dialog";
import type { PublishedFlow } from "@pages/protocol-studio/ui/editor/types";

// The dialog only reads `title`; `entry` is irrelevant to the choice.
const flow = {
    key: "buyer::search_flow",
    title: "Search & order",
    entry: {},
} as unknown as PublishedFlow;

const open = (handlers: { onMerge?: jest.Mock; onDisjoint?: jest.Mock; onClose?: jest.Mock }) => {
    const onMerge = handlers.onMerge ?? jest.fn();
    const onDisjoint = handlers.onDisjoint ?? jest.fn();
    const onClose = handlers.onClose ?? jest.fn();
    render(
        <InsertFlowChoiceDialog
            flow={flow}
            container={document.body}
            onClose={onClose}
            onMerge={onMerge}
            onDisjoint={onDisjoint}
        />
    );
    return { onMerge, onDisjoint, onClose };
};

describe("InsertFlowChoiceDialog", () => {
    it("renders nothing until a flow is picked", () => {
        render(
            <InsertFlowChoiceDialog
                flow={null}
                container={document.body}
                onClose={jest.fn()}
                onMerge={jest.fn()}
                onDisjoint={jest.fn()}
            />
        );
        expect(screen.queryByText(/join your protocol/i)).toBeNull();
    });

    it("merges onto the protocol (merge seam) and neither disjoints nor cancels", () => {
        const { onMerge, onDisjoint, onClose } = open({});
        fireEvent.click(screen.getByRole("button", { name: /review & merge onto the protocol/i }));
        expect(onMerge).toHaveBeenCalledTimes(1);
        expect(onDisjoint).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("imports as a disjoint alternative (today's path) and does not merge", () => {
        const { onMerge, onDisjoint, onClose } = open({});
        fireEvent.click(screen.getByRole("button", { name: /import as a disjoint alternative/i }));
        expect(onDisjoint).toHaveBeenCalledTimes(1);
        expect(onMerge).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it("cancel invokes neither merge nor disjoint", () => {
        const { onMerge, onDisjoint, onClose } = open({});
        fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onMerge).not.toHaveBeenCalled();
        expect(onDisjoint).not.toHaveBeenCalled();
    });
});
