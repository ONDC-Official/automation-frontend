import { fireEvent, render, screen, within } from "@testing-library/react";

import type { FlowEntry } from "@/types/apiShared/developerGuide/developerGuide.types";
import { toPublishedFlow } from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { MergeMode } from "@pages/protocol-studio/ui/editor/graph/merge-mode";
import type { PublishedFlow } from "@pages/protocol-studio/ui/editor/types";

/**
 * Fixtures run through the real `toPublishedFlow`, exactly as the other graph
 * tests do, so the queue is exercised over genuine {@link PublishedFlow}s.
 */
const makeFlow = (flowId: string): FlowEntry => ({
    type: "flow",
    flowId,
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: `The ${flowId} flow.`,
    config: { meta: { flowName: flowId }, steps: [] } as FlowEntry["config"],
});

const FLOWS: PublishedFlow[] = [
    toPublishedFlow(makeFlow("search_and_book")),
    toPublishedFlow(makeFlow("cancel_booking")),
    toPublishedFlow(makeFlow("live_tracking")),
];

const renderMode = (overrides: Partial<Parameters<typeof MergeMode>[0]> = {}) => {
    const onStartFlow = overrides.onStartFlow ?? jest.fn();
    const onExit = overrides.onExit ?? jest.fn();
    const utils = render(
        <MergeMode
            active
            flows={FLOWS}
            overlaidKeys={new Set<string>()}
            activeKey={null}
            onStartFlow={onStartFlow}
            onExit={onExit}
            {...overrides}
        />
    );
    return { ...utils, onStartFlow, onExit };
};

describe("MergeMode", () => {
    it("is hidden until the mode is active, then shows the affordance + queue", () => {
        const { rerender } = render(
            <MergeMode
                active={false}
                flows={FLOWS}
                overlaidKeys={new Set<string>()}
                activeKey={null}
                onStartFlow={jest.fn()}
                onExit={jest.fn()}
            />
        );

        // Not merging → nothing rendered, so ordinary Protocol editing is untouched.
        expect(screen.queryByRole("region", { name: /merge mode/i })).toBeNull();
        expect(screen.queryByText("Merge mode")).toBeNull();

        // Entering the mode reveals the indicator and the flow queue.
        rerender(
            <MergeMode
                active
                flows={FLOWS}
                overlaidKeys={new Set<string>()}
                activeKey={null}
                onStartFlow={jest.fn()}
                onExit={jest.fn()}
            />
        );
        expect(screen.getByText("Merge mode")).toBeInTheDocument();
        expect(screen.getByRole("list", { name: /published flow queue/i })).toBeInTheDocument();
    });

    it("renders one queue entry per available published flow", () => {
        renderMode();
        const queue = screen.getByRole("list", { name: /published flow queue/i });
        expect(within(queue).getAllByRole("listitem")).toHaveLength(FLOWS.length);
        for (const flow of FLOWS) {
            expect(within(queue).getByText(flow.title)).toBeInTheDocument();
        }
    });

    it("starts the overlay path for a queued flow with that flow", () => {
        const { onStartFlow } = renderMode();

        // The first (not-yet-overlaid) flow is the "next" one to start.
        const row = screen.getByText(FLOWS[0].title).closest("li");
        expect(row).toHaveAttribute("data-status", "next");
        fireEvent.click(within(row as HTMLElement).getByRole("button"));

        expect(onStartFlow).toHaveBeenCalledTimes(1);
        expect(onStartFlow).toHaveBeenCalledWith(FLOWS[0]);
    });

    it("advances flow by flow: overlaid flows are marked done and the next is the start target", () => {
        // The first flow was overlaid and is now under review; the queue should
        // point at the second flow as "next".
        renderMode({
            overlaidKeys: new Set([FLOWS[0].key]),
            activeKey: FLOWS[0].key,
        });

        // The active flow reads as "Reviewing" and offers no start button.
        const reviewing = screen.getByText(FLOWS[0].title).closest("li");
        expect(reviewing).toHaveAttribute("data-status", "reviewing");
        expect(within(reviewing as HTMLElement).queryByRole("button")).toBeNull();

        // The next not-overlaid flow is the start target.
        const next = screen.getByText(FLOWS[1].title).closest("li");
        expect(next).toHaveAttribute("data-status", "next");

        // The progress line reflects what has been overlaid so far.
        const banner = screen.getByRole("region", { name: /merge mode/i });
        expect(banner.textContent).toContain("1/3 overlaid");
    });

    it("marks an already-overlaid flow as done and still allows re-review", () => {
        const { onStartFlow } = renderMode({
            overlaidKeys: new Set([FLOWS[0].key]),
            activeKey: FLOWS[1].key,
        });

        const done = screen.getByText(FLOWS[0].title).closest("li");
        expect(done).toHaveAttribute("data-status", "overlaid");

        // Overlaid flows can be re-reviewed ("Again") — still the overlay path.
        fireEvent.click(within(done as HTMLElement).getByRole("button", { name: /again/i }));
        expect(onStartFlow).toHaveBeenCalledWith(FLOWS[0]);
    });

    it("exits the mode when Exit is clicked", () => {
        const { onExit } = renderMode();
        fireEvent.click(screen.getByRole("button", { name: /exit merge mode/i }));
        expect(onExit).toHaveBeenCalledTimes(1);
    });

    it("shows an advisory empty / error state without a queue", () => {
        const { rerender } = render(
            <MergeMode
                active
                flows={[]}
                overlaidKeys={new Set<string>()}
                activeKey={null}
                onStartFlow={jest.fn()}
                onExit={jest.fn()}
            />
        );
        expect(screen.getByText(/no published flows to overlay/i)).toBeInTheDocument();

        const onRetry = jest.fn();
        rerender(
            <MergeMode
                active
                flows={[]}
                overlaidKeys={new Set<string>()}
                activeKey={null}
                onStartFlow={jest.fn()}
                onExit={jest.fn()}
                isError
                onRetry={onRetry}
            />
        );
        fireEvent.click(screen.getByRole("button", { name: /retry/i }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});
