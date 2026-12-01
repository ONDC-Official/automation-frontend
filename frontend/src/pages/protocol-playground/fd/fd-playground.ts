/**
 * FD (ONDC:FIS14:FD) in the Protocol Playground.
 *
 * FD is not a Beckn protocol and its counterparty is not written as per-step mock scripts: the FD
 * workbench (automation-framework `fd/`) builds each message from the issuer's or investor app's
 * held state and judges each one (L0 schema, L1 rules, L2 checks). FD's build therefore carries
 * placeholder generate / validate / requirements scripts, and the playground for FD is an editor
 * and validator (design A):
 *
 *   - a flow is loaded from FD's build (the same 13 flows the website runs), with each step's
 *     spec example as its payload;
 *   - L1 Validation sends the payload to the FD workbench (through the website backend's FD
 *     switch), which checks it against the action's schema and FD's L1 rules;
 *   - L2 and requirements are the FD workbench's, applied when the flow runs; they are not run
 *     here, since the scripts in the build are placeholders;
 *   - Create Flow Session runs the flow on the FD workbench, by its id in FD's build. Edits made
 *     here to payloads or scripts are not used there.
 *
 * Everything FD-specific in the playground is in this folder; the rest of the playground is
 * unchanged for every other domain.
 */
import type { MockPlaygroundConfigType } from "@ondc/automation-mock-runner";
import type { FlowEntry } from "@/types/apiShared/developerGuide";

export const FD_DOMAIN = "ONDC:FIS14:FD";

export const isFdDomain = (domain?: string | null) => domain === FD_DOMAIN;

export const isFdConfig = (config?: { meta?: { domain?: string } } | null) =>
    isFdDomain(config?.meta?.domain);

/** A flow from FD's build, as a playground config: the build's own config, its meta filled in, no history. */
export function fdPlaygroundConfig(flow: FlowEntry): MockPlaygroundConfigType {
    const config = structuredClone(flow.config) as unknown as MockPlaygroundConfigType;
    config.meta = {
        ...config.meta,
        flowId: flow.flowId,
        ...(flow.usecase ? { use_case_id: flow.usecase } : {}),
        ...(flow.description ? { description: flow.description } : {}),
    };
    config.transaction_history = [];
    // The mock runner writes each generated payload's context ids and URIs from transaction_data.
    // FD's build leaves them empty, which FD's schema refuses ("^https://"), so take them from the
    // flow's own example context: the same participants the spec's examples use.
    const example = config.steps
        .map(
            (s) =>
                (s.mock?.defaultPayload as { context?: Record<string, unknown> } | undefined)
                    ?.context
        )
        .find((c) => typeof c?.bap_uri === "string" && typeof c?.bpp_uri === "string");
    if (example) {
        config.transaction_data = {
            ...config.transaction_data,
            bap_id: String(example.bap_id ?? ""),
            bap_uri: String(example.bap_uri),
            bpp_id: String(example.bpp_id ?? ""),
            bpp_uri: String(example.bpp_uri),
            ...(typeof example.transaction_id === "string"
                ? { transaction_id: example.transaction_id }
                : {}),
        };
    }
    return config;
}

/**
 * An FD read sent as a GET (application_read, payment_read, deposit_read, …) has no request body:
 * its step's payload is only the context the playground adds, with neither fdEnvelope nor message.
 * L1 checks a request body, so there is nothing to validate for it.
 */
export const isFdBodylessRequest = (payload: unknown): boolean => {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
    const p = payload as Record<string, unknown>;
    const context = p.context as { domain?: string } | undefined;
    return isFdDomain(context?.domain) && !("message" in p) && !("fdEnvelope" in p);
};

export const FD_NOTES = {
    bodyless:
        "This FD action is a GET request with no body, so there is nothing for L1 to validate. The FD workbench checks its answer when the flow runs.",
    banner: "FD runs on the FD workbench. Each step here starts from the spec's example payload, which you can edit and check with L1 Validation (the action's schema and FD's L1 rules, by the FD workbench). The generator, validator and requirements scripts are placeholders: the FD workbench builds and judges FD's messages itself. Create Flow Session runs this flow on the FD workbench as built; edits made here are not used there.",
    l2: "FD's L2 checks run on the FD workbench when the flow runs (Create Flow Session, or Scenario Testing): expected refusals, the state a webhook names, declared expectations, the quote's terms hash, replays, and the journey checks in the report. The validator script in FD's build is a placeholder, so it is not run here.",
    requirements:
        "FD's step requirements are decided by the FD workbench from the flow's state when the flow runs. The requirements script in FD's build is a placeholder, so it is not run here.",
};
