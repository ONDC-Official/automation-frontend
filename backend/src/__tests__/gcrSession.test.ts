import { beforeEach, describe, expect, it, vi } from "vitest";

/** GCR compliance cases in a Scenario Testing session. */

// utils/axios validates these at import time and throws without them.
for (const key of [
	"DB_SERVICE",
	"CONFIG_SERVICE",
	"MOCK_SERVICE",
	"REPORTING_SERVICE",
	"API_SERVICE_KEY",
]) {
	process.env[key] = `http://${key.toLowerCase().replace(/_/g, "-")}`;
}
process.env.API_SERVICE = "https://wb.example/api-service";
process.env.BACKEND_URL = "https://wb.example/backend";
process.env.GCR_CONFIG_SERVICE = "http://gcr-config";
delete process.env.GCR_PUBLIC_API_SERVICE;
delete process.env.GCR_SUBSCRIBER_ID;

vi.mock("../services/dbService", () => ({
	upsertSessionInDb: vi.fn().mockResolvedValue({}),
	saveSessionSettingsInDb: vi.fn().mockResolvedValue(undefined),
	getRawSession: vi.fn(),
}));

const get = vi.fn();
const post = vi.fn();
vi.mock("../utils/axios", () => ({
	default: {
		get: (...args: unknown[]) => get(...args),
		post: (...args: unknown[]) => post(...args),
	},
}));

const { RedisService } = await import("@ondc/ondc-automation-cache-lib");
const { clearGcrDomainsCache, getGcrReport } = await import("../services/gcrService");
const { createSessionService } = await import("../services/sessionService");
const { getSession } = await import("../controllers/sessionController");
const { generateReport } = await import("../controllers/flowController");

const gcrFlow = (id: string, order: number, caseId: string, extra = {}) => ({
	id,
	sequence: [],
	tags: ["GCR", "MANDATORY", "REPORTABLE"],
	meta: { order, case: caseId, title: `${caseId} title`, ...extra },
});

const FLOWS: Record<string, unknown[]> = {
	seller: [gcrFlow("GCR_S03", 3, "S3", { trigger: "NP_PULL" }), gcrFlow("GCR_S01", 1, "S1")],
	buyer: [gcrFlow("GCR_B01", 1, "B1")],
};
let gcrDown = false;

const DATA = {
	domain: "ONDC:RET10",
	version: "1.2.5",
	npType: "BPP",
	subscriberUrl: "https://np.example/ondc",
	usecaseId: "GROCERY",
	env: "STAGING",
};

const create = async (overrides = {}) => {
	await createSessionService("s1", { ...DATA, ...overrides } as any, {});
	return JSON.parse((await RedisService.getKey("s1")) as string);
};

const call = async (handler: any, req: Record<string, unknown>) => {
	const res: any = {};
	res.status = vi.fn(() => res);
	res.send = vi.fn(() => res);
	res.json = vi.fn(() => res);
	await handler({ headers: {}, query: {}, ...req } as any, res);
	return res;
};

beforeEach(() => {
	(RedisService as any).__reset();
	clearGcrDomainsCache();
	gcrDown = false;
	post.mockReset().mockResolvedValue({ status: 200, data: {} });
	get.mockReset().mockImplementation(async (url: string, config?: any) => {
		if (url.endsWith("/ui/flow") && !url.includes("/gcr/")) {
			return { data: { data: { flows: [{ id: "Discovery", sequence: [], tags: ["MANDATORY"] }] } } };
		}
		if (gcrDown) throw new Error("GCR config is down");
		if (url === "http://gcr-config/gcr/meta") {
			return {
				data: {
					data: {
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
			return { data: { data: { flows: FLOWS[config.params.role] } } };
		}
		throw new Error(`unexpected GET ${url}`);
	});
});

describe("creating a session", () => {
	it("adds the seller cases after the domain's flows, in sheet order", async () => {
		const session = await create();
		expect(Object.keys(session.flowConfigs)).toEqual(["Discovery", "GCR_S01", "GCR_S03"]);
		expect(session).toMatchObject({ usecaseId: "GROCERY", npType: "BPP" });
		expect(session.sessionDifficulty).not.toHaveProperty("gcrMode");
		expect(session.flowConfigs.GCR_S03.title).toBe("S3 · S3 title");
		expect(session.flowConfigs.GCR_S03.meta).toEqual({
			order: 3,
			case: "S3",
			title: "S3 title",
			trigger: "NP_PULL",
			gcr: {
				role: "seller",
				gcrSubscriberId: "wb.example",
				gcrUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/buyer",
				pullUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/gcr/mgmt/api/v1/catalog/pull",
				testBuyerId: "gcr-test-buyer.wb.example",
				catalogRejectionErrors: "errors",
			},
		});
	});

	it("links the two sessions of https://testing to each other, and nothing else", async () => {
		const read = async (id: string) => JSON.parse((await RedisService.getKey(id)) as string);
		const make = async (id: string, overrides = {}) => {
			await createSessionService(id, { ...DATA, ...overrides } as any, {});
			return (await read(id)).pairSessionId;
		};
		expect(await make("seller")).toBeUndefined();
		// same app, another version, or a session that does not exist
		expect(await make("x1", { pairSessionId: "seller" })).toBeUndefined();
		expect(await make("x2", { npType: "BAP", version: "1.2.0", pairSessionId: "seller" })).toBeUndefined();
		expect(await make("x3", { npType: "BAP", pairSessionId: "gone" })).toBeUndefined();

		expect(await make("buyer", { npType: "BAP", pairSessionId: "seller" })).toBe("seller");
		expect((await read("seller")).pairSessionId).toBe("buyer");
		// a linked session is not taken over
		expect(await make("x4", { npType: "BAP", pairSessionId: "seller" })).toBeUndefined();
		expect((await read("seller")).pairSessionId).toBe("buyer");
	});

	it("adds the buyer cases for a buyer app", async () => {
		const session = await create({ npType: "BAP" });
		expect(Object.keys(session.flowConfigs)).toEqual(["Discovery", "GCR_B01"]);
		expect(session.flowConfigs.GCR_B01.meta.gcr).toMatchObject({
			role: "buyer",
			gcrUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/seller",
		});
		expect(session.flowConfigs.GCR_B01.meta.gcr).not.toHaveProperty("pullUrl");
	});

	// each tab also holds the other app's cases, to play that app for the other tab
	it.each([
		["BPP", "seller", ["Discovery", "GCR_S01", "GCR_S03", "GCR_B01"]],
		["BAP", "buyer", ["Discovery", "GCR_B01", "GCR_S01", "GCR_S03"]],
	])("testing mode: %s at /%s has the cases of both apps", async (npType, side, flows) => {
		const session = await create({
			npType,
			subscriberUrl: `https://wb.example/api-service/ONDC:RET10/1.2.5/${side}`,
		});
		expect(Object.keys(session.flowConfigs)).toEqual(flows);
		const [seller, buyer] = ["GCR_S01", "GCR_B01"].map((id) => session.flowConfigs[id].meta.gcr);
		expect([seller.role, buyer.role]).toEqual(["seller", "buyer"]);
		expect([seller.testing, buyer.testing]).toEqual([true, true]);
		// only the side that acts as the GCR sends the test buyer's rejection
		expect(seller.testBuyerUri).toBe(
			npType === "BPP" ? "https://wb.example/api-service/ONDC:RET10/1.2.5/buyer" : undefined,
		);
		expect(buyer.testBuyerUri).toBeUndefined();
	});

	it.each([
		["a domain GCR cannot run on", { domain: "ONDC:RET12" }],
		["a domain that is not retail", { domain: "ONDC:TRV11" }],
	])("adds none for %s", async (_, overrides) => {
		expect(Object.keys((await create(overrides)).flowConfigs)).toEqual(["Discovery"]);
	});

	it("gives up on a config service that hangs", async () => {
		await create();
		const gcrCalls = get.mock.calls.filter(([url]) => url.includes("/gcr/"));
		expect(gcrCalls).toHaveLength(2);
		for (const [, config] of gcrCalls) expect(config.timeout).toBe(5_000);
	});

	it("still creates the session when the GCR cases cannot be read", async () => {
		gcrDown = true;
		expect(Object.keys((await create()).flowConfigs)).toEqual(["Discovery"]);
	});
});

describe("GET /sessions", () => {
	const read = async () => (await call(getSession, { query: { session_id: "s1" } })).send.mock.calls[0][0];

	it("says why a retail domain has no GCR cases", async () => {
		await create({ domain: "ONDC:RET12" });
		expect((await read()).gcrUnavailable).toBe("its spec has no catalog_rejection yet");
	});

	it("says to start a new session when this one is from before GCR", async () => {
		gcrDown = true;
		await create();
		gcrDown = false;
		expect((await read()).gcrUnavailable).toContain("Start a new session");
	});

	it("does not ask a config service that is down on every read", async () => {
		gcrDown = true;
		await create();
		get.mockClear();
		expect(await read()).not.toHaveProperty("gcrUnavailable");
		await read();
		expect(get).toHaveBeenCalledTimes(1);
	});

	it("adds nothing for a Protocol Playground session", async () => {
		const session = await create({ domain: "ONDC:RET12" });
		await RedisService.setKey("s1", JSON.stringify({ ...session, usecaseId: "PLAYGROUND-FLOW" }));
		expect(await read()).not.toHaveProperty("gcrUnavailable");
	});

	it.each([
		["the session has them", {}],
		["the domain is not retail", { domain: "ONDC:TRV11" }],
	])("adds nothing when %s", async (_, overrides) => {
		await create(overrides);
		expect(await read()).not.toHaveProperty("gcrUnavailable");
	});
});

describe("POST /flow/report", () => {
	const report = async () => {
		await call(generateReport, { query: { sessionId: "s1" }, body: { Discovery: ["p1"] } });
		return post.mock.calls[0][1];
	};

	it("sends the app's own GCR cases and the pull request with the normal body", async () => {
		const session = await create({
			subscriberUrl: "https://wb.example/api-service/ONDC:RET10/1.2.5/seller",
		});
		session.flowConfigs.GCR_S03.meta.pull = { signatureValid: true, errors: [], transactionId: "t3" };
		await RedisService.setKey("s1", JSON.stringify(session));
		expect(await report()).toEqual({
			Discovery: ["p1"],
			gcr: {
				role: "seller",
				gcrSubscriberId: "wb.example",
				testBuyerId: "gcr-test-buyer.wb.example",
				pull: { signatureValid: true, errors: [], transactionId: "t3" },
				cases: [
					{ flowId: "GCR_S01", caseId: "S1", title: "S1 title", mandatory: true },
					{ flowId: "GCR_S03", caseId: "S3", title: "S3 title", mandatory: true },
				],
			},
		});
	});

	it("leaves the body alone without GCR cases", async () => {
		await create({ domain: "ONDC:TRV11" });
		expect(await report()).toEqual({ Discovery: ["p1"] });
	});

	it("fails when the session cannot be read, instead of leaving its GCR cases out", async () => {
		const res = await call(generateReport, { query: { sessionId: "s1" }, body: { GCR_S01: ["p1"] } });
		expect(res.status).toHaveBeenCalledWith(500);
		expect(post).not.toHaveBeenCalled();
	});
});

describe("getGcrReport", () => {
	it("still opens a report made on the former GCR page", async () => {
		get.mockResolvedValue({
			status: 200,
			data: { summary: { verdict: "COMPLIANT" }, createdAt: "2026-12-09", html: "<p/>" },
		});
		expect(await getGcrReport("GCR-RET10-20261209-abc123")).toMatchObject({
			verdict: "COMPLIANT",
			html: "<p/>",
		});
	});

	it("is not found for an unknown or malformed ID", async () => {
		get.mockResolvedValue({ status: 404, data: {} });
		await expect(getGcrReport("GCR-RET10-20261209-zzzzzz")).rejects.toThrow("Report not found");
		await expect(getGcrReport("../sessions")).rejects.toThrow("Report not found");
	});
});
