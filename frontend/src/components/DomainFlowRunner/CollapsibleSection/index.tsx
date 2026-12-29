import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from "@components/Shadcn/Collapsible/collapsible";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/utils";
import type { ICollapsibleSectionProps } from "@components/DomainFlowRunner/types";

export const CollapsibleSection = ({
    title,
    description,
    defaultOpen = true,
    open,
    onOpenChange,
    keepMounted = false,
    children,
    headerActions,
    className,
}: ICollapsibleSectionProps) => (
    <Collapsible
        defaultOpen={defaultOpen}
        open={open}
        onOpenChange={onOpenChange}
        className={cn(
            "w-full rounded-xl border border-n-30 bg-surface-elevated shadow-xs dark:border-border-default",
            className
        )}
    >
        <div className="flex items-center justify-between gap-3 px-4 py-3">
            <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-2 text-left">
                <ChevronDownIcon className="size-4 shrink-0 text-text-secondary transition-transform group-data-[state=open]:rotate-180" />
                <span className="min-w-0 text-h5 font-bold text-text-primary">{title}</span>
            </CollapsibleTrigger>
            {headerActions ? <div className="shrink-0">{headerActions}</div> : null}
        </div>
        {description ? (
            <p className="-mt-1 px-4 pb-3 pl-10 text-body-2 text-text-secondary">{description}</p>
        ) : null}
        {keepMounted ? (
            <CollapsibleContent forceMount className="group/content">
                {/* The row height animates, on a child: Radix switches transitions off on its own
                    element. The content stays laid out, so it can measure itself. */}
                <div className="grid grid-rows-[1fr] transition-[grid-template-rows,visibility] duration-300 ease-in-out group-data-[state=closed]/content:invisible group-data-[state=closed]/content:grid-rows-[0fr] motion-reduce:transition-none">
                    <div className="min-h-0 overflow-hidden">
                        <div className="px-4 pb-4">{children}</div>
                    </div>
                </div>
            </CollapsibleContent>
        ) : (
            <CollapsibleContent className="px-4 pb-4 pt-0">{children}</CollapsibleContent>
        )}
    </Collapsible>
);
