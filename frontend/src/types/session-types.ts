import { FormConfigType } from "@components/Forms/config-form";
import { Flow } from "./flow-types";

export type SessionPayloadData = Record<string, unknown> | unknown[] | null;
export type SessionSideView = Record<string, unknown> | null;
export type SessionMetadataValue = { name?: string; value: unknown; errorMessage?: string };
export type SessionMetadata = Record<string, SessionMetadataValue> | null;

export interface ApiResponseData {
    message?: {
        ack?: {
            status?: "ACK" | "NACK";
        };
    };
    [key: string]: unknown;
}

export interface ApiData {
    action: string;
    payloadId: string;
    messageId: string;
    response: ApiResponseData;
    timestamp: string;
}

export interface TransactionCache {
    sessionId?: string;
    flowId?: string;
    latestAction: string;
    latestTimestamp: string;
    type: "default" | "manual";
    subscriberType: "BAP" | "BPP";
    messageIds: string[];
    apiList: ApiData[];
}

export type SessionDifficulty = {
    sensitiveTTL: boolean;
    useGateway: boolean;
    stopAfterFirstNack: boolean;
    protocolValidations: boolean;
    timeValidations: boolean;
    headerValidaton: boolean;
    useGzip: boolean;
    encryptionValidation: boolean;
    useCare: boolean;
};
export interface SessionCache {
    // against session_id
    transactionIds: string[];
    flowMap: Record<string, string | null>;
    npType: "BAP" | "BPP";
    domain: string;
    version: string;
    subscriberId?: string;
    subscriberUrl: string;
    usecaseId: string;
    env: "STAGING" | "PRE-PRODUCTION" | "LOGGED-IN";
    sessionDifficulty: SessionDifficulty;
    flowConfigs: Record<string, Flow>;
    activeFlow: null | string;
    /** `https://testing`: the session of the other tab. */
    pairSessionId?: string;
    /** Why a retail session has no GCR compliance cases. */
    gcrUnavailable?: string;
    formSubmissions?: Record<
        string,
        {
            submitted: boolean;
            submission_id: string;
            timestamp: string;
        }
    >;
}

export interface State {
    type: string;
    key: string;
    description: string;
    stepIndex: number;
    owner: "BAP" | "BPP";
    // state?: "success" | "error" | "pending" | "inactive";
    flowId: string;
    transactionData?: TransactionCache;
    sessionData: SessionCache;
    sessionId: string;
    setSideView: React.Dispatch<React.SetStateAction<boolean>>;
    subscriberUrl: string;
    input?: FormConfigType;
    expect?: boolean;
    activeFlowId: string;
}

export interface SequenceCardProps {
    step: State;
    pair?: State;
}

export interface FlowInDB {
    id: string;
    status: "PENDING" | "COMPLETED";
    payloads?: string[];
}
