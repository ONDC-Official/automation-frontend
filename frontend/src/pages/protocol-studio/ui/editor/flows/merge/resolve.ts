import type {
    DeltaScope,
    StepDefinition,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";

/**
 * R5 — the PURE resolver behind the native pairwise merge panel.
 *
 * It turns the reviewer's per-field A/B picks into one merged step definition,
 * the NEW merged block R6 folds the two originals into (product decision D1).
 * It decides nothing on its own: the base is always side A, and ONLY the fields
 * the reviewer explicitly picked B for override it. A field with no pick — never
 * chosen, or hidden by a skip — stays A. So "human-driven" is enforced by the
 * data: nothing auto-resolves; this helper only assembles the human's choices.
 *
 * It does NOT touch the graph. The panel previews {@link resolveMerge}'s output
 * and hands it to R6 via `onApply`; R6 does the graph apply and edge rewire.
 */

/** Which side of a pairwise merge a field's surviving value comes from. */
export type MergeSide = "a" | "b";

/**
 * The reviewer's picks, as the panel records them.
 *
 * - Field scopes (`payload`, `inputs`, `saveData`) are keyed by the delta's
 *   `element` — a JSON path (`message.order.id`) for payload/inputs, or a key
 *   for saveData. An entry is present only once the reviewer picks a side; an
 *   ABSENT entry (or one left at `"a"`) means "keep A" — the default. When a
 *   field is SKIPPED, the panel drops its entry, so a skipped field is A.
 * - Code scopes (`generate`, `validate`) are a single whole-body pick, because
 *   field-level code picking is out of scope for v1 (the panel still SHOWS the
 *   per-element deltas so the reviewer sees what differs before choosing).
 */
export interface MergeChoices {
    payload: Record<string, MergeSide>;
    inputs: Record<string, MergeSide>;
    saveData: Record<string, MergeSide>;
    generate: MergeSide;
    validate: MergeSide;
}

/**
 * The merged step definition the panel previews and R6 consumes. Structurally a
 * {@link StepDefinition}: R6 writes its fields back onto the new merged node's
 * files / saveData.
 */
export type MergedStep = StepDefinition;

/** Every scope the resolver knows, in the panel's display order. */
export const MERGE_SCOPES: readonly DeltaScope[] = [
    "payload",
    "inputs",
    "saveData",
    "generate",
    "validate",
];

/** A fresh all-A choice set: nothing picked, so {@link resolveMerge} returns A. */
export const initChoices = (): MergeChoices => ({
    payload: {},
    inputs: {},
    saveData: {},
    generate: "a",
    validate: "a",
});

// ─────────────────────────────── JSON path apply ────────────────────────────

/** A path segment: an object key, or an array index. Matches the diff's flatten format. */
type PathSeg = string | number;

/**
 * Parses a flattened path (the diff engine's format: dotted keys, `[n]` array
 * indices — e.g. `message.items[0].id`) into segments. Mirrors how `flatten` in
 * `semantic-diff.ts` builds the path, so a chosen-B path addresses exactly the
 * leaf the delta named.
 */
const parsePath = (path: string): PathSeg[] => {
    const segs: PathSeg[] = [];
    let key = "";
    const flushKey = () => {
        if (key !== "") {
            segs.push(key);
            key = "";
        }
    };
    for (let i = 0; i < path.length; ) {
        const ch = path[i];
        if (ch === ".") {
            flushKey();
            i += 1;
        } else if (ch === "[") {
            flushKey();
            const end = path.indexOf("]", i);
            segs.push(Number(path.slice(i + 1, end)));
            i = end + 1;
        } else {
            key += ch;
            i += 1;
        }
    }
    flushKey();
    return segs;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);

/** Reads the value at `segs`, reporting whether the path exists (so `null`/`false` are kept). */
const readPath = (root: unknown, segs: PathSeg[]): { exists: boolean; value?: unknown } => {
    let cur: unknown = root;
    for (const seg of segs) {
        if (typeof seg === "number") {
            if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) return { exists: false };
            cur = cur[seg];
        } else {
            if (!isPlainObject(cur) || !(seg in cur)) return { exists: false };
            cur = cur[seg];
        }
    }
    return { exists: true, value: cur };
};

/** Coerces `root` to the container type the next segment needs, preserving it when compatible. */
const coerceContainer = (root: unknown, head: PathSeg): Record<string, unknown> | unknown[] => {
    if (typeof head === "number") return Array.isArray(root) ? root : [];
    return isPlainObject(root) ? root : {};
};

/** Returns `root` with `value` written at `segs`, creating intermediate containers. */
const setPath = (root: unknown, segs: PathSeg[], value: unknown): unknown => {
    if (segs.length === 0) return value;
    const [head, ...rest] = segs;
    const container = coerceContainer(root, head);
    if (Array.isArray(container) && typeof head === "number") {
        container[head] = rest.length === 0 ? value : setPath(container[head], rest, value);
    } else if (!Array.isArray(container) && typeof head === "string") {
        container[head] = rest.length === 0 ? value : setPath(container[head], rest, value);
    }
    return container;
};

/**
 * Returns `root` with the leaf at `segs` removed. An array element is spliced
 * out (indices shift — acceptable for the rare case of a removed array item).
 */
const deletePath = (root: unknown, segs: PathSeg[]): unknown => {
    if (segs.length === 0) return undefined;
    const [head, ...rest] = segs;
    if (rest.length === 0) {
        if (typeof head === "number" && Array.isArray(root)) root.splice(head, 1);
        else if (typeof head === "string" && isPlainObject(root)) delete root[head];
        return root;
    }
    const child = readPath(root, [head]);
    if (child.exists) deletePath(child.value, rest);
    return root;
};

const tryParseJson = (s: string | undefined): { ok: true; value: unknown } | { ok: false } => {
    if (s === undefined || s.trim() === "") return { ok: false };
    try {
        return { ok: true, value: JSON.parse(s) };
    } catch {
        return { ok: false };
    }
};

// ──────────────────────────────── per-scope merge ───────────────────────────

/**
 * Merges a JSON scope (payload / inputs). Base is A: with no chosen-B field the
 * ORIGINAL A string is returned verbatim (formatting preserved). Each chosen-B
 * path copies B's value in — or deletes the path when B no longer has it. If
 * either side is not JSON the diff produced a single whole-scope delta, so any
 * chosen-B there means "take B's whole body".
 */
const mergeJsonScope = (
    aStr: string | undefined,
    bStr: string | undefined,
    choiceMap: Record<string, MergeSide>
): string | undefined => {
    const chosenB = Object.keys(choiceMap).filter((path) => choiceMap[path] === "b");
    if (chosenB.length === 0) return aStr;

    const a = tryParseJson(aStr);
    const b = tryParseJson(bStr);
    if (!a.ok || !b.ok) return bStr;

    let root = a.value;
    for (const path of chosenB) {
        const segs = parsePath(path);
        const fromB = readPath(b.value, segs);
        root = fromB.exists ? setPath(root, segs, fromB.value) : deletePath(root, segs);
    }
    return JSON.stringify(root, null, 2);
};

/** Merges the session-key writes by key: base A, each chosen-B key from B (or removed). */
const mergeSaveData = (
    a: Record<string, string> | undefined,
    b: Record<string, string> | undefined,
    choiceMap: Record<string, MergeSide>
): Record<string, string> | undefined => {
    const base: Record<string, string> = { ...(a ?? {}) };
    for (const key of Object.keys(choiceMap)) {
        if (choiceMap[key] !== "b") continue;
        if (b && key in b) base[key] = b[key];
        else delete base[key];
    }
    if (Object.keys(base).length > 0) return base;
    return a !== undefined ? base : undefined;
};

/** A code scope (generate / validate): the chosen whole body. */
const mergeCode = (
    a: string | undefined,
    b: string | undefined,
    side: MergeSide
): string | undefined => (side === "b" ? b : a);

/**
 * Assembles the merged step from A (the base), B, and the reviewer's picks.
 * PURE and total: every field defaults to A; only an explicit `"b"` pick
 * overrides it. The panel previews the result and R6 applies it to the graph.
 */
export const resolveMerge = (
    a: StepDefinition,
    b: StepDefinition,
    choices: MergeChoices
): MergedStep => {
    const merged: MergedStep = {};

    const payload = mergeJsonScope(a.payload, b.payload, choices.payload);
    if (payload !== undefined) merged.payload = payload;

    const inputs = mergeJsonScope(a.inputs, b.inputs, choices.inputs);
    if (inputs !== undefined) merged.inputs = inputs;

    const generate = mergeCode(a.generate, b.generate, choices.generate);
    if (generate !== undefined) merged.generate = generate;

    const validate = mergeCode(a.validate, b.validate, choices.validate);
    if (validate !== undefined) merged.validate = validate;

    const saveData = mergeSaveData(a.saveData, b.saveData, choices.saveData);
    if (saveData !== undefined) merged.saveData = saveData;

    return merged;
};
