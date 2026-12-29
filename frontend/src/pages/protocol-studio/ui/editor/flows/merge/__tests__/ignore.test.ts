import {
    diffSteps,
    matchesIgnore,
} from "@pages/protocol-studio/ui/editor/flows/merge/semantic-diff";
import {
    DEFAULT_IGNORE,
    hasConflict,
    hasSemanticChange,
    type IgnorePattern,
    type StepDefinition,
    type StepDelta,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";

/**
 * A step whose payload carries both ONDC envelope metadata (noise) and a real
 * business field, so a test can change each independently.
 */
const payloadStep = (over: {
    timestamp: string;
    messageId: string;
    orderId: string;
}): StepDefinition => ({
    payload: JSON.stringify(
        {
            context: { action: "select", timestamp: over.timestamp, message_id: over.messageId },
            message: { order: { id: over.orderId } },
        },
        null,
        2
    ),
});

const base = (): StepDefinition =>
    payloadStep({ timestamp: "2024-01-01T00:00:00Z", messageId: "M1", orderId: "O1" });

describe("diffSteps — skip-field ignore config", () => {
    it("moves an ignored path out of `deltas` and into `skipped`", () => {
        const before = base();
        // Only the (ignored) context.timestamp changes.
        const after = payloadStep({
            timestamp: "2024-06-30T12:00:00Z",
            messageId: "M1",
            orderId: "O1",
        });

        const diff = diffSteps(before, after, { ignore: DEFAULT_IGNORE });

        // Nothing shown, so no change / conflict is triggered…
        expect(diff.deltas).toEqual([]);
        expect(diff.summary).toEqual({ noChange: 0, additiveSafe: 0, intentConflict: 0 });
        expect(hasSemanticChange(diff)).toBe(false);
        expect(hasConflict(diff)).toBe(false);
        // …but the hidden delta is recorded for the panel.
        expect(diff.skipped).toHaveLength(1);
        expect(diff.skipped?.[0]).toMatchObject({
            scope: "payload",
            element: "context.timestamp",
            change: "changed",
            classification: "intent-conflict",
        });
    });

    it("hides ALL ignored differences in a step when that is all that changed", () => {
        const before = base();
        const after = payloadStep({
            timestamp: "2024-06-30T12:00:00Z",
            messageId: "M2",
            orderId: "O1",
        });

        const diff = diffSteps(before, after, { ignore: DEFAULT_IGNORE });

        // timestamp + message_id both moved to `skipped`; the step reads clean.
        expect(hasSemanticChange(diff)).toBe(false);
        expect(diff.deltas).toEqual([]);
        expect(diff.skipped?.map((d: StepDelta) => d.element).sort()).toEqual([
            "context.message_id",
            "context.timestamp",
        ]);
    });

    it("still surfaces a real business-field change alongside an ignored one", () => {
        const before = base();
        // Both the ignored timestamp AND the real order id change.
        const after = payloadStep({
            timestamp: "2024-06-30T12:00:00Z",
            messageId: "M1",
            orderId: "O2",
        });

        const diff = diffSteps(before, after, { ignore: DEFAULT_IGNORE });

        // The business change remains a conflict in `deltas`…
        expect(hasConflict(diff)).toBe(true);
        expect(diff.deltas).toHaveLength(1);
        expect(diff.deltas[0]).toMatchObject({
            scope: "payload",
            element: "message.order.id",
            change: "changed",
            classification: "intent-conflict",
        });
        // …while the timestamp noise is skipped, not counted.
        expect(diff.summary.intentConflict).toBe(1);
        expect(diff.skipped?.map((d: StepDelta) => d.element)).toEqual(["context.timestamp"]);
    });

    it("honours a custom ignore path (prefix) and surfaces it again once removed", () => {
        const before: StepDefinition = {
            payload: JSON.stringify({ meta: { a: 1, b: 2 }, message: { order: { id: "O1" } } }),
        };
        const after: StepDefinition = {
            payload: JSON.stringify({ meta: { a: 9, b: 8 }, message: { order: { id: "O2" } } }),
        };

        // A prefix pattern hides the whole `meta` sub-tree, leaving the business
        // change visible.
        const filtered = diffSteps(before, after, { ignore: [{ path: "meta" }] });
        expect(filtered.deltas.map((d) => d.element)).toEqual(["message.order.id"]);
        expect(filtered.skipped?.map((d) => d.element).sort()).toEqual(["meta.a", "meta.b"]);

        // Remove the ignore → the fields surface again (regression guard).
        const unfiltered = diffSteps(before, after, { ignore: [] });
        expect(unfiltered.deltas.map((d) => d.element).sort()).toEqual([
            "message.order.id",
            "meta.a",
            "meta.b",
        ]);
        expect(unfiltered.skipped).toBeUndefined();
    });

    it("scope-restricts a pattern: only the named scope is affected", () => {
        const before: StepDefinition = {
            payload: JSON.stringify({ note: "a" }),
            inputs: JSON.stringify({ note: "a" }),
        };
        const after: StepDefinition = {
            payload: JSON.stringify({ note: "b" }),
            inputs: JSON.stringify({ note: "b" }),
        };

        // Ignore `note` ONLY in the payload — the inputs copy stays visible.
        const diff = diffSteps(before, after, { ignore: [{ scope: "payload", path: "note" }] });

        expect(diff.deltas).toHaveLength(1);
        expect(diff.deltas[0]).toMatchObject({ scope: "inputs", element: "note" });
        expect(diff.skipped).toHaveLength(1);
        expect(diff.skipped?.[0]).toMatchObject({ scope: "payload", element: "note" });
    });

    it("hasSemanticChange is false when a step's only differences are all ignored", () => {
        const before = base();
        const after = payloadStep({
            timestamp: "2099-01-01T00:00:00Z",
            messageId: "DIFFERENT",
            orderId: "O1",
        });

        const diff = diffSteps(before, after, { ignore: DEFAULT_IGNORE });

        expect(hasSemanticChange(diff)).toBe(false);
    });

    describe("regression: absent / empty ignore is identical to today", () => {
        const before = base();
        const after = payloadStep({
            timestamp: "2024-06-30T12:00:00Z",
            messageId: "M2",
            orderId: "O2",
        });

        it("no options → everything shown, no `skipped`", () => {
            const diff = diffSteps(before, after);
            // timestamp + message_id + order id all present as deltas.
            expect(diff.deltas.map((d) => d.element).sort()).toEqual([
                "context.message_id",
                "context.timestamp",
                "message.order.id",
            ]);
            expect(diff.skipped).toBeUndefined();
        });

        it("explicit empty ignore list is byte-for-byte equal to no options", () => {
            expect(diffSteps(before, after, { ignore: [] })).toEqual(diffSteps(before, after));
            expect(diffSteps(before, after, {})).toEqual(diffSteps(before, after));
        });

        it("a config that matches nothing leaves `skipped` undefined", () => {
            const diff = diffSteps(before, after, { ignore: [{ path: "nothing.here" }] });
            expect(diff.skipped).toBeUndefined();
            expect(diff).toEqual(diffSteps(before, after));
        });
    });
});

describe("matchesIgnore — predicate prefix / exact / scope behaviour", () => {
    const delta = (scope: StepDelta["scope"], element: string): StepDelta => ({
        scope,
        kind: "payload-field",
        element,
        change: "changed",
        classification: "intent-conflict",
        reason: "test",
    });

    const match = (
        element: string,
        pattern: IgnorePattern,
        scope: StepDelta["scope"] = "payload"
    ) => matchesIgnore(delta(scope, element), pattern);

    it("matches an EXACT path", () => {
        expect(match("context.timestamp", { path: "context.timestamp" })).toBe(true);
    });

    it("matches a NESTED path on a `.` boundary (prefix targets the sub-tree)", () => {
        expect(match("context.timestamp", { path: "context" })).toBe(true);
        expect(match("context.message_id", { path: "context" })).toBe(true);
    });

    it("matches a NESTED path on a `[` boundary (array index)", () => {
        expect(match("items[0]", { path: "items" })).toBe(true);
        expect(match("items[0].id", { path: "items" })).toBe(true);
    });

    it("does NOT match a sibling that merely shares a prefix string", () => {
        expect(match("contextual", { path: "context" })).toBe(false);
        expect(match("context_id", { path: "context" })).toBe(false);
    });

    it("does NOT match a shorter or unrelated path", () => {
        expect(match("context", { path: "context.timestamp" })).toBe(false);
        expect(match("message.order.id", { path: "context" })).toBe(false);
    });

    it("respects scope: a scoped pattern only matches its own scope", () => {
        expect(match("note", { scope: "payload", path: "note" }, "payload")).toBe(true);
        expect(match("note", { scope: "payload", path: "note" }, "inputs")).toBe(false);
    });

    it("a pattern with no scope matches the path in ANY scope", () => {
        expect(match("note", { path: "note" }, "payload")).toBe(true);
        expect(match("note", { path: "note" }, "inputs")).toBe(true);
        expect(match("note", { path: "note" }, "saveData")).toBe(true);
    });

    it("an empty path targets nothing", () => {
        expect(match("context.timestamp", { path: "" })).toBe(false);
        expect(match("", { path: "" })).toBe(false);
    });
});
