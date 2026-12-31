import { Fragment, useState } from "react";
import { QuestionMarkCircleIcon } from "@heroicons/react/24/outline";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@components/Shadcn/Dialog";
import type { Flow } from "@/types/flow-types";
import {
    commonRequirements,
    requirementsFor,
} from "@components/DomainFlowRunner/GcrFlowsSection/requirements";

/** Renders `code` spans of a requirement line. */
const Line = ({ text }: { text: string }) => (
    <>
        {text.split("`").map((part, i) =>
            i % 2 ? (
                <code
                    key={i}
                    className="rounded bg-n-20 px-1 py-0.5 font-mono text-[0.85em] break-words dark:bg-n-700"
                >
                    {part}
                </code>
            ) : (
                <Fragment key={i}>{part}</Fragment>
            )
        )}
    </>
);

const Section = ({
    title,
    lines,
    ordered,
}: {
    title: string;
    lines: string[];
    ordered?: boolean;
}) => {
    const List = ordered ? "ol" : "ul";
    return (
        <section>
            <h3 className="mb-1 text-body-2 font-bold text-text-primary">{title}</h3>
            <List
                className={`flex flex-col gap-1.5 pl-5 text-body-2 text-text-secondary ${ordered ? "list-decimal" : "list-disc"}`}
            >
                {lines.map((line) => (
                    <li key={line}>
                        <Line text={line} />
                    </li>
                ))}
            </List>
        </section>
    );
};

/** The "?" next to a case: opens the exact checks the case must pass. */
export const CaseHelp = ({ flow }: { flow: Flow }) => {
    const [open, setOpen] = useState(false);
    const gcr = flow.meta?.gcr;
    const requirements = gcr && requirementsFor(flow.id, gcr);
    if (!requirements) return null;

    return (
        // the case header toggles the accordion; clicks here must not reach it
        <span onClick={(e) => e.stopPropagation()} className="flex shrink-0 items-center">
            <button
                type="button"
                aria-label={`What ${flow.meta?.case ?? flow.id} needs to pass`}
                title="What this case needs to pass"
                onClick={() => setOpen(true)}
                className="rounded-full text-text-secondary hover:text-brand-normal focus-visible:outline-2 focus-visible:outline-brand-normal"
            >
                <QuestionMarkCircleIcon className="size-5" />
            </button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{flow.title ?? flow.id}</DialogTitle>
                        <DialogDescription>{flow.description}</DialogDescription>
                    </DialogHeader>
                    <div className="flex flex-col gap-4">
                        <Section title="Sequence" lines={requirements.sequence} ordered />
                        <Section title="Passes when" lines={requirements.checks} />
                        <Section title="In every case" lines={commonRequirements(gcr.role)} />
                    </div>
                </DialogContent>
            </Dialog>
        </span>
    );
};
