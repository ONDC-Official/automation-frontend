import { beforeEach, describe, expect, it, vi } from "vitest";

/** GCR compliance sessions: what /gcr/sessions stores and what it locks. */

// utils/axios validates these at import time and throws without them.
for (const key of [
	"DB_SERVICE",
	"CONFIG_SERVICE",
	"MOCK_SERVICE",
	"REPORTING_SERVICE",
	"API_SERVICE_KEY",
]) {
	process.env[key] = process.env[key] ?? `http://localhost/${key}`;
}
process.env.API_SERVICE = "https://wb.example/api-service";
process.env.BACKEND_URL = "https://wb.example/backend";
process.env.GCR_CONFIG_SERVICE = "http://gcr-config";

const upsertSessionInDb = vi.fn().mockResolvedValue({});
const saveSessionSettingsInDb = vi.fn().mockResolvedValue(undefined);
vi.mock("../services/dbService", () => ({
	upsertSessionInDb: (...args: unknown[]) => upsertSessionInDb(...args),
	saveSessionSettingsInDb: (...args: unknown[]) => saveSessionSettingsInDb(...args),
}));

const get = vi.fn();
vi.mock("../utils/axios", () => ({ default: { get: (...args: unknown[]) => get(...args) } }));

const { RedisService } = await import("@ondc/ondc-automation-cache-lib");
const { createGcrSession, getGcrSession, gcrStateKey, GcrRequestError, pullSessionKey } = await import(
	"../services/gcrService"
);
const { updateSessionService } = await import("../services/sessionService");

const flow = (id: string, order: number, caseId: string, extra = {}) => ({
	id,
	description: `${caseId} description`,
	sequence: [],
	tags: ["GCR", "MANDATORY", "REPORTABLE"],
	meta: { order, case: caseId, title: `${caseId} title`, ...extra },
});

const INPUT = {
	domain: "ONDC:RET10",
	version: "1.2.5",
	subscriberUrl: "https://np.example/ondc",
	subscriberId: "np.example",
};

beforeEach(() => {
	RedisService.__reset();
	upsertSessionInDb.mockClear();
	get.mockReset();
	get.mockImplementation(async (url: string, config?: any) => {
		if (url === "http://gcr-config/gcr/meta") {
			return {
				data: {
					data: {
						build: { version: "1.0.0" },
						retailDomains: [{ key: "ONDC:RET10", version: ["1.2.5"] }],
						unavailableDomains: [
							{ key: "ONDC:RET12", version: "1.2.5", reason: "its spec has no catalog_rejection yet" },
						],
						catalogRejectionErrors: { "ONDC:RET10@1.2.5": "errors" },
					},
				},
			};
		}
		if (url === "http://gcr-config/gcr/ui/flow") {
			return {
				data: {
					data: {
						flows:
							config.params.role === "seller"
								? [
										flow("GCR_S03_ON_DEMAND_PULL", 3, "S3", { trigger: "NP_PULL" }),
										flow("GCR_S01_GENERIC_FULL_CATALOG", 1, "S1"),
									]
								: [flow("GCR_B01_FULL_CATALOG_SEARCH", 1, "B1")],
					},
				},
			};
		}
		throw new Error(`unexpected GET ${url}`);
	});
});

describe("createGcrSession", () => {
	it("creates a seller session on the retail domain with the GCR flows", async () => {
		const { sessionId } = await createGcrSession(
			{ ...INPUT, role: "seller" },
			{ userId: "asha", orgId: "org-1" },
			{}
		);

		const stored = JSON.parse(RedisService.__store.get(sessionId));
		expect(stored).toMatchObject({
			npType: "BPP",
			domain: "ONDC:RET10",
			version: "1.2.5",
			usecaseId: "GCR_SELLER",
			userId: "asha",
			orgId: "org-1",
			sessionDifficulty: { gcrMode: true, useGzip: false, protocolValidations: true },
		});
		expect(JSON.parse(RedisService.__store.get(gcrStateKey(sessionId)))).toMatchObject({
			role: "seller",
			testBuyerId: "gcr-test-buyer.wb.example",
			// catalog_rejection is the domain's: where its spec puts the errors
			catalogRejectionErrors: "errors",
			userId: "asha",
			orgId: "org-1",
		});
		expect(Object.keys(stored.flowConfigs)).toHaveLength(2);
		expect(upsertSessionInDb).toHaveBeenCalledWith(
			sessionId,
			expect.objectContaining({
				sessionType: "GCR_COMPLIANCE",
				usecaseId: "GCR_SELLER",
				orgId: "org-1",
			})
		);
	});

	it("turns gzip on for a buyer app and marks it a BAP", async () => {
		const { sessionId } = await createGcrSession({ ...INPUT, role: "buyer" }, {}, {});

		const stored = JSON.parse(RedisService.__store.get(sessionId));
		expect(stored.npType).toBe("BAP");
		expect(stored.usecaseId).toBe("GCR_BUYER");
		// L1 for buyer apps too: ONIX's GCR mode checks what GCR adds with GCR's rules
		expect(stored.sessionDifficulty).toMatchObject({
			gcrMode: true,
			useGzip: true,
			protocolValidations: true,
		});
	});

	it("keeps its GCR state when a flow run rewrites the session", async () => {
		const { sessionId } = await createGcrSession(
			{ ...INPUT, role: "seller" },
			{ userId: "asha", orgId: "org-1" },
			{}
		);
		// the API service keeps only the session fields it knows
		const { userId, orgId, activeStep, ...known } = JSON.parse(RedisService.__store.get(sessionId));
		await RedisService.setKey(sessionId, JSON.stringify(known));

		const session = await getGcrSession(sessionId);
		expect(session.loggedIn).toBe(true);
		expect(session.cases).toHaveLength(2);
	});

	it("gives each session its own ID", async () => {
		const first = await createGcrSession({ ...INPUT, role: "seller" }, {}, {});
		const second = await createGcrSession({ ...INPUT, role: "buyer" }, {}, {});
		expect(first.sessionId).not.toBe(second.sessionId);
	});

	it.each([
		["an unknown role", { ...INPUT, role: "gateway" }],
		["a domain without GCR flows", { ...INPUT, domain: "ONDC:TRV11", role: "seller" }],
		["a subscriber URL that is not a URL", { ...INPUT, subscriberUrl: "np.example", role: "seller" }],
		["a seller app without a subscriber ID", { ...INPUT, subscriberId: " ", role: "seller" }],
	])("rejects %s", async (_name, input) => {
		await expect(createGcrSession(input, {}, {})).rejects.toMatchObject({ status: 400 });
	});

	it("says why a deployed domain cannot be tested yet", async () => {
		await expect(
			createGcrSession({ ...INPUT, domain: "ONDC:RET12", role: "seller" }, {}, {})
		).rejects.toMatchObject({
			status: 400,
			message: "GCR compliance is not available for ONDC:RET12 1.2.5: its spec has no catalog_rejection yet",
		});
	});
});

describe("a https://testing session", () => {
	const TESTING = { ...INPUT, subscriberUrl: "https://testing", subscriberId: undefined };
	const read = (key: string) => JSON.parse(RedisService.__store.get(key));

	it("tests a seller app played by a second workbench session", async () => {
		const { sessionId } = await createGcrSession({ ...TESTING, role: "seller" }, {}, {});

		const { testingPartner } = await getGcrSession(sessionId);
		// each session is addressed by the URL the other one calls
		expect(read(sessionId).subscriberUrl).toBe(
			"https://wb.example/api-service/ONDC:RET10/1.2.5/seller"
		);
		expect(testingPartner).toMatchObject({
			npType: "BAP",
			subscriberUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/buyer",
		});
		expect(read(testingPartner!.sessionId)).toMatchObject({
			npType: "BAP",
			usecaseId: "GCR_SELLER",
			subscriberUrl: testingPartner!.subscriberUrl,
			sessionDifficulty: { gcrMode: false, protocolValidations: false },
		});
		expect(Object.keys(read(testingPartner!.sessionId).flowConfigs)).toHaveLength(2);
		// the partner's mock builds the seller's payloads from the same GCR state
		expect(read(gcrStateKey(testingPartner!.sessionId))).toMatchObject({
			role: "seller",
			testBuyerId: "gcr-test-buyer.wb.example",
		});
		expect(read(gcrStateKey(sessionId)).testBuyerUri).toBe(testingPartner!.subscriberUrl);
	});

	it("tests a buyer app the same way", async () => {
		const { sessionId } = await createGcrSession({ ...TESTING, role: "buyer" }, {}, {});
		const { testingPartner, subscriberUrl } = await getGcrSession(sessionId);
		expect(subscriberUrl).toMatch(/\/buyer$/);
		expect(testingPartner).toMatchObject({ npType: "BPP" });
		expect(testingPartner!.subscriberUrl).toMatch(/\/seller$/);
	});

	it("is not created for a real subscriber URL", async () => {
		const { sessionId } = await createGcrSession({ ...INPUT, role: "seller" }, {}, {});
		expect((await getGcrSession(sessionId)).testingPartner).toBeNull();
	});
});

describe("getGcrSession", () => {
	it("lists the cases in sheet order with what the participant must configure", async () => {
		const { sessionId } = await createGcrSession({ ...INPUT, role: "seller" }, {}, {});

		const session = await getGcrSession(sessionId);

		expect(session.cases.map((c) => c.caseId)).toEqual(["S1", "S3"]);
		expect(session.cases[1]).toMatchObject({ mandatory: true, trigger: "NP_PULL" });
		expect(session.loggedIn).toBe(false);
		expect(session.identity.gcrSubscriberId).toBe("wb.example");
		expect(session.identity.gcrUrl).toBe(
			"https://wb.example/api-service/ONDC:RET10/1.2.5/buyer"
		);
		// served by the API service, the only service participants call
		expect(session.identity.pullUrl).toBe(
			"https://wb.example/api-service/ONDC:RET10/1.2.5/gcr/mgmt/api/v1/catalog/pull"
		);
		// the signer and the version in the pull URL pick the session; the mock service
		// reads the versioned key, and the domain-only one when the URL has no version
		expect(pullSessionKey("np.example", "ONDC:RET10", "1.2.5")).toBe("GCR_PULL_NP_np.example|ONDC:RET10|1.2.5");
		for (const key of [pullSessionKey("np.example", "ONDC:RET10", "1.2.5"), pullSessionKey("np.example", "ONDC:RET10")]) {
			expect(await RedisService.getKey(key)).toBe(JSON.stringify(sessionId));
		}
	});

	it("needs a user and an organisation to count as logged in", async () => {
		const { sessionId } = await createGcrSession(
			{ ...INPUT, role: "buyer" },
			{ userId: "asha", orgId: "org-1" },
			{}
		);
		const session = await getGcrSession(sessionId);
		expect(session.loggedIn).toBe(true);
		expect(session.identity.gcrUrl).toMatch(/\/seller$/);
		expect(session.identity.pullUrl).toBeUndefined();
	});

	it("answers 404 for a session that is not a GCR session", async () => {
		RedisService.__store.set("plain", JSON.stringify({ npType: "BAP" }));
		await expect(getGcrSession("plain")).rejects.toBeInstanceOf(GcrRequestError);
		await expect(getGcrSession("missing")).rejects.toMatchObject({ status: 404 });
	});
});

describe("settings of a GCR session", () => {
	it("cannot be changed", async () => {
		const { sessionId } = await createGcrSession({ ...INPUT, role: "buyer" }, {}, {});

		await updateSessionService(
			sessionId,
			{ sessionDifficulty: { gcrMode: false, useGzip: false } as any, activeFlow: "X" },
			{}
		);

		const stored = JSON.parse(RedisService.__store.get(sessionId));
		expect(stored.sessionDifficulty).toMatchObject({ gcrMode: true, useGzip: true });
		expect(stored.activeFlow).toBe("X");
		expect(saveSessionSettingsInDb).not.toHaveBeenCalled();
	});
});
