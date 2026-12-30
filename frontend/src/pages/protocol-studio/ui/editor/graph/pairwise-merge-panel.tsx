import { useCallback, useMemo, useRef, useState, type CSSProperties } from "react";
import {
    ArrowsPointingInIcon,
    ChevronDownIcon,
    ChevronRightIcon,
    EyeIcon,
    EyeSlashIcon,
    MinusIcon,
    XMarkIcon,
} from "@heroicons/react/24/outline";

import { useDragResize } from "@pages/protocol-studio/hooks/use-drag-resize";
import {
    diffSteps,
    matchesIgnore,
} from "@pages/protocol-studio/ui/editor/flows/merge/semantic-diff";
import {
    initChoices,
    MERGE_SCOPES,
    resolveMerge,
    type MergeChoices,
    type MergedStep,
    type MergeSide,
} from "@pages/protocol-studio/ui/editor/flows/merge/resolve";
import {
    DEFAULT_IGNORE,
    stepFromNode,
    type DeltaClassification,
    type DeltaScope,
    type IgnorePattern,
    type StepDefinition,
    type StepDelta,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";
import type { StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * R5 — the native pairwise two-way diff & merge panel.
 *
 * It opens on the two SAME-role nodes the R4 gesture selected (product decision
 * D3), shows their step definitions side by side, and lets the human pick the
 * surviving value FIELD BY FIELD — choose A or choose B. The panel proposes and
 * previews; it decides nothing: the base is A, and only an explicit B pick
 * overrides it (see {@link resolveMerge}). Nothing auto-resolves.
 *
 * It does NOT touch the graph. Merge hands the resolved {@link MergedStep} and
 * the reviewer's {@link MergeChoices} to `onApply` (R6 folds the pair into one
 * new merged block — decision D1); Cancel closes with no change.
 *
 * Chrome is reused, not invented: the frosted `studio-glass` surface, the
 * `studio-handle` drag-resize bar (the editor's {@link useDragResize}), and the
 * `studio-key` / `studio-well` / `studio-eyebrow` vocabulary. Tone comes from
 * the existing `--studio-ok` / `--studio-warn` / `--studio-error` /
 * `--studio-accent` tokens, so it reads correctly in light and dark.
 */

/** The result handed to R6 when the reviewer confirms the merge. */
export interface PairwiseMergeResult {
    /** The first selected node (side A, the merge base). */
    aId: string;
    /** The second selected node (side B). */
    bId: string;
    /** The resolved merged step: A base, each chosen-B field overriding it. */
    merged: MergedStep;
    /** The reviewer's per-field picks, so R6 can record provenance. */
    choices: MergeChoices;
}

export interface IPairwiseMergePanelProps {
    /** The first selected node id (side A). */
    aId: string;
    /** The second selected node id (side B). */
    bId: string;
    /** The current graph nodes, to resolve `aId` / `bId` against. */
    nodes: readonly StudioNode[];
    /** Confirm: fold the pair into one new merged block. R6 applies to the graph. */
    onApply: (result: PairwiseMergeResult) => void;
    /** Dismiss the panel with no graph change. */
    onCancel: () => void;
}

/** Classification → label + the existing status token its tone borrows. */
const CLASSIFICATION_META: Record<DeltaClassification, { label: string; tone: string }> = {
    "no-change": { label: "Cosmetic", tone: "var(--studio-text-faint)" },
    "additive-safe": { label: "Additive", tone: "var(--studio-warn)" },
    "intent-conflict": { label: "Conflict", tone: "var(--studio-error)" },
};

/** Scope → a human label + whether its picks are field-level or a single whole body. */
const SCOPE_META: Record<DeltaScope, { label: string; code: boolean }> = {
    payload: { label: "Payload", code: false },
    inputs: { label: "Inputs", code: false },
    saveData: { label: "Session writes", code: false },
    generate: { label: "Generate", code: true },
    validate: { label: "Validate", code: true },
};

const PAIRWISE_MIN_WIDTH = 360;
const PAIRWISE_INITIAL_WIDTH = 520;

/** Upper bound for the panel width, for the current window. Module-level + stable. */
const pairwisePanelMaxWidth = (): number => Math.max(PAIRWISE_MIN_WIDTH, window.innerWidth - 120);

/** A compact, single-line rendering of a before/after value with the full text on hover. */
const ValueCell = ({ value, side }: { value: string | undefined; side: MergeSide }) => (
    <code
        className="studio-mono block truncate text-[11px]"
        style={{ color: side === "b" ? "var(--studio-text)" : "var(--studio-text-dim)" }}
        title={value ?? "— (absent)"}
    >
        {value === undefined ? "— absent —" : value || "(empty)"}
    </code>
);

/** The two choose-A / choose-B buttons shared by field rows and code scopes. */
const SideToggle = ({
    side,
    onPick,
    labelA,
    labelB,
}: {
    side: MergeSide;
    onPick: (side: MergeSide) => void;
    labelA: string;
    labelB: string;
}) => (
    <div
        className="flex shrink-0 items-center gap-1"
        role="group"
        aria-label="Choose surviving side"
    >
        <button
            type="button"
            className="studio-key studio-key-xs"
            onClick={() => onPick("a")}
            aria-pressed={side === "a"}
            data-active={side === "a" || undefined}
            title={`Keep ${labelA} (side A)`}
        >
            A
        </button>
        <button
            type="button"
            className="studio-key studio-key-xs"
            onClick={() => onPick("b")}
            aria-pressed={side === "b"}
            data-active={side === "b" || undefined}
            title={`Take ${labelB} (side B)`}
        >
            B
        </button>
    </div>
);

/** One differing field (payload / inputs / saveData leaf): A | B with a per-field pick + skip. */
const FieldRow = ({
    delta,
    side,
    onPick,
    onSkip,
}: {
    delta: StepDelta;
    side: MergeSide;
    onPick: (side: MergeSide) => void;
    onSkip: () => void;
}) => {
    const meta = CLASSIFICATION_META[delta.classification];
    return (
        <li className="studio-well mx-2 my-1.5 px-2 py-2" data-side={side}>
            <div className="flex items-center gap-2">
                <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: meta.tone }}
                    aria-hidden
                />
                <span
                    className="studio-mono studio-text truncate text-[12px]"
                    title={delta.element}
                >
                    {delta.element}
                </span>
                <span
                    className="ml-auto shrink-0 text-[10.5px] font-semibold uppercase"
                    style={{ color: meta.tone }}
                >
                    {meta.label}
                </span>
                <button
                    type="button"
                    className="studio-key studio-key-xs studio-key-icon"
                    onClick={onSkip}
                    aria-label={`Skip ${delta.element} from the compare`}
                    title="Skip this field — hide it from the compare (no graph change)"
                >
                    <EyeSlashIcon />
                </button>
            </div>
            <div className="mt-1.5 grid grid-cols-[1fr_auto] items-center gap-2">
                <div className="grid min-w-0 gap-1">
                    <ValueCell value={delta.before} side="a" />
                    <ValueCell value={delta.after} side="b" />
                </div>
                <SideToggle
                    side={side}
                    onPick={onPick}
                    labelA={delta.before ?? "absent"}
                    labelB={delta.after ?? "absent"}
                />
            </div>
        </li>
    );
};

/** A code scope (generate / validate): one whole-body pick, with the per-element deltas shown. */
const CodeScopeBlock = ({
    scope,
    deltas,
    side,
    onPick,
    onSkip,
}: {
    scope: Extract<DeltaScope, "generate" | "validate">;
    deltas: StepDelta[];
    side: MergeSide;
    onPick: (side: MergeSide) => void;
    onSkip: (delta: StepDelta) => void;
}) => (
    <li className="studio-well mx-2 my-1.5 px-2 py-2" data-side={side}>
        <div className="flex items-center gap-2">
            <span className="studio-text text-[12px] font-semibold">{SCOPE_META[scope].label}</span>
            <span className="studio-text-faint text-[11px]">whole body</span>
            <div className="ml-auto">
                <SideToggle side={side} onPick={onPick} labelA="A's body" labelB="B's body" />
            </div>
        </div>
        <ul className="studio-hairline-t mt-1.5">
            {deltas.map((delta, i) => {
                const meta = CLASSIFICATION_META[delta.classification];
                return (
                    <li
                        key={`${delta.element}:${i}`}
                        className="studio-hairline-b flex items-center gap-2 py-1 last:border-b-0"
                    >
                        <span
                            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ background: meta.tone }}
                            aria-hidden
                        />
                        <span
                            className="studio-mono studio-text-dim truncate text-[11px]"
                            title={delta.element}
                        >
                            {delta.change}: {delta.element}
                        </span>
                        <button
                            type="button"
                            className="studio-key studio-key-xs studio-key-icon ml-auto shrink-0"
                            onClick={() => onSkip(delta)}
                            aria-label={`Skip ${delta.element} from the compare`}
                            title="Skip this element — hide it from the compare"
                        >
                            <EyeSlashIcon />
                        </button>
                    </li>
                );
            })}
        </ul>
    </li>
);

/** The "N fields skipped" disclosure: each skipped delta with an un-skip action. */
const SkippedList = ({
    skipped,
    onUnskip,
}: {
    skipped: StepDelta[];
    onUnskip: (delta: StepDelta) => void;
}) => {
    const [open, setOpen] = useState(false);
    return (
        <div className="studio-hairline-t px-2 py-2">
            <button
                type="button"
                className="studio-key studio-key-sm"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
            >
                <EyeIcon />
                {skipped.length} field{skipped.length === 1 ? "" : "s"} skipped
            </button>
            {open ? (
                <ul className="mt-1.5">
                    {skipped.map((delta, i) => (
                        <li
                            key={`${delta.scope}:${delta.element}:${i}`}
                            className="flex items-center gap-2 py-1"
                        >
                            <span className="studio-text-faint shrink-0 text-[10.5px] uppercase">
                                {SCOPE_META[delta.scope].label}
                            </span>
                            <span
                                className="studio-mono studio-text-dim truncate text-[11px]"
                                title={delta.element}
                            >
                                {delta.element}
                            </span>
                            <button
                                type="button"
                                className="studio-key studio-key-xs ml-auto shrink-0"
                                onClick={() => onUnskip(delta)}
                                title="Un-skip — bring this field back into the compare"
                            >
                                Un-skip
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
};

/** A compact preview of one merged scope's resolved value. */
const PreviewRow = ({ label, value }: { label: string; value: string | undefined }) =>
    value === undefined ? null : (
        <div className="px-1 py-1">
            <p className="studio-eyebrow">{label}</p>
            <pre className="studio-mono studio-text-dim mt-0.5 max-h-24 overflow-auto text-[11px] whitespace-pre-wrap">
                {value || "(empty)"}
            </pre>
        </div>
    );

/** Reads the whole-body pick for a code scope off the choices. */
const codeSide = (
    choices: MergeChoices,
    scope: Extract<DeltaScope, "generate" | "validate">
): MergeSide => (scope === "generate" ? choices.generate : choices.validate);

export const PairwiseMergePanel = ({
    aId,
    bId,
    nodes,
    onApply,
    onCancel,
}: IPairwiseMergePanelProps) => {
    const [minimized, setMinimized] = useState(false);
    const [previewOpen, setPreviewOpen] = useState(false);
    // Which scope sections the reviewer has collapsed. Default is expanded —
    // a scope is collapsed only once it is in this set — so a reviewer can fold
    // e.g. the payload section away instead of scrolling past it.
    const [collapsedScopes, setCollapsedScopes] = useState<ReadonlySet<DeltaScope>>(
        () => new Set()
    );
    // The live ignore list: starts at the default noise filter; skip toggles extend it.
    const [ignore, setIgnore] = useState<readonly IgnorePattern[]>(() => [...DEFAULT_IGNORE]);
    const [choices, setChoices] = useState<MergeChoices>(initChoices);
    const panelRef = useRef<HTMLElement | null>(null);

    const resize = useDragResize({
        targetRef: panelRef,
        cssVar: "--studio-pairwise-w",
        axis: "x",
        direction: 1,
        initial: PAIRWISE_INITIAL_WIDTH,
        min: PAIRWISE_MIN_WIDTH,
        max: pairwisePanelMaxWidth,
    });

    const nodeA = useMemo(() => nodes.find((n) => n.id === aId), [nodes, aId]);
    const nodeB = useMemo(() => nodes.find((n) => n.id === bId), [nodes, bId]);

    const stepA: StepDefinition | null = useMemo(
        () => (nodeA ? stepFromNode(nodeA) : null),
        [nodeA]
    );
    const stepB: StepDefinition | null = useMemo(
        () => (nodeB ? stepFromNode(nodeB) : null),
        [nodeB]
    );

    const diff = useMemo(
        () => (stepA && stepB ? diffSteps(stepA, stepB, { ignore }) : null),
        [stepA, stepB, ignore]
    );

    const merged = useMemo(
        () => (stepA && stepB ? resolveMerge(stepA, stepB, choices) : null),
        [stepA, stepB, choices]
    );

    /** Collapse or re-expand one scope section's body. */
    const toggleScope = useCallback((scope: DeltaScope) => {
        setCollapsedScopes((prev) => {
            const next = new Set(prev);
            if (next.has(scope)) next.delete(scope);
            else next.add(scope);
            return next;
        });
    }, []);

    /** Records a field pick (payload / inputs / saveData leaf). */
    const pickField = useCallback(
        (scope: Exclude<DeltaScope, "generate" | "validate">, element: string, side: MergeSide) => {
            setChoices((prev) => ({ ...prev, [scope]: { ...prev[scope], [element]: side } }));
        },
        []
    );

    /** Records a whole-body pick for a code scope. */
    const pickCode = useCallback(
        (scope: Extract<DeltaScope, "generate" | "validate">, side: MergeSide) => {
            setChoices((prev) => ({ ...prev, [scope]: side }));
        },
        []
    );

    /** Skip a shown delta: add an ignore pattern AND drop its pick so it defaults to A. */
    const skipDelta = useCallback((delta: StepDelta) => {
        setIgnore((prev) => [...prev, { scope: delta.scope, path: delta.element }]);
        if (delta.scope !== "generate" && delta.scope !== "validate") {
            // Capture the narrowed field scope: the control-flow narrowing is lost
            // inside the nested setChoices closure, so bind it here.
            const scope = delta.scope;
            const { element } = delta;
            setChoices((prev) => {
                const scoped = { ...prev[scope] };
                delete scoped[element];
                return { ...prev, [scope]: scoped };
            });
        }
    }, []);

    /** Un-skip a skipped delta: remove every live pattern that targets it. */
    const unskipDelta = useCallback((delta: StepDelta) => {
        setIgnore((prev) => prev.filter((pattern) => !matchesIgnore(delta, pattern)));
    }, []);

    // Group the SHOWN deltas by scope, splitting cosmetic (no-change) ones out so
    // they can be collapsed — the reviewer acts on real differences.
    const byScope = useMemo(() => {
        const map = new Map<DeltaScope, { actionable: StepDelta[]; cosmetic: StepDelta[] }>();
        for (const scope of MERGE_SCOPES) map.set(scope, { actionable: [], cosmetic: [] });
        for (const delta of diff?.deltas ?? []) {
            const bucket = map.get(delta.scope);
            if (!bucket) continue;
            if (delta.classification === "no-change") bucket.cosmetic.push(delta);
            else bucket.actionable.push(delta);
        }
        return map;
    }, [diff]);

    const totalDiffering = diff?.deltas.length ?? 0;
    const skipped = diff?.skipped ?? [];

    const basePosition: CSSProperties = {
        position: "absolute",
        zIndex: 40,
        left: "var(--studio-gap)",
        top: "calc(var(--studio-header-h) + var(--studio-gap) * 2)",
    };

    // Guard: a node id no longer on the graph (e.g. deleted mid-review). Offer a
    // clean exit rather than render a broken compare.
    if (!nodeA || !nodeB || !stepA || !stepB || !diff || !merged) {
        return (
            <section
                className="studio-glass flex items-center gap-2 px-3 py-2"
                style={{ ...basePosition }}
                role="dialog"
                aria-label="Merge nodes"
            >
                <span className="studio-text-dim text-[12px]">
                    One of the selected nodes is no longer on the graph.
                </span>
                <button type="button" className="studio-key studio-key-sm" onClick={onCancel}>
                    Close
                </button>
            </section>
        );
    }

    if (minimized) {
        return (
            <section
                ref={panelRef}
                className="studio-glass flex items-center gap-2 px-3 py-2"
                style={{ ...basePosition }}
                aria-label="Merge nodes (minimized)"
                data-minimized
            >
                <span className="studio-eyebrow">Merge</span>
                <span className="studio-text-dim truncate text-[12px]">
                    {nodeA.id} ↔ {nodeB.id}
                </span>
                <span className="studio-count">{totalDiffering}</span>
                <button
                    type="button"
                    className="studio-key studio-key-sm"
                    onClick={() => setMinimized(false)}
                    aria-label="Restore merge panel"
                >
                    Restore
                </button>
            </section>
        );
    }

    return (
        <section
            ref={panelRef}
            className="studio-glass flex flex-col"
            style={{
                ...basePosition,
                bottom: "var(--studio-gap)",
                width: "var(--studio-pairwise-w, 520px)",
            }}
            role="dialog"
            aria-label="Merge nodes"
            data-resize-size={Math.round(resize.size)}
        >
            <div
                className="studio-handle studio-handle-x studio-handle-x-end"
                aria-label="Resize merge panel"
                title="Drag to resize · double-click to reset"
                {...resize.handleProps}
            />

            <header className="flex items-center gap-3 px-4 pt-3 pb-2">
                <div className="min-w-0 flex-1">
                    <p className="studio-eyebrow">Merge two steps</p>
                    <p className="studio-text-dim truncate text-[12px]">
                        <span className="studio-text">A {nodeA.id}</span>
                        {" ↔ "}
                        <span className="studio-text">B {nodeB.id}</span> · {totalDiffering}{" "}
                        differing
                    </p>
                </div>
                <button
                    type="button"
                    className="studio-key studio-key-icon"
                    onClick={() => setMinimized(true)}
                    aria-label="Minimize merge panel"
                    title="Minimize — keep editing the canvas"
                >
                    <MinusIcon />
                </button>
                <button
                    type="button"
                    className="studio-key studio-key-icon"
                    onClick={onCancel}
                    aria-label="Close merge panel"
                    title="Cancel"
                >
                    <ArrowsPointingInIcon />
                </button>
            </header>

            <div className="min-h-0 flex-1 overflow-auto pb-2">
                {totalDiffering === 0 ? (
                    <p className="studio-text-faint px-4 py-6 text-[12px]">
                        The two steps are identical in every compared field. Merging keeps A.
                    </p>
                ) : (
                    MERGE_SCOPES.map((scope) => {
                        const bucket = byScope.get(scope)!;
                        if (bucket.actionable.length === 0 && bucket.cosmetic.length === 0) {
                            return null;
                        }
                        const meta = SCOPE_META[scope];
                        const expanded = !collapsedScopes.has(scope);
                        const bodyId = `merge-scope-${scope}`;
                        return (
                            <section key={scope} aria-label={meta.label}>
                                <button
                                    type="button"
                                    className="studio-eyebrow flex w-full items-center gap-1.5 px-4 pt-3 pb-1 text-left"
                                    aria-expanded={expanded}
                                    aria-controls={bodyId}
                                    onClick={() => toggleScope(scope)}
                                    title={
                                        expanded ? "Collapse this section" : "Expand this section"
                                    }
                                >
                                    {expanded ? (
                                        <ChevronDownIcon className="h-3 w-3 shrink-0" aria-hidden />
                                    ) : (
                                        <ChevronRightIcon
                                            className="h-3 w-3 shrink-0"
                                            aria-hidden
                                        />
                                    )}
                                    <span>{meta.label}</span>
                                    {!expanded && bucket.actionable.length > 0 ? (
                                        <span className="studio-count ml-auto">
                                            {bucket.actionable.length}
                                        </span>
                                    ) : null}
                                </button>
                                {expanded ? (
                                    meta.code ? (
                                        <ul id={bodyId}>
                                            <CodeScopeBlock
                                                scope={scope as "generate" | "validate"}
                                                deltas={[...bucket.actionable, ...bucket.cosmetic]}
                                                side={codeSide(
                                                    choices,
                                                    scope as "generate" | "validate"
                                                )}
                                                onPick={(side) =>
                                                    pickCode(scope as "generate" | "validate", side)
                                                }
                                                onSkip={skipDelta}
                                            />
                                        </ul>
                                    ) : (
                                        <ul id={bodyId}>
                                            {bucket.actionable.map((delta, i) => (
                                                <FieldRow
                                                    key={`${delta.element}:${i}`}
                                                    delta={delta}
                                                    side={
                                                        choices[
                                                            scope as Exclude<
                                                                DeltaScope,
                                                                "generate" | "validate"
                                                            >
                                                        ][delta.element] ?? "a"
                                                    }
                                                    onPick={(side) =>
                                                        pickField(
                                                            scope as Exclude<
                                                                DeltaScope,
                                                                "generate" | "validate"
                                                            >,
                                                            delta.element,
                                                            side
                                                        )
                                                    }
                                                    onSkip={() => skipDelta(delta)}
                                                />
                                            ))}
                                            {bucket.cosmetic.length > 0 ? (
                                                <li className="studio-text-faint px-4 py-1 text-[11px]">
                                                    {bucket.cosmetic.length} cosmetic difference
                                                    {bucket.cosmetic.length === 1 ? "" : "s"} (no
                                                    effect — kept as A)
                                                </li>
                                            ) : null}
                                        </ul>
                                    )
                                ) : null}
                            </section>
                        );
                    })
                )}

                {skipped.length > 0 ? (
                    <SkippedList skipped={skipped} onUnskip={unskipDelta} />
                ) : null}
            </div>

            <div className="studio-hairline-t px-2 py-2">
                <button
                    type="button"
                    className="studio-key studio-key-sm"
                    onClick={() => setPreviewOpen((v) => !v)}
                    aria-expanded={previewOpen}
                >
                    {previewOpen ? "Hide" : "Preview"} merged result
                </button>
                {previewOpen ? (
                    <div className="studio-well mt-1.5 px-1 py-1">
                        <PreviewRow label="Payload" value={merged.payload} />
                        <PreviewRow label="Inputs" value={merged.inputs} />
                        <PreviewRow
                            label="Session writes"
                            value={
                                merged.saveData
                                    ? JSON.stringify(merged.saveData, null, 2)
                                    : undefined
                            }
                        />
                        <PreviewRow label="Generate" value={merged.generate} />
                        <PreviewRow label="Validate" value={merged.validate} />
                    </div>
                ) : null}
            </div>

            <footer className="studio-hairline-t flex items-center gap-2 px-4 py-3">
                <span className="studio-text-faint text-[11px]">
                    Base A · {totalDiffering} differing · creates one new merged block
                </span>
                <div className="ml-auto flex items-center gap-2">
                    <button type="button" className="studio-key studio-key-sm" onClick={onCancel}>
                        <XMarkIcon />
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="studio-key studio-key-sm"
                        data-active
                        onClick={() => onApply({ aId, bId, merged, choices })}
                    >
                        Merge
                    </button>
                </div>
            </footer>
        </section>
    );
};

export default PairwiseMergePanel;
