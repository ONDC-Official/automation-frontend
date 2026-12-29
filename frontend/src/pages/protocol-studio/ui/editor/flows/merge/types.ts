import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * The semantic-diff engine for the "consolidate published flows" feature.
 *
 * It compares two step definitions by MEANING — not text — and classifies each
 * difference so a human reviewer can decide what to do. The engine only
 * PROPOSES and CLASSIFIES; it never resolves, merges or edits a step. There is
 * deliberately no "auto-fix": every delta is for a person to act on.
 */

/**
 * How a single element differs by meaning.
 * - `no-change`: the element differs only in a way that cannot change the
 *   result — whitespace, or a reorder of independent statements.
 * - `additive-safe`: the element was added and, on its own, only adds to the
 *   step (an extra session key, an extra branch, extra logic) without changing
 *   an existing outcome.
 * - `intent-conflict`: the element changes an existing outcome — a changed
 *   condition, a changed or removed return/value, a removed write — so the two
 *   steps disagree about what should happen. A human must decide.
 */
export type DeltaClassification = "no-change" | "additive-safe" | "intent-conflict";

/** Which part of the step a delta concerns. */
export type DeltaScope =
    /** `StudioNode.files.defaultPayload`, as JSON. */
    | "payload"
    /** `StudioNode.files.inputs`, as JSON. */
    | "inputs"
    /** `StudioNode.saveData`: session-key writes. */
    | "saveData"
    /** `StudioNode.files.generate`: the generate function body. */
    | "generate"
    /** `StudioNode.files.validate`: the validate function body. */
    | "validate";

/** What kind of element a delta is about. */
export type DeltaElementKind =
    /** A field in a JSON payload, addressed by path (e.g. `message.order.id`). */
    | "payload-field"
    /** A session-data write, addressed by its key. */
    | "session-key"
    /** A value produced by the step: a `return` (or `throw`) in generate/validate. */
    | "return"
    /** A branch guard: an `if` / `else if` / `while` / `for` / `switch` condition. */
    | "condition"
    /** Any other top-level statement: a declaration, assignment or call. */
    | "statement";

/** The shape of the change to the element. */
export type DeltaChange = "added" | "removed" | "changed" | "reordered";

/** One classified difference between two steps, for the review UI. */
export interface StepDelta {
    scope: DeltaScope;
    kind: DeltaElementKind;
    /**
     * Identifies the element within its scope: a payload path, a session key,
     * or a synthesised label for a code element (e.g. the normalised condition).
     */
    element: string;
    change: DeltaChange;
    classification: DeltaClassification;
    /** The normalised "before" form; `undefined` when the element was added. */
    before?: string;
    /** The normalised "after" form; `undefined` when the element was removed. */
    after?: string;
    /**
     * Why the engine classified it this way — shown to the human reviewer, who
     * decides. The engine never resolves the delta itself.
     */
    reason: string;
}

/** The result of comparing two steps. */
export interface StepDiff {
    /**
     * Every element that differs by meaning, in a stable order. Empty means the
     * two steps are semantically identical. A diff whose deltas are all
     * `no-change` has no semantic difference (see {@link hasSemanticChange}).
     */
    deltas: StepDelta[];
    /** A roll-up by classification, for the review UI; the human still decides. */
    summary: {
        noChange: number;
        additiveSafe: number;
        intentConflict: number;
    };
}

/**
 * A step as the diff engine sees it: the payload(s), the session-key writes,
 * and the generate/validate code. A structural subset of {@link StudioNode}, so
 * a node can be passed straight in (see {@link stepFromNode}); a published v1
 * step becomes a node via `toGraphFragment` before it reaches here.
 *
 * Every field is optional: a step may define only some of them, and a missing
 * field on one side is treated as "absent" when diffing.
 */
export interface StepDefinition {
    /** `StudioNode.files.defaultPayload` — the default payload, as a JSON source string. */
    payload?: string;
    /** `StudioNode.files.inputs` — the inputs payload, as a JSON source string. */
    inputs?: string;
    /** `StudioNode.files.generate` — the generate function source. */
    generate?: string;
    /** `StudioNode.files.validate` — the validate function source. */
    validate?: string;
    /** `StudioNode.saveData` — session-key writes: `key → JSONPath` / `APPEND#key` / `EVAL#<base64>`. */
    saveData?: Record<string, string>;
}

/** Projects a {@link StudioNode} onto the {@link StepDefinition} the engine diffs. */
export const stepFromNode = (node: Pick<StudioNode, "files" | "saveData">): StepDefinition => ({
    payload: node.files.defaultPayload,
    inputs: node.files.inputs,
    generate: node.files.generate,
    validate: node.files.validate,
    ...(node.saveData ? { saveData: node.saveData } : {}),
});

/**
 * True when the two steps differ by meaning — a safe addition or a conflict.
 * False when they are identical or differ only cosmetically (every delta is
 * `no-change`: whitespace, or a reorder of independent statements).
 */
export const hasSemanticChange = (diff: StepDiff): boolean =>
    diff.deltas.some((delta) => delta.classification !== "no-change");

/**
 * True when the diff has at least one `intent-conflict` — a difference the two
 * steps disagree on that a human must resolve. A diff with only `additive-safe`
 * (and `no-change`) deltas has no conflict.
 */
export const hasConflict = (diff: StepDiff): boolean =>
    diff.deltas.some((delta) => delta.classification === "intent-conflict");
