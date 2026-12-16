import { beforeEach, describe, expect, it, vi } from "vitest";

/** The test pull of a testing session (test case S3): the mock service sends and verifies it. */

// utils/axios validates these at import time and throws without them.
for (const key of [
	"DB_SERVICE",
	"CONFIG_SERVICE",
	"REPORTING_SERVICE",
	"API_SERVICE_KEY",
	"API_SERVICE",
]) {
	process.env[key] = process.env[key] ?? `http://localhost/${key}`;
}
process.env.MOCK_SERVICE = "http://mock";

const post = vi.fn();
vi.mock("../utils/axios", () => ({
	default: { post: (...args: unknown[]) => post(...args), get: vi.fn() },
}));
vi.mock("../services/dbService", () => ({ upsertSessionInDb: vi.fn() }));

const { RedisService } = await import("@ondc/ondc-automation-cache-lib");
const { sendTestPull } = await import("../services/gcrPullService");
const { gcrStateKey, pullSessionKey } = await import("../services/gcrService");

describe("sendTestPull", () => {
	const session = { domain: "ONDC:RET10", version: "1.2.5", flowMap: {}, activeFlow: null };
	const gcr = {
		role: "seller",
		testBuyerId: "b",
		cases: [{ flowId: "GCR_S03", caseId: "S3", trigger: "NP_PULL" }],
	};
	const partner = { sessionId: "np", subscriberUrl: "http://wb/buyer", npType: "BAP" };

	beforeEach(async () => {
		RedisService.__reset();
		post.mockReset().mockResolvedValue({ data: {} });
		await RedisService.setKey("sess", JSON.stringify(session));
	});

	it("asks the mock service to send the pull as the workbench", async () => {
		await RedisService.setKey(gcrStateKey("sess"), JSON.stringify({ ...gcr, testingPartner: partner }));
		const ack = { message: { ack: { status: "ACK" } }, transaction_id: "t1" };
		post.mockResolvedValue({ data: ack });

		expect(await sendTestPull("sess", {})).toEqual(ack);

		expect(post).toHaveBeenCalledWith("http://mock/ONDC:RET10/1.2.5/gcr/test-pull", {
			session_id: "sess",
			subscriber_id: "localhost",
		});
		// this session takes the workbench's pull requests, for its version and the domain
		for (const key of [pullSessionKey("localhost", "ONDC:RET10", "1.2.5"), pullSessionKey("localhost", "ONDC:RET10")]) {
			expect(await RedisService.getKey(key)).toBe(JSON.stringify("sess"));
		}
	});

	it("passes on the mock service's rejection", async () => {
		await RedisService.setKey(gcrStateKey("sess"), JSON.stringify({ ...gcr, testingPartner: partner }));
		post.mockRejectedValue({
			response: { status: 409, data: { code: "CASE_NOT_STARTED", message: "not started" } },
		});
		await expect(sendTestPull("sess", {})).rejects.toMatchObject({
			status: 409,
			code: "CASE_NOT_STARTED",
			message: "not started",
		});
	});

	it("is refused for a session that tests a real app", async () => {
		await RedisService.setKey(gcrStateKey("sess"), JSON.stringify(gcr));
		await expect(sendTestPull("sess", {})).rejects.toMatchObject({ status: 403 });
		expect(post).not.toHaveBeenCalled();
	});
});
