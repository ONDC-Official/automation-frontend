import { Flow } from "./flowConfigData";

export type TransactionId = string;
export type FlowId = string;
export type PayloadId = string;

export type SessionDifficulty = {
    sensitiveTTL: boolean;
    useGateway: boolean;
    stopAfterFirstNack: boolean;
    protocolValidations: boolean;
    timeValidations: boolean;
    headerValidaton: boolean;
    encryptionValidation?: boolean;
    useCare?: boolean;
    useTunnelForFIS?: boolean;
    useGzip: boolean;
    /** GCR compliance session: the workbench acts as the GCR. Set by /gcr/sessions only. */
    gcrMode?: boolean;
};

export type GcrRole = "seller" | "buyer";

export type GcrCase = {
    flowId: string;
    /** Number in the test-case sheet, e.g. "S1". */
    caseId: string;
    title: string;
    description: string;
    order: number;
    mandatory: boolean;
    /** "NP_PULL": the participant starts the case by calling the pull URL. */
    trigger?: string;
};

/** The last on-demand pull request a seller app sent (S3), kept as evidence. */
export type GcrPullRequest = {
    receivedAt: string;
    subscriberId?: string;
    ukId?: string;
    signatureValid: boolean;
    body: unknown;
    errors: string[];
    /** Set when the request was accepted and started the case. */
    flowId?: string;
    transactionId?: string;
};

export type GcrTestingPartner = {
    sessionId: string;
    subscriberUrl: string;
    npType: "BAP" | "BPP";
};

/** State of a GCR compliance session, stored under its own key (see services/gcrService.ts). */
export type GcrSessionData = {
    role: GcrRole;
    /** The seller app's subscriber ID: its signature picks the session of an on-demand pull (S3). */
    npSubscriberId?: string;
    /** Stands for a buyer app in the buyer-specific cases (S2, S9). */
    testBuyerId: string;
    testBuyerUri?: string;
    /**
     * Where the domain's catalog_rejection carries its errors: "message.errors", or
     * "errors" at the top. catalog_rejection is the domain's, read from its deployed spec.
     */
    catalogRejectionErrors?: "message.errors" | "errors";
    /** The test cases, kept here because flowConfigs only keeps what the flow runner knows. */
    cases: GcrCase[];
    pull?: GcrPullRequest;
    /** Testing session: the workbench session that plays the participant. */
    testingPartner?: GcrTestingPartner;
    /** Who runs the session; a report needs both. */
    userId?: string;
    orgId?: string;
    /** The last evaluation (see services/gcrReportService.ts). */
    evaluation?: unknown;
    reports?: { reportId: string; verifyPath: string; createdAt: string }[];
};

export type Expectation = {
    sessionId: string;
    flowId: string;
    expectedAction?: string;
    expireAt: string;
};

export interface ApiData {
    action: string;
    payloadId: string;
    messageId: string;
    response: any;
    timestamp: string;
}

export interface TransactionCache {
    sessionId?: string;
    flowId?: string;
    latestAction: string;
    latestTimestamp: string;
    type: "default" | "manual";
    messageIds: string[];
    apiList: ApiData[];
}

export interface SubscriberCache {
    activeSessions: Expectation[];
}

export interface SessionCache {
    // against session_id
    transactionIds: string[];
    flowMap: Record<FlowId, TransactionId | undefined>;
    npType: "BAP" | "BPP";
    domain: string;
    version: string;
    subscriberId?: string;
    subscriberUrl: string;
    usecaseId: string;
    env: "STAGING" | "PRE-PRODUCTION" | "LOGGED-IN";
    sessionDifficulty: SessionDifficulty;
    flowConfigs: Record<FlowId, Flow>;
    activeFlow: null | string;
    activeStep: number;
    userId?: string;
    /** NP Portal organisation the session is run for (Login via ONDC only). */
    orgId?: string;
    // FLOWGEN: the four FD fields below are added to the session in Redis. The Go plugin's
    // UpdateSessionCache must keep them (fixed in beckn-plugins sessioncache.go, see FLOWGEN there).
    /** FD: the participant's capability declaration, as given when the session was created. */
    fdDeclaration?: unknown;
    /** FD: what the session's flows were generated from, and what was left out. */
    fdFlowgen?: FdFlowgenMeta;
    /** FD sessions: the Redis key of the engine's fixtures for this session (FDGEN::fixtures::<sha256>). */
    fdFixturesKey?: string;
    /** FD testing mode: the workbench plays both sides (one session per side). */
    fdTesting?: boolean;
}

/** FD sessions: flowgen's result, minus the flows themselves (those are in flowConfigs). */
export interface FdFlowgenMeta {
    release: string;
    role: "INVESTOR_APP" | "DEPOSIT_ISSUER";
    packSha256: string;
    declarationSha256: string;
    fixturesSha256?: string;
    /** The rules' scheme id → the scheme id the mock uses (`M-1` → `SCH-WBMOCK-M1`). */
    schemeIds?: Record<string, string>;
    /** Every generated flow, runnable or not, with what it waits on. */
    plan: {
        flowId: string;
        id: string;
        name: string;
        why: string;
        type: string;
        rule: string;
        group: string;
        runnable: boolean;
        waitsOn: string[];
    }[];
    /** Warnings and scheme-level errors (a participant-level error refuses the session). */
    findings: { level: "error" | "warning"; scope: string; message: string }[];
    notes: { flowId: string; actionId: string; text: string }[];
    skipped: string[];
}
