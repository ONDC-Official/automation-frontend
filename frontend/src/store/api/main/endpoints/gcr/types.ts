export type GcrRole = "seller" | "buyer";
export type GcrCaseStatus = "PASS" | "FAIL" | "NOT_RUN";
export type GcrVerdict = "COMPLIANT" | "NOT_COMPLIANT";

export interface IGcrDomain {
    key: string;
    version: string[];
}

/** A deployed domain/version GCR cannot run yet: its spec lacks something GCR needs. */
export interface IGcrUnavailableDomain {
    key: string;
    version: string;
    reason: string;
}

export interface IGcrDomainsResponse {
    domains: IGcrDomain[];
    unavailable?: IGcrUnavailableDomain[];
    build?: { version: string };
}

export interface ICreateGcrSessionRequest {
    domain: string;
    version: string;
    subscriberUrl: string;
    /** Seller apps only: matches the app's signed on-demand pull to this session. */
    subscriberId?: string;
    role: GcrRole;
    orgId?: string;
    userId?: string;
}

export interface ICreateGcrSessionResponse {
    sessionId: string;
    subscriberUrl: string;
    role: GcrRole;
    testingPartner?: IGcrTestingPartner | null;
}

/** What the NP configures on its side to talk to the mock GCR. */
export interface IGcrIdentity {
    gcrSubscriberId: string;
    gcrUrl: string;
    testBuyerId: string;
    /** Seller sessions only: the on-demand pull endpoint (case S3). */
    pullUrl?: string;
}

/** A `https://testing` session's stand-in for the NP: a second workbench session. */
export interface IGcrTestingPartner {
    sessionId: string;
    subscriberUrl: string;
    npType: "BAP" | "BPP";
}

export interface IGcrCase {
    flowId: string;
    caseId: string;
    title: string;
    description: string;
    order: number;
    mandatory: boolean;
    /** "NP_PULL": the NP starts the case by calling the pull URL. */
    trigger?: "NP_PULL";
}

export interface IGcrCaseResult {
    flowId: string;
    caseId: string;
    status: GcrCaseStatus;
    failed: string[];
    transactionId?: string;
}

export interface IGcrEvaluation {
    verdict: GcrVerdict;
    evaluatedAt: string;
    cases: IGcrCaseResult[];
}

export interface IGcrReportRef {
    reportId: string;
    verifyPath: string;
    createdAt?: string;
}

export interface IGcrSession {
    sessionId: string;
    role: GcrRole;
    npType: "BAP" | "BPP";
    domain: string;
    version: string;
    subscriberUrl: string;
    usecaseId: string;
    loggedIn: boolean;
    identity: IGcrIdentity;
    testingPartner: IGcrTestingPartner | null;
    cases: IGcrCase[];
    evaluation: IGcrEvaluation | null;
    reports: IGcrReportRef[];
}

export interface IGcrReportCase {
    caseId: string;
    flowId: string;
    title: string;
    status: GcrCaseStatus;
    transactionId?: string;
    failed: string[];
}

export interface IGcrReport {
    reportId: string;
    verdict: GcrVerdict;
    createdAt: string;
    summary: {
        subscriberUrl: string;
        subscriberId?: string;
        role: GcrRole;
        domain: string;
        version: string;
        orgId?: string;
        userId?: string;
        sessionId: string;
        buildVersion?: string;
        cases: IGcrReportCase[];
    };
    html: string;
}
