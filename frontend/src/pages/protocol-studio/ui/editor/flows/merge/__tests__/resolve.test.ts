import {
    initChoices,
    resolveMerge,
    type MergeChoices,
} from "@pages/protocol-studio/ui/editor/flows/merge/resolve";
import type { StepDefinition } from "@pages/protocol-studio/ui/editor/flows/merge/types";

/**
 * The resolver is the contract R6 relies on, so it is tested hard: base-A
 * default, chosen-B field override, skip/undecided → A, whole-body code choice,
 * same-key saveData choice, add/remove paths, and the non-JSON fallback.
 */

const json = (value: unknown): string => JSON.stringify(value, null, 2);

const choices = (over: Partial<MergeChoices> = {}): MergeChoices => ({
    ...initChoices(),
    ...over,
});

describe("resolveMerge", () => {
    it("defaults every field to A when nothing is picked", () => {
        const a: StepDefinition = {
            payload: json({ message: { order: { id: "A1" } } }),
            inputs: json({ amount: 10 }),
            generate: "return a;",
            validate: "return true;",
            saveData: { orderId: "$.message.order.id" },
        };
        const b: StepDefinition = {
            payload: json({ message: { order: { id: "B1" } } }),
            inputs: json({ amount: 20 }),
            generate: "return b;",
            validate: "return false;",
            saveData: { orderId: "$.different.path" },
        };

        const merged = resolveMerge(a, b, initChoices());

        // Base is A, verbatim — same string object identity for the JSON scopes.
        expect(merged.payload).toBe(a.payload);
        expect(merged.inputs).toBe(a.inputs);
        expect(merged.generate).toBe("return a;");
        expect(merged.validate).toBe("return true;");
        expect(merged.saveData).toEqual({ orderId: "$.message.order.id" });
    });

    it("lets a chosen-B payload field override A's value, keeping the rest A", () => {
        const a: StepDefinition = {
            payload: json({ message: { order: { id: "A1", type: "DELIVERY" } } }),
        };
        const b: StepDefinition = {
            payload: json({ message: { order: { id: "B1", type: "DELIVERY" } } }),
        };

        const merged = resolveMerge(a, b, choices({ payload: { "message.order.id": "b" } }));

        expect(JSON.parse(merged.payload!)).toEqual({
            message: { order: { id: "B1", type: "DELIVERY" } },
        });
    });

    it("keeps A for a field that differs but was left undecided (skip → A)", () => {
        const a: StepDefinition = { payload: json({ x: 1, y: 2 }) };
        const b: StepDefinition = { payload: json({ x: 9, y: 8 }) };

        // Only `x` is picked; `y` differs but has no entry (undecided / skipped).
        const merged = resolveMerge(a, b, choices({ payload: { x: "b" } }));

        expect(JSON.parse(merged.payload!)).toEqual({ x: 9, y: 2 });
    });

    it("treats an explicit 'a' pick the same as no pick", () => {
        const a: StepDefinition = { payload: json({ x: 1 }) };
        const b: StepDefinition = { payload: json({ x: 9 }) };

        const merged = resolveMerge(a, b, choices({ payload: { x: "a" } }));

        expect(merged.payload).toBe(a.payload);
    });

    it("adds a B-only payload field when chosen, and removes an A-only field when chosen", () => {
        const a: StepDefinition = { payload: json({ keep: 1, dropMe: 2 }) };
        const b: StepDefinition = { payload: json({ keep: 1, added: 3 }) };

        const merged = resolveMerge(a, b, choices({ payload: { added: "b", dropMe: "b" } }));

        // `added` exists only in B → added; `dropMe` exists only in A → removed.
        expect(JSON.parse(merged.payload!)).toEqual({ keep: 1, added: 3 });
    });

    it("overrides a nested array element path from B", () => {
        const a: StepDefinition = { payload: json({ items: [{ id: "a0" }, { id: "a1" }] }) };
        const b: StepDefinition = { payload: json({ items: [{ id: "a0" }, { id: "b1" }] }) };

        const merged = resolveMerge(a, b, choices({ payload: { "items[1].id": "b" } }));

        expect(JSON.parse(merged.payload!)).toEqual({ items: [{ id: "a0" }, { id: "b1" }] });
    });

    it("takes the whole code body for a chosen code scope", () => {
        const a: StepDefinition = { generate: "return 1;", validate: "return ok;" };
        const b: StepDefinition = { generate: "return 2;", validate: "return bad;" };

        const merged = resolveMerge(a, b, choices({ generate: "b" }));

        // generate switches to B as a whole body; validate stays A (default).
        expect(merged.generate).toBe("return 2;");
        expect(merged.validate).toBe("return ok;");
    });

    it("picks a same-key saveData write from the chosen side", () => {
        const a: StepDefinition = { saveData: { key: "$.a.path", other: "$.keep" } };
        const b: StepDefinition = { saveData: { key: "$.b.path", other: "$.keep" } };

        const merged = resolveMerge(a, b, choices({ saveData: { key: "b" } }));

        expect(merged.saveData).toEqual({ key: "$.b.path", other: "$.keep" });
    });

    it("adds a B-only saveData key and removes an A-only key when chosen", () => {
        const a: StepDefinition = { saveData: { keep: "$.k", gone: "$.g" } };
        const b: StepDefinition = { saveData: { keep: "$.k", fresh: "$.f" } };

        const merged = resolveMerge(a, b, choices({ saveData: { fresh: "b", gone: "b" } }));

        expect(merged.saveData).toEqual({ keep: "$.k", fresh: "$.f" });
    });

    it("falls back to B's whole body when a chosen scope is not valid JSON", () => {
        const a: StepDefinition = { payload: "not json {" };
        const b: StepDefinition = { payload: "also not json }" };

        // The diff yields a single whole-scope delta keyed by the scope name.
        const merged = resolveMerge(a, b, choices({ payload: { payload: "b" } }));

        expect(merged.payload).toBe("also not json }");
    });

    it("does not mutate A's input definition", () => {
        const payloadStr = json({ message: { id: "A" } });
        const a: StepDefinition = { payload: payloadStr };
        const b: StepDefinition = { payload: json({ message: { id: "B" } }) };

        resolveMerge(a, b, choices({ payload: { "message.id": "b" } }));

        // The original string is untouched (resolve parses a copy).
        expect(a.payload).toBe(payloadStr);
        expect(JSON.parse(a.payload!)).toEqual({ message: { id: "A" } });
    });
});
