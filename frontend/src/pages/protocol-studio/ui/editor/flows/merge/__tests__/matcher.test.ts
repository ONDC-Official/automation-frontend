import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import { normaliseFlow } from "@pages/protocol-studio/ui/editor/flows/merge/normalise";
import { proposeMatches } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * Fixtures are built the way `normalise.test.ts` does — an inline `FlowEntry`
 * through `toPublishedFlow` → `normaliseFlow` (and `toGraphFragment` for the
 * existing-graph side). Each step carries a distinct `mock.defaultPayload` so
 * the steps are semantically distinguishable (the repo ships real published
 * flows only from the live spec endpoint at runtime).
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

/** The baseline flow: select → confirm happy path, each callback distinct. */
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

describe("proposeMatches", () => {
    it("matches every node with high confidence and no deltas when the same flow is re-inserted", () => {
        const existing = existingGraph();
        const incoming = normaliseFlow(toPublishedFlow(makeFlow("BASE", BASE_STEPS)));

        const proposal = proposeMatches(incoming, existing);

        expect(proposal.nodes).toHaveLength(BASE_STEPS.length);
        expect(proposal.nodes.every((p) => p.status === "matched")).toBe(true);
        expect(proposal.nodes.every((p) => p.strategy === "key")).toBe(true);
        expect(proposal.nodes.every((p) => p.confidence === 1)).toBe(true);
        expect(proposal.nodes.every((p) => p.diff !== null && p.diff.deltas.length === 0)).toBe(
            true
        );
    });

    it("flags a newly-added action as `new` and matches the rest", () => {
        const existing = existingGraph();
        const withExtra = [
            ...cloneSteps(),
            {
                api: "track",
                action_id: "track",
                owner: "BAP",
                mock: { defaultPayload: { context: { action: "track" }, message: { id: "TRK1" } } },
            } as FlowStep,
        ];
        const incoming = normaliseFlow(toPublishedFlow(makeFlow("BASE_PLUS_TRACK", withExtra)));

        const proposal = proposeMatches(incoming, existing);

        const track = proposal.nodes.find((p) => p.incoming.node.api === "track");
        expect(track).toMatchObject({
            status: "new",
            existing: null,
            strategy: null,
            confidence: 0,
            diff: null,
        });
        // Every other node still lines up by key.
        const rest = proposal.nodes.filter((p) => p.incoming.node.api !== "track");
        expect(rest).toHaveLength(BASE_STEPS.length);
        expect(rest.every((p) => p.status === "matched" && p.strategy === "key")).toBe(true);
    });

    it("matches a renamed-but-semantically-identical node via the semantic fallback", () => {
        const existing = existingGraph();
        // Rename the on_select callback's api; keep its payload identical. Its
        // match key changes, so only the semantic fallback can line it up.
        const renamed = cloneSteps();
        const onSelect = renamed.find((s) => s.api === "on_select");
        if (!onSelect) throw new Error("fixture missing on_select");
        onSelect.api = "on_select_v2";
        onSelect.action_id = "on_select_v2";

        const incoming = normaliseFlow(toPublishedFlow(makeFlow("BASE_RENAMED", renamed)));
        const proposal = proposeMatches(incoming, existing);

        const match = proposal.nodes.find((p) => p.incoming.node.api === "on_select_v2");
        expect(match).toBeDefined();
        expect(match?.status).toBe("matched");
        expect(match?.strategy).toBe("semantic");
        // It lined up with the original on_select node, and the step is identical.
        expect(match?.existing?.api).toBe("on_select");
        expect(match?.diff?.deltas).toEqual([]);
        // A semantic match is weaker evidence than an exact key match.
        const keyMatch = proposal.nodes.find((p) => p.strategy === "key");
        expect(match!.confidence).toBeLessThan(keyMatch!.confidence);
    });

    it("sets `conflict` and lowers confidence when a matched node's payload changes", () => {
        const existing = existingGraph();
        const changed = cloneSteps();
        const select = changed.find((s) => s.api === "select");
        if (!select?.mock) throw new Error("fixture missing select mock");
        // Same api (same key → key match), but a changed payload VALUE: a conflict.
        select.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O2" } },
        };

        const incoming = normaliseFlow(toPublishedFlow(makeFlow("BASE_CONFLICT", changed)));
        const proposal = proposeMatches(incoming, existing);

        const conflicted = proposal.nodes.find((p) => p.incoming.node.api === "select");
        expect(conflicted?.status).toBe("conflict");
        expect(conflicted?.strategy).toBe("key");
        expect(conflicted?.diff?.summary.intentConflict).toBeGreaterThanOrEqual(1);
        // A conflicting match scores below an identical one (confidence 1).
        expect(conflicted!.confidence).toBeLessThan(1);
        expect(conflicted!.confidence).toBeGreaterThan(0);
    });

    it("scores an additive-only change below an identical match but above a conflict", () => {
        const existing = existingGraph();

        const additive = cloneSteps();
        const addSelect = additive.find((s) => s.api === "select");
        if (!addSelect?.mock) throw new Error("fixture missing select mock");
        // An EXTRA payload field: additive-safe, not a conflict.
        addSelect.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O1", ttl: "PT30S" } },
        };
        const additiveProposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE_ADDITIVE", additive))),
            existing
        );
        const additiveSelect = additiveProposal.nodes.find((p) => p.incoming.node.api === "select");

        const conflict = cloneSteps();
        const confSelect = conflict.find((s) => s.api === "select");
        if (!confSelect?.mock) throw new Error("fixture missing select mock");
        confSelect.mock.defaultPayload = {
            context: { action: "select" },
            message: { order: { id: "O2" } },
        };
        const conflictProposal = proposeMatches(
            normaliseFlow(toPublishedFlow(makeFlow("BASE_CONFLICT2", conflict))),
            existing
        );
        const conflictSelect = conflictProposal.nodes.find((p) => p.incoming.node.api === "select");

        // Additive-only stays `matched` (no intent-conflict) but below a clean 1.
        expect(additiveSelect?.status).toBe("matched");
        expect(additiveSelect!.confidence).toBeLessThan(1);
        expect(additiveSelect!.confidence).toBeGreaterThan(conflictSelect!.confidence);
    });

    it("accepts incoming nodes passed as a bare NormalisedNode[] too", () => {
        const existing = existingGraph();
        const incoming = normaliseFlow(toPublishedFlow(makeFlow("BASE", BASE_STEPS)));

        const proposal = proposeMatches(incoming.nodes, existing);

        expect(proposal.nodes).toHaveLength(BASE_STEPS.length);
        expect(proposal.nodes.every((p) => p.status === "matched")).toBe(true);
        expect(proposal.sourceFlowKey).toBe("TRV11::BASE");
    });
});
