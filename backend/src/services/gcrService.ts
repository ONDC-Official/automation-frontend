import logger from "@ondc/automation-logger";
import axios from "../utils/axios";
import { Flow } from "../interfaces/flowConfigData";
import { GcrFlow, GcrFlowData, GcrRole, SessionCache } from "../interfaces/newSessionData";

/**
 * GCR compliance cases in Scenario Testing.
 *
 * In a GCR case the workbench acts as the GCR (Global Cache Repository) against the
 * session's app. The cases are flows like the domain's own: they are added to the session
 * when it is created and run through the same APIs. They come from their own build, shared
 * by every retail domain, and their flow IDs (GCR_S.. for seller apps, GCR_B.. for buyer
 * apps) tell the API and mock services to act as the GCR.
 */

const RETAIL_DOMAIN = /^ONDC:RET/;
const DOMAINS_TTL_MS = 60_000;
/** A session is created and read without GCR when the config service does not answer in time. */
const CONFIG_TIMEOUT_MS = 5_000;
const RETRY_AFTER_MS = 10_000;
const PLAYGROUND_USECASE = "PLAYGROUND-FLOW";
export const GCR_PULL_PATH = "/gcr/mgmt/api/v1/catalog/pull";

export const isGcrFlow = (flowId: string) => flowId.startsWith("GCR_");

const configService = () =>
	(process.env.GCR_CONFIG_SERVICE || process.env.CONFIG_SERVICE) as string;

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** The API service as participants reach it, where that differs from how the backend does. */
const publicApiService = () =>
	trimSlash((process.env.GCR_PUBLIC_API_SERVICE || process.env.API_SERVICE) as string);

/** The ID the workbench signs with, which is the GCR's ID for the test. */
export const gcrSubscriberId = () => {
	// set where the API service signs with an ID that is not its public host
	if (process.env.GCR_SUBSCRIBER_ID) return process.env.GCR_SUBSCRIBER_ID;
	const apiService = trimSlash(process.env.API_SERVICE as string);
	return apiService.split("//")[1]?.split("/")[0] ?? apiService;
};

interface GcrDomains {
	available: { key: string; version: string[] }[];
	unavailable: { key: string; version: string; reason: string }[];
	catalogRejectionErrors: Record<string, GcrFlowData["catalogRejectionErrors"]>;
}

let cachedDomains: { at: number; domains: GcrDomains } | undefined;

/** What GCR can run, worked out by the config service from each domain's deployed spec. */
const getGcrDomains = async (): Promise<GcrDomains> => {
	// sessions are read every few seconds while a page is open
	if (cachedDomains && Date.now() - cachedDomains.at < DOMAINS_TTL_MS) {
		return cachedDomains.domains;
	}
	const response = await axios.get(`${configService()}/gcr/meta`, {
		timeout: CONFIG_TIMEOUT_MS,
	});
	const data = response.data?.data ?? {};
	const domains: GcrDomains = {
		available: data.retailDomains ?? [],
		unavailable: data.unavailableDomains ?? [],
		catalogRejectionErrors: data.catalogRejectionErrors ?? {},
	};
	cachedDomains = { at: Date.now(), domains };
	return domains;
};

/** When reading the domains for a session last failed: pages read sessions every few seconds. */
let domainsFailedAt: number | undefined;

export const clearGcrDomainsCache = () => {
	cachedDomains = undefined;
	domainsFailedAt = undefined;
};

const isAvailable = ({ available }: GcrDomains, domain: string, version: string) =>
	available.some((d) => d.key === domain && d.version.includes(version));

type SessionTarget = Pick<SessionCache, "domain" | "version" | "npType" | "subscriberUrl">;

/** The role of the app the session tests. */
const roleOf = (npType: string): GcrRole => (npType === "BPP" ? "seller" : "buyer");

const otherRole = (role: GcrRole): GcrRole => (role === "seller" ? "buyer" : "seller");

const hostOf = (url: string) => {
	try {
		return new URL(url).host;
	} catch {
		return undefined;
	}
};

/**
 * https://testing: the page opens two sessions whose apps are the workbench's own seller
 * and buyer endpoints, so that each plays the other's app.
 */
const isTestingSession = ({ domain, version, npType, subscriberUrl }: SessionTarget) => {
	const host = hostOf(subscriberUrl);
	const ownHosts = [publicApiService(), process.env.API_SERVICE as string].map(hostOf);
	return (
		host !== undefined &&
		ownHosts.includes(host) &&
		trimSlash(subscriberUrl).endsWith(`/${domain}/${version}/${roleOf(npType)}`)
	);
};

const fetchGcrFlows = async (role: GcrRole): Promise<GcrFlow[]> => {
	const response = await axios.get(`${configService()}/gcr/ui/flow`, {
		params: { role },
		timeout: CONFIG_TIMEOUT_MS,
	});
	return response.data?.data?.flows ?? [];
};

/** "S1 · Generic full catalogue": the page falls back to the flow ID without a title. */
const caseTitle = ({ title, meta }: GcrFlow): string | undefined =>
	[meta?.case, meta?.title ?? title].filter(Boolean).join(" · ") || undefined;

/**
 * The GCR cases to add to a new session: those for its app and, in testing mode, those for
 * the other app, which it plays for the session in the other tab. None when GCR cannot run on
 * the domain, or when the cases cannot be read: the domain's own flows do not depend on them.
 */
export const gcrFlowsFor = async (session: SessionTarget, loggerMeta: any): Promise<Flow[]> => {
	const { domain, version, npType } = session;
	if (!RETAIL_DOMAIN.test(domain)) return [];
	try {
		const domains = await getGcrDomains();
		if (!isAvailable(domains, domain, version)) return [];

		const ownRole = roleOf(npType);
		const testing = isTestingSession(session);
		const endpoint = `${publicApiService()}/${domain}/${version}`;
		const rejectionErrors = domains.catalogRejectionErrors[`${domain}@${version}`];
		const flowsOf = async (role: GcrRole): Promise<Flow[]> => {
			const gcr: GcrFlowData = {
				role,
				gcrSubscriberId: gcrSubscriberId(),
				// the app calls the side of the workbench opposite to its own
				gcrUrl: `${endpoint}/${otherRole(role)}`,
				testBuyerId: `gcr-test-buyer.${gcrSubscriberId()}`,
				...(role === "seller" ? { pullUrl: `${endpoint}${GCR_PULL_PATH}` } : {}),
				...(rejectionErrors ? { catalogRejectionErrors: rejectionErrors } : {}),
				...(testing ? { testing } : {}),
				// a catalog_rejection "from the test buyer" must reach the session that plays it
				...(testing && role === "seller" && role === ownRole
					? { testBuyerUri: `${endpoint}/buyer` }
					: {}),
			};
			return (await fetchGcrFlows(role))
				.map((flow) => ({ ...flow, title: caseTitle(flow), meta: { ...flow.meta, gcr } }))
				.sort((a, b) => (a.meta.order ?? 0) - (b.meta.order ?? 0));
		};

		const roles = testing ? [ownRole, otherRole(ownRole)] : [ownRole];
		return (await Promise.all(roles.map(flowsOf))).flat();
	} catch (e) {
		logger.error("Creating the session without GCR cases", loggerMeta, e);
		return [];
	}
};

/** Why a retail session has no GCR cases; undefined when it has them or GCR is not for it. */
export const gcrUnavailableReason = async (
	session: SessionCache,
	loggerMeta: any,
): Promise<string | undefined> => {
	const { domain, version, flowConfigs, usecaseId } = session;
	// a Protocol Playground session runs the playground's own flow only
	if (usecaseId === PLAYGROUND_USECASE) return undefined;
	if (!RETAIL_DOMAIN.test(domain ?? "") || Object.keys(flowConfigs ?? {}).some(isGcrFlow)) {
		return undefined;
	}
	if (domainsFailedAt && Date.now() - domainsFailedAt < RETRY_AFTER_MS) return undefined;
	try {
		const domains = await getGcrDomains();
		domainsFailedAt = undefined;
		if (isAvailable(domains, domain, version)) {
			return "This session has no GCR cases. Start a new session to run them.";
		}
		return domains.unavailable.find((d) => d.key === domain && d.version === version)?.reason;
	} catch (e) {
		domainsFailedAt = Date.now();
		logger.error("Could not read which domains GCR can run on", loggerMeta, e);
		return undefined;
	}
};

/** What the report service needs to check the GCR cases of the session's app. */
export const gcrReportInput = (session: SessionCache) => {
	const role = roleOf(session.npType);
	const flows = (Object.values(session.flowConfigs ?? {}) as GcrFlow[])
		.filter((flow) => isGcrFlow(flow.id) && flow.meta?.gcr?.role === role)
		.sort((a, b) => (a.meta?.order ?? 0) - (b.meta?.order ?? 0));
	const data = flows[0]?.meta?.gcr;
	if (!data) return undefined;
	return {
		role,
		gcrSubscriberId: data.gcrSubscriberId,
		testBuyerId: data.testBuyerId,
		pull: flows.find((flow) => flow.meta?.pull)?.meta?.pull ?? null,
		cases: flows.map((flow) => ({
			flowId: flow.id,
			caseId: flow.meta?.case ?? flow.id,
			title: flow.meta?.title ?? flow.id,
			// every case counts until some are marked optional
			mandatory: !(flow.tags ?? []).includes("OPTIONAL"),
		})),
	};
};

export class GcrReportNotFoundError extends Error {}

/** A compliance report made on the former GCR page: links to those were given out. */
export const getGcrReport = async (reportId: string) => {
	if (!/^GCR-[A-Za-z0-9-]{1,80}$/.test(reportId)) {
		throw new GcrReportNotFoundError("Report not found");
	}
	const response = await axios.get(
		`${process.env.DB_SERVICE}/report/gcr/${encodeURIComponent(reportId)}`,
		{
			headers: { "x-api-key": process.env.DB_SERVICE_API_KEY as string },
			validateStatus: (status) => status === 200 || status === 404,
		},
	);
	if (response.status === 404) {
		throw new GcrReportNotFoundError("Report not found");
	}
	const { summary, createdAt, html } = response.data;
	return { reportId, verdict: summary?.verdict, createdAt, summary, html };
};
