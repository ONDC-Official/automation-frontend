import { useRef } from "react";
import { useParams } from "react-router-dom";
import { Badge } from "@components/Shadcn/Badge";
import { Button } from "@components/Shadcn/Button";
import Spinner from "@components/Shadcn/Spinner";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@components/Shadcn/Table/table";
import { useGetGcrReportQuery } from "@store/api";
import { CaseBadge } from "@pages/gcr-compliance/CaseBadge";
import { ROLE_LABELS } from "@pages/gcr-compliance/constants";

const Message = ({ text }: { text: string }) => (
    <div className="flex min-h-[60vh] items-center justify-center px-5">
        <p className="text-body-1 text-text-secondary">{text}</p>
    </div>
);

/** Public page for one stored GCR compliance report: what the verify link opens. */
const GcrReportPage = () => {
    const { reportId = "" } = useParams();
    const { data: report, isLoading, isError } = useGetGcrReportQuery({ reportId });
    const frameRef = useRef<HTMLIFrameElement>(null);

    if (isLoading) {
        return (
            <div className="flex min-h-[60vh] items-center justify-center">
                <Spinner className="size-12 text-brand-normal" />
            </div>
        );
    }
    if (isError || !report) {
        return <Message text="This compliance report was not found." />;
    }

    const { summary } = report;

    const downloadHtml = () => {
        const url = URL.createObjectURL(new Blob([report.html], { type: "text/html" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `GCR_Report_${report.reportId}.html`;
        link.click();
        URL.revokeObjectURL(url);
    };
    const isCompliant = report.verdict === "COMPLIANT";
    const metadata: [string, string | undefined][] = [
        ["Report ID", report.reportId],
        ["NP subscriber URL", summary.subscriberUrl],
        ["Role", ROLE_LABELS[summary.role] ?? summary.role],
        ["Domain / version", `${summary.domain} ${summary.version}`],
        ["Organisation", summary.orgId],
        ["Generated at", new Date(report.createdAt).toLocaleString()],
        ["Session ID", summary.sessionId],
    ];

    return (
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 py-8 sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-h6 font-bold text-text-primary">GCR Compliance Report</h1>
                    <Badge variant={isCompliant ? "success" : "error"}>
                        {isCompliant ? "Compliant" : "Not compliant"}
                    </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" onClick={downloadHtml}>
                        Download
                    </Button>
                    <Button onClick={() => frameRef.current?.contentWindow?.print()}>Print</Button>
                </div>
            </div>

            <dl className="grid gap-3 rounded-xl border border-n-30 bg-surface-elevated p-4 dark:border-border-default sm:grid-cols-2">
                {metadata.map(([label, value]) => (
                    <div key={label} className="min-w-0">
                        <dt className="text-caption-1 font-semibold text-text-secondary">
                            {label}
                        </dt>
                        <dd className="break-all text-body-2 font-semibold text-text-primary">
                            {value || "-"}
                        </dd>
                    </div>
                ))}
            </dl>

            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Case</TableHead>
                        <TableHead>Title</TableHead>
                        <TableHead>Result</TableHead>
                        <TableHead>Transaction ID</TableHead>
                        <TableHead>Failed checks</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {summary.cases.map((gcrCase) => (
                        <TableRow key={gcrCase.flowId}>
                            <TableCell className="font-semibold">{gcrCase.caseId}</TableCell>
                            <TableCell>{gcrCase.title}</TableCell>
                            <TableCell>
                                <CaseBadge status={gcrCase.status} />
                            </TableCell>
                            <TableCell className="break-all">
                                {gcrCase.transactionId || "-"}
                            </TableCell>
                            <TableCell>{gcrCase.failed.join("; ") || "-"}</TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>

            {/* The stored report as generated. Sandboxed without allow-scripts: this page is
                public and the report carries NP-supplied text, so it is shown, never run.
                allow-same-origin + allow-modals only let the Print button reach the frame. */}
            <iframe
                ref={frameRef}
                title="Stored compliance report"
                sandbox="allow-same-origin allow-modals"
                srcDoc={report.html}
                className="h-[80vh] w-full rounded-xl border border-n-30 bg-white dark:border-border-default"
            />
        </div>
    );
};

export default GcrReportPage;
