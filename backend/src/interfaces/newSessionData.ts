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
