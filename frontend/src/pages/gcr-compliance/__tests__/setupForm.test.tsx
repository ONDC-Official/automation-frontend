import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SetupForm } from "@pages/gcr-compliance/SetupForm";
import { SetupView } from "@pages/gcr-compliance/SetupView";
import { GUEST_BANNER_MESSAGE } from "@pages/gcr-compliance/constants";

// constants.ts reads import.meta, which Jest cannot parse.
jest.mock("@pages/scenario/constants", () => ({
    getScenarioDomainLabel: (key: string) => key,
}));
let mockUser: { username: string } | undefined;
jest.mock("@hooks/useAuth", () => ({ useAuth: () => ({ user: mockUser }) }));
type IMockOrg = { organisationId: string; organisationName: string };
let mockActiveOrg: IMockOrg | undefined;
jest.mock("@hooks/useActiveOrganisation", () => ({
    useActiveOrganisation: () => ({
        organisations: mockActiveOrg ? [mockActiveOrg] : [],
        activeOrganisation: mockActiveOrg,
        needsChoice: false,
        setActiveOrganisation: jest.fn(),
    }),
    organisationLabel: (o?: IMockOrg) => (o ? o.organisationName || o.organisationId : ""),
}));
const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({ useNavigate: () => mockNavigate }));
jest.mock("@constants/routes", () => ({
    ROUTES: { GCR_COMPLIANCE: "/gcr-compliance", FLOW_TESTING: "/flow-testing" },
}));
const mockToastError = jest.fn();
jest.mock("sonner", () => ({ toast: { error: (message: string) => mockToastError(message) } }));
const mockCreateGcrSession = jest.fn();
jest.mock("@store/api", () => ({
    useGetGcrDomainsQuery: () => ({
        data: { domains: [{ key: "ONDC:RET10", version: ["1.2.5"] }] },
        isLoading: false,
        isError: false,
    }),
    useCreateGcrSessionMutation: () => [mockCreateGcrSession, { isLoading: false }],
}));

const DOMAINS = [
    { key: "ONDC:RET10", version: ["1.2.5"] },
    { key: "ONDC:RET11", version: ["1.2.0", "1.2.5"] },
    { key: "ONDC:RET13", version: ["1.2.5"] },
];
// deployed, but their spec lacks what GCR needs
const UNAVAILABLE = [
    { key: "ONDC:RET12", version: "1.2.0", reason: "its spec has no catalog_rejection yet" },
    { key: "ONDC:RET12", version: "1.2.5", reason: "its spec has no catalog_rejection yet" },
    {
        key: "ONDC:RET13",
        version: "1.2.0",
        reason: "its spec has no L1 validations for catalog_rejection yet",
    },
];

const fillDetails = async (url = "https://shop.example.com/ondc/") => {
    await userEvent.click(screen.getByRole("combobox", { name: /^Your role/ }));
    await userEvent.click(await screen.findByRole("option", { name: "Seller app" }));
    await userEvent.type(screen.getByRole("textbox", { name: /^Subscriber URL/ }), url);
    await userEvent.type(
        screen.getByRole("textbox", { name: /^Subscriber ID/ }),
        "shop.example.com"
    );
    await userEvent.click(screen.getByRole("combobox", { name: /^Domain/ }));
    await userEvent.click(await screen.findByRole("option", { name: "ONDC:RET10" }));
    // Its one version fills itself in.
    await waitFor(() =>
        expect(screen.getByRole("combobox", { name: /^Version/ })).toHaveValue("1.2.5")
    );
};
const submit = () => userEvent.click(screen.getByRole("button", { name: "Start compliance run" }));

beforeEach(() => {
    mockUser = undefined;
    mockActiveOrg = undefined;
    jest.clearAllMocks();
});

describe("GCR setup form", () => {
    const renderForm = () => {
        const onSubmit = jest.fn();
        render(
            <SetupForm
                domains={DOMAINS}
                unavailable={UNAVAILABLE}
                isLoggedIn={false}
                isSubmitting={false}
                onSubmit={onSubmit}
            />
        );
        return onSubmit;
    };

    it("won't submit while required details are missing", async () => {
        const onSubmit = renderForm();
        await submit();

        expect(await screen.findAllByText("Field required")).not.toHaveLength(0);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("refuses a subscriber URL that is not http(s)", async () => {
        const onSubmit = renderForm();
        await fillDetails("shop.example.com");
        await submit();

        expect(
            await screen.findByText("URL must start with http:// or https://")
        ).toBeInTheDocument();
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it("asks only a seller app for its subscriber ID", async () => {
        renderForm();
        expect(screen.queryByRole("textbox", { name: /^Subscriber ID/ })).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole("combobox", { name: /^Your role/ }));
        await userEvent.click(await screen.findByRole("option", { name: "Buyer app" }));
        expect(screen.queryByRole("textbox", { name: /^Subscriber ID/ })).not.toBeInTheDocument();
    });

    it("asks no subscriber ID when the keyword https://testing is the subscriber URL", async () => {
        renderForm();
        await userEvent.click(screen.getByRole("combobox", { name: /^Your role/ }));
        await userEvent.click(await screen.findByRole("option", { name: "Seller app" }));
        expect(screen.getByRole("textbox", { name: /^Subscriber ID/ })).toBeInTheDocument();

        await userEvent.type(
            screen.getByRole("textbox", { name: /^Subscriber URL/ }),
            "https://testing"
        );
        expect(screen.queryByRole("textbox", { name: /^Subscriber ID/ })).not.toBeInTheDocument();
    });

    it("greys out a domain GCR cannot run yet, with why, and won't pick it", async () => {
        renderForm();
        const domain = screen.getByRole("combobox", { name: /^Domain/ });
        await userEvent.click(domain);
        const ret12 = await screen.findByRole("option", { name: /^ONDC:RET12/ });

        expect(ret12).toHaveAttribute("aria-disabled", "true");
        expect(ret12).toHaveTextContent("Its spec has no catalog_rejection yet");
        expect(screen.getByRole("option", { name: "ONDC:RET10" })).not.toHaveAttribute(
            "aria-disabled",
            "true"
        );
        await userEvent.click(ret12);
        expect(domain).toHaveValue("");
    });

    it("greys out a version GCR cannot run yet and picks the one it can", async () => {
        renderForm();
        await userEvent.click(screen.getByRole("combobox", { name: /^Domain/ }));
        await userEvent.click(await screen.findByRole("option", { name: "ONDC:RET13" }));
        const version = screen.getByRole("combobox", { name: /^Version/ });
        await waitFor(() => expect(version).toHaveValue("1.2.5"));

        await userEvent.click(version);
        expect(await screen.findByRole("option", { name: /^1\.2\.0/ })).toHaveAttribute(
            "aria-disabled",
            "true"
        );
        expect(screen.getByRole("option", { name: /^1\.2\.0/ })).toHaveTextContent(
            "Its spec has no L1 validations for catalog_rejection yet"
        );
    });

    it("submits the role, domain, version and subscriber URL", async () => {
        const onSubmit = renderForm();
        await fillDetails();
        await submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0][0]).toEqual({
            role: "seller",
            domain: "ONDC:RET10",
            version: "1.2.5",
            subscriberUrl: "https://shop.example.com/ondc/",
            subscriberId: "shop.example.com",
            orgId: "",
        });
    });
});

describe("GCR setup view", () => {
    it("creates a testing session from the keyword, without a subscriber ID", async () => {
        const open = jest.spyOn(window, "open").mockReturnValue(window);
        mockCreateGcrSession.mockReturnValue({
            unwrap: () =>
                Promise.resolve({
                    sessionId: "s1",
                    testingPartner: {
                        sessionId: "p1",
                        subscriberUrl: "https://wb.example/buyer",
                        npType: "BAP",
                    },
                }),
        });
        render(<SetupView />);
        await userEvent.click(screen.getByRole("combobox", { name: /^Your role/ }));
        await userEvent.click(await screen.findByRole("option", { name: "Seller app" }));
        await userEvent.type(
            screen.getByRole("textbox", { name: /^Subscriber URL/ }),
            "https://testing"
        );
        await userEvent.click(screen.getByRole("combobox", { name: /^Domain/ }));
        await userEvent.click(await screen.findByRole("option", { name: "ONDC:RET10" }));
        await submit();

        await waitFor(() => expect(mockCreateGcrSession).toHaveBeenCalledTimes(1));
        expect(mockCreateGcrSession).toHaveBeenCalledWith({
            role: "seller",
            domain: "ONDC:RET10",
            version: "1.2.5",
            subscriberUrl: "https://testing",
            orgId: undefined,
            userId: undefined,
        });
        // the mock app's session opens in a second tab, as in scenario testing
        await waitFor(() =>
            expect(open).toHaveBeenCalledWith(
                "/flow-testing?sessionId=p1&subscriberUrl=https%3A%2F%2Fwb.example%2Fbuyer&role=BAP",
                "_blank"
            )
        );
        open.mockRestore();
    });

    it("tells a guest that a report needs login and a rerun, and creates a guest session", async () => {
        mockCreateGcrSession.mockReturnValue({
            unwrap: () => Promise.resolve({ sessionId: "s 1" }),
        });
        render(<SetupView />);
        expect(screen.getByRole("alert")).toHaveTextContent(GUEST_BANNER_MESSAGE);

        await fillDetails();
        await submit();

        await waitFor(() => expect(mockCreateGcrSession).toHaveBeenCalledTimes(1));
        expect(mockCreateGcrSession).toHaveBeenCalledWith({
            role: "seller",
            domain: "ONDC:RET10",
            version: "1.2.5",
            subscriberUrl: "https://shop.example.com/ondc",
            subscriberId: "shop.example.com",
            orgId: undefined,
            userId: undefined,
        });
        await waitFor(() =>
            expect(mockNavigate).toHaveBeenCalledWith("/gcr-compliance?sessionId=s%201")
        );
    });

    it("sends the logged-in user and their organisation, with no guest banner", async () => {
        mockUser = { username: "25716" };
        mockActiveOrg = { organisationId: "11899", organisationName: "UAT_1 Org" };
        mockCreateGcrSession.mockReturnValue({
            unwrap: () => Promise.resolve({ sessionId: "s2" }),
        });
        render(<SetupView />);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByTestId("current-organisation")).toHaveTextContent("UAT_1 Org");

        await fillDetails();
        await submit();

        await waitFor(() => expect(mockCreateGcrSession).toHaveBeenCalledTimes(1));
        expect(mockCreateGcrSession).toHaveBeenCalledWith(
            expect.objectContaining({ orgId: "11899", userId: "25716" })
        );
    });

    it("shows the backend's message when the organisation is not allowed", async () => {
        mockCreateGcrSession.mockReturnValue({
            unwrap: () => Promise.reject({ status: 403, message: "Organisation not allowed" }),
        });
        render(<SetupView />);
        await fillDetails();
        await submit();

        await waitFor(() =>
            expect(mockToastError).toHaveBeenCalledWith("Organisation not allowed")
        );
        expect(mockNavigate).not.toHaveBeenCalled();
    });
});
