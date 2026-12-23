import { afterEach, describe, expect, it, vi } from "vitest";

/** Which playground ui-backend calls for a session: FD's own when MOCK_SERVICE_FD is set. */

const session = vi.fn();
vi.mock("../services/sessionService", () => ({
	FD_DOMAIN: "ONDC:FIS14:FD",
	getSessionService: (id: string) => session(id),
}));
vi.mock("../services/dbService", () => ({ getUser: vi.fn(), createUser: vi.fn() }));

const { buildMockBaseURL, mockServiceFor } = await import("../utils");

const MOCK = "http://playground-mock-service:3000/mock";
const MOCK_FD = "http://playground-fd:3000/mock";

afterEach(() => {
	delete process.env.MOCK_SERVICE_FD;
	session.mockReset();
});

describe("mockServiceFor", () => {
	it("unset: every domain uses MOCK_SERVICE, as before", async () => {
		process.env.MOCK_SERVICE = MOCK;
		expect(mockServiceFor("ONDC:FIS14:FD")).toBe(MOCK);
		expect(mockServiceFor("ONDC:FIS12")).toBe(MOCK);
		session.mockResolvedValue({ domain: "ONDC:FIS14:FD", version: "0.1.4", usecaseId: "FD" });
		expect(await buildMockBaseURL("flows/new", "s1")).toBe(`${MOCK}/ONDC:FIS14:FD/0.1.4/flows/new`);
	});

	it("set: FD sessions go to FD's playground; Beckn sessions are unchanged", async () => {
		process.env.MOCK_SERVICE = MOCK;
		process.env.MOCK_SERVICE_FD = MOCK_FD;
		expect(mockServiceFor(" ONDC:FIS14:FD ")).toBe(MOCK_FD);
		expect(mockServiceFor("ONDC:FIS12")).toBe(MOCK);
		expect(mockServiceFor(undefined)).toBe(MOCK);

		session.mockResolvedValue({ domain: "ONDC:FIS14:FD", version: "0.1.4", usecaseId: "FD" });
		expect(await buildMockBaseURL("flows/new", "s1")).toBe(`${MOCK_FD}/ONDC:FIS14:FD/0.1.4/flows/new`);
		session.mockResolvedValue({ domain: "ONDC:FIS12", version: "2.3.0", usecaseId: "PLAYGROUND-FLOW" });
		expect(await buildMockBaseURL("flows/new", "s2")).toBe(`${MOCK}/playground/flows/new`);
	});
});
