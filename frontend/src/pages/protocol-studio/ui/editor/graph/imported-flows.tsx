import type { CSSProperties } from "react";
import { ArrowsPointingInIcon, Square3Stack3DIcon, TrashIcon } from "@heroicons/react/24/outline";

/**
 * R7 — the imported-flows list.
 *
 * Import is now always a disjoint append (R1) and merging is the native pairwise
 * gesture (R4–R6); the round-1 centre merge-mode banner is gone. In its place
 * this slim, docked list names the published flows imported INTO the current
 * graph, each row offering a jump-to (select + frame its nodes) and a remove
 * (delete its nodes, undoable).
 *
 * It owns no graph state and no merge logic. The editor keeps a session record
 * per import and derives the live entries with {@link deriveImportedFlows}; this
 * component only presents them. Chrome is reused, not invented — the frosted
 * `studio-glass` surface and the `studio-well` / `studio-key` / `studio-eyebrow`
 * vocabulary are the editor's existing panel chrome, themed from `--studio-*`
 * tokens only, so it reads correctly in light and dark.
 */

/** One recorded import: the flow and the ids its nodes were given on insert. */
export interface ImportedFlowRecord {
    /** Unique per insertion, so the same flow imported twice stays two rows. */
    readonly importId: string;
    /** The published flow's key (`usecase::flowId`). */
    readonly flowKey: string;
    /** The flow's title at import time. */
    readonly title: string;
    /** The ids of the nodes this import inserted. */
    readonly nodeIds: readonly string[];
}

/** A derived, still-present import: what the list actually renders. */
export interface ImportedFlow {
    readonly importId: string;
    readonly flowKey: string;
    readonly title: string;
    /** The inserted nodes still present in the graph. */
    readonly presentNodeIds: readonly string[];
    /** How many of the inserted nodes remain. */
    readonly remaining: number;
    /** How many nodes the import originally inserted. */
    readonly inserted: number;
}

/**
 * Derive the live imported-flows list: for each record keep the nodes still in
 * the graph, and drop any record whose nodes are all gone. Pure — so the
 * "shrinks as nodes are removed/merged, then disappears" behaviour is easy to
 * reason about and to unit. Input order is preserved.
 */
export const deriveImportedFlows = (
    records: readonly ImportedFlowRecord[],
    presentIds: ReadonlySet<string>
): ImportedFlow[] =>
    records.reduce<ImportedFlow[]>((out, record) => {
        const presentNodeIds = record.nodeIds.filter((id) => presentIds.has(id));
        if (presentNodeIds.length > 0) {
            out.push({
                importId: record.importId,
                flowKey: record.flowKey,
                title: record.title,
                presentNodeIds,
                remaining: presentNodeIds.length,
                inserted: record.nodeIds.length,
            });
        }
        return out;
    }, []);

/**
 * Drop every record whose nodes a new import has reclaimed. Node ids are reused
 * once a flow is deleted (`toGraphFragment` dedupes only against ids currently on
 * the graph), so without this a deleted import would RESURRECT the instant a
 * later import re-creates one of its ids: `deriveImportedFlows` would match the
 * stale record's ids to the new flow's nodes and show a ghost row sharing nodes
 * with the real one. Returns `records` with every entry that shares an id with
 * `reclaimed` removed. Pure. Call it as each import is recorded, passing the
 * fragment's ids as `reclaimed`.
 */
export const dropReclaimedImports = (
    records: readonly ImportedFlowRecord[],
    reclaimed: ReadonlySet<string>
): ImportedFlowRecord[] =>
    records.filter((record) => !record.nodeIds.some((id) => reclaimed.has(id)));

export interface IImportedFlowsListProps {
    /** The live imported flows (from {@link deriveImportedFlows}). */
    flows: ImportedFlow[];
    /** Select and frame an imported flow's surviving nodes. */
    onJump: (flow: ImportedFlow) => void;
    /** Remove an imported flow's surviving nodes (undoable). */
    onRemove: (flow: ImportedFlow) => void;
}

/** One imported flow: its title, how many of its nodes remain, jump + remove. */
const ImportedFlowRow = ({
    flow,
    onJump,
    onRemove,
}: {
    flow: ImportedFlow;
    onJump: () => void;
    onRemove: () => void;
}) => (
    <li className="studio-well mx-2 my-1.5">
        <div className="flex items-center gap-2 px-2 py-2">
            <Square3Stack3DIcon className="studio-text-faint h-4 w-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
                <span className="studio-text block truncate text-[12.5px]" title={flow.title}>
                    {flow.title}
                </span>
                <span className="studio-text-faint text-[11px]">
                    {flow.remaining}
                    {flow.remaining === flow.inserted ? "" : `/${flow.inserted}`}
                    {flow.remaining === 1 ? " node" : " nodes"}
                </span>
            </div>
            <button
                type="button"
                className="studio-key studio-key-sm studio-key-icon shrink-0"
                onClick={onJump}
                aria-label={`Jump to ${flow.title}`}
                title={`Jump to ${flow.title}`}
            >
                <ArrowsPointingInIcon />
            </button>
            <button
                type="button"
                className="studio-key studio-key-sm studio-key-icon shrink-0"
                onClick={onRemove}
                aria-label={`Remove ${flow.title}`}
                title={`Remove ${flow.title} from the graph`}
            >
                <TrashIcon />
            </button>
        </div>
    </li>
);

export const ImportedFlowsList = ({ flows, onJump, onRemove }: IImportedFlowsListProps) => {
    // Nothing imported (or everything since removed): render nothing, so the
    // canvas stays clear — no empty banner.
    if (flows.length === 0) return null;

    // Docked bottom-left, above the dock bar: clear of the header, the right-hand
    // inspector and the bottom dock. A slim list, not a centre banner.
    const position: CSSProperties = {
        position: "absolute",
        zIndex: 24,
        left: "var(--studio-gap)",
        bottom: "calc(var(--studio-dock-visible) + var(--studio-gap) * 2)",
        width: "min(18rem, calc(100vw - 2 * var(--studio-gap)))",
    };

    return (
        <section
            className="studio-glass flex flex-col"
            style={position}
            aria-label="Imported flows"
            data-imported-flows
        >
            <header className="flex items-center gap-3 px-4 pt-3 pb-2">
                <div className="min-w-0 flex-1">
                    <p className="studio-eyebrow">Imported flows</p>
                    <p className="studio-text-dim truncate text-[12px]">
                        {flows.length} in this graph
                    </p>
                </div>
            </header>

            <ul
                className="min-h-0 overflow-auto pb-2"
                style={{ maxHeight: "min(18rem, 32vh)" }}
                aria-label="Imported flows list"
            >
                {flows.map((flow) => (
                    <ImportedFlowRow
                        key={flow.importId}
                        flow={flow}
                        onJump={() => onJump(flow)}
                        onRemove={() => onRemove(flow)}
                    />
                ))}
            </ul>
        </section>
    );
};

export default ImportedFlowsList;
