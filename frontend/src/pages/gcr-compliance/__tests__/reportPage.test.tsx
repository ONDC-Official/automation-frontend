import { render, screen, within } from "@testing-library/react";
import GcrReportPage from "@pages/gcr-compliance/ReportPage";

jest.mock("react-router-dom", () => ({ useParams: () => ({ reportId: "r1" }) }));
let mockReportQuery: { data?: object; isLoading: boolean; isError: boolean };
const mockUseGetGcrReportQuery = jest.fn((_args: { reportId: string }) => mockReportQuery);
jest.mock("@store/api", () => ({
    useGetGcrReportQuery: (args: { reportId: string }) => mockUseGetGcrReportQuery(args),
}));

const REPORT = {
    reportId: "r1",
    verdict: "COMPLIANT",
    createdAt: "2026-12-09T10:00:00Z",
    summary: {
        subscriberUrl: "https://shop.example.com/ondc",
        role: "seller",
        domain: "ONDC:RET10",
        version: "1.2.5",
        orgId: "11899",
        sessionId: "session-1",
        cases: [
            {
                caseId: "S1",
                flowId: "GCR_S01",
                title: "Generic full catalogue to GCR",
                status: "PASS",
                transactionId: "txn-1",
                failed: [],
            },
            {
                caseId: "S2",
                flowId: "GCR_S02",
                title: "Buyer-specific catalogue to GCR",
                status: "FAIL",
                failed: ["bap_id is not the test buyer ID"],
            },
        ],
    },
    html: "<html><body><h1>Stored report</h1></body></html>",
};

describe("GCR report page", () => {
    it("shows the verdict, the report's details and each case", () => {
        mockReportQuery = { data: REPORT, isLoading: false, isError: false };
        render(<GcrReportPage />);

        expect(mockUseGetGcrReportQuery).toHaveBeenCalledWith({ reportId: "r1" });
        expect(screen.getByRole("heading", { name: "GCR Compliance Report" })).toBeInTheDocument();
        expect(screen.getByText("Compliant")).toBeInTheDocument();
        [
            ["Report ID", "r1"],
            ["NP subscriber URL", "https://shop.example.com/ondc"],
            ["Role", "Seller app"],
            ["Domain / version", "ONDC:RET10 1.2.5"],
            ["Organisation", "11899"],
            ["Session ID", "session-1"],
        ].forEach(([label, value]) =>
            expect(screen.getByText(label).nextElementSibling).toHaveTextContent(value)
        );
        expect(screen.getByText("Generated at").nextElementSibling).not.toHaveTextContent("-");

        const rows = screen.getAllByRole("row").slice(1);
        expect(rows).toHaveLength(2);
        expect(within(rows[0]).getByText("Generic full catalogue to GCR")).toBeInTheDocument();
        expect(within(rows[0]).getByText("Passed")).toBeInTheDocument();
        expect(within(rows[0]).getByText("txn-1")).toBeInTheDocument();
        expect(within(rows[1]).getByText("Failed")).toBeInTheDocument();
        expect(within(rows[1]).getByText("bap_id is not the test buyer ID")).toBeInTheDocument();
    });

    it("shows the stored HTML in a sandboxed frame that cannot run scripts", () => {
        mockReportQuery = { data: REPORT, isLoading: false, isError: false };
        render(<GcrReportPage />);

        const frame = screen.getByTitle("Stored compliance report");
        expect(frame).toHaveAttribute("srcdoc", REPORT.html);
        expect(frame.getAttribute("sandbox")).not.toContain("allow-scripts");
        expect(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Print" })).toBeInTheDocument();
    });

    it("says so when the report is not compliant", () => {
        mockReportQuery = {
            data: { ...REPORT, verdict: "NOT_COMPLIANT" },
            isLoading: false,
            isError: false,
        };
        render(<GcrReportPage />);
        expect(screen.getByText("Not compliant")).toBeInTheDocument();
    });

    it("says the report was not found when the link is unknown", () => {
        mockReportQuery = { isLoading: false, isError: true };
        render(<GcrReportPage />);
        expect(screen.getByText("This compliance report was not found.")).toBeInTheDocument();
    });
});
