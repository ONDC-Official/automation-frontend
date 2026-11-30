/**
 * FD (ONDC:FIS14:FD) on its own workbench: with FD_WORKBENCH_URL set, an FD session's flow calls
 * go to the FD workbench (with its control token), in place of the mock service; every other
 * domain, and FD without it, is untouched. FD's flows come from the config service, as any domain's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

for (const key of ["API_SERVICE", "DB_SERVICE", "CONFIG_SERVICE", "MOCK_SERVICE", "REPORTING_SERVICE", "API_SERVICE_KEY"]) {
	process.env[key] = process.env[key] ?? `http://localhost/${key}`;
}
vi.mock("../services/dbService", () => ({ upsertSessionInDb: vi.fn().mockResolvedValue({}), saveSessionSettingsInDb: vi.fn(), getUser: vi.fn(), createUser: vi.fn() }));

const fd = await import("../services/fdWorkbenchService");
const { RedisService } = (await import("@ondc/ondc-automation-cache-lib")) as any;
const { buildMockBaseURL } = await import("../utils");
const axiosInstance = (await import("../utils/axios")).default;

const runInterceptor = async (url: string) => {
	const handlers = (axiosInstance.interceptors.request as any).handlers as { fulfilled: (c: any) => any }[];
	return handlers[0].fulfilled({ url, headers: {} });
};

beforeEach(() => {
	RedisService.__reset();
	process.env.FD_WORKBENCH_URL = "https://fd.local:7443/";
	process.env.FD_CONTROL_TOKEN = "t".repeat(40);
	delete process.env.FD_WORKBENCH_INSECURE_TLS;
});

describe("the FD switch", () => {
	it("validates an FD payload on the FD workbench (api-service test/<action>), any other domain's on the api-service", async () => {
		const { validatePayload } = await import("../controllers/flowController");
		const post = vi.spyOn(axiosInstance, "post").mockResolvedValue({ data: { message: { ack: { status: "ACK" } } } } as any);
		const res = { status: vi.fn().mockReturnThis(), send: vi.fn() };
		const call = (domain: string, version: string) => validatePayload({ params: { action: "quote_request" }, body: { context: { domain, version } } } as any, res as any);
		await call("ONDC:FIS14:FD", "0.1.4");
		expect(post.mock.calls[0]![0]).toBe("https://fd.local:7443/api-service/ONDC:FIS14:FD/0.1.4/test/quote_request");
		await call("ONDC:FIS12", "2.3.0");
		expect(post.mock.calls[1]![0]).toBe("http://localhost/API_SERVICE/ONDC:FIS12/2.3.0/test/quote_request");
		delete process.env.FD_WORKBENCH_URL;
		await call("ONDC:FIS14:FD", "0.1.4");
		expect(post.mock.calls[2]![0]).toBe("http://localhost/API_SERVICE/ONDC:FIS14:FD/0.1.4/test/quote_request");
		expect(res.send).toHaveBeenCalledWith({ message: { ack: { status: "ACK" } } });
		post.mockRestore();
	});

	it("routes an FD session's flow calls to the FD workbench, and leaves other domains on the mock service", async () => {
		await RedisService.setKey("s-fd", JSON.stringify({ domain: "ONDC:FIS14:FD", version: "0.1.4", usecaseId: "FIXED DEPOSIT" }));
		await RedisService.setKey("s-fis12", JSON.stringify({ domain: "ONDC:FIS12", version: "2.3.0", usecaseId: "LAMF LOAN" }));
		expect(await buildMockBaseURL("flows/new", "s-fd")).toBe("https://fd.local:7443/control/workbench/mock/flows/new");
		expect(await buildMockBaseURL("flows/new", "s-fis12")).toBe("http://localhost/MOCK_SERVICE/ONDC:FIS12/2.3.0/flows/new");
		delete process.env.FD_WORKBENCH_URL;
		expect(await buildMockBaseURL("flows/new", "s-fd")).toBe("http://localhost/MOCK_SERVICE/ONDC:FIS14:FD/0.1.4/flows/new");
	});

	it("generates an FD session's report on the FD workbench, any other domain's on the report service", async () => {
		const { generateReport } = await import("../controllers/flowController");
		await RedisService.setKey("s-fd", JSON.stringify({ domain: "ONDC:FIS14:FD", version: "0.1.4", usecaseId: "FIXED DEPOSIT" }));
		await RedisService.setKey("s-fis12", JSON.stringify({ domain: "ONDC:FIS12", version: "2.3.0", usecaseId: "LAMF LOAN" }));
		const post = vi.spyOn(axiosInstance, "post").mockResolvedValue({ status: 200, data: { html: "<html></html>", flowResults: {} } } as any);
		const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
		const body = { fd_booking: ["p1"], flow_summary: { REPORTABLE: { total: 1, completed: 1 } } };
		await generateReport({ query: { sessionId: "s-fd", user_id: "u1" }, body } as any, res as any);
		expect(post.mock.calls[0]![0]).toBe("https://fd.local:7443/control/workbench/report");
		expect(post.mock.calls[0]![1]).toEqual(body);
		expect(post.mock.calls[0]![2]).toMatchObject({ params: { sessionId: "s-fd", user_id: "u1" } });
		await generateReport({ query: { sessionId: "s-fis12" }, body } as any, res as any);
		expect(post.mock.calls[1]![0]).toBe("http://localhost/REPORTING_SERVICE/generate-report");
		expect(res.json).toHaveBeenCalledWith({ message: "Report generated successfully", data: { html: "<html></html>", flowResults: {} } });
		post.mockRestore();
	});

	it("an FD session is one on ONDC:FIS14:FD with the FD workbench configured", () => {
		expect(fd.isFdSession("ONDC:FIS14:FD")).toBe(true);
		expect(fd.isFdSession("ONDC:FIS12")).toBe(false);
		delete process.env.FD_WORKBENCH_URL;
		expect(fd.isFdSession("ONDC:FIS14:FD")).toBe(false);
	});

	it("an FD session loads only its role's flows; other domains and FD without the workbench load all", () => {
		expect(fd.fdRoleFlowFilter("ONDC:FIS14:FD", "BAP")).toEqual({ options: "INVESTOR-UNDER-TEST" });
		expect(fd.fdRoleFlowFilter("ONDC:FIS14:FD", "BPP")).toEqual({ options: "ISSUER-UNDER-TEST" });
		expect(fd.fdRoleFlowFilter("ONDC:FIS12", "BAP")).toEqual({});
		// Testing mode (https://testing): both sessions get every flow, the counterparty's too.
		expect(fd.fdRoleFlowFilter("ONDC:FIS14:FD", "BAP", "http://localhost:3032/api-service/ONDC:FIS14:FD/0.1.4/buyer")).toEqual({});
		expect(fd.fdRoleFlowFilter("ONDC:FIS14:FD", "BPP", "http://localhost:3032/api-service/ONDC:FIS14:FD/0.1.4/seller")).toEqual({});
		expect(fd.fdRoleFlowFilter("ONDC:FIS14:FD", "BPP", "https://issuer.example.com/fd")).toEqual({ options: "ISSUER-UNDER-TEST" });
		delete process.env.FD_WORKBENCH_URL;
		expect(fd.fdRoleFlowFilter("ONDC:FIS14:FD", "BAP")).toEqual({});
	});

	it("sends the FD workbench its control token, never the services' API key, and the API key to no one else", async () => {
		const toFd = await runInterceptor("https://fd.local:7443/control/workbench/mock/flows/proceed");
		expect(toFd.headers["x-fd-control-token"]).toBe("t".repeat(40));
		expect(toFd.headers["x-api-key"]).toBeUndefined();
		const toConfig = await runInterceptor("http://localhost/CONFIG_SERVICE/ui/flow");
		expect(toConfig.headers["x-fd-control-token"]).toBeUndefined();
		expect(toConfig.headers["x-api-key"]).toBe(process.env.API_SERVICE_KEY);
	});
});
