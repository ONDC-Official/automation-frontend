import { act, renderHook } from "@testing-library/react";

import { useStudioGraph } from "@pages/protocol-studio/hooks/use-studio-graph";
import { planPairwiseMerge } from "@pages/protocol-studio/ui/editor/flows/merge/merge-apply";
import { getMergePair } from "@pages/protocol-studio/ui/editor/flows/merge/pairwise";
import {
    initChoices,
    resolveMerge,
    type MergeChoices,
} from "@pages/protocol-studio/ui/editor/flows/merge/resolve";
import { diffSteps } from "@pages/protocol-studio/ui/editor/flows/merge/semantic-diff";
import {
    DEFAULT_IGNORE,
    stepFromNode,
    type StepDelta,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";
import type { PairwiseMergeResult } from "@pages/protocol-studio/ui/editor/graph/pairwise-merge-panel";
import type { StudioEdge, StudioGraph, StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * R8 — END-TO-END over the PURE pairwise-merge pipeline, mirroring the real
 * reviewer flow a tester drives in the UI:
 *
 *   1. two SAME-role TRV11 nodes are imported disjoint onto a small graph;
 *   2. the reviewer selects both — the Merge gesture becomes eligible
 *      (`getMergePair`), and only for exactly two distinct same-key nodes;
 *   3. the panel diffs the pair with the envelope noise filtered out
 *      (`diffSteps` + `DEFAULT_IGNORE`): real deltas show, the per-request
 *      context ids go under `skipped`;
 *   4. the reviewer picks a side per field (a mix of keep-A and choose-B, the
 *      skipped field left undecided) — `resolveMerge` assembles the merged step;
 *   5. the pair is folded into one new merged block (`planPairwiseMerge`): a
 *      fresh node, the merged fields, edges rewired off the pair, and a third
 *      node's `responseFor`/`resetOn` listed for re-pointing;
 *   6. the apply + its UNDO are driven through the REAL `useStudioGraph`, so the
 *      whole gesture is shown to be reversible in the store.
 *
 * Every stage is run on the OUTPUT of the one before it — no stage is tested in
 * isolation with hand-made inputs — so this is a true pipeline test.
 */

// ─────────────────────────── TRV11-style fixtures ───────────────────────────

/**
 * Two duplicates of the SAME role: the BAP's `confirm`, answering the `init`
 * request. `owner` + `api` + `responseFor` are identical, so the pair shares a
 * match key and the Merge gesture is eligible. They differ in exactly four
 * meaningful ways, plus two per-request envelope ids that are pure noise:
 *
 *  - PAYLOAD  `message.order.quote.price.value`  "100.00" → "150.00"  (real)
 *  - SAVEDATA `order_status` source              state    → status    (real)
 *  - GENERATE return value                        v "1"    → v "2"     (real)
 *  - VALIDATE guard                               added in B           (real)
 *  - NOISE    `context.timestamp`                 differs  → skipped
 *  - NOISE    `context.transaction_id`            differs  → skipped
 */
const PAYLOAD_A = JSON.stringify(
    {
        context: {
            action: "confirm",
            timestamp: "2024-01-01T00:00:00.000Z",
            transaction_id: "txn-AAA",
        },
        message: { order: { quote: { price: { value: "100.00", currency: "INR" } } } },
    },
    null,
    2
);

const PAYLOAD_B = JSON.stringify(
    {
        context: {
            action: "confirm",
            timestamp: "2024-06-15T09:30:00.000Z",
            transaction_id: "txn-BBB",
        },
        message: { order: { quote: { price: { value: "150.00", currency: "INR" } } } },
    },
    null,
    2
);

const GENERATE_A = `function generate(payload) {\n    return { ...payload, version: "1" };\n}`;
const GENERATE_B = `function generate(payload) {\n    return { ...payload, version: "2" };\n}`;

const VALIDATE_A = `function validate(payload) {\n    return { valid: true };\n}`;
// B adds a guard — an additive-safe branch, not a conflict.
const VALIDATE_B = `function validate(payload) {\n    if (!payload.message) {\n        return { valid: false };\n    }\n    return { valid: true };\n}`;

/** A full TRV11-style confirm node; `over` tweaks the fields that differ A↔B. */
const confirmNode = (id: string, over: Partial<StudioNode> = {}): StudioNode => ({
    id,
    api: "confirm",
    owner: "BAP",
    kind: "request",
    responseFor: "init",
    usecases: ["TRV11"],
    description: `confirm (${id})`,
    files: {
        generate: GENERATE_A,
        validate: VALIDATE_A,
        match: "match-shared",
        exit: "exit-shared",
        requirements: "req-shared",
        defaultPayload: PAYLOAD_A,
        inputs: "{}",
    },
    codeLanguage: "javascript",
    saveData: {
        order_id: "$.message.order.id",
        order_status: "$.message.order.state",
    },
    position: { x: 0, y: 0 },
    ...over,
});

/** The A side: as-is (the base). */
const makeNodeA = (): StudioNode => confirmNode("confirm", { position: { x: 100, y: 200 } });

/** The B side: same role, the four real deltas + two noisy envelope ids. */
const makeNodeB = (): StudioNode =>
    confirmNode("confirm_2", {
        position: { x: 300, y: 400 },
        files: {
            generate: GENERATE_B,
            validate: VALIDATE_B,
            match: "match-shared",
            exit: "exit-shared",
            requirements: "req-shared",
            defaultPayload: PAYLOAD_B,
            inputs: "{}",
        },
        saveData: {
            order_id: "$.message.order.id",
            order_status: "$.message.order.status",
        },
    });

let edgeSeq = 0;
const edge = (from: string, to: string, over: Partial<StudioEdge> = {}): StudioEdge => ({
    id: `seed-e${++edgeSeq}`,
    from,
    to,
    kind: "next",
    mandated: false,
    ...over,
});

/**
 * The small graph the pair is imported disjoint into: an upstream `init`
 * request wiring into BOTH duplicates (so after the merge the two wires collapse
 * to one), each duplicate wiring on to a shared `search`, and a downstream
 * `on_confirm` callback that answers `confirm` via `responseFor` AND resets a
 * repeat on the other duplicate — the identity-pointer case the plan must list.
 */
const makeGraph = (): StudioGraph => ({
    nodes: [
        confirmNode("init", {
            id: "init",
            api: "init",
            kind: "request",
            responseFor: null,
            position: { x: 0, y: 0 },
        }),
        makeNodeA(),
        makeNodeB(),
        confirmNode("search", {
            id: "search",
            api: "search",
            kind: "request",
            responseFor: null,
            position: { x: 500, y: 300 },
        }),
        confirmNode("on_confirm", {
            id: "on_confirm",
            api: "on_confirm",
            owner: "BPP",
            kind: "callback",
            responseFor: "confirm", // answers A — must be re-pointed at the merged node
            repeat: { max: 5, resetOn: "confirm_2" }, // resets on B — must be re-pointed too
            position: { x: 700, y: 300 },
        }),
    ],
    edges: [
        edge("init", "confirm"), // → collapses with init→confirm_2 after merge
        edge("init", "confirm_2"), // ↗
        edge("confirm", "search"), // → merged→search
        edge("confirm_2", "search"), // ↗ de-duped onto merged→search
        edge("confirm", "confirm_2"), // A↔B — dropped as a self-loop
        edge("search", "on_confirm"), // untouched: not in the plan
    ],
});

const resultFrom = (
    aId: string,
    bId: string,
    choices: MergeChoices,
    a: StudioNode,
    b: StudioNode
): PairwiseMergeResult => ({
    aId,
    bId,
    merged: resolveMerge(stepFromNode(a), stepFromNode(b), choices),
    choices,
});

const byElement = (deltas: readonly StepDelta[], element: string): StepDelta | undefined =>
    deltas.find((d) => d.element === element);

// ───────────────────────────────── the pipeline ─────────────────────────────

describe("pairwise merge — end-to-end over the pure pipeline", () => {
    it("1→6: eligibility → diff(+skip) → resolve → plan → apply → undo", () => {
        const graph = makeGraph();
        const nodeA = graph.nodes.find((n) => n.id === "confirm")!;
        const nodeB = graph.nodes.find((n) => n.id === "confirm_2")!;

        // ── 2. Gesture eligibility: exactly the two same-role duplicates ──────
        const pair = getMergePair(graph.nodes, ["confirm", "confirm_2"]);
        expect(pair).toEqual({ aId: "confirm", bId: "confirm_2" });
        // One selected, or three, is never a pair.
        expect(getMergePair(graph.nodes, ["confirm"])).toBeNull();
        expect(getMergePair(graph.nodes, ["confirm", "confirm_2", "search"])).toBeNull();
        // Two nodes of different roles (different match key) are not mergeable.
        expect(getMergePair(graph.nodes, ["confirm", "search"])).toBeNull();

        const { aId, bId } = pair!;

        // ── 3. Semantic diff with the envelope noise filtered out ─────────────
        const diff = diffSteps(stepFromNode(nodeA), stepFromNode(nodeB), {
            ignore: DEFAULT_IGNORE,
        });

        // The four REAL deltas survive in `deltas`.
        const priceDelta = byElement(diff.deltas, "message.order.quote.price.value");
        expect(priceDelta).toMatchObject({
            scope: "payload",
            change: "changed",
            before: '"100.00"',
            after: '"150.00"',
        });
        const statusDelta = byElement(diff.deltas, "order_status");
        expect(statusDelta).toMatchObject({ scope: "saveData", change: "changed" });
        expect(diff.deltas.some((d) => d.scope === "generate")).toBe(true);
        expect(diff.deltas.some((d) => d.scope === "validate")).toBe(true);

        // The two per-request envelope ids are HIDDEN: under `skipped`, never in
        // `deltas`, and never counted in the summary.
        expect(byElement(diff.deltas, "context.timestamp")).toBeUndefined();
        expect(byElement(diff.deltas, "context.transaction_id")).toBeUndefined();
        expect(diff.skipped).toBeDefined();
        const skippedPaths = diff.skipped!.map((d) => d.element).sort();
        expect(skippedPaths).toEqual(["context.timestamp", "context.transaction_id"]);
        // A kept delta is still classified; the noise is not in the roll-up.
        expect(diff.summary.intentConflict).toBeGreaterThanOrEqual(1);
        expect(diff.summary.noChange).toBe(0);

        // ── 4. Per-field reviewer picks: a mix of B and A, skip left undecided ─
        const choices = initChoices();
        // choose B for the payload price…
        choices.payload[priceDelta!.element] = "b";
        // …and B for the generate body…
        choices.generate = "b";
        // …but KEEP A for the saveData source (no entry) and KEEP A for validate.
        // The skipped context.* fields are never offered, so they stay A.

        const merged = resolveMerge(stepFromNode(nodeA), stepFromNode(nodeB), choices);

        // The chosen-B fields took B's value…
        expect(JSON.parse(merged.payload!).message.order.quote.price.value).toBe("150.00");
        expect(merged.generate).toBe(GENERATE_B);
        // …the kept-A fields stayed A…
        expect(merged.saveData!.order_status).toBe("$.message.order.state");
        expect(merged.validate).toBe(VALIDATE_A);
        // …and the SKIPPED, undecided envelope field kept A's value (not B's).
        expect(JSON.parse(merged.payload!).context.timestamp).toBe("2024-01-01T00:00:00.000Z");
        expect(JSON.parse(merged.payload!).context.transaction_id).toBe("txn-AAA");

        // ── 5. Fold the pair into one new merged block ────────────────────────
        const result = resultFrom(aId, bId, choices, nodeA, nodeB);
        const plan = planPairwiseMerge(graph, result);

        // A fresh, unique id — neither original, nor anything already on the graph.
        const existingIds = new Set(graph.nodes.map((n) => n.id));
        expect(existingIds.has(plan.newNode.id)).toBe(false);
        expect(plan.newNode.id).not.toBe(aId);
        expect(plan.newNode.id).not.toBe(bId);
        // Identity is A's; position is the midpoint of A (100,200) and B (300,400).
        expect(plan.newNode.owner).toBe("BAP");
        expect(plan.newNode.api).toBe("confirm");
        expect(plan.newNode.responseFor).toBe("init");
        expect(plan.newNode.position).toEqual({ x: 200, y: 300 });
        // The merged fields are carried onto the new node's files / saveData.
        expect(JSON.parse(plan.newNode.files.defaultPayload).message.order.quote.price.value).toBe(
            "150.00"
        );
        expect(plan.newNode.files.generate).toBe(GENERATE_B);
        expect(plan.newNode.files.validate).toBe(VALIDATE_A);
        expect(plan.newNode.saveData!.order_status).toBe("$.message.order.state");

        // The pair is the thing removed.
        expect(plan.removeIds).toEqual(["confirm", "confirm_2"]);

        // Edge rewiring: every surviving edge points at the new node; the A↔B
        // self-loop is dropped; init→A / init→B collapse to one; A→search /
        // B→search collapse to one. The search→on_confirm edge is untouched and
        // NOT in the plan.
        for (const e of plan.edges) {
            expect(e.from === aId || e.to === aId || e.from === bId || e.to === bId).toBe(false);
            expect(e.from).not.toBe(e.to);
        }
        const planWires = plan.edges.map((e) => `${e.from}→${e.to}`).sort();
        expect(planWires).toEqual([`init→${plan.newNode.id}`, `${plan.newNode.id}→search`].sort());
        // Rewired edges carry fresh ids, never the originals'.
        expect(plan.edges.every((e) => !e.id.startsWith("seed-e"))).toBe(true);

        // A third node pointing at the pair via responseFor/resetOn is listed,
        // one entry per field, so the apply re-points it instead of nulling it.
        expect(plan.repoint).toEqual([
            { nodeId: "on_confirm", field: "responseFor" },
            { nodeId: "on_confirm", field: "resetOn" },
        ]);

        // Purity: planning did not mutate the input graph.
        const idsBefore = graph.nodes.map((n) => n.id).sort();
        expect(idsBefore).toEqual(["confirm", "confirm_2", "init", "on_confirm", "search"]);

        // ── 6. Apply the plan through the REAL store, then UNDO it ────────────
        // The plan is fully self-describing — {newNode, edges, removeIds, repoint}
        // is everything the applier touches — so the whole gesture is one
        // reversible transaction in the store's history. We drive the exact apply
        // the editor runs and assert undo restores the pre-merge graph verbatim.
        const { result: hook } = renderHook(() => useStudioGraph());
        act(() => hook.current.actions.addFragment(makeGraph()));

        act(() => {
            hook.current.actions.addFragment({ nodes: [plan.newNode], edges: plan.edges });
            for (const { nodeId, field } of plan.repoint) {
                if (field === "responseFor") {
                    hook.current.actions.updateNode(nodeId, { responseFor: plan.newNode.id });
                } else {
                    const n = hook.current.graph.nodes.find((x) => x.id === nodeId);
                    if (n?.repeat) {
                        hook.current.actions.updateNode(nodeId, {
                            repeat: { ...n.repeat, resetOn: plan.newNode.id },
                        });
                    }
                }
            }
            hook.current.actions.removeNodes(plan.removeIds);
        });

        // Post-apply: the pair is gone, the merged node is in, pointers re-point
        // to the merged node (not null), and the wires collapsed as planned.
        const applied = hook.current.graph;
        expect(applied.nodes.some((n) => n.id === "confirm" || n.id === "confirm_2")).toBe(false);
        expect(applied.nodes.some((n) => n.id === plan.newNode.id)).toBe(true);
        const onConfirm = applied.nodes.find((n) => n.id === "on_confirm")!;
        expect(onConfirm.responseFor).toBe(plan.newNode.id);
        expect(onConfirm.repeat).toEqual({ max: 5, resetOn: plan.newNode.id });
        const appliedWires = applied.edges
            .filter((e) => e.from === plan.newNode.id || e.to === plan.newNode.id)
            .map((e) => `${e.from}→${e.to}`)
            .sort();
        expect(appliedWires).toEqual(
            [`init→${plan.newNode.id}`, `${plan.newNode.id}→search`].sort()
        );

        // Undo backs out every step (removeNodes, the two re-points, addFragment),
        // restoring the exact pre-merge graph: the pair returns and the pointers
        // name A / B again — the merge is fully reversible.
        act(() => hook.current.history.undo()); // un-remove the pair
        act(() => hook.current.history.undo()); // un-repoint resetOn
        act(() => hook.current.history.undo()); // un-repoint responseFor
        act(() => hook.current.history.undo()); // un-add the merged node

        const restored = hook.current.graph;
        expect(restored.nodes.map((n) => n.id).sort()).toEqual([
            "confirm",
            "confirm_2",
            "init",
            "on_confirm",
            "search",
        ]);
        expect(restored.nodes.some((n) => n.id === plan.newNode.id)).toBe(false);
        const restoredOnConfirm = restored.nodes.find((n) => n.id === "on_confirm")!;
        expect(restoredOnConfirm.responseFor).toBe("confirm");
        expect(restoredOnConfirm.repeat).toEqual({ max: 5, resetOn: "confirm_2" });
    });
});
