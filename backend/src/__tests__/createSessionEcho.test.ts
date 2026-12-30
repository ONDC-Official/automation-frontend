/**
 * POST /sessions answers with the session's subscriber URL as stored. FD testing mode replaces
 * the form's https://testing with the workbench's own endpoint, and the frontend looks up the
 * session's transactions with the URL it gets back here.
 */
import { describe, expect, it, vi } from "vitest";

const createSessionService = vi.fn();
vi.mock("../services/sessionService", () => ({ createSessionService }));
vi.mock("../services/sessionOwnerService", () => ({
	resolveSessionOwner: async () => ({}),
	OrganisationNotAllowedError: class extends Error {},
}));
vi.mock("../services/gcrService", () => ({ gcrUnavailableReason: vi.fn() }));
vi.mock("../services/fd/fdSession", () => ({ SessionRequestError: class extends Error {} }));
vi.mock("@ondc/automation-logger", () => ({ default: { info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { createSession } = await import("../controllers/sessionController");

function call(body: Record<string, unknown>) {
	const res: any = { cookie: vi.fn() };
	res.status = vi.fn(() => res);
	res.send = vi.fn(() => res);
	return createSession({ sessionID: "s1", body, headers: {} } as any, res).then(() => res.send.mock.calls[0][0]);
}

describe("createSession", () => {
	it("FD testing mode: answers with the endpoint the session was given", async () => {
		createSessionService.mockImplementation(async (_id: string, data: any) => {
			data.subscriberUrl = "https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/investor-app";
			return "ok";
		});
		const sent = await call({ subscriberUrl: "https://testing", domain: "ONDC:FIS14:FD", fdTesting: true });
		expect(sent.subscriberUrl).toBe("https://wb.example/api-service/ONDC:FIS14:FD/0.1.4/investor-app");
	});

	it("any other session: answers with the URL it was sent", async () => {
		createSessionService.mockImplementation(async () => "ok");
		const sent = await call({ subscriberUrl: "https://np.example/beckn", domain: "ONDC:FIS12" });
		expect(sent.subscriberUrl).toBe("https://np.example/beckn");
	});
});
