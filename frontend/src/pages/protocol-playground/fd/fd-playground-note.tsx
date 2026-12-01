import { InformationCircleIcon } from "@heroicons/react/24/outline";

/** A short note for an FD config: where FD's messages are built and judged. */
export const FdPlaygroundNote = ({ text }: { text: string }) => (
    <div className="flex items-start gap-2 border-b border-border-default bg-brand-light px-4 py-2 text-body-3 text-text-secondary dark:bg-surface-muted">
        <InformationCircleIcon className="mt-0.5 size-4 shrink-0 text-brand-normal" />
        <span>{text}</span>
    </div>
);
