import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import RenderFlows from "@components/DomainFlowRunner/RenderFlows";
import { Button } from "@components/Shadcn/Button";
import Spinner from "@components/Shadcn/Spinner";
import {
    useCreateGcrReportMutation,
    useEvaluateGcrSessionMutation,
    useGetGcrSessionQuery,
    useLazyGetSessionByIdQuery,
    useSendGcrTestPullMutation,
} from "@store/api";
import type { Flow } from "@/types/flow-types";
import { CaseHelp } from "@pages/gcr-compliance/CaseHelp";
import { CaseBadge } from "@pages/gcr-compliance/CaseBadge";
import { FailedChecks } from "@pages/gcr-compliance/FailedChecks";
import { GuestBanner } from "@pages/gcr-compliance/GuestBanner";
import { IdentityPanel } from "@pages/gcr-compliance/IdentityPanel";
import { SummaryBar } from "@pages/gcr-compliance/SummaryBar";
import { TestingPanel } from "@pages/gcr-compliance/TestingPanel";
import {
    GCR_ANALYTICS_CATEGORY,
    NP_PULL_HINT,
    ROLE_LABELS,
    TEST_PULL_HINT,
} from "@pages/gcr-compliance/constants";
import {
    apiErrorMessage,
    caseStatus,
    flowsForCases,
    resultsByFlowId,
} from "@pages/gcr-compliance/helpers";

const Message = ({ text }: { text: string }) => (
    <div className="flex min-h-[60vh] items-center justify-center px-5">
        <p className="text-body-1 text-text-secondary">{text}</p>
    </div>
);

/** Step 2: the checklist. One flow per test case, run by the flow runner. */
export const RunView = ({ sessionId }: { sessionId: string }) => {
    const { data: session, isLoading, isError } = useGetGcrSessionQuery({ sessionId });
    const [triggerGetSessionById] = useLazyGetSessionByIdQuery();
    const [evaluateGcrSession, { isLoading: isEvaluating }] = useEvaluateGcrSessionMutation();
    const [createGcrReport, { isLoading: isGenerating, data: newReport }] =
        useCreateGcrReportMutation();
    const [sendGcrTestPull, { isLoading: isPulling }] = useSendGcrTestPullMutation();
    const [flowConfigs, setFlowConfigs] = useState<Record<string, Flow> | null>(null);
    const [flowsFailed, setFlowsFailed] = useState(false);

    // The flows come from the session itself, as on the flow-testing page.
    useEffect(() => {
        let cancelled = false;
        triggerGetSessionById({ sessionId })
            .unwrap()
            .then((response) => {
                if (cancelled) return;
                setFlowConfigs((response.flowConfigs as Record<string, Flow>) ?? {});
            })
            .catch((e: unknown) => {
                if (cancelled) return;
                console.error("Error fetching session data:", e);
                setFlowsFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, [sessionId, triggerGetSessionById]);

    const cases = session?.cases;
    const flows = useMemo(
        () => (flowConfigs && cases ? flowsForCases(flowConfigs, cases) : []),
        [flowConfigs, cases]
    );
    const results = useMemo(
        () => resultsByFlowId(session?.evaluation ?? null),
        [session?.evaluation]
    );
    const pullFlowIds = useMemo(
        () => new Set((cases ?? []).filter((c) => c.trigger === "NP_PULL").map((c) => c.flowId)),
        [cases]
    );

    const renderFlowBadge = useCallback(
        (flowId: string) => {
            const result = results[flowId];
            const gcrCase = cases?.find((c) => c.flowId === flowId);
            const tooltip = result?.failed.join("\n");
            return (
                <span className="flex shrink-0 items-center gap-2">
                    {gcrCase && session ? (
                        <CaseHelp
                            gcrCase={gcrCase}
                            role={session.role}
                            identity={session.identity}
                            result={result}
                        />
                    ) : null}
                    <span title={tooltip || undefined}>
                        <CaseBadge status={gcrCase ? caseStatus(gcrCase, results) : "NOT_RUN"} />
                    </span>
                </span>
            );
        },
        [results, cases, session]
    );
    const isTesting = Boolean(session?.testingPartner);
    // No app calls the pull URL in a testing run, so the workbench sends the request.
    const onTestPull = useCallback(async () => {
        try {
            await sendGcrTestPull({ sessionId }).unwrap();
            toast.info("Pull request sent");
        } catch (e) {
            toast.error(apiErrorMessage(e, "Error while sending the pull request"));
        }
    }, [sendGcrTestPull, sessionId]);
    const renderFlowStartHint = useCallback(
        (flowId: string) => {
            if (!pullFlowIds.has(flowId)) return null;
            if (!isTesting) return NP_PULL_HINT;
            return (
                <span className="flex flex-wrap items-center gap-3">
                    {TEST_PULL_HINT}
                    <Button type="button" size="sm" disabled={isPulling} onClick={onTestPull}>
                        {isPulling ? "Sending..." : "Send test pull request"}
                    </Button>
                </span>
            );
        },
        [pullFlowIds, isTesting, isPulling, onTestPull]
    );

    const onEvaluate = async () => {
        try {
            await evaluateGcrSession({ sessionId }).unwrap();
        } catch (e) {
            toast.error(apiErrorMessage(e, "Error while evaluating the cases"));
        }
    };

    const onGenerateReport = async () => {
        try {
            await createGcrReport({ sessionId }).unwrap();
            toast.info("Compliance report generated");
        } catch (e) {
            toast.error(apiErrorMessage(e, "Error while generating the report"));
        }
    };

    if (isError || flowsFailed) {
        return <Message text="Couldn't load this GCR session. Please start a new one." />;
    }
    if (isLoading || !session || !flowConfigs) {
        return (
            <div className="flex min-h-[60vh] items-center justify-center">
                <Spinner className="size-12 text-brand-normal" />
            </div>
        );
    }
    if (flows.length === 0) {
        return <Message text="No test cases found for this session." />;
    }

    return (
        <div className="mx-auto min-h-screen w-full bg-surface-page px-5 sm:px-8 md:px-10 lg:px-15 xl:px-20">
            <div className="flex flex-col gap-3 pt-6">
                <div>
                    <h1 className="text-h6 font-bold text-text-primary">GCR Compliance</h1>
                    <p className="text-body-2 text-text-secondary">
                        {ROLE_LABELS[session.role]} · {session.domain} {session.version}
                    </p>
                </div>
                {session.loggedIn ? null : <GuestBanner />}
                {session.testingPartner ? (
                    <TestingPanel role={session.role} partner={session.testingPartner} />
                ) : null}
            </div>
            <RenderFlows
                flows={flows}
                subUrl={session.subscriberUrl}
                sessionId={sessionId}
                hideReportActions
                hideSettings
                analyticsCategory={GCR_ANALYTICS_CATEGORY}
                renderFlowBadge={renderFlowBadge}
                renderFlowStartHint={renderFlowStartHint}
                headerSlot={
                    <div className="mb-4 flex flex-col gap-3">
                        {session.testingPartner ? null : (
                            <IdentityPanel identity={session.identity} />
                        )}
                        <SummaryBar
                            session={session}
                            report={newReport ?? session.reports[session.reports.length - 1]}
                            isEvaluating={isEvaluating}
                            isGenerating={isGenerating}
                            onEvaluate={onEvaluate}
                            onGenerateReport={onGenerateReport}
                        />
                        <FailedChecks cases={session.cases} evaluation={session.evaluation} />
                    </div>
                }
            />
        </div>
    );
};
