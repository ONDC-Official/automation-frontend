import { Dialog as DialogPrimitive } from "radix-ui";
import {
    ArrowsPointingInIcon,
    RectangleStackIcon,
    Square2StackIcon,
    XMarkIcon,
} from "@heroicons/react/24/outline";

import type { PublishedFlow } from "@pages/protocol-studio/ui/editor/types";

export interface IInsertFlowChoiceProps {
    /** The flow the user picked to insert, or null when the dialog is closed. */
    flow: PublishedFlow | null;
    /** The editor root: the popup portals into it, so it keeps the Studio theme and fullscreen. */
    container: HTMLElement | null;
    onClose: () => void;
    /**
     * Review & merge the flow onto the protocol — one reviewable graph.
     * Routes to the merge seam (`beginMerge`); the session + diff panel land in T4/T6.
     */
    onMerge: () => void;
    /** Import the flow as a disjoint alternative — today's behaviour (fragment + append). */
    onDisjoint: () => void;
}

/**
 * Asks how a picked published flow should join the graph: reviewed and merged
 * onto the protocol, or dropped in as a disjoint alternative (today's
 * behaviour). Cancel does nothing. The merge decision is the human's — this
 * dialog only records the choice; it builds no merge UI itself.
 */
export const InsertFlowChoiceDialog = ({
    flow,
    container,
    onClose,
    onMerge,
    onDisjoint,
}: IInsertFlowChoiceProps) => {
    if (!flow) return null;
    return (
        <DialogPrimitive.Root open onOpenChange={(next) => !next && onClose()}>
            <DialogPrimitive.Portal container={container}>
                <DialogPrimitive.Overlay className="studio-dialog-overlay" />
                <DialogPrimitive.Content className="studio-glass studio-form-dialog nokey">
                    <header className="flex items-center gap-3 px-4 pt-3 pb-2">
                        <RectangleStackIcon
                            className="studio-code-dialog-icon"
                            aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                            <DialogPrimitive.Title className="studio-code-dialog-title truncate">
                                Insert “{flow.title}”
                            </DialogPrimitive.Title>
                            <DialogPrimitive.Description className="studio-text-dim truncate text-[12px]">
                                How should this published flow join your protocol?
                            </DialogPrimitive.Description>
                        </div>
                        <DialogPrimitive.Close
                            className="studio-key studio-key-icon"
                            aria-label="Close"
                            title="Close"
                        >
                            <XMarkIcon />
                        </DialogPrimitive.Close>
                    </header>

                    <div className="studio-form-dialog-body">
                        <div className="bp-props-section">
                            <button
                                type="button"
                                className="studio-key flex w-full items-start gap-3 px-3 py-2.5 text-left"
                                data-action="insert-merge"
                                onClick={onMerge}
                            >
                                <ArrowsPointingInIcon className="studio-code-dialog-icon mt-0.5 shrink-0" />
                                <span className="min-w-0 flex-1">
                                    <span className="block font-semibold">
                                        Review &amp; merge onto the protocol
                                    </span>
                                    <span className="studio-text-faint block text-[11.5px]">
                                        Fold its steps into your graph, deciding step by step what
                                        to keep — one reviewable protocol.
                                    </span>
                                </span>
                            </button>
                            <button
                                type="button"
                                className="studio-key flex w-full items-start gap-3 px-3 py-2.5 text-left"
                                data-action="insert-disjoint"
                                onClick={onDisjoint}
                            >
                                <Square2StackIcon className="studio-code-dialog-icon mt-0.5 shrink-0" />
                                <span className="min-w-0 flex-1">
                                    <span className="block font-semibold">
                                        Import as a disjoint alternative
                                    </span>
                                    <span className="studio-text-faint block text-[11.5px]">
                                        Drop the flow onto the canvas as its own separate nodes,
                                        unconnected to the rest.
                                    </span>
                                </span>
                            </button>
                        </div>
                    </div>

                    <footer className="flex items-center justify-end gap-2 px-4 pt-1 pb-3">
                        <button type="button" className="studio-key" onClick={onClose}>
                            Cancel
                        </button>
                    </footer>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
};

export default InsertFlowChoiceDialog;
