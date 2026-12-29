import { useRef, useState, type CSSProperties } from "react";
import {
    ArrowsPointingInIcon,
    CheckIcon,
    ChevronRightIcon,
    ClockIcon,
    DocumentDuplicateIcon,
    MinusIcon,
    XMarkIcon,
} from "@heroicons/react/24/outline";

import { useDragResize } from "@pages/protocol-studio/hooks/use-drag-resize";
import type { MatchStatus } from "@pages/protocol-studio/ui/editor/flows/merge/matcher";
import type {
    MergeNodeState,
    MergeSessionState,
    NodeDecision,
} from "@pages/protocol-studio/ui/editor/flows/merge/session";
import type {
    DeltaClassification,
    StepDelta,
} from "@pages/protocol-studio/ui/editor/flows/merge/types";

/**
 * T6 — the minimizable diff panel.
 *
 * A panel docked over the graph canvas that PRESENTS a merge proposal — one row
 * per incoming node with its api/label, the match status, the (advisory)
 * confidence and the reviewer's current decision — and lets the human act on
 * each node (accept / reject / defer). A row expands to show the semantic delta
 * so the reviewer can see exactly what changed and decide.
 *
 * It is deliberately presentational: it decides nothing. Confidence is rendered
 * as advice, never as an automatic action, and the component applies nothing to
 * the graph — accept only records the decision in the session (T7 writes the
 * accepted value into the graph). The session state is owned above (the
 * editor's `useMergeSession`) so the panel can minimise and restore without
 * losing a single decision.
 *
 * Chrome is reused, not invented: the frosted `studio-glass` surface, the
 * `studio-handle` drag-to-resize bar driven by the editor's {@link useDragResize}
 * hook, and the `studio-key` / `studio-well` / `studio-chip` vocabulary are all
 * the editor's existing panel chrome. No new palette — status and classification
 * tone come from the existing `--studio-ok` / `--studio-warn` / `--studio-error`
 * / `--studio-accent` tokens, so the panel reads correctly in light and dark.
 */
export interface IMergePanelProps {
    /** The in-progress merge session to present (from the editor's `useMergeSession`). */
    session: MergeSessionState;
    /** Record "take the incoming change" for a node. Graph application is T7. */
    onAccept: (nodeId: string) => void;
    /** Record "discard the incoming change" for a node. */
    onReject: (nodeId: string) => void;
    /** Record "keep the divergence unmerged" for a node. */
    onDefer: (nodeId: string) => void;
    /**
     * Copy this node's KEPT change onto its sibling variants (the same step
     * recurring in this session, matched by key). Optional: the action shows
     * only when provided and the node has been accepted. Graph application goes
     * through the editor's own actions (undoable), never from the panel.
     */
    onCopyAcross?: (nodeId: string) => void;
    /** Dismiss the panel (ends the review). */
    onClose?: () => void;
}

/** The id a node is addressed by in every per-node action (its incoming node id). */
const nodeIdOf = (node: MergeNodeState): string => node.proposal.incoming.node.id;

/** Status → label + the existing status token it borrows its tone from. */
const STATUS_META: Record<MatchStatus, { label: string; tone: string }> = {
    matched: { label: "Matched", tone: "var(--studio-ok)" },
    conflict: { label: "Conflict", tone: "var(--studio-error)" },
    new: { label: "New", tone: "var(--studio-accent-ink)" },
};

/** Classification → label + tone. `intent-conflict` borrows the error tone so it stands out. */
const CLASSIFICATION_META: Record<DeltaClassification, { label: string; tone: string }> = {
    "no-change": { label: "No change", tone: "var(--studio-text-faint)" },
    "additive-safe": { label: "Additive", tone: "var(--studio-warn)" },
    "intent-conflict": { label: "Conflict", tone: "var(--studio-error)" },
};

/** Decision → the label shown in the row's decision indicator. */
const DECISION_LABEL: Record<NodeDecision, string> = {
    pending: "Pending",
    accepted: "Accepted",
    rejected: "Rejected",
    deferred: "Deferred",
};

const MERGE_MIN_WIDTH = 320;
const MERGE_INITIAL_WIDTH = 420;

/**
 * Upper bound for the panel width, for the current window. Module-level and
 * stable, as {@link useDragResize} requires.
 */
const mergePanelMaxWidth = (): number => Math.max(MERGE_MIN_WIDTH, window.innerWidth - 120);

/** A small, advisory confidence meter: a percentage plus a bar. Never a decision. */
const ConfidenceMeter = ({ confidence }: { confidence: number }) => {
    const pct = Math.round(confidence * 100);
    return (
        <span
            className="flex items-center gap-1.5"
            role="meter"
            aria-label="match confidence (advisory)"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            title="Advisory confidence — the reviewer decides"
        >
            <span
                className="relative h-1 w-12 overflow-hidden rounded-full"
                style={{ background: "var(--studio-tint)" }}
            >
                <span
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${pct}%`, background: "var(--studio-accent)" }}
                />
            </span>
            <span className="studio-mono studio-text-faint text-[11px]">{pct}%</span>
        </span>
    );
};

/** One classified semantic delta, with its before/after where present. */
const DeltaRow = ({ delta }: { delta: StepDelta }) => {
    const meta = CLASSIFICATION_META[delta.classification];
    return (
        <li className="studio-hairline-b px-3 py-2 last:border-b-0">
            <div className="flex items-center gap-2">
                <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: meta.tone }}
                    aria-hidden
                />
                <span className="studio-mono studio-text truncate text-[12px]">
                    {delta.element}
                </span>
                <span className="studio-text-faint ml-auto shrink-0 text-[11px] uppercase">
                    {delta.scope} · {delta.change}
                </span>
                <span
                    className="shrink-0 text-[11px] font-semibold uppercase"
                    style={{ color: meta.tone }}
                >
                    {meta.label}
                </span>
            </div>
            <p className="studio-text-dim mt-1 text-[11.5px] leading-snug">{delta.reason}</p>
            {delta.before !== undefined || delta.after !== undefined ? (
                <div className="mt-1.5 grid gap-1">
                    {delta.before !== undefined ? (
                        <code className="studio-mono studio-text-faint block truncate text-[11px]">
                            − {delta.before}
                        </code>
                    ) : null}
                    {delta.after !== undefined ? (
                        <code className="studio-mono studio-text block truncate text-[11px]">
                            + {delta.after}
                        </code>
                    ) : null}
                </div>
            ) : null}
        </li>
    );
};

/** One incoming node: its identity, status, advisory confidence, decision + actions. */
const NodeRow = ({
    node,
    expanded,
    onToggle,
    onAccept,
    onReject,
    onDefer,
    onCopyAcross,
}: {
    node: MergeNodeState;
    expanded: boolean;
    onToggle: () => void;
    onAccept: () => void;
    onReject: () => void;
    onDefer: () => void;
    /** Present only when copy-across is available; shown once the node is accepted. */
    onCopyAcross?: () => void;
}) => {
    const { proposal, decision } = node;
    const id = nodeIdOf(node);
    const statusMeta = STATUS_META[proposal.status];
    const deltas = proposal.diff?.deltas ?? [];
    const label = proposal.incoming.node.api || id;

    return (
        <li className="studio-well mx-2 my-1.5" data-decision={decision}>
            <div className="flex items-center gap-2 px-2 py-2">
                <button
                    type="button"
                    className="studio-key studio-key-xs studio-key-icon"
                    onClick={onToggle}
                    aria-expanded={expanded}
                    aria-label={expanded ? `Collapse ${label}` : `Expand ${label} delta`}
                    disabled={deltas.length === 0}
                    title={deltas.length === 0 ? "No semantic delta" : "Show semantic delta"}
                >
                    <ChevronRightIcon
                        style={{ transform: expanded ? "rotate(90deg)" : undefined }}
                    />
                </button>

                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <span className="studio-mono studio-text truncate text-[12.5px]">
                            {label}
                        </span>
                        <span
                            className="shrink-0 text-[11px] font-semibold uppercase"
                            style={{ color: statusMeta.tone }}
                        >
                            {statusMeta.label}
                        </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                        <ConfidenceMeter confidence={proposal.confidence} />
                        <span className="studio-text-faint text-[11px]">·</span>
                        <span className="studio-text-dim text-[11px]">
                            {DECISION_LABEL[decision]}
                        </span>
                    </div>
                </div>
            </div>

            <div className="flex items-center gap-1.5 px-2 pb-2">
                <button
                    type="button"
                    className="studio-key studio-key-sm"
                    onClick={onAccept}
                    aria-pressed={decision === "accepted"}
                    data-active={decision === "accepted" || undefined}
                >
                    <CheckIcon />
                    Accept
                </button>
                <button
                    type="button"
                    className="studio-key studio-key-sm"
                    onClick={onReject}
                    aria-pressed={decision === "rejected"}
                    data-active={decision === "rejected" || undefined}
                >
                    <XMarkIcon />
                    Reject
                </button>
                <button
                    type="button"
                    className="studio-key studio-key-sm"
                    onClick={onDefer}
                    aria-pressed={decision === "deferred"}
                    data-active={decision === "deferred" || undefined}
                >
                    <ClockIcon />
                    Defer
                </button>
                {onCopyAcross && decision === "accepted" ? (
                    <button
                        type="button"
                        className="studio-key studio-key-sm"
                        onClick={onCopyAcross}
                        title="Apply this kept change to sibling variants (same step) in this review"
                    >
                        <DocumentDuplicateIcon />
                        Copy to variants
                    </button>
                ) : null}
                {/* TODO(T6/override): a reviewer value override lands here later. */}
            </div>

            {expanded && deltas.length > 0 ? (
                <ul className="studio-hairline-t">
                    {deltas.map((delta, i) => (
                        <DeltaRow key={`${delta.scope}:${delta.element}:${i}`} delta={delta} />
                    ))}
                </ul>
            ) : null}
        </li>
    );
};

export const MergePanel = ({
    session,
    onAccept,
    onReject,
    onDefer,
    onCopyAcross,
    onClose,
}: IMergePanelProps) => {
    const [minimized, setMinimized] = useState(false);
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
    const panelRef = useRef<HTMLElement | null>(null);

    const resize = useDragResize({
        targetRef: panelRef,
        cssVar: "--studio-merge-w",
        axis: "x",
        // Anchored to the left; dragging the right-edge handle outward grows it.
        direction: 1,
        initial: MERGE_INITIAL_WIDTH,
        min: MERGE_MIN_WIDTH,
        max: mergePanelMaxWidth,
    });

    const toggle = (id: string) =>
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });

    const decided = session.nodes.filter((n) => n.decision !== "pending").length;

    // Positioned over the canvas; left-docked so it never fights the right-hand
    // inspector or the bottom dock. When minimized it shrinks to a small bar
    // that covers only a corner, so the canvas stays fully editable underneath.
    const basePosition: CSSProperties = {
        position: "absolute",
        zIndex: 25,
        left: "var(--studio-gap)",
        top: "calc(var(--studio-header-h) + var(--studio-gap) * 2)",
    };

    if (minimized) {
        return (
            <section
                ref={panelRef}
                className="studio-glass flex items-center gap-2 px-3 py-2"
                style={{ ...basePosition, bottom: "auto" }}
                aria-label="Merge review (minimized)"
                data-minimized
            >
                <span className="studio-eyebrow">Merge</span>
                <span className="studio-text-dim truncate text-[12px]" title={session.title}>
                    {session.title || session.sourceFlowKey || "review"}
                </span>
                <span className="studio-count">
                    {decided}/{session.nodes.length}
                </span>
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
                width: "var(--studio-merge-w, 420px)",
            }}
            aria-label="Merge review"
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
                    <p className="studio-eyebrow">Merge review</p>
                    <p className="studio-text-dim truncate text-[12px]" title={session.title}>
                        <span className="studio-text">{session.title || "Published flow"}</span> ·{" "}
                        {decided}/{session.nodes.length} decided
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
                {onClose ? (
                    <button
                        type="button"
                        className="studio-key studio-key-icon"
                        onClick={onClose}
                        aria-label="Close merge panel"
                        title="Close"
                    >
                        <ArrowsPointingInIcon />
                    </button>
                ) : null}
            </header>

            {session.nodes.length === 0 ? (
                <p className="studio-text-faint px-4 py-6 text-[12px]">
                    Nothing to review — the proposal has no incoming nodes.
                </p>
            ) : (
                <ul className="min-h-0 flex-1 overflow-auto pb-2">
                    {session.nodes.map((node) => {
                        const id = nodeIdOf(node);
                        return (
                            <NodeRow
                                key={id}
                                node={node}
                                expanded={expanded.has(id)}
                                onToggle={() => toggle(id)}
                                onAccept={() => onAccept(id)}
                                onReject={() => onReject(id)}
                                onDefer={() => onDefer(id)}
                                onCopyAcross={onCopyAcross ? () => onCopyAcross(id) : undefined}
                            />
                        );
                    })}
                </ul>
            )}
        </section>
    );
};

export default MergePanel;
