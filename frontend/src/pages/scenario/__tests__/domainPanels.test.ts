import { domainPanel, roleForDomain, withoutPanelFields } from "@pages/scenario/domainPanels";

// FdDeclarationFields calls the backend through apiClient.ts, which reads import.meta.
const mockGet = jest.fn();
jest.mock("@services/apiClient", () => ({
    axiosInstance: { get: (...a: unknown[]) => mockGet(...a) },
}));

const FD = "ONDC:FIS14:FD";
const form = {
    domain: FD,
    version: "0.1.4",
    usecaseId: "",
    env: "PRE-PRODUCTION",
    subscriberUrl: "https://investor.example/fd",
    npType: "Investor App",
    config: "saved-1",
    fdDeclarationText: JSON.stringify({ participant: { role: "INVESTOR_APP" } }),
};

describe("domain panels", () => {
    it("Beckn domains have no panel: the common form, BAP / BPP, no panel values in the request", () => {
        expect(domainPanel("ONDC:FIS12")).toBeUndefined();
        expect(domainPanel(undefined)).toBeUndefined();
        expect(roleForDomain("ONDC:FIS12", "Investor App")).toBe("BAP");
        expect(roleForDomain("ONDC:FIS12", "BPP")).toBe("BPP");
        const req = withoutPanelFields({
            ...form,
            domain: "ONDC:FIS12",
            npType: "BAP",
            subscriberId: "x",
        });
        expect(req).not.toHaveProperty("fdDeclarationText");
        expect(req).not.toHaveProperty("subscriberId");
        expect(req).toHaveProperty("config", "saved-1");
    });

    it("FD: its role names, the declaration parsed into the request, BAP/BPP sent", () => {
        const fd = domainPanel(` ${FD} `)!;
        expect(fd.roleOptions).toEqual(["Investor App", "Deposit Issuer"]);
        expect(roleForDomain(FD, "BPP")).toBe("Deposit Issuer");
        const req = fd.toRequest(form);
        expect(req.npType).toBe("BAP");
        expect(req.subscriberId).toBe("investor.example");
        expect(req.fdDeclaration).toEqual({
            participant: { role: "INVESTOR_APP", subscriberId: "investor.example" },
        });
        expect(req).not.toHaveProperty("fdDeclarationText");
        expect(req).not.toHaveProperty("config");
    });

    it("FD refusal: the message and the first three error findings", () => {
        const fd = domainPanel(FD)!;
        const finding = (n: number) => ({ level: "error", scope: `s${n}`, message: `m${n}` });
        const body = {
            message: "Declaration invalid",
            data: { findings: [1, 2, 3, 4].map(finding) },
        };
        expect(fd.refusal(body)).toBe("Declaration invalid: s1: m1; s2: m2; s3: m3 (+1 more)");
        expect(fd.refusal({ message: "No declaration" })).toBe("No declaration");
        expect(fd.refusal(undefined)).toBeUndefined();
    });

    it("FD testing mode: both sides from an investor declaration, issuer first", async () => {
        const decl = { participant: { role: "INVESTOR_APP" } };
        const { sessions, note } = await domainPanel(FD)!.testingSessions({
            ...form,
            fdDeclaration: decl,
        });
        expect(sessions.map((s) => [s.npType, s.fdTesting])).toEqual([
            ["BPP", true],
            ["BAP", true],
        ]);
        expect(sessions[0].fdDeclaration).toBe(decl);
        expect(mockGet).not.toHaveBeenCalled();
        expect(note).toMatch(/Investor App \(BAP\) tab first/);
    });

    it("FD testing mode: an issuer's declaration is kept, so both sides play its own schemes", async () => {
        const decl = { participant: { role: "DEPOSIT_ISSUER" } };
        const { sessions } = await domainPanel(FD)!.testingSessions({
            ...form,
            fdDeclaration: decl,
        });
        expect(sessions.map((s) => s.fdDeclaration)).toEqual([decl, decl]);
        expect(mockGet).not.toHaveBeenCalled();
    });

    it("FD testing mode: a declaration with neither role gets the investor sample", async () => {
        const sample = { participant: { role: "INVESTOR_APP" }, schemes: [] };
        mockGet.mockResolvedValueOnce({ data: { data: { investor_booking: sample } } });
        const { sessions } = await domainPanel(FD)!.testingSessions({
            ...form,
            fdDeclaration: { participant: {} },
        });
        expect(sessions[0].fdDeclaration).toBe(sample);
    });
});
