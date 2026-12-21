import { beforeEach, describe, expect, it, vi } from "vitest";

/** GCR compliance: evaluation, the report gate and the public report. */

// utils/axios validates these at import time and throws without them.
for (const key of ["CONFIG_SERVICE", "MOCK_SERVICE", "API_SERVICE_KEY"]) {
	process.env[key] = process.env[key] ?? `http://localhost/${key}`;
}
process.env.DB_SERVICE = "http://db";
process.env.REPORTING_SERVICE = "http://reports";
process.env.API_SERVICE = "https://wb.example/api-service";
process.env.BACKEND_URL = "https://wb.example/backend";
process.env.FRONTEND_URL = "https://wb.example/";
process.env.GCR_CONFIG_SERVICE = "http://gcr-config";
delete process.env.GCR_SUBSCRIBER_ID;

const upsertSessionInDb = vi.fn().mockResolvedValue({});
vi.mock("../services/dbService", () => ({
	upsertSessionInDb: (...args: unknown[]) => upsertSessionInDb(...args),
	saveSessionSettingsInDb: vi.fn().mockResolvedValue(undefined),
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
const { createGcrSession, getGcrSession, GcrRequestError } = await import(
	"../services/gcrService"
);
const { createGcrReport, evaluateGcr, getGcrReport, newReportId } = await import(
	"../services/gcrReportService"
);

const FLOW_ID = "GCR_S01_GENERIC_FULL_CATALOG";
let status: "PASS" | "FAIL" = "PASS";

const evaluated = () => ({
	verdict: status === "PASS" ? "COMPLIANT" : "NOT_COMPLIANT",
	evaluatedAt: "2026-12-09T10:00:00.000Z",
	npSubscriberId: "seller.example",
	startedAt: "2026-12-09T09:00:00.000Z",
	cases: [
		{
			flowId: FLOW_ID,
			caseId: "S1",
			title: "S1 title",
			mandatory: true,
			status,
			transactionId: "txn-1",
			checks: [{ name: "a check", passed: status === "PASS" }],
			failed: status === "PASS" ? [] : ["a check"],
		},
	],
});

const newSession = (owner: { userId?: string; orgId?: string }) =>
	createGcrSession(
		{
			domain: "ONDC:RET10",
			version: "1.2.5",
			subscriberUrl: "https://np.example/ondc",
			subscriberId: "np.example",
			role: "seller",
		},
		owner,
		{}
	).then((created) => created.sessionId);

const postsTo = (url: string) => post.mock.calls.filter(([called]) => called === url);

beforeEach(() => {
	RedisService.__reset();
	status = "PASS";
	upsertSessionInDb.mockClear();
	get.mockReset();
	post.mockReset();
	get.mockImplementation(async (url: string) => {
		if (url === "http://gcr-config/gcr/meta") {
			return {
				data: {
					data: {
						build: { version: "1.0.0" },
						retailDomains: [{ key: "ONDC:RET10", version: ["1.2.5"] }],
					},
				},
			};
		}
		if (url === "http://gcr-config/gcr/ui/flow") {
			return {
				data: {
					data: {
						flows: [
							{
								id: FLOW_ID,
								sequence: [],
								tags: ["GCR", "MANDATORY"],
								meta: { order: 1, case: "S1", title: "S1 title" },
							},
						],
					},
				},
			};
		}
		if (url === "http://db/report/gcr/GCR-RET10-20261209-abc123") {
			return {
				status: 200,
				data: {
					reportId: "GCR-RET10-20261209-abc123",
					createdAt: "2026-12-09T10:00:01.000Z",
					summary: { verdict: "COMPLIANT", role: "seller", cases: [] },
					html: "<html></html>",
				},
			};
		}
		if (url.startsWith("http://db/report/gcr/")) return { status: 404, data: {} };
		throw new Error(`unexpected GET ${url}`);
	});
	post.mockImplementation(async (url: string, body: any) => {
		if (url === "http://reports/gcr/evaluate") {
			return { data: { ...evaluated(), ...(body.report ? { html: "<html>report</html>" } : {}) } };
		}
		if (url === "http://db/report/gcr") return { status: 201, data: {} };
		throw new Error(`unexpected POST ${url}`);
	});
});

describe("evaluateGcr", () => {
	it("sends the session's cases and identity, and keeps the result on the session", async () => {
		const sessionId = await newSession({});
		const evaluation = await evaluateGcr(sessionId);

		expect(postsTo("http://reports/gcr/evaluate")[0][1]).toMatchObject({
			sessionId,
			role: "seller",
			gcrSubscriberId: "wb.example",
			testBuyerId: "gcr-test-buyer.wb.example",
			cases: [{ flowId: FLOW_ID, caseId: "S1", title: "S1 title", mandatory: true }],
		});
		expect(evaluation.verdict).toBe("COMPLIANT");
		expect(evaluation.cases[0]).not.toHaveProperty("checks");
		expect((await getGcrSession(sessionId)).evaluation).toEqual(evaluation);
	});

	it("uses GCR_SUBSCRIBER_ID when the API service signs with another ID", async () => {
		process.env.GCR_SUBSCRIBER_ID = "workbench.localhost";
		try {
			const sessionId = await newSession({});
			await evaluateGcr(sessionId);
			expect(postsTo("http://reports/gcr/evaluate")[0][1]).toMatchObject({
				gcrSubscriberId: "workbench.localhost",
				testBuyerId: "gcr-test-buyer.workbench.localhost",
			});
		} finally {
			delete process.env.GCR_SUBSCRIBER_ID;
		}
	});
});

describe("createGcrReport", () => {
	it("refuses a guest session before evaluating anything", async () => {
		const sessionId = await newSession({});
		await expect(createGcrReport(sessionId, {})).rejects.toMatchObject({
			status: 403,
			code: "LOGIN_REQUIRED",
		});
		expect(post).not.toHaveBeenCalled();
	});

	it("refuses a logged-in user with no organisation", async () => {
		const sessionId = await newSession({ userId: "asha" });
		await expect(createGcrReport(sessionId, {})).rejects.toMatchObject({ status: 403 });
	});

	it("refuses when a mandatory case has not passed, and stores nothing", async () => {
		status = "FAIL";
		const sessionId = await newSession({ userId: "asha", orgId: "org-1" });
		await expect(createGcrReport(sessionId, {})).rejects.toMatchObject({
			status: 409,
			code: "NOT_COMPLIANT",
		});
		expect(postsTo("http://db/report/gcr")).toHaveLength(0);
		const session = await getGcrSession(sessionId);
		expect(session.reports).toEqual([]);
		expect((session.evaluation as any).verdict).toBe("NOT_COMPLIANT");
	});

	it("stores an immutable report and returns its verify link", async () => {
		const sessionId = await newSession({ userId: "asha", orgId: "org-1" });
		const { reportId, verifyPath } = await createGcrReport(sessionId, {});

		expect(reportId).toMatch(/^GCR-RET10-\d{8}-[0-9a-f]{6}$/);
		expect(verifyPath).toBe(`/gcr-compliance/report/${reportId}`);
		expect(postsTo("http://reports/gcr/evaluate")[0][1].report).toMatchObject({
			reportId,
			subscriberUrl: "https://np.example/ondc",
			domain: "ONDC:RET10",
			version: "1.2.5",
			orgId: "org-1",
			userId: "asha",
			buildVersion: "1.0.0",
			verifyUrl: `https://wb.example${verifyPath}`,
		});
		expect(postsTo("http://db/report/gcr")[0][1]).toMatchObject({
			reportId,
			sessionId,
			html: "<html>report</html>",
			summary: {
				verdict: "COMPLIANT",
				role: "seller",
				subscriberId: "seller.example",
				subscriberUrl: "https://np.example/ondc",
				orgId: "org-1",
				cases: [{ caseId: "S1", status: "PASS", transactionId: "txn-1" }],
			},
		});
		expect(upsertSessionInDb).toHaveBeenCalledWith(sessionId, {
			npType: "BPP",
			compliance: expect.objectContaining({ verdict: "COMPLIANT", reportId }),
		});
		expect((await getGcrSession(sessionId)).reports).toEqual([
			expect.objectContaining({ reportId, verifyPath }),
		]);
	});

	it("gives every report its own ID", async () => {
		const sessionId = await newSession({ userId: "asha", orgId: "org-1" });
		const first = await createGcrReport(sessionId, {});
		const second = await createGcrReport(sessionId, {});
		expect(second.reportId).not.toBe(first.reportId);
		expect((await getGcrSession(sessionId)).reports).toHaveLength(2);
	});
});

describe("getGcrReport", () => {
	it("returns the stored report with its verdict", async () => {
		expect(await getGcrReport("GCR-RET10-20261209-abc123")).toMatchObject({
			reportId: "GCR-RET10-20261209-abc123",
			verdict: "COMPLIANT",
			createdAt: "2026-12-09T10:00:01.000Z",
			html: "<html></html>",
		});
	});

	it("answers 404 for an unknown or malformed ID", async () => {
		await expect(getGcrReport("GCR-RET10-20261209-zzzzzz")).rejects.toBeInstanceOf(GcrRequestError);
		await expect(getGcrReport("../sessions")).rejects.toMatchObject({ status: 404 });
	});
});

describe("newReportId", () => {
	it("carries the domain and the day", () => {
		expect(newReportId("ONDC:RET10", new Date("2026-12-09T23:30:00Z"))).toMatch(
			/^GCR-RET10-20261209-[0-9a-f]{6}$/
		);
	});
});
