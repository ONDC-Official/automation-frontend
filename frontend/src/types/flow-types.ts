import { DynamicOfferRule } from "@components/Forms/types/reteb2b-select-form-types";
import { FormConfigType } from "@components/Forms/config-form/types";

// Define your data types
export interface FetchFlowsResponse {
    domain: Domain[];
}

export interface Domain {
    name: string;
    flows: Flow[];
}

export interface Flow {
    id: string;
    title?: string;
    description: string;
    sequence: SequenceStep[];
    extraSequence: SequenceStep[];
    metadata?: MetadataField[];
    tags?: [string];
    /** GCR compliance cases only. */
    meta?: IGcrFlowMeta;
}

export interface IGcrFlowMeta {
    order?: number;
    /** Number in the test-case sheet, e.g. "S1". */
    case?: string;
    title?: string;
    /** "NP_PULL": the app's pull request sends the first call. */
    trigger?: string;
    gcr?: IGcrFlowData;
}

/** Mirrors GcrFlowData in backend/src/interfaces/newSessionData.ts. */
export interface IGcrFlowData {
    role: "seller" | "buyer";
    gcrSubscriberId: string;
    gcrUrl: string;
    pullUrl?: string;
    testBuyerId: string;
    /** https://testing: the workbench plays the app too. */
    testing?: boolean;
}

export interface MetadataField {
    path: string;
    description: {
        code: string;
        name: string;
        short_desc: string;
    };
}

export interface SequenceStep {
    key: string;
    type: string;
    unsolicited: boolean;
    description?: string;
    pair: string | null;
    owner: "BAP" | "BPP";
    input?: FormConfigType;
    expect?: boolean;
    label?: string;
    force_proceed?: boolean;
    metadata?: MetadataField[];
    repeat?: number;
    "meta-data"?: MetadataField[];
    manual?: boolean;
}

export type OnSearchPayload = {
    message: {
        catalog: {
            "bpp/providers": unknown[];
        };
    };
};

export interface SubmitEventParams {
    jsonPath: Record<string, unknown>;
    formData: Record<string, unknown>;
    catalog?: OnSearchPayload;
    offerRules?: Record<string, DynamicOfferRule>;
}
