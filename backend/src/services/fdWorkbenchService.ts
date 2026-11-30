/**
 * FD (ONDC:FIS14:FD) is not a Beckn protocol: its participants call REST APIs. So FD's mock service
 * is the FD workbench (automation-framework `fd/`), which answers the flow calls (flows/new,
 * flows/proceed, flows/current-status) for FD sessions in place of the mock service. Everything else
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
 * FD's flows are each written for the investor app (BAP), the issuer (BPP) or both, tagged
 * INVESTOR-UNDER-TEST / ISSUER-UNDER-TEST in FD's build. An FD session loads the flows of its role
 * only: the config service's `options` tag filter.
 */
export const fdRoleFlowFilter = (domain: unknown, npType: unknown): { options?: string } =>
	isFdSession(domain) && (npType === "BAP" || npType === "BPP") ? { options: npType === "BAP" ? "INVESTOR-UNDER-TEST" : "ISSUER-UNDER-TEST" } : {};

/** The FD workbench's answer to the mock service's `<path>` (flows/new, flows/proceed, flows/current-status). */
export const fdMockUrl = (path: string) => `${origin()}/control/workbench/mock/${path}`;

/** Whether a request goes to the FD workbench (it then carries the control token). */
export const isFdWorkbenchUrl = (url?: string) => fdEnabled() && !!url && url.startsWith(`${origin()}/`);

let agent: https.Agent | undefined;
export const fdHttpsAgent = () =>
	process.env.FD_WORKBENCH_INSECURE_TLS === "true"
		? (agent ??= new https.Agent({ rejectUnauthorized: false }))
		: undefined;
