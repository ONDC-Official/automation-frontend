import type { CSSProperties } from "react";
import {
    ArrowPathIcon,
    ArrowRightIcon,
    ArrowUturnLeftIcon,
    CheckCircleIcon,
    QueueListIcon,
} from "@heroicons/react/24/outline";

import type { PublishedFlow } from "@pages/protocol-studio/ui/editor/types";

/**
 * T9 — Protocol merge MODE (a mode within the Protocol stage, not a fifth stage).
 *
 * The Protocol stage stays a single tab. While a merge/import is active the
 * editor enters *merge mode*: this component renders an unmistakable merge-mode
 * affordance (the mode indicator + a clean way to leave) together with a small
 * queue of the published flows still to overlay. It is shown ONLY while merge
 * mode is active; when it is not, normal Protocol editing is unchanged.
 *
 * It owns no merge logic and no session state. The diff panel (T6
 * `MergePanel`) still presents the active proposal; this component only drives
 * which flow is overlaid next — each start wraps the editor's existing
 * `beginMerge`. The reviewer advances flow by flow: {@link overlaidKeys} tracks
 * what has been overlaid in this session so the queue shows progress and points
 * at the next flow.
 *
 * Chrome is reused, not invented: the frosted `studio-glass` surface and the
 * `studio-eyebrow` / `studio-key` / `studio-well` / `studio-count` vocabulary
 * are the editor's existing panel chrome. No new palette — the mode accent and
 * the "overlaid" tick borrow the existing `--studio-accent` / `--studio-ok`
 * tokens, so it reads correctly in light and dark.
 */
export interface IMergeModeProps {
    /**
     * Whether merge mode is active. The component renders nothing when false,
     * so entering/leaving the mode simply toggles its own visibility.
     */
    active: boolean;
    /** Published flows available to overlay (from `usePublishedFlows`). */
    flows: PublishedFlow[];
    /** Keys of flows already overlaid in THIS merge-mode session. */
    overlaidKeys: ReadonlySet<string>;
    /** The flow currently under review (`session.sourceFlowKey`), or null. */
    activeKey: string | null;
    /** Start/advance to overlaying a flow for review — wraps `beginMerge`. */
    onStartFlow: (flow: PublishedFlow) => void;
    /** Leave merge mode and return to ordinary Protocol editing. */
    onExit: () => void;
    /** Published flows still loading (advisory). */
    isLoading?: boolean;
    /** Published flows failed to load (advisory). */
    isError?: boolean;
    /** Retry loading the published flows. */
    onRetry?: () => void;
}

/** A flow's place in the queue, which fixes how its row reads and behaves. */
type QueueStatus = "reviewing" | "overlaid" | "next" | "waiting";

const STATUS_LABEL: Record<QueueStatus, string> = {
    reviewing: "Reviewing",
    overlaid: "Overlaid",
    next: "Next",
    waiting: "Queued",
};

/** One flow in the queue: its title, where it stands, and its start affordance. */
const QueueRow = ({
    flow,
    status,
    onStart,
}: {
    flow: PublishedFlow;
    status: QueueStatus;
    onStart: () => void;
}) => {
    const isReviewing = status === "reviewing";
    const isOverlaid = status === "overlaid";
    const isNext = status === "next";

    return (
        <li className="studio-well mx-2 my-1.5" data-status={status}>
            <div className="flex items-center gap-2 px-2 py-2">
                {isOverlaid ? (
                    <CheckCircleIcon
                        className="h-4 w-4 shrink-0"
                        style={{ color: "var(--studio-ok)" }}
                        aria-hidden
                    />
                ) : (
                    <QueueListIcon className="studio-text-faint h-4 w-4 shrink-0" aria-hidden />
                )}

                <div className="min-w-0 flex-1">
                    <span className="studio-text block truncate text-[12.5px]" title={flow.title}>
                        {flow.title}
                    </span>
                    <span
                        className="text-[11px] font-semibold uppercase"
                        style={{
                            color: isReviewing
                                ? "var(--studio-accent-ink)"
                                : isOverlaid
                                  ? "var(--studio-ok)"
                                  : "var(--studio-text-faint)",
                        }}
                    >
                        {STATUS_LABEL[status]}
                    </span>
                </div>

                {isReviewing ? null : (
                    <button
                        type="button"
                        className="studio-key studio-key-sm shrink-0"
                        onClick={onStart}
                        data-active={isNext || undefined}
                        title={
                            isOverlaid
                                ? `Review ${flow.title} again`
                                : `Overlay ${flow.title} for review`
                        }
                    >
                        {isOverlaid ? <ArrowPathIcon /> : <ArrowRightIcon />}
                        {isOverlaid ? "Again" : isNext ? "Start" : "Overlay"}
                    </button>
                )}
            </div>
        </li>
    );
};

/**
 * Classify every flow for the queue in one pass: the one under review, the ones
 * already overlaid, then the first remaining flow as "next" and the rest as
 * waiting. A pure helper so the ordering/advance logic is easy to reason about.
 */
const classifyQueue = (
    flows: PublishedFlow[],
    overlaidKeys: ReadonlySet<string>,
    activeKey: string | null
): { flow: PublishedFlow; status: QueueStatus }[] => {
    let nextTaken = false;
    return flows.map((flow) => {
        if (flow.key === activeKey) return { flow, status: "reviewing" as const };
        if (overlaidKeys.has(flow.key)) return { flow, status: "overlaid" as const };
        if (!nextTaken) {
            nextTaken = true;
            return { flow, status: "next" as const };
        }
        return { flow, status: "waiting" as const };
    });
};

export const MergeMode = ({
    active,
    flows,
    overlaidKeys,
    activeKey,
    onStartFlow,
    onExit,
    isLoading,
    isError,
    onRetry,
}: IMergeModeProps) => {
    // The mode (and so its affordance + queue) exists ONLY while active: when it
    // is not, this renders nothing and ordinary Protocol editing is untouched.
    if (!active) return null;

    const rows = classifyQueue(flows, overlaidKeys, activeKey);
    // Progress counts every flow overlaid this session — including the one under
    // review, which has already been overlaid onto the graph.
    const overlaidCount = flows.filter((flow) => overlaidKeys.has(flow.key)).length;

    // Top-centred over the canvas: clear of the left-docked diff panel and the
    // right-hand inspector. A mode banner, not a stage — the stage bar is
    // unchanged.
    const position: CSSProperties = {
        position: "absolute",
        zIndex: 26,
        left: "50%",
        transform: "translateX(-50%)",
        top: "calc(var(--studio-header-h) + var(--studio-gap) * 2)",
        width: "min(20rem, calc(100vw - 2 * var(--studio-gap)))",
    };

    return (
        <section
            className="studio-glass flex flex-col"
            style={position}
            aria-label="Merge mode"
            data-merge-mode
        >
            <header className="flex items-center gap-3 px-4 pt-3 pb-2">
                <div className="min-w-0 flex-1">
                    <p className="studio-eyebrow" style={{ color: "var(--studio-accent-ink)" }}>
                        Merge mode
                    </p>
                    <p className="studio-text-dim truncate text-[12px]">
                        Overlaying published flows · {overlaidCount}/{flows.length} overlaid
                    </p>
                </div>
                <button
                    type="button"
                    className="studio-key studio-key-sm shrink-0"
                    onClick={onExit}
                    aria-label="Exit merge mode"
                    title="Exit merge mode — back to normal Protocol editing"
                >
                    <ArrowUturnLeftIcon />
                    Exit
                </button>
            </header>

            {isError ? (
                <div className="flex items-center gap-2 px-4 py-3">
                    <span className="studio-text-faint text-[12px]">
                        Couldn’t load published flows.
                    </span>
                    {onRetry ? (
                        <button
                            type="button"
                            className="studio-key studio-key-sm"
                            onClick={onRetry}
                        >
                            Retry
                        </button>
                    ) : null}
                </div>
            ) : isLoading && flows.length === 0 ? (
                <p className="studio-text-faint px-4 py-6 text-[12px]">Loading published flows…</p>
            ) : flows.length === 0 ? (
                <p className="studio-text-faint px-4 py-6 text-[12px]">
                    No published flows to overlay.
                </p>
            ) : (
                <ul
                    className="min-h-0 overflow-auto pb-2"
                    style={{ maxHeight: "min(22rem, 40vh)" }}
                    aria-label="Published flow queue"
                >
                    {rows.map(({ flow, status }) => (
                        <QueueRow
                            key={flow.key}
                            flow={flow}
                            status={status}
                            onStart={() => onStartFlow(flow)}
                        />
                    ))}
                </ul>
            )}
        </section>
    );
};

export default MergeMode;
