import {
    CONFIG_NAME_MAX_LENGTH,
    generateConfigName,
    mapSavedPreferences,
    toPreferencePayload,
    validateConfigName,
} from "@pages/scenario/savedConfig";
import type { IScenarioFormData } from "@pages/scenario/types";

describe("validateConfigName", () => {
    it.each(["my-config", "kiranakart-buyer", "RET10_v1.2.5", "a", "Test_1.0"])(
        "accepts %p",
        (name) => {
            expect(validateConfigName(name, [])).toBeNull();
        }
    );

    it("trims before checking, and rejects an empty name", () => {
        expect(validateConfigName("  ok  ", [])).toBeNull();
        // A space inside the name is refused (it would be stored as %20).
        expect(validateConfigName("o k", [])).toMatch(/no spaces/);
        expect(validateConfigName("   ", [])).toMatch(/Enter a name/);
        expect(validateConfigName("", [])).toMatch(/Enter a name/);
    });

    it.each([
        "my config",
        "a/b",
        "a?b",
        "a#b",
        "a%20b",
        "$x",
        "..",
        ".hidden",
        "-x",
        "_x",
        "naïve",
    ])("rejects %p (not safe in a web address, or not a plain name)", (name) => {
        expect(validateConfigName(name, [])).toMatch(/Start with a letter or number/);
    });

    it("limits the length", () => {
        expect(validateConfigName("a".repeat(CONFIG_NAME_MAX_LENGTH), [])).toBeNull();
        expect(validateConfigName("a".repeat(CONFIG_NAME_MAX_LENGTH + 1), [])).toMatch(
            /characters or fewer/
        );
    });

    it("blocks a name that already exists, ignoring case, so nothing is silently replaced", () => {
        expect(validateConfigName("Kiranakart", ["kiranakart", "other"])).toMatch(/already exists/);
        expect(validateConfigName("new-one", ["kiranakart"])).toBeNull();
    });
});

describe("toPreferencePayload / mapSavedPreferences", () => {
    const form: IScenarioFormData = {
        subscriberUrl: "  https://shop.example.com/ondc  ",
        domain: "ONDC:RET10",
        version: "1.2.5",
        usecaseId: "GROCERY",
        npType: "BAP",
        env: "PRE-PRODUCTION",
        orgId: "11899",
    };

    it("builds the API payload, trimming the URL and omitting an empty organisation", () => {
        expect(toPreferencePayload(form)).toEqual({
            subscriber_url: "https://shop.example.com/ondc",
            domain: "ONDC:RET10",
            version: "1.2.5",
            usecase_id: "GROCERY",
            np_type: "BAP",
            env: "PRE-PRODUCTION",
            org_id: "11899",
        });
        expect(toPreferencePayload({ ...form, orgId: "" }).org_id).toBeUndefined();
    });

    it("reads back what it stored", () => {
        const payload = toPreferencePayload(form);
        expect(mapSavedPreferences({ mine: payload }).mine).toEqual({
            ...form,
            subscriberUrl: "https://shop.example.com/ondc",
        });
    });
});

describe("generateConfigName", () => {
    const data = {
        domain: "ONDC:RET10",
        npType: "BPP",
        subscriberUrl: "https://shop.example.com/ondc/",
    };

    it("is <domain>-<role>-<host>, and passes the name rules", () => {
        const name = generateConfigName(data, []);
        expect(name).toBe("ONDC-RET10-BPP-shop.example.com");
        expect(validateConfigName(name, [])).toBeNull();
    });

    it("adds -2, -3, ... when the name is taken (ignoring case)", () => {
        expect(generateConfigName(data, ["ondc-ret10-bpp-shop.example.com"])).toBe(
            "ONDC-RET10-BPP-shop.example.com-2"
        );
        expect(
            generateConfigName(data, [
                "ONDC-RET10-BPP-shop.example.com",
                "ONDC-RET10-BPP-shop.example.com-2",
            ])
        ).toBe("ONDC-RET10-BPP-shop.example.com-3");
    });

    it("stays within the length limit for a very long address, even with a number added", () => {
        const long = { ...data, subscriberUrl: `https://${"x".repeat(80)}.example.com` };
        const first = generateConfigName(long, []);
        const second = generateConfigName(long, [first]);
        expect(validateConfigName(first, [])).toBeNull();
        expect(validateConfigName(second, [first])).toBeNull();
    });

    it("drops characters the name rules don't allow", () => {
        const name = generateConfigName(
            { domain: "nic2004:60232", npType: "BAP", subscriberUrl: "http://my shop.com:8080/x" },
            []
        );
        expect(validateConfigName(name, [])).toBeNull();
    });
});
