import { SubmitEventParams } from "@/types/flow-types";
import { FormFieldConfigType } from "../config-form";

// ─── Re-exported raw ONDC types (shared with SIP/Cart SIP select forms) ──────

export interface IRawTag {
    descriptor?: { name?: string; code?: string };
    list?: { descriptor?: { name?: string; code?: string }; value?: string }[];
}

export interface IRawItem {
    id: string;
    descriptor?: { name?: string; code?: string };
    parent_item_id?: string;
    fulfillment_ids?: string[];
    tags?: IRawTag[];
}

export interface IRawFulfillment {
    id: string;
    type: string;
    tags?: IRawTag[];
}

export interface IRawProvider {
    id: string;
    descriptor?: { name?: string };
    items?: IRawItem[];
    fulfillments?: IRawFulfillment[];
}

export interface IOnSearchPayload {
    context?: Record<string, unknown>;
    message?: { catalog?: { providers?: IRawProvider[] } };
}

// ─── Parsed / internal types ─────────────────────────────────────────────────

export interface IThresholdInfo {
    frequency?: string;
    frequencyDates?: string;
    frequencyDayType?: string;
    amountMin?: string;
    amountMax?: string;
    amountMultiples?: string;
    unitsMin?: string;
    unitsMax?: string;
    unitsMultiples?: string;
}

export interface IParsedFulfillment {
    id: string;
    type: string;
    thresholds: IThresholdInfo;
}

export interface IParsedItem {
    id: string;
    name: string;
    fulfillmentIds: string[];
}

export interface IParsedProvider {
    id: string;
    name: string;
    items: IParsedItem[];
    fulfillments: IParsedFulfillment[];
}

export interface ICatalogData {
    providers: IParsedProvider[];
}

export interface IAgentCred {
    id: string;
    type: string;
}

// ─── Transfer-specific types ──────────────────────────────────────────────────

/** The two transfer fulfillment-type pairs this form supports. */
export type TransferMode = "SWITCH" | "STP";

export const OUT_FULFILLMENT_TYPES = ["SWITCH_OUT", "STP_OUT"] as const;
export const IN_FULFILLMENT_TYPES = ["SWITCH_IN", "STP_IN"] as const;

export function modeOfFulfillmentType(type?: string): TransferMode | null {
    if (type === "SWITCH_OUT" || type === "SWITCH_IN") return "SWITCH";
    if (type === "STP_OUT" || type === "STP_IN") return "STP";
    return null;
}

export interface IFormValues {
    providerId: string;
    sourceItemId: string;
    sourceFulfillmentId: string;
    amount: string;
    destinationItemId: string;
    destinationFulfillmentId: string;
    installments: string;
    startDate: string;
    sipDay: string;
    customerPersonId: string;
    folioId: string;
    agentPersonId: string;
    agentCreds: IAgentCred[];
    staticTermsUrl: string;
}

export interface IFIS14MutualFundTransferSelectFormProps {
    submitEvent: (data: SubmitEventParams) => Promise<void>;
    formConfig?: FormFieldConfigType[];
}

export const DEFAULT_FORM_VALUES: IFormValues = {
    providerId: "",
    sourceItemId: "",
    sourceFulfillmentId: "",
    amount: "",
    destinationItemId: "",
    destinationFulfillmentId: "",
    installments: "",
    startDate: "",
    sipDay: "",
    customerPersonId: "",
    folioId: "",
    agentPersonId: "",
    agentCreds: [{ id: "", type: "" }],
    staticTermsUrl: "https://buyerapp.com/legal/ondc:fis14/static_terms?v=0.1",
};
