import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LockClosedIcon } from "@heroicons/react/24/outline";
import { Badge } from "@components/Shadcn/Badge";
import { Button } from "@components/Shadcn/Button";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@components/Shadcn/Dialog";
import CopyIconButton from "@components/CopyIconButton";
import { CollapsibleSection } from "@components/DomainFlowRunner/CollapsibleSection";
import { CaseHelp } from "@components/DomainFlowRunner/GcrFlowsSection/CaseHelp";
import type { IFlowRunAccordionProps } from "@components/DomainFlowRunner/types";
import type { Flow, IGcrFlowData } from "@/types/flow-types";

const TITLE = "GCR compliance";
const DESCRIPTION =
    "Check your app against the Global Cache Repository (GCR). Results are in the report.";

const SetupRow = ({ label, value }: { label: string; value: string }) => (
    <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
            <dt className="text-caption-1 text-text-secondary">{label}</dt>
            <dd className="break-all text-body-2 font-semibold text-text-primary">{value}</dd>
        </div>
        <CopyIconButton value={value} title={`Copy ${label}`} />
    </div>
);

const setupTitle = (gcr: IGcrFlowData) => (gcr.testing ? "Testing mode" : "Set up your app");

/** What the user needs before running a case: also shown before the session's first one. */
const SetupDetails = ({ gcr }: { gcr: IGcrFlowData }) =>
    gcr.testing ? (
        <p className="text-body-2 text-text-secondary">
            The workbench plays both apps, one in each tab. Start the same case in both tabs: the
            buyer (BAP) tab first, then the seller (BPP) tab.
        </p>
    ) : (
        <>
            <p className="mb-2 text-body-2 text-text-secondary">
                Use the workbench as your GCR for these cases.
            </p>
            <dl className="flex flex-col gap-2">
                <SetupRow label="GCR subscriber ID" value={gcr.gcrSubscriberId} />
                <SetupRow label="GCR URL" value={gcr.gcrUrl} />
                {gcr.role === "seller" ? (
                    <SetupRow label="Test buyer app ID" value={gcr.testBuyerId} />
                ) : null}
                {gcr.pullUrl ? (
                    <SetupRow label="On-demand pull URL (POST), for S3" value={gcr.pullUrl} />
                ) : null}
            </dl>
        </>
    );

const PullHint = ({ url }: { url?: string }) => (
    <>
        Waiting for your pull request. Call{" "}
        <code className="break-all font-semibold text-text-primary">POST {url}</code>, signed with
        your subscriber ID.
    </>
);

type FlowRowSlots = Pick<
    IFlowRunAccordionProps,
    "titleBadge" | "waitingHint" | "onPercentChange" | "confirmStart"
>;

interface IGcrFlowsSectionProps {
    flows: Flow[];
    /** https://testing: the other tab's cases, in which this tab plays the app. */
    counterpartFlows?: Flow[];
    /** A case was started in the session before, so its setup was already shown. */
    hasStarted?: boolean;
    activeFlow: string | null;
    /** Why the session has no cases; the section is then shown greyed out. */
    unavailableReason?: string;
    /** Renders the page's own flow row, with what is particular to a GCR case. */
    renderFlow: (flow: Flow, slots: FlowRowSlots) => ReactNode;
}

/** The GCR cases of a retail session, above its normal flows and run the same way. */
export const GcrFlowsSection = ({
    flows,
    counterpartFlows = [],
    hasStarted = false,
    activeFlow,
    unavailableReason,
    renderFlow,
}: IGcrFlowsSectionProps) => {
    const isRunning = [...flows, ...counterpartFlows].some((flow) => flow.id === activeFlow);
    const [isOpen, setIsOpen] = useState(false);
    const [percents, setPercents] = useState<Record<string, number>>({});

    useEffect(() => {
        if (isRunning) setIsOpen(true);
    }, [isRunning, activeFlow]);

    const onPercentChange = useCallback((flowId: string, percent: number) => {
        setPercents((prev) => (prev[flowId] === percent ? prev : { ...prev, [flowId]: percent }));
    }, []);

    // The session's first case waits until the user has seen the setup details.
    const [isSetupOpen, setIsSetupOpen] = useState(false);
    const isSetupSeenRef = useRef(false);
    const answerSetupRef = useRef<((isConfirmed: boolean) => void) | null>(null);

    const confirmStart = async () => {
        if (hasStarted || isSetupSeenRef.current) return true;
        setIsSetupOpen(true);
        return new Promise<boolean>((resolve) => {
            answerSetupRef.current = resolve;
        });
    };

    const closeSetup = (isConfirmed: boolean) => {
        if (isConfirmed) isSetupSeenRef.current = true;
        setIsSetupOpen(false);
        answerSetupRef.current?.(isConfirmed);
        answerSetupRef.current = null;
    };

    if (flows.length === 0) {
        if (!unavailableReason) return null;
        return (
            <section
                aria-label={TITLE}
                className="rounded-xl border border-dashed border-n-30 bg-surface-muted px-4 py-3 dark:border-border-default"
            >
                <h2 className="flex items-center gap-2 text-h5 font-bold text-text-secondary">
                    <LockClosedIcon className="size-4 shrink-0" />
                    {TITLE}
                </h2>
                <p className="mt-1 text-body-2 text-text-secondary">
                    Not available here: {unavailableReason}
                </p>
            </section>
        );
    }

    const gcr = flows[0].meta?.gcr as IGcrFlowData;
    const otherApp = gcr.role === "seller" ? "buyer" : "seller";
    const completed = flows.filter((flow) => percents[flow.id] === 100).length;

    return (
        <CollapsibleSection
            title={TITLE}
            description={DESCRIPTION}
            open={isOpen}
            onOpenChange={setIsOpen}
            keepMounted
            headerActions={
                <Badge variant={completed === flows.length ? "success" : "info"}>
                    {completed} of {flows.length} completed
                </Badge>
            }
        >
            <div className="mb-4 rounded-lg bg-surface-muted p-3">
                <h3 className="text-body-2 font-bold text-text-primary">{setupTitle(gcr)}</h3>
                <SetupDetails gcr={gcr} />
            </div>

            {flows.map((flow) =>
                renderFlow(flow, {
                    titleBadge: <CaseHelp flow={flow} />,
                    waitingHint:
                        flow.meta?.trigger === "NP_PULL" && !gcr.testing ? (
                            <PullHint url={gcr.pullUrl} />
                        ) : undefined,
                    onPercentChange,
                    confirmStart,
                })
            )}

            {counterpartFlows.length > 0 ? (
                <>
                    <div className="mb-3 mt-5">
                        <h3 className="text-body-1 font-bold text-text-primary">
                            Cases for the {otherApp} app
                        </h3>
                        <p className="text-body-2 text-text-secondary">
                            Start these here to play the {otherApp} app for the other tab. Results
                            are in that tab&apos;s report.
                        </p>
                    </div>
                    {counterpartFlows.map((flow) => renderFlow(flow, { confirmStart }))}
                </>
            ) : null}

            <Dialog open={isSetupOpen} onOpenChange={(open) => !open && closeSetup(false)}>
                <DialogContent aria-describedby={undefined}>
                    <DialogHeader>
                        <DialogTitle>{setupTitle(gcr)}</DialogTitle>
                    </DialogHeader>
                    <div>
                        <SetupDetails gcr={gcr} />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => closeSetup(false)}>
                            Cancel
                        </Button>
                        <Button onClick={() => closeSetup(true)}>Continue</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </CollapsibleSection>
    );
};
