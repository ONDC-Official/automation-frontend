import { render, screen } from "@testing-library/react";
import { TestingPanel } from "@pages/gcr-compliance/TestingPanel";
import { TESTING_START_ORDER } from "@pages/gcr-compliance/constants";
import { isTestingSubscriberUrl } from "@pages/gcr-compliance/helpers";

jest.mock("@constants/routes", () => ({ ROUTES: { FLOW_TESTING: "/flow-testing" } }));

describe("isTestingSubscriberUrl", () => {
    it("matches only the testing keyword", () => {
        expect(isTestingSubscriberUrl("https://testing")).toBe(true);
        expect(isTestingSubscriberUrl(" HTTP://Testing/ ")).toBe(true);
        expect(isTestingSubscriberUrl("https://testing.example.com")).toBe(false);
        expect(isTestingSubscriberUrl("https://shop.example.com/testing")).toBe(false);
    });
});

describe("GCR testing panel", () => {
    it("links to the session that plays the app and says which tab starts first", () => {
        render(
            <TestingPanel
                role="seller"
                partner={{
                    sessionId: "np 1",
                    subscriberUrl: "http://wb/api-service/ONDC:RET10/1.2.5/buyer",
                    npType: "BAP",
                }}
            />
        );

        const link = screen.getByRole("link", { name: "Open the mock app" });
        expect(link).toHaveAttribute(
            "href",
            "/flow-testing?sessionId=np%201&subscriberUrl=http%3A%2F%2Fwb%2Fapi-service%2FONDC%3ARET10%2F1.2.5%2Fbuyer&role=BAP"
        );
        expect(link).toHaveAttribute("target", "_blank");
        expect(screen.getByRole("alert")).toHaveTextContent(TESTING_START_ORDER.seller);
    });
});
