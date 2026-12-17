import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { SummaryBar } from "@pages/gcr-compliance/SummaryBar";
import type { GcrCaseStatus, IGcrSession } from "@store/api";

jest.mock("react-router-dom", () => ({
    Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
jest.mock("@hooks/useClipboard", () => ({
    useClipboard: () => ({ copyToClipboard: jest.fn() }),
}));

const CASES = [
    { flowId: "GCR_S01", caseId: "S1", mandatory: true },
    { flowId: "GCR_S02", caseId: "S2", mandatory: false },
    { flowId: "GCR_S03", caseId: "S3", mandatory: true },
].map((c, order) => ({ ...c, order, title: c.caseId, description: "" }));

const session = (loggedIn: boolean, statuses: GcrCaseStatus[] | null): IGcrSession =>
    ({
        loggedIn,
        cases: CASES,
        evaluation: statuses && {
            verdict: "NOT_COMPLIANT",
            evaluatedAt: "2026-12-09T10:00:00Z",
            cases: statuses.map((status, i) => ({
                flowId: CASES[i].flowId,
                caseId: CASES[i].caseId,
                status,
                failed: [],
            })),
        },
        reports: [],
    }) as unknown as IGcrSession;

const renderBar = (props: Partial<Parameters<typeof SummaryBar>[0]> & { session: IGcrSession }) => {
    const onEvaluate = jest.fn();
    const onGenerateReport = jest.fn();
    render(
        <SummaryBar
            isEvaluating={false}
            isGenerating={false}
            onEvaluate={onEvaluate}
            onGenerateReport={onGenerateReport}
            {...props}
        />
    );
    return { onEvaluate, onGenerateReport };
};
const reportButton = () => screen.getByRole("button", { name: "Generate compliance report" });

describe("GCR summary bar", () => {
    it("counts every case as not run before the first evaluation", () => {
        renderBar({ session: session(true, null) });

        expect(screen.getByText(/passed/).closest("span")).toHaveTextContent("0 passed");
        expect(screen.getByText(/failed/).closest("span")).toHaveTextContent("0 failed");
        expect(screen.getByText(/not run/).closest("span")).toHaveTextContent("3 not run");
        expect(reportButton()).toBeDisabled();
        expect(screen.getByText("Evaluate the cases first.")).toBeInTheDocument();
    });

    it("shows passed, failed and not-run counts from the last evaluation", () => {
        renderBar({ session: session(true, ["PASS", "FAIL"]) });

        expect(screen.getByText(/passed/).closest("span")).toHaveTextContent("1 passed");
        expect(screen.getByText(/failed/).closest("span")).toHaveTextContent("1 failed");
        expect(screen.getByText(/not run/).closest("span")).toHaveTextContent("1 not run");
    });

    it("asks for an evaluation when Evaluate is clicked", async () => {
        const { onEvaluate } = renderBar({ session: session(true, null) });
        await userEvent.click(screen.getByRole("button", { name: "Evaluate" }));
        expect(onEvaluate).toHaveBeenCalledTimes(1);
    });

    it("keeps the report button off for a guest, even when every case passed", () => {
        renderBar({ session: session(false, ["PASS", "PASS", "PASS"]) });

        expect(reportButton()).toBeDisabled();
        expect(
            screen.getByText("Log in and rerun the cases to generate a report.")
        ).toBeInTheDocument();
    });

    it("keeps the report button off while a mandatory case has not passed", () => {
        renderBar({ session: session(true, ["PASS", "PASS", "FAIL"]) });

        expect(reportButton()).toBeDisabled();
        expect(screen.getByText("Every mandatory case must pass.")).toBeInTheDocument();
    });

    it("lets a logged-in user generate once every mandatory case passed", async () => {
        // S2 is optional: its failure does not block the report.
        const { onGenerateReport } = renderBar({
            session: session(true, ["PASS", "FAIL", "PASS"]),
        });

        expect(reportButton()).toBeEnabled();
        await userEvent.click(reportButton());
        expect(onGenerateReport).toHaveBeenCalledTimes(1);
    });

    it("shows the verify link after generation", () => {
        renderBar({
            session: session(true, ["PASS", "PASS", "PASS"]),
            report: { reportId: "r1", verifyPath: "/gcr-compliance/report/r1" },
        });

        const link = screen.getByRole("link", { name: /\/gcr-compliance\/report\/r1$/ });
        expect(link).toHaveAttribute("href", "/gcr-compliance/report/r1");
    });
});
