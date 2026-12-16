import type { Flow } from "@/types/flow-types";
import type { IComboBoxOption } from "@components/Shadcn/ComboBox";
import { ROUTES } from "@constants/routes";
import type {
    GcrCaseStatus,
    IGcrCase,
    IGcrCaseResult,
    IGcrDomain,
    IGcrEvaluation,
    IGcrSession,
    IGcrTestingPartner,
    IGcrUnavailableDomain,
} from "@store/api";

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The versions of a domain GCR can run. */
export const availableVersions = (domains: IGcrDomain[], domain: string) =>
    domains.find((d) => d.key === domain)?.version ?? [];

/**
 * The setup form's domains. One that GCR cannot run in any version yet (its deployed spec
 * lacks something GCR needs) is greyed out, with why.
 */
export const domainOptions = (
    domains: IGcrDomain[],
    unavailable: IGcrUnavailableDomain[],
    label: (domain: string) => string
): IComboBoxOption[] =>
    [...new Set([...domains, ...unavailable].map((d) => d.key))].sort().map((key) => {
        if (availableVersions(domains, key).length > 0) return { value: key, label: label(key) };
        const gaps = unavailable.filter((d) => d.key === key);
        const reasons = new Set(gaps.map((d) => d.reason));
        return {
            value: key,
            label: label(key),
            disabled: true,
            description:
                reasons.size === 1
                    ? capitalise(gaps[0].reason)
                    : gaps.map((d) => `${d.version}: ${d.reason}`).join("; "),
        };
    });

/** The setup form's versions of a domain, those GCR cannot run yet greyed out with why. */
export const versionOptions = (
    domains: IGcrDomain[],
    unavailable: IGcrUnavailableDomain[],
    domain: string
): IComboBoxOption[] =>
    [
        ...availableVersions(domains, domain).map((version) => ({
            value: version,
            label: version,
        })),
        ...unavailable
            .filter((d) => d.key === domain)
            .map((d) => ({
                value: d.version,
                label: d.version,
                disabled: true,
                description: capitalise(d.reason),
            })),
    ].sort((a, b) => a.value.localeCompare(b.value));

/** A case's title as shown in the checklist, e.g. "S1 · Generic full catalogue to GCR". */
export const caseTitle = (gcrCase: Pick<IGcrCase, "caseId" | "title">) =>
    `${gcrCase.caseId} · ${gcrCase.title}`;

/** The session's flows as checklist rows: one per case, in case order, titled by the case. */
export const flowsForCases = (flowConfigs: Record<string, Flow>, cases: IGcrCase[]): Flow[] =>
    [...cases]
        .sort((a, b) => a.order - b.order)
        .flatMap((gcrCase) => {
            const flow = flowConfigs[gcrCase.flowId];
            return flow ? [{ ...flow, title: caseTitle(gcrCase) }] : [];
        });

export const resultsByFlowId = (
    evaluation: IGcrEvaluation | null
): Record<string, IGcrCaseResult> =>
    Object.fromEntries((evaluation?.cases ?? []).map((result) => [result.flowId, result]));

/** A case's status: from the last evaluation, else not run. */
export const caseStatus = (
    gcrCase: IGcrCase,
    results: Record<string, IGcrCaseResult>
): GcrCaseStatus => results[gcrCase.flowId]?.status ?? "NOT_RUN";

/** Passed / failed / not-run counts (all "not run" before an evaluation). */
export const countCases = (cases: IGcrCase[], evaluation: IGcrEvaluation | null) => {
    const results = resultsByFlowId(evaluation);
    const counts: Record<GcrCaseStatus, number> = {
        PASS: 0,
        FAIL: 0,
        NOT_RUN: 0,
    };
    cases.forEach((gcrCase) => {
        counts[caseStatus(gcrCase, results)] += 1;
    });
    return {
        passed: counts.PASS,
        failed: counts.FAIL,
        notRun: counts.NOT_RUN,
    };
};

/** Why a report can't be generated yet, or null when it can. */
export const reportBlockedReason = (
    session: Pick<IGcrSession, "loggedIn" | "cases" | "evaluation">
): string | null => {
    if (!session.loggedIn) {
        return "Log in and rerun the cases to generate a report.";
    }
    if (!session.evaluation) {
        return "Evaluate the cases first.";
    }
    const results = resultsByFlowId(session.evaluation);
    const allMandatoryPassed = session.cases
        .filter((gcrCase) => gcrCase.mandatory)
        .every((gcrCase) => results[gcrCase.flowId]?.status === "PASS");
    return allMandatoryPassed ? null : "Every mandatory case must pass.";
};

/** The message the backend sent with an error, else the fallback. */
export const apiErrorMessage = (error: unknown, fallback: string): string =>
    (error as { message?: string } | undefined)?.message || fallback;

/** `https://testing` as the subscriber URL: test against the workbench's own mock app. */
export const isTestingSubscriberUrl = (url: string) => /^https?:\/\/testing\/*$/i.test(url.trim());

/** The flow-testing page of the session that plays the NP in a testing run. */
export const testingPartnerPath = (partner: IGcrTestingPartner) =>
    `${ROUTES.FLOW_TESTING}?sessionId=${encodeURIComponent(partner.sessionId)}&subscriberUrl=${encodeURIComponent(partner.subscriberUrl)}&role=${partner.npType}`;
