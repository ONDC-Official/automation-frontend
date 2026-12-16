import { randomUUID } from "crypto";
import { RedisService } from "@ondc/ondc-automation-cache-lib";
import logger from "@ondc/automation-logger";
import axios from "../utils/axios";
import { Flow } from "../interfaces/flowConfigData";
import {
	GcrCase,
	GcrRole,
	GcrSessionData,
	GcrTestingPartner,
	SessionCache,
} from "../interfaces/newSessionData";
import { upsertSessionInDb } from "./dbService";
import { SessionOwner } from "./sessionOwnerService";

/**
 * GCR compliance sessions.
 *
 * The workbench acts as the GCR and runs the GCR test cases against a network
 * participant. A GCR session is a normal session on the participant's retail
 * domain (so ONIX, schemas and routing are the usual ones) whose flows come from
 * the separate, domain-agnostic GCR build, picked by its use case.
 */

export const SESSION_EXPIRY = 3600 * 24 * 4;

export const GCR_USECASES: Record<GcrRole, string> = {
	seller: "GCR_SELLER",
	buyer: "GCR_BUYER",
};

export class GcrRequestError extends Error {
	constructor(
		public status: number,
		message: string,
		public code?: string,
	) {
		super(message);
		this.name = "GcrRequestError";
	}
}

type GcrFlow = Flow & {
	description?: string;
	tags?: string[];
	meta?: {
		order?: number;
		case?: string;
		title?: string;
		trigger?: string;
	};
};

export interface GcrRetailDomain {
	key: string;
	version: string[];
}

/** A deployed retail domain/version GCR cannot run yet, and why (shown greyed out). */
export interface GcrUnavailableDomain {
	key: string;
	version: string;
	reason: string;
}

const configService = () =>
	(process.env.GCR_CONFIG_SERVICE || process.env.CONFIG_SERVICE) as string;

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** The API service as participants reach it, where that differs from how the backend does. */
const publicApiService = () =>
	trimSlash((process.env.GCR_PUBLIC_API_SERVICE || process.env.API_SERVICE) as string);

/** The ID the mock signs with, which is the GCR's ID for the test. */
export const gcrSubscriberId = () => {
	// set where the API service signs with an ID that is not its public host
	if (process.env.GCR_SUBSCRIBER_ID) return process.env.GCR_SUBSCRIBER_ID;
	const apiService = trimSlash(process.env.API_SERVICE as string);
	return apiService.split("//")[1]?.split("/")[0] ?? apiService;
};

/**
 * The subscriber URL that asks for a testing session, as in scenario testing:
 * the workbench plays the participant too, from a second session.
 */
export const isTestingSubscriberUrl = (url: string) =>
	/^https?:\/\/testing$/i.test(url.trim());

/** The workbench's own endpoint for a domain: "seller" is its seller app, "buyer" its buyer app. */
const workbenchUrl = (domain: string, version: string, side: "seller" | "buyer") =>
	`${publicApiService()}/${domain}/${version}/${side}`;

/**
 * The retail domains GCR offers, worked out by the config service from what each
 * domain/version's deployed spec supports, and those it cannot offer yet.
 */
export const getGcrDomains = async () => {
	const response = await axios.get(`${configService()}/gcr/meta`);
	const data = response.data?.data ?? {};
	return {
		domains: (data.retailDomains ?? []) as GcrRetailDomain[],
		unavailable: (data.unavailableDomains ?? []) as GcrUnavailableDomain[],
		catalogRejectionErrors: (data.catalogRejectionErrors ?? {}) as Record<
			string,
			GcrSessionData["catalogRejectionErrors"]
		>,
		build: { version: data.build?.version as string | undefined },
	};
};

const fetchGcrFlows = async (role: GcrRole): Promise<GcrFlow[]> => {
	const response = await axios.get(`${configService()}/gcr/ui/flow`, {
		params: { role },
	});
	return response.data?.data?.flows ?? [];
};

export interface CreateGcrSessionInput {
	domain?: string;
	version?: string;
	subscriberUrl?: string;
	/** Needed for a seller app: see pullSessionKey. */
	subscriberId?: string;
	role?: string;
}

export const createGcrSession = async (
	input: CreateGcrSessionInput,
	owner: SessionOwner,
	loggerMeta: any,
) => {
	const { domain, version, role } = input;
	const enteredUrl = input.subscriberUrl?.trim();
	if (role !== "seller" && role !== "buyer") {
		throw new GcrRequestError(400, "role must be seller or buyer");
	}
	if (!domain || !version || !enteredUrl) {
		throw new GcrRequestError(
			400,
			"domain, version and subscriberUrl are required",
		);
	}
	if (!/^https?:\/\//i.test(enteredUrl)) {
		throw new GcrRequestError(400, "subscriberUrl must be an http(s) URL");
	}
	// In a testing session the participant is the workbench's own app of that role.
	const testing = isTestingSubscriberUrl(enteredUrl);
	const subscriberUrl = testing ? workbenchUrl(domain, version, role) : enteredUrl;
	const npSubscriberId = testing ? gcrSubscriberId() : input.subscriberId?.trim();
	if (role === "seller" && !npSubscriberId) {
		throw new GcrRequestError(400, "subscriberId is required for a seller app");
	}
	if (npSubscriberId && !/^[A-Za-z0-9._:-]+$/.test(npSubscriberId)) {
		throw new GcrRequestError(400, "subscriberId is not a valid subscriber ID");
	}
	const { domains, unavailable, catalogRejectionErrors } = await getGcrDomains();
	const supported = domains.some(
		(d) => d.key === domain && d.version.includes(version),
	);
	if (!supported) {
		const reason = unavailable.find((d) => d.key === domain && d.version === version)?.reason;
		throw new GcrRequestError(
			400,
			`GCR compliance is not available for ${domain} ${version}${reason ? `: ${reason}` : ""}`,
		);
	}

	const flows = await fetchGcrFlows(role);
	const flowConfigs: Record<string, Flow> = {};
	for (const flow of flows) {
		flowConfigs[flow.id] = flow;
	}

	const sessionId = randomUUID();
	const session: SessionCache = {
		transactionIds: [],
		flowMap: {},
		// a seller app is a BPP, a buyer app a BAP
		npType: role === "seller" ? "BPP" : "BAP",
		domain,
		version,
		subscriberUrl,
		env: owner.userId ? "LOGGED-IN" : "STAGING",
		usecaseId: GCR_USECASES[role],
		sessionDifficulty: {
			sensitiveTTL: true,
			useGateway: false,
			stopAfterFirstNack: true,
			// L1 for buyer and seller apps alike. In GCR mode ONIX checks what GCR adds
			// (catalog_full auto, feature discovery, catalog_rejection) with GCR's own
			// rules and the domain's L1 with the rest, which predates GCR.
			protocolValidations: true,
			timeValidations: true,
			headerValidaton: true,
			// the GCR sends gzipped catalogues to buyer apps
			useGzip: role === "buyer",
			gcrMode: true,
		},
		flowConfigs,
		activeFlow: null,
		activeStep: 0,
		userId: owner.userId,
		orgId: owner.orgId,
	};
	const testBuyerId = `gcr-test-buyer.${gcrSubscriberId()}`;
	const rejectionErrors = catalogRejectionErrors[`${domain}@${version}`];
	const testingPartner = testing
		? await createTestingPartner(session, role, testBuyerId, rejectionErrors)
		: undefined;
	const gcr: GcrSessionData = {
		role,
		...(rejectionErrors ? { catalogRejectionErrors: rejectionErrors } : {}),
		...(npSubscriberId ? { npSubscriberId } : {}),
		testBuyerId,
		cases: toGcrCases(flows),
		// the partner's URL: a catalog_rejection "from the test buyer" must reach it
		...(testingPartner ? { testingPartner, testBuyerUri: testingPartner.subscriberUrl } : {}),
		userId: owner.userId,
		orgId: owner.orgId,
	};

	await RedisService.setKey(sessionId, JSON.stringify(session), SESSION_EXPIRY);
	await saveGcrState(sessionId, gcr);
	if (role === "seller" && npSubscriberId) {
		// the seller app's newest session for the domain and version takes its pull requests
		await registerPullSession(npSubscriberId, domain, version, sessionId);
	}

	upsertSessionInDb(sessionId, {
		userId: owner.userId,
		orgId: owner.orgId,
		npType: session.npType,
		npId: subscriberUrl,
		usecaseId: session.usecaseId,
		domain,
		version,
		settings: session.sessionDifficulty,
		sessionType: "GCR_COMPLIANCE",
	}).catch((e) => logger.error("DB session upsert failed", loggerMeta, e));

	logger.info("GCR session created", loggerMeta, { sessionId, role, domain, testing });
	return { sessionId, subscriberUrl, role, testingPartner: testingPartner ?? null };
};

/**
 * The other half of a testing session: the same cases seen from the
 * participant's side, so the mock sends the participant's calls. It is a plain
 * session (no GCR mode) that talks to the workbench's GCR side.
 */
const createTestingPartner = async (
	gcrSession: SessionCache,
	role: GcrRole,
	testBuyerId: string,
	catalogRejectionErrors?: GcrSessionData["catalogRejectionErrors"],
): Promise<GcrTestingPartner> => {
	const partner: GcrTestingPartner = {
		sessionId: randomUUID(),
		subscriberUrl: workbenchUrl(
			gcrSession.domain,
			gcrSession.version,
			role === "seller" ? "buyer" : "seller",
		),
		npType: role === "seller" ? "BAP" : "BPP",
	};
	const session: SessionCache = {
		...gcrSession,
		npType: partner.npType,
		subscriberUrl: partner.subscriberUrl,
		sessionDifficulty: {
			...gcrSession.sessionDifficulty,
			stopAfterFirstNack: false,
			protocolValidations: false,
			useGzip: false,
			gcrMode: false,
		},
	};
	await RedisService.setKey(
		partner.sessionId,
		JSON.stringify(session),
		SESSION_EXPIRY,
	);
	// the mock reads the test buyer ID and the rejection format from here for the participant's calls too
	await saveGcrState(partner.sessionId, {
		role,
		testBuyerId,
		...(catalogRejectionErrors ? { catalogRejectionErrors } : {}),
		cases: [],
	});
	return partner;
};

/**
 * The on-demand pull URL is the same for every seller app, as on the real GCR,
 * so a pull request is matched to a session by who signed it, its domain and the
 * version in the URL it was sent to. The key without a version is what mock
 * services from before versions were keyed read, and their fallback.
 */
export const pullSessionKey = (subscriberId: string, domain: string, version?: string) =>
	`GCR_PULL_NP_${subscriberId.toLowerCase()}|${domain}${version ? `|${version}` : ""}`;

export const registerPullSession = async (
	subscriberId: string,
	domain: string,
	version: string,
	sessionId: string,
) => {
	for (const key of [pullSessionKey(subscriberId, domain, version), pullSessionKey(subscriberId, domain)]) {
		// JSON, as the mock service reads it
		await RedisService.setKey(key, JSON.stringify(sessionId), SESSION_EXPIRY);
	}
};

export const GCR_PULL_PATH = "/gcr/mgmt/api/v1/catalog/pull";

/**
 * The GCR state of a session lives under its own key. The API service and the
 * mock rewrite the session while flows run and keep only the fields they know,
 * so anything stored on the session itself would be lost, owner included.
 */
export const gcrStateKey = (sessionId: string) => `GCR_SESSION_${sessionId}`;

export type GcrSession = SessionCache & { gcr: GcrSessionData };

/** The session, or a 404 when it does not exist or is not a GCR session. */
export const loadGcrSession = async (sessionId: string): Promise<GcrSession> => {
	const [rawSession, rawGcr] = await Promise.all([
		RedisService.getKey(sessionId).catch(() => null),
		RedisService.getKey(gcrStateKey(sessionId)).catch(() => null),
	]);
	if (!rawSession || !rawGcr) {
		throw new GcrRequestError(404, "GCR session not found");
	}
	const gcr = JSON.parse(rawGcr) as GcrSessionData;
	return {
		...(JSON.parse(rawSession) as SessionCache),
		userId: gcr.userId,
		orgId: gcr.orgId,
		gcr,
	};
};

export const saveGcrState = (sessionId: string, gcr: GcrSessionData) =>
	RedisService.setKey(gcrStateKey(sessionId), JSON.stringify(gcr), SESSION_EXPIRY);

/** The test cases of the flows, in the order of the test-case sheet. */
export const toGcrCases = (flows: GcrFlow[]): GcrCase[] =>
	flows
		.map((flow) => ({
			flowId: flow.id,
			caseId: flow.meta?.case ?? flow.id,
			title: flow.meta?.title ?? flow.id,
			description: flow.description ?? "",
			order: flow.meta?.order ?? 0,
			// every case counts until some are marked optional
			mandatory: !(flow.tags ?? []).includes("OPTIONAL"),
			...(flow.meta?.trigger ? { trigger: flow.meta.trigger } : {}),
		}))
		.sort((a, b) => a.order - b.order);

/** A report needs a logged-in user acting for an organisation. */
export const hasReportOwner = (session: SessionCache) =>
	Boolean(session.userId && session.orgId);

export const getGcrSession = async (sessionId: string) => {
	const session = await loadGcrSession(sessionId);
	const { role, testBuyerId, evaluation, reports } = session.gcr;
	const apiService = publicApiService();
	// the participant calls the side of the workbench opposite to its own
	const side = role === "seller" ? "buyer" : "seller";
	return {
		sessionId,
		role,
		npType: session.npType,
		domain: session.domain,
		version: session.version,
		subscriberUrl: session.subscriberUrl,
		subscriberId: session.gcr.npSubscriberId ?? null,
		usecaseId: session.usecaseId,
		loggedIn: hasReportOwner(session),
		identity: {
			gcrSubscriberId: gcrSubscriberId(),
			gcrUrl: `${apiService}/${session.domain}/${session.version}/${side}`,
			testBuyerId,
			...(role === "seller"
				? {
						pullUrl: `${publicApiService()}/${session.domain}/${session.version}${GCR_PULL_PATH}`,
					}
				: {}),
		},
		cases: session.gcr.cases,
		testingPartner: session.gcr.testingPartner ?? null,
		pull: session.gcr.pull ?? null,
		evaluation: evaluation ?? null,
		reports: reports ?? [],
	};
};
