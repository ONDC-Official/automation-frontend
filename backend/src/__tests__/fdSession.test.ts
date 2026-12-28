import { beforeEach, describe, expect, it, vi } from "vitest";

/** Session creation: Beckn sessions as upstream stores them; FD sessions through services/fd. */

for (const key of ["DB_SERVICE", "CONFIG_SERVICE", "MOCK_SERVICE", "REPORTING_SERVICE", "API_SERVICE_KEY", "API_SERVICE"]) {
	process.env[key] = process.env[key] ?? `http://localhost/${key}`;
}

vi.mock("../services/dbService", () => ({
	upsertSessionInDb: vi.fn().mockResolvedValue({}),
	saveSessionSettingsInDb: vi.fn(),
}));
const get = vi.fn();
const post = vi.fn();
vi.mock("../utils/axios", () => ({
	default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

const { RedisService } = await import("@ondc/ondc-automation-cache-lib");
const { createSessionService } = await import("../services/sessionService");
const { SessionRequestError } = await import("../services/fd/fdSession");

const saved = async (id: string) => JSON.parse((await RedisService.getKey(id)) as string);
const base = { npType: "BAP", version: "x", subscriberUrl: "https://np.example/ondc", env: "STAGING", usecaseId: "U" };

beforeEach(() => {
	RedisService.__reset();
	get.mockReset().mockResolvedValue({ data: { data: { flows: [{ id: "search_flow" }] } } });
	post.mockReset().mockResolvedValue({
		data: {
			data: {
				flows: [{ id: "fdg_1" }],
				plan: [{ id: "fdg_1" }, { id: "fdg_2" }],
				runnerConfigs: { fdg_1: { steps: 1 } },
				fixtures: { schemes: [] },
				fixturesSha256: "abc",
				checks: [],
			},
		},
	});
});

describe("createSessionService", () => {
	it("Beckn: flows from /ui/flow, no FD fields (a subscriberId in the request is not stored)", async () => {
		await createSessionService("b1", { ...base, domain: "ONDC:FIS12", subscriberId: "np.example" } as any, {});
		expect(get).toHaveBeenCalledWith("http://localhost/CONFIG_SERVICE/ui/flow", expect.anything());
		expect(post).not.toHaveBeenCalled();
		const s = await saved("b1");
		expect(Object.keys(s.flowConfigs)).toEqual(["search_flow"]);
		expect(Object.keys(s).filter((k) => k.startsWith("fd") || k === "subscriberId")).toEqual([]);
	});

	it("FD: flows generated from the declaration, FD fields and FDGEN keys written", async () => {
		const decl = { participant: { role: "INVESTOR_APP" } };
		await createSessionService("f1", { ...base, domain: "ONDC:FIS14:FD", version: "0.1.4", fdDeclaration: decl, subscriberId: "inv.example" } as any, {});
		expect(get).not.toHaveBeenCalled();
		expect(post).toHaveBeenCalledWith("http://localhost/CONFIG_SERVICE/ui/fd/flows", expect.objectContaining({ declaration: decl }));
		const s = await saved("f1");
		expect(Object.keys(s.flowConfigs)).toEqual(["fdg_1"]);
		expect(s.fdDeclaration).toEqual(decl);
		expect(s.fdFlowgen.plan).toHaveLength(2);
		expect(s.fdFixturesKey).toBe("FDGEN::fixtures::abc");
		expect(s.subscriberId).toBe("inv.example");
		expect(JSON.parse((await RedisService.getKey("FDGEN::f1::fdg_1")) as string)).toEqual({ steps: 1 });
		expect(JSON.parse((await RedisService.getKey("FDGEN::fixtures::abc")) as string)).toEqual({ schemes: [] });
	});

	it("FD testing mode: the workbench's own endpoint is the participant, flows from the investor declaration", async () => {
		process.env.FD_WORKBENCH_URL_BASE = "https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/";
		process.env.FD_WORKBENCH_SUBSCRIBER_ID = "workbench.fd";
		const decl = { participant: { role: "INVESTOR_APP" } };
		await createSessionService("t1", { ...base, npType: "BPP", domain: "ONDC:FIS14:FD", fdDeclaration: decl, fdTesting: true } as any, {});
		expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ npType: "BAP", testing: true }));
		const s = await saved("t1");
		expect(s.subscriberUrl).toBe("https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/issuer");
		expect(s.subscriberId).toBe("workbench.fd");
		expect(s.fdTesting).toBe(true);
		expect(s.fdDeclaration.participant.subscriberId).toBe("workbench.fd");
	});

	it("FD testing mode with an issuer's declaration: flows generated for the issuer (its own schemes)", async () => {
		process.env.FD_WORKBENCH_URL_BASE = "https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/";
		process.env.FD_WORKBENCH_SUBSCRIBER_ID = "workbench.fd";
		const decl = { participant: { role: "DEPOSIT_ISSUER" } };
		await createSessionService("t2", { ...base, npType: "BAP", domain: "ONDC:FIS14:FD", fdDeclaration: decl, fdTesting: true } as any, {});
		expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ npType: "BPP", testing: true }));
		const s = await saved("t2");
		expect(s.subscriberUrl).toBe("https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/investor-app");
		expect(s.fdDeclaration.participant).toEqual({ role: "DEPOSIT_ISSUER", subscriberId: "workbench.fd" });
	});

	it("FD testing mode refuses a declaration with neither role", async () => {
		process.env.FD_WORKBENCH_URL_BASE = "https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/";
		process.env.FD_WORKBENCH_SUBSCRIBER_ID = "workbench.fd";
		const run = createSessionService("t3", { ...base, domain: "ONDC:FIS14:FD", fdDeclaration: { participant: {} }, fdTesting: true } as any, {});
		await expect(run).rejects.toMatchObject({ status: 400, body: { code: "FD_TESTING_DECLARATION" } });
		expect(post).not.toHaveBeenCalled();
	});

	it("FD without a declaration is refused with 400", async () => {
		const run = createSessionService("f2", { ...base, domain: "ONDC:FIS14:FD" } as any, {});
		await expect(run).rejects.toBeInstanceOf(SessionRequestError);
		await expect(run).rejects.toMatchObject({ status: 400 });
	});
});
