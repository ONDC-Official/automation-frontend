import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CaseHelp } from "@components/DomainFlowRunner/GcrFlowsSection/CaseHelp";
import {
    caseKey,
    requirementsFor,
} from "@components/DomainFlowRunner/GcrFlowsSection/requirements";
import type { Flow, IGcrFlowData } from "@/types/flow-types";

const GCR: IGcrFlowData = {
    role: "seller",
    gcrSubscriberId: "gcr.example",
    gcrUrl: "https://gcr.example/buyer",
    testBuyerId: "gcr-test-buyer.gcr.example",
    pullUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/gcr/mgmt/api/v1/catalog/pull",
};

const SELLER = ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09"];
const BUYER = ["B01", "B02", "B03", "B04", "B06", "B07", "B08A", "B08B", "B09", "B10"];

describe("requirementsFor", () => {
    it("reads the case from the flow ID", () => {
        expect(caseKey("GCR_B08A_PAGES_AUTO_TRUE")).toBe("B08A");
    });

    it.each([
        ...SELLER.map((k) => [k, "seller" as const] as const),
        ...BUYER.map((k) => [k, "buyer" as const] as const),
    ])("has a sequence and checks for %s", (key, role) => {
        const requirements = requirementsFor(`GCR_${key}_X`, { ...GCR, role });
        expect(requirements?.sequence.length).toBeGreaterThan(0);
        expect(requirements?.checks.length).toBeGreaterThan(0);
    });

    it("uses the session's own IDs and pull URL", () => {
        expect(requirementsFor("GCR_S02_X", GCR)?.checks.join(" ")).toContain(
            "gcr-test-buyer.gcr.example"
        );
        expect(requirementsFor("GCR_S03_X", GCR)?.sequence[0]).toContain(GCR.pullUrl);
    });

    it("does not ask for a pull request in testing mode", () => {
        const s3 = requirementsFor("GCR_S03_X", { ...GCR, testing: true });
        expect([...s3!.sequence, ...s3!.checks].join(" ")).not.toMatch(/POST|Authorization/);
    });

    it("has nothing for an unknown case", () => {
        expect(requirementsFor("GCR_S99_X", GCR)).toBeNull();
    });
});

describe("CaseHelp", () => {
    it("opens the requirements without toggling the case underneath", async () => {
        const onRowClick = jest.fn();
        render(
            <div onClick={onRowClick}>
                <CaseHelp
                    flow={
                        {
                            id: "GCR_S02_BUYER_SPECIFIC_CATALOG",
                            title: "S2 · Buyer-specific catalogue to GCR",
                            description: "The seller app sends a second catalogue.",
                            meta: { case: "S2", gcr: GCR },
                        } as Flow
                    }
                />
            </div>
        );
        expect(screen.queryByText("Passes when")).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole("button", { name: "What S2 needs to pass" }));

        expect(screen.getByText("S2 · Buyer-specific catalogue to GCR")).toBeInTheDocument();
        expect(screen.getByText("Passes when")).toBeInTheDocument();
        expect(screen.getAllByText("gcr-test-buyer.gcr.example").length).toBeGreaterThan(0);
        expect(onRowClick).not.toHaveBeenCalled();
    });
});
