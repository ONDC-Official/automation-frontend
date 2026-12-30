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
};

export type GcrRole = "seller" | "buyer";

/** What a GCR case needs beyond a normal flow (see services/gcrService.ts). */
export type GcrFlowData = {
    /** The app the case is for. */
    role: GcrRole;
    gcrSubscriberId: string;
    /** Where the app calls the workbench, acting as the GCR. */
    gcrUrl: string;
    /** On-demand pull (S3), seller apps only. */
    pullUrl?: string;
    /** Stands for a buyer app in the buyer-specific cases (S2, S9). */
    testBuyerId: string;
    testBuyerUri?: string;
    /** Where the domain's catalog_rejection carries its errors, from its deployed spec. */
    catalogRejectionErrors?: "message.errors" | "errors";
    /** https://testing: the workbench plays the app too. */
    testing?: boolean;
};

/** The last on-demand pull request a seller app sent (S3), written by the mock service. */
export type GcrPullRequest = {
    receivedAt: string;
    subscriberId?: string;
    ukId?: string;
    signatureValid: boolean;
    /** https://testing: the workbench started the case itself, no request was sent. */
    simulated?: boolean;
    body: unknown;
    errors: string[];
    /** Set when the request was accepted and started the case. */
    flowId?: string;
    transactionId?: string;
};

export type GcrFlow = Flow & {
    tags?: string[];
    meta?: {
        order?: number;
        /** Number in the test-case sheet, e.g. "S1". */
        case?: string;
        title?: string;
        /** "NP_PULL": the app's pull request sends the first call. */
        trigger?: string;
        gcr?: GcrFlowData;
        pull?: GcrPullRequest;
    };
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
    /** `https://testing`: the session of the other tab, which plays the other app. */
    pairSessionId?: string;
}
