import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { normaliseFlow } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import { proposeMatches } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import { isNoopOverlay, overlayDelta } from "@pages/protocol-studio/ui/editor/flows/merge/overlay";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * T12 — the re-runnable overlay. Fixtures are built through the REAL pipeline,
 * exactly as `matcher.test.ts` / `apply.test.ts` do: an inline `FlowEntry` →
 * `toPublishedFlow` → `normaliseFlow` (incoming) and `toGraphFragment` (the
 * existing graph). Each step carries a distinct payload so the steps are
 * semantically distinguishable. The overlay is only ever fed proposals that
 * `proposeMatches` produced — it reuses that classification, never recomputes.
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

/** The baseline flow: search → confirm happy path, each callback distinct. */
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
            saveData: { providerId: "$.message.catalog.id" },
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
    {
        api: "on_select",
        action_id: "on_select",
        owner: "BPP",
        responseFor: "select",
        mock: {
            defaultPayload: {
                context: { action: "on_select" },
                message: { quote: { price: "100" } },
            },
        },
    },
    {
        api: "confirm",
        action_id: "confirm",
        owner: "BAP",
        mock: {
            defaultPayload: { context: { action: "confirm" }, message: { order: { id: "O1" } } },
        },
    },
    {
        api: "on_confirm",
        action_id: "on_confirm",
        owner: "BPP",
        responseFor: "confirm",
        mock: {
            defaultPayload: {
                context: { action: "on_confirm" },
                message: { order: { state: "ACCEPTED" } },
            },
        },
    },
];

/** A deep clone so a test can tweak one step without disturbing the baseline. */
const cloneSteps = (): FlowStep[] => JSON.parse(JSON.stringify(BASE_STEPS)) as FlowStep[];

/** The current graph: the baseline flow imported exactly as today's import does. */
const existingGraph = (): StudioNode[] =>
    toGraphFragment(toPublishedFlow(makeFlow("BASE", BASE_STEPS)), ORIGIN, new Set<string>()).nodes;

describe("overlayDelta / isNoopOverlay", () => {
    it("surfaces nothing when an UNCHANGED flow is re-inserted (re-run is a no-op)", () => {
        const existing = existingGraph();
        const proposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE", BASE_STEPS))),
            existing
        );

        // Every node matched by key with an empty delta (sanity on the pipeline).
        expect(proposal.nodes.every((p) => p.status === "matched")).toBe(true);
        expect(proposal.nodes.every((p) => p.diff !== null && p.diff.deltas.length === 0)).toBe(
            true
        );

        const overlay = overlayDelta(proposal);
        expect(overlay.nodes).toEqual([]);
        expect(isNoopOverlay(proposal)).toBe(true);
        // Identity carried through; input untouched.
        expect(overlay.sourceFlowKey).toBe("TRV11::BASE");
        expect(overlay.title).toBe(proposal.title);
        expect(proposal.nodes).toHaveLength(BASE_STEPS.length);
    });

    it("surfaces exactly the one node that changed by a single action (a conflict)", () => {
        const existing = existingGraph();
        const changed = cloneSteps();
        const select = changed.find((s) => s.api === "select");
        if (!select?.mock) throw new Error("fixture missing select mock");
        // Same api (→ key match) but a changed payload VALUE: a conflict.
        select.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O2" } },
        };

        const proposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE_CONFLICT", changed))),
            existing
        );
        const overlay = overlayDelta(proposal);

        expect(overlay.nodes).toHaveLength(1);
        expect(overlay.nodes[0].incoming.node.api).toBe("select");
        expect(overlay.nodes[0].status).toBe("conflict");
        expect(isNoopOverlay(proposal)).toBe(false);
    });

    it("surfaces exactly the one newly-added action (status `new`)", () => {
        const existing = existingGraph();
        const withExtra: FlowStep[] = [
            ...cloneSteps(),
            {
                api: "track",
                action_id: "track",
                owner: "BAP",
                mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
            } as FlowStep,
        ];

        const proposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE_PLUS_TRACK", withExtra))),
            existing
        );
        const overlay = overlayDelta(proposal);

        expect(overlay.nodes).toHaveLength(1);
        expect(overlay.nodes[0].incoming.node.api).toBe("track");
        expect(overlay.nodes[0].status).toBe("new");
        expect(isNoopOverlay(proposal)).toBe(false);
    });

    it("keeps a purely additive-safe change (it IS a change) and drops the identical rest", () => {
        const existing = existingGraph();
        const additive = cloneSteps();
        const addSelect = additive.find((s) => s.api === "select");
        if (!addSelect?.mock) throw new Error("fixture missing select mock");
        // An EXTRA payload field: additive-safe, not a conflict.
        addSelect.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O1", ttl: "PT30S" } },
        };

        const proposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE_ADDITIVE", additive))),
            existing
        );
        const overlay = overlayDelta(proposal);

        expect(overlay.nodes).toHaveLength(1);
        const kept = overlay.nodes[0];
        expect(kept.incoming.node.api).toBe("select");
        // An additive-safe change stays `matched` but is still surfaced.
        expect(kept.status).toBe("matched");
        expect(kept.diff?.summary.additiveSafe).toBeGreaterThanOrEqual(1);
        expect(kept.diff?.summary.intentConflict).toBe(0);
        expect(isNoopOverlay(proposal)).toBe(false);
    });

    it("carries confidence and diff through untouched on kept nodes (filters only)", () => {
        const existing = existingGraph();
        const changed = cloneSteps();
        const select = changed.find((s) => s.api === "select");
        if (!select?.mock) throw new Error("fixture missing select mock");
        select.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O2" } },
        };

        const proposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE_CONFLICT2", changed))),
            existing
        );
        const sourceNode = proposal.nodes.find((p) => p.incoming.node.api === "select");
        const overlay = overlayDelta(proposal);

        // The kept node is the very same object the matcher produced.
        expect(overlay.nodes[0]).toBe(sourceNode);
        expect(overlay.nodes[0].confidence).toBe(sourceNode!.confidence);
        expect(overlay.nodes[0].diff).toBe(sourceNode!.diff);
        // Input proposal is not mutated.
        expect(proposal.nodes).toHaveLength(BASE_STEPS.length);
    });
});
