import { fireEvent, render, screen, within } from "@testing-library/react";

import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import { proposeMatches } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import { normaliseFlow } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import {
    createSession,
    mergeReducer,
    type MergeSessionState,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { MergePanel } from "@pages/protocol-studio/ui/editor/graph/merge-panel";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * Fixtures are built through the real pipeline, exactly as `matcher.test.ts` /
 * `session.test.ts` do: an inline `FlowEntry` → `toPublishedFlow` →
 * `normaliseFlow` (and `toGraphFragment` for the existing-graph side) →
 * `proposeMatches` → `createSession`. So the panel is exercised over a genuine
 * proposal, not a hand-rolled one.
 */
const ORIGIN = { x: 0, y: 0 };

const makeFlow = (flowId: string, steps: FlowStep[]): FlowEntry => ({
    type: "flow",
    flowId,
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: "A metro booking flow.",
    config: { meta: { flowName: flowId }, steps } as FlowEntry["config"],
});

/** The baseline flow already on the graph. */
const BASE_STEPS: FlowStep[] = [
    {
        api: "search",
        action_id: "search",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "search" }, message: { intent: "T1" } } },
    },
    {
        api: "on_search",
        action_id: "on_search",
        owner: "BPP",
        responseFor: "search",
        mock: {
            defaultPayload: {
                context: { action: "on_search" },
                message: { catalog: { id: "C1" } },
            },
        },
    },
    {
        api: "select",
        action_id: "select",
        owner: "BAP",
        mock: {
            defaultPayload: { context: { action: "select" }, message: { order: { id: "O1" } } },
        },
    },
];

/**
 * The inserted flow: `search` is identical (matched, no delta), `select` has a
 * changed payload value (a conflict, with deltas to expand), and `track` is new.
 */
const INCOMING_STEPS: FlowStep[] = [
    BASE_STEPS[0],
    BASE_STEPS[1],
    {
        api: "select",
        action_id: "select",
        owner: "BAP",
        mock: {
            defaultPayload: { context: { action: "select" }, message: { order: { id: "O2" } } },
        },
    },
    {
        api: "track",
        action_id: "track",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
    },
];

const existingGraph = (): StudioNode[] =>
    toGraphFragment(toPublishedFlow(makeFlow("BASE", BASE_STEPS)), ORIGIN, new Set<string>()).nodes;

const buildSession = (): MergeSessionState => {
    const incoming = normaliseFlow(toPublishedFlow(makeFlow("INCOMING", INCOMING_STEPS)));
    const proposal = proposeMatches(incoming, existingGraph());
    return createSession(proposal);
};

const renderPanel = (
    overrides: Partial<Parameters<typeof MergePanel>[0]> = {},
    session: MergeSessionState = buildSession()
) => {
    const onAccept = overrides.onAccept ?? jest.fn();
    const onReject = overrides.onReject ?? jest.fn();
    const onDefer = overrides.onDefer ?? jest.fn();
    render(
        <MergePanel
            session={session}
            onAccept={onAccept}
            onReject={onReject}
            onDefer={onDefer}
            {...overrides}
        />
    );
    return { session, onAccept, onReject, onDefer };
};

describe("MergePanel", () => {
    it("renders one row per incoming node with its status and advisory confidence", () => {
        const { session } = renderPanel();

        // A row per incoming node (matched / conflict / new all present).
        expect(screen.getByText("search")).toBeInTheDocument();
        expect(screen.getByText("select")).toBeInTheDocument();
        expect(screen.getByText("track")).toBeInTheDocument();
        // `search` and `on_search` both match; `select` conflicts; `track` is new.
        expect(screen.getAllByText("Matched")).toHaveLength(2);
        expect(screen.getByText("Conflict")).toBeInTheDocument();
        expect(screen.getByText("New")).toBeInTheDocument();

        // Confidence is PRESENTED as advice (a meter), never as a decision — one
        // per node, labelled advisory.
        const meters = screen.getAllByRole("meter", { name: /advisory/i });
        expect(meters).toHaveLength(session.nodes.length);
    });

    it("expands a row to show its semantic delta", () => {
        renderPanel();

        // The `select` row carries a conflict delta; its expander is enabled.
        const expander = screen.getByRole("button", { name: /expand select delta/i });
        // Nothing of the delta's classification is shown until it is expanded.
        expect(screen.queryByText(/intent/i)).toBeNull();

        fireEvent.click(expander);

        // The delta's classification tone is rendered once expanded. `select`'s
        // changed payload value is an intent-conflict.
        expect(screen.getAllByText("Conflict").length).toBeGreaterThan(1);
    });

    it("minimizes to a bar and restores with internal state intact", () => {
        renderPanel();

        // Expand the select row first — this is internal panel state.
        fireEvent.click(screen.getByRole("button", { name: /expand select delta/i }));
        const deltaCountExpanded = screen.getAllByText("Conflict").length;
        expect(deltaCountExpanded).toBeGreaterThan(1);

        // Minimize: the full panel is gone, a minimized bar with Restore remains.
        fireEvent.click(screen.getByRole("button", { name: /minimize merge panel/i }));
        expect(screen.queryByLabelText("Merge review")).toBeNull();
        expect(screen.getByLabelText("Merge review (minimized)")).toBeInTheDocument();
        const restore = screen.getByRole("button", { name: /restore merge panel/i });

        // Restore: the full panel is back AND the row is still expanded (the
        // panel kept its state rather than remounting fresh).
        fireEvent.click(restore);
        expect(screen.getByLabelText("Merge review")).toBeInTheDocument();
        expect(screen.getAllByText("Conflict").length).toBe(deltaCountExpanded);
    });

    it("invokes the session's accept for the right node when Accept is clicked", () => {
        const { session, onAccept } = renderPanel();

        // The `select` row is the second node in the proposal order.
        const selectRow = screen.getByText("select").closest("li");
        expect(selectRow).not.toBeNull();
        const accept = within(selectRow as HTMLElement).getByRole("button", { name: /accept/i });

        fireEvent.click(accept);

        const selectNodeId = session.nodes.find((n) => n.proposal.incoming.node.api === "select")!
            .proposal.incoming.node.id;
        expect(onAccept).toHaveBeenCalledTimes(1);
        expect(onAccept).toHaveBeenCalledWith(selectNodeId);

        // Sanity: routing that decision through the real reducer accepts exactly
        // that node and marks it dirty — nothing else moves.
        const next = mergeReducer(session, { type: "accept", nodeId: selectNodeId });
        const accepted = next.nodes.filter((n) => n.decision === "accepted");
        expect(accepted).toHaveLength(1);
        expect(accepted[0].proposal.incoming.node.id).toBe(selectNodeId);
        expect(accepted[0].dirty).toBe(true);
    });
});
