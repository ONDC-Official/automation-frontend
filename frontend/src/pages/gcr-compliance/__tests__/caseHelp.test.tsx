import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CaseHelp } from "@pages/gcr-compliance/CaseHelp";
import { caseKey, requirementsFor } from "@pages/gcr-compliance/requirements";
import type { IGcrCase, IGcrIdentity } from "@store/api";

const IDENTITY: IGcrIdentity = {
    gcrSubscriberId: "gcr.example",
    gcrUrl: "https://gcr.example/buyer",
    testBuyerId: "gcr-test-buyer.gcr.example",
    pullUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/gcr/mgmt/api/v1/catalog/pull",
};

const SELLER = ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09"];
const BUYER = ["B01", "B02", "B03", "B04", "B06", "B07", "B08A", "B08B", "B09", "B10"];

const gcrCase = (flowId: string, caseId: string): IGcrCase => ({
    flowId,
    caseId,
    title: "Buyer-specific catalogue to GCR",
    description: "The seller app sends a second catalogue.",
    order: 2,
    mandatory: true,
});

describe("requirementsFor", () => {
    it("reads the case from the flow ID", () => {
        expect(caseKey("GCR_B08A_PAGES_AUTO_TRUE")).toBe("B08A");
    });

    it.each([
        ...SELLER.map((k) => [k, "seller" as const] as const),
        ...BUYER.map((k) => [k, "buyer" as const] as const),
    ])("has a sequence and checks for %s", (key, role) => {
        const requirements = requirementsFor(`GCR_${key}_X`, role, IDENTITY);
        expect(requirements?.sequence.length).toBeGreaterThan(0);
        expect(requirements?.checks.length).toBeGreaterThan(0);
    });

    it("uses the session's own IDs and pull URL", () => {
        expect(requirementsFor("GCR_S02_X", "seller", IDENTITY)?.checks.join(" ")).toContain(
            "gcr-test-buyer.gcr.example"
        );
        expect(requirementsFor("GCR_S03_X", "seller", IDENTITY)?.sequence[0]).toContain(
            IDENTITY.pullUrl
        );
    });

    it("has nothing for an unknown case", () => {
        expect(requirementsFor("GCR_S99_X", "seller", IDENTITY)).toBeNull();
    });
});

describe("CaseHelp", () => {
    it("opens the requirements without toggling the case underneath", async () => {
        const onRowClick = jest.fn();
        render(
            <div onClick={onRowClick}>
                <CaseHelp
                    gcrCase={gcrCase("GCR_S02_BUYER_SPECIFIC_CATALOG", "S2")}
                    role="seller"
                    identity={IDENTITY}
                    result={{
                        flowId: "GCR_S02_BUYER_SPECIFIC_CATALOG",
                        caseId: "S2",
                        status: "FAIL",
                        failed: ["on_search: context.bap_id is the GCR"],
                    }}
                />
            </div>
        );
        expect(screen.queryByText("Passes when")).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole("button", { name: "What S2 needs to pass" }));

        expect(screen.getByText("S2 · Buyer-specific catalogue to GCR")).toBeInTheDocument();
        expect(screen.getByText("Passes when")).toBeInTheDocument();
        expect(screen.getAllByText("gcr-test-buyer.gcr.example").length).toBeGreaterThan(0);
        expect(screen.getByText("on_search: context.bap_id is the GCR")).toBeInTheDocument();
        expect(onRowClick).not.toHaveBeenCalled();
    });
});
