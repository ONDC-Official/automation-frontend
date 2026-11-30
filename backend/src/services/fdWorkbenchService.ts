/**
 * FD (ONDC:FIS14:FD) is not a Beckn protocol: its participants call REST APIs. So FD's mock service
 * and api-service are the FD workbench (automation-framework `fd/`), which answers the flow calls
 * (flows/new, flows/proceed, flows/current-status) for FD sessions in place of the mock service, the
 * payload validation (api-service `test/<action>`) for FD payloads, and the report for FD sessions
 * (report service `generate-report`). Everything else
 * about an FD session is the same as any domain's, its flows included (the config service serves
 * them from FD's build; an FD session asks for its role's flows).
 *
 *   FD_WORKBENCH_URL            the FD workbench origin, e.g. https://localhost:7443 (unset: FD's
 *                               flow calls go to the mock service, like any domain's)
 *   FD_CONTROL_TOKEN            the FD workbench's control token, sent server to server
 *   FD_WORKBENCH_INSECURE_TLS   "true" to accept a local FD workbench's self-signed certificate
 */
import https from "node:https";

export const FD_DOMAIN = "ONDC:FIS14:FD";

export const fdEnabled = () => !!process.env.FD_WORKBENCH_URL;
export const isFdSession = (domain: unknown) => domain === FD_DOMAIN && fdEnabled();
const origin = () => (process.env.FD_WORKBENCH_URL ?? "").replace(/\/+$/, "");

/**
 * The website's testing mode (`https://testing`) gives a session the workbench's own api-service
 * endpoint (`<VITE_BASE_URL>/ONDC:FIS14:FD/<version>/buyer` or `/seller`): the workbench against itself.
 */
export const isFdTestingUrl = (subscriberUrl: unknown) =>
	typeof subscriberUrl === "string" && /\/api-service\/ONDC:FIS14:FD\/[^/]+\/(buyer|seller)\/?$/.test(subscriberUrl);

/**
 * FD's flows are each written for the investor app (BAP), the issuer (BPP) or both, tagged
 * INVESTOR-UNDER-TEST / ISSUER-UNDER-TEST in FD's build. An FD session loads the flows of its role
 * only: the config service's `options` tag filter. In testing mode both sessions load every flow,
 * the counterparty's too, as for any domain.
 */
export const fdRoleFlowFilter = (domain: unknown, npType: unknown, subscriberUrl?: unknown): { options?: string } =>
	isFdSession(domain) && (npType === "BAP" || npType === "BPP") && !isFdTestingUrl(subscriberUrl) ? { options: npType === "BAP" ? "INVESTOR-UNDER-TEST" : "ISSUER-UNDER-TEST" } : {};

/** The FD workbench's answer to the mock service's `<path>` (flows/new, flows/proceed, flows/current-status). */
export const fdMockUrl = (path: string) => `${origin()}/control/workbench/mock/${path}`;

/** The FD workbench's answer to the api-service's `<path>` (`<domain>/<version>/test/<action>`: payload validation). */
export const fdApiServiceUrl = (path: string) => `${origin()}/api-service/${path}`;

/** The FD workbench's answer to the report service's `generate-report` (the report for an FD session). */
export const fdReportUrl = () => `${origin()}/control/workbench/report`;

/** Whether a request goes to the FD workbench (it then carries the control token). */
export const isFdWorkbenchUrl = (url?: string) => fdEnabled() && !!url && url.startsWith(`${origin()}/`);

let agent: https.Agent | undefined;
export const fdHttpsAgent = () =>
	process.env.FD_WORKBENCH_INSECURE_TLS === "true"
		? (agent ??= new https.Agent({ rejectUnauthorized: false }))
		: undefined;
