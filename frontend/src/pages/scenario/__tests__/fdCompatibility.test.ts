import {
    compatibility,
    counterpartyPreset,
    partlyBlocked,
} from "@pages/scenario/FdCompatibilityPreview";

const investor = (caps: object, groups = ["BOOKING"], counterparty?: object) => ({
    participant: { role: "INVESTOR_APP", actionGroups: groups, capabilities: caps },
    ...(counterparty ? { counterparty } : {}),
});
const result = (rows: { label: string; result: string }[], label: string) =>
    rows.find((r) => r.label === label)?.result;

describe("FD compatibility preview", () => {
    it("investor app, no counterparty: the mock copies you, every row is a normal flow", () => {
        const [m1, m2, mr] = compatibility(
            investor({
                kycMethodsAccepted: ["ISSUER_HOSTED", "CKYC_LOOKUP"],
                paymentModesAccepted: ["UPI"],
            })
        );
        expect([m1.id, m2.id, mr.id]).toEqual(["M-1", "M-2", "M-R"]);
        expect(m1.rows.every((r) => r.result === "Normal flow")).toBe(true);
        // M-R accepts only the first KYC method: the app must not send the second there.
        expect(result(mr.rows, "CKYC lookup KYC method")).toBe("App must not send it");
    });

    it("investor app against a counterparty: must not send, not used, no bookable flow", () => {
        const [m1] = compatibility(
            investor(
                { kycMethodsAccepted: ["ISSUER_HOSTED"], paymentModesAccepted: ["UPI", "IMPS"] },
                ["BOOKING"],
                {
                    actionGroups: ["BOOKING"],
                    capabilities: {
                        kycMethodsAccepted: ["CKYC_LOOKUP"],
                        paymentModesAccepted: ["UPI", "NET_BANKING"],
                    },
                }
            )
        );
        expect(result(m1.rows, "UPI payment mode")).toBe("Normal flow");
        expect(result(m1.rows, "IMPS payment mode")).toBe("App must not send it");
        expect(result(m1.rows, "Net banking payment mode")).toBe("Not used");
        expect(m1.noBooking).toBe("kycMethodsAccepted");
    });

    it("deposit issuer: a value one scheme lacks must be refused on that scheme", () => {
        const [s1, s2] = compatibility({
            participant: { role: "DEPOSIT_ISSUER", actionGroups: ["BOOKING"] },
            schemes: [
                {
                    schemeId: "S-1",
                    capabilities: {
                        kycMethodsAccepted: ["ISSUER_HOSTED"],
                        paymentModesAccepted: ["UPI", "NET_BANKING"],
                    },
                },
                {
                    schemeId: "S-2",
                    capabilities: {
                        kycMethodsAccepted: ["ISSUER_HOSTED"],
                        paymentModesAccepted: ["UPI"],
                    },
                },
            ],
        });
        expect(result(s1.rows, "Net banking payment mode")).toBe("Normal flow");
        expect(result(s2.rows, "Net banking payment mode")).toBe("Issuer must refuse it");
        expect(s2.noBooking).toBeUndefined();
    });
});

describe("counterpartyPreset", () => {
    const you = {
        groups: ["DISCOVERY", "BOOKING"],
        kyc: ["ISSUER_HOSTED", "CKYC_LOOKUP"],
        pay: ["UPI"],
        svc: [],
    };
    const caps = (n: string) => counterpartyPreset(you, true, n)?.capabilities;

    it("Same as mine is no profile: the mock copies the app", () => {
        expect(counterpartyPreset(you, true, "Same as mine")).toBeUndefined();
    });

    it("Partly different drops your last option and adds one you don't have", () => {
        expect(caps("Partly different")).toMatchObject({
            kycMethodsAccepted: ["ISSUER_HOSTED", "EXISTING_RELATIONSHIP"],
            paymentModesAccepted: ["UPI", "IMPS"],
            etbCheckSupported: false,
        });
        const rows = compatibility(
            investor(
                { kycMethodsAccepted: you.kyc, paymentModesAccepted: you.pay },
                you.groups,
                counterpartyPreset(you, true, "Partly different")
            )
        )[0];
        expect(rows.rows.find((r) => r.label === "CKYC lookup KYC method")?.result).toBe(
            "App must not send it"
        );
        expect(rows.noBooking).toBeUndefined();
    });

    it("No common option leaves no KYC method in common, so no booking", () => {
        expect(caps("No common option")).toMatchObject({
            kycMethodsAccepted: ["EXISTING_RELATIONSHIP"],
            paymentModesAccepted: ["IMPS", "NET_BANKING"],
        });
        const s = compatibility(
            investor(
                { kycMethodsAccepted: you.kyc, paymentModesAccepted: you.pay },
                you.groups,
                counterpartyPreset(you, true, "No common option")
            )
        )[0];
        expect(s.noBooking).toBe("kycMethodsAccepted");
    });
});

describe("counterparty preset for a deposit issuer", () => {
    it("Partly different turns options the investor sends but a scheme lacks into refusals", () => {
        const decl = {
            participant: { role: "DEPOSIT_ISSUER", actionGroups: ["BOOKING"] },
            schemes: [
                {
                    schemeId: "S-1",
                    capabilities: {
                        kycMethodsAccepted: ["ISSUER_HOSTED", "CKYC_LOOKUP"],
                        paymentModesAccepted: ["UPI"],
                    },
                },
            ],
        };
        const you = {
            groups: ["BOOKING"],
            kyc: ["ISSUER_HOSTED", "CKYC_LOOKUP"],
            pay: ["UPI"],
            svc: [],
        };
        const [s1] = compatibility({
            ...decl,
            counterparty: counterpartyPreset(you, false, "Partly different"),
        });
        const row = (l: string) => s1.rows.find((r) => r.label === l)?.result;
        expect(row("Issuer hosted KYC method")).toBe("Normal flow");
        expect(row("CKYC lookup KYC method")).toBe("Not covered");
        expect(row("Existing relationship KYC method")).toBe("Issuer must refuse it");
        expect(row("IMPS payment mode")).toBe("Issuer must refuse it");
    });
});

describe("Partly different needs something to differ (FR-1 AC3)", () => {
    const base = { groups: ["BOOKING"], kyc: ["ISSUER_HOSTED"], pay: ["UPI"], svc: [] as string[] };

    it("one KYC method, one payment mode, no servicing: disabled with a reason", () => {
        expect(partlyBlocked(base)).toMatch(/two KYC methods/);
        expect(counterpartyPreset(base, false, "Partly different")).toBeUndefined();
    });

    it("one of each plus a servicing action: removes the servicing action, keeps KYC and payment", () => {
        const you = { ...base, svc: ["NOMINEE_UPDATE"] };
        expect(partlyBlocked(you)).toBeUndefined();
        const c = counterpartyPreset(you, false, "Partly different")!.capabilities;
        expect(c.kycMethodsAccepted).toContain("ISSUER_HOSTED");
        expect(c.paymentModesAccepted).toContain("UPI");
        expect(c.servicingActionsSupported).not.toContain("NOMINEE_UPDATE");
    });
});
