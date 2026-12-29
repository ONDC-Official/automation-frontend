import { diffSteps } from "@pages/protocol-studio/ui/editor/flows/merge/semantic-diff";
import {
    hasConflict,
    hasSemanticChange,
    type StepDefinition,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";

/** A fully-populated step, so each test varies only one thing. */
const baseStep = (): StepDefinition => ({
    payload: JSON.stringify(
        { context: { action: "select" }, message: { order: { id: "O1" } } },
        null,
        2
    ),
    generate:
        "function generate(payload) {\n" +
        "  const orderId = payload.message.order.id;\n" +
        "  if (payload.context.action === 'select') {\n" +
        "    return { ok: true, orderId };\n" +
        "  }\n" +
        "  return { ok: false };\n" +
        "}",
    validate:
        "function validate(payload) {\n" +
        "  if (payload.message.order.id === undefined) { return false; }\n" +
        "  return true;\n" +
        "}",
    saveData: { orderId: "$.message.order.id" },
});

describe("diffSteps", () => {
    it("reports no delta for identical steps", () => {
        const diff = diffSteps(baseStep(), baseStep());
        expect(diff.deltas).toEqual([]);
        expect(diff.summary).toEqual({ noChange: 0, additiveSafe: 0, intentConflict: 0 });
        expect(hasSemanticChange(diff)).toBe(false);
    });

    it("treats an extra session key as additive-safe", () => {
        const before = baseStep();
        const after = baseStep();
        after.saveData = { ...after.saveData, providerId: "$.message.order.provider.id" };

        const diff = diffSteps(before, after);

        expect(diff.summary).toEqual({ noChange: 0, additiveSafe: 1, intentConflict: 0 });
        const [delta] = diff.deltas;
        expect(delta).toMatchObject({
            scope: "saveData",
            kind: "session-key",
            element: "providerId",
            change: "added",
            classification: "additive-safe",
        });
        // A safe addition is a real (meaningful) difference, but not a conflict.
        expect(hasSemanticChange(diff)).toBe(true);
        expect(hasConflict(diff)).toBe(false);
    });

    it("treats an extra payload field as additive-safe", () => {
        const before = baseStep();
        const after = baseStep();
        after.payload = JSON.stringify(
            { context: { action: "select" }, message: { order: { id: "O1", ttl: "PT30S" } } },
            null,
            2
        );

        const diff = diffSteps(before, after);

        expect(diff.summary).toEqual({ noChange: 0, additiveSafe: 1, intentConflict: 0 });
        expect(diff.deltas[0]).toMatchObject({
            scope: "payload",
            kind: "payload-field",
            element: "message.order.ttl",
            change: "added",
            classification: "additive-safe",
        });
    });

    it("flags a changed return value as an intent-conflict", () => {
        const before = baseStep();
        const after = baseStep();
        after.generate = before.generate!.replace("ok: false", "ok: null");

        const diff = diffSteps(before, after);

        expect(diff.summary.intentConflict).toBe(1);
        expect(diff.summary.additiveSafe).toBe(0);
        expect(diff.deltas[0]).toMatchObject({
            scope: "generate",
            kind: "return",
            change: "changed",
            classification: "intent-conflict",
        });
        expect(hasSemanticChange(diff)).toBe(true);
    });

    it("flags a changed branch condition as an intent-conflict", () => {
        const before = baseStep();
        const after = baseStep();
        after.generate = before.generate!.replace("=== 'select'", "=== 'init'");

        const diff = diffSteps(before, after);

        expect(diff.summary.intentConflict).toBe(1);
        expect(diff.summary.additiveSafe).toBe(0);
        expect(diff.deltas[0]).toMatchObject({
            scope: "generate",
            kind: "condition",
            change: "changed",
            classification: "intent-conflict",
        });
        expect(hasSemanticChange(diff)).toBe(true);
    });

    it("flags a changed payload value as an intent-conflict", () => {
        const before = baseStep();
        const after = baseStep();
        after.payload = JSON.stringify(
            { context: { action: "select" }, message: { order: { id: "O2" } } },
            null,
            2
        );

        const diff = diffSteps(before, after);

        expect(diff.summary.intentConflict).toBe(1);
        expect(diff.deltas[0]).toMatchObject({
            scope: "payload",
            element: "message.order.id",
            change: "changed",
            classification: "intent-conflict",
        });
    });

    it("sees no semantic change when independent statements are reordered", () => {
        const before: StepDefinition = {
            generate:
                "function generate(payload) {\n" +
                "  const id = payload.message.order.id;\n" +
                "  const action = payload.context.action;\n" +
                "  return { id, action };\n" +
                "}",
        };
        const after: StepDefinition = {
            generate:
                "function generate(payload) {\n" +
                "  const action = payload.context.action;\n" +
                "  const id = payload.message.order.id;\n" +
                "  return { id, action };\n" +
                "}",
        };

        const diff = diffSteps(before, after);

        expect(hasSemanticChange(diff)).toBe(false);
        expect(diff.summary.intentConflict).toBe(0);
        expect(diff.summary.additiveSafe).toBe(0);
        expect(diff.deltas.every((d) => d.classification === "no-change")).toBe(true);
    });

    it("sees no semantic change when only whitespace and comments differ", () => {
        const before = baseStep();
        const after = baseStep();
        after.generate = `// adds the order id\n${before.generate!.replace(/\n/g, "\n   ")}`;

        const diff = diffSteps(before, after);

        expect(hasSemanticChange(diff)).toBe(false);
    });

    it("ignores JSON key order and formatting in the payload", () => {
        const before = baseStep();
        const after = baseStep();
        after.payload = '{"message":{"order":{"id":"O1"}},"context":{"action":"select"}}';

        const diff = diffSteps(before, after);

        expect(diff.deltas).toEqual([]);
    });

    it("treats an added branch as additive-safe but its new return as a conflict", () => {
        const before = baseStep();
        const after = baseStep();
        // A brand-new branch that also introduces a new produced value.
        after.generate = before.generate!.replace(
            "return { ok: false };",
            "if (payload.context.action === 'cancel') { return { ok: false, cancelled: true }; }\n  return { ok: false };"
        );

        const diff = diffSteps(before, after);

        const classes = diff.deltas.map((d) => `${d.kind}:${d.classification}`);
        expect(classes).toContain("condition:additive-safe");
        expect(classes).toContain("return:intent-conflict");
        expect(hasSemanticChange(diff)).toBe(true);
    });
});
