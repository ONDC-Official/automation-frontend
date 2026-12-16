import { Link } from "react-router-dom";
import { Button } from "@components/Shadcn/Button";
import CopyIconButton from "@components/CopyIconButton";
import { countCases, reportBlockedReason } from "@pages/gcr-compliance/helpers";
import type { IGcrReportRef, IGcrSession } from "@store/api";

interface ISummaryBarProps {
    session: IGcrSession;
    /** The report to link to: the one just generated, else the session's latest. */
    report?: IGcrReportRef;
    isEvaluating: boolean;
    isGenerating: boolean;
    onEvaluate: () => void;
    onGenerateReport: () => void;
}

const Count = ({
    label,
    value,
    className,
}: {
    label: string;
    value: number;
    className: string;
}) => (
    <span className="text-body-2 text-text-secondary">
        <span className={`text-body-1 font-bold ${className}`}>{value}</span> {label}
    </span>
);

/** Counts from the last evaluation, plus Evaluate and Generate compliance report. */
export const SummaryBar = ({
    session,
    report,
    isEvaluating,
    isGenerating,
    onEvaluate,
    onGenerateReport,
}: ISummaryBarProps) => {
    const { passed, failed, notRun } = countCases(session.cases, session.evaluation);
    const blockedReason = reportBlockedReason(session);

    return (
        <section
            aria-label="Compliance summary"
            className="rounded-xl border border-n-30 bg-surface-elevated p-4 shadow-xs dark:border-border-default"
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                    <Count label="passed" value={passed} className="text-success-800" />
                    <Count label="failed" value={failed} className="text-error-500" />
                    <Count label="not run" value={notRun} className="text-text-primary" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={onEvaluate}
                        disabled={isEvaluating}
                    >
                        {isEvaluating ? "Evaluating..." : "Evaluate"}
                    </Button>
                    <Button
                        size="sm"
                        onClick={onGenerateReport}
                        disabled={Boolean(blockedReason) || isGenerating}
                        title={blockedReason ?? undefined}
                    >
                        {isGenerating ? "Generating..." : "Generate compliance report"}
                    </Button>
                </div>
            </div>
            {blockedReason ? (
                <p className="mt-2 text-right text-caption-1 text-text-secondary">
                    {blockedReason}
                </p>
            ) : null}
            {report ? (
                <p className="mt-3 flex flex-wrap items-center gap-1 text-body-2 text-text-secondary">
                    Report ready:
                    <Link
                        to={report.verifyPath}
                        target="_blank"
                        className="break-all font-semibold text-brand-normal hover:underline"
                    >
                        {`${window.location.origin}${report.verifyPath}`}
                    </Link>
                    <CopyIconButton
                        value={`${window.location.origin}${report.verifyPath}`}
                        title="Copy verify link"
                    />
                </p>
            ) : null}
        </section>
    );
};
