export type GcrRole = "seller" | "buyer";
export type GcrCaseStatus = "PASS" | "FAIL" | "NOT_RUN";
export type GcrVerdict = "COMPLIANT" | "NOT_COMPLIANT";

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
