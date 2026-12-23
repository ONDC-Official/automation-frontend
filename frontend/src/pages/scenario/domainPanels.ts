import type { ComponentType } from "react";
import type { FieldErrors, UseFormRegister, UseFormSetValue, UseFormWatch } from "react-hook-form";
import type { INewSessionFormValues, IScenarioFormData } from "@pages/scenario/types";
import { fdPanel } from "@pages/scenario/fdPanel";

/**
 * What a domain adds to the new-session pages, for a domain that needs more than the common form.
 * The shared pages ask `domainPanel(domain)` and never name a domain; a domain without a panel
 * gets the common form, unchanged.
 */
export interface DomainPanel {
    domain: string;
    /** Role choices shown instead of BAP / BPP. */
    roleOptions: string[];
    /** A role (BAP / BPP or a label) as this domain names it. */
    roleLabel(role: string): string;
    /** A role label of this domain back to BAP / BPP; anything else unchanged. */
    npType(role: string): string;
    /** Fields shown below the role. */
    Fields: ComponentType<{
        register: UseFormRegister<INewSessionFormValues>;
        setValue: UseFormSetValue<INewSessionFormValues>;
        watch: UseFormWatch<INewSessionFormValues>;
        errors: FieldErrors<INewSessionFormValues>;
    }>;
    /** Values only this domain's sessions carry, dropped from other domains' requests. */
    ownFields: string[];
    /** The session request built from the form. */
    toRequest(data: INewSessionFormValues): IScenarioFormData;
    /** The message for a refused session, when this domain explains its refusals. */
    refusal(body: unknown): string | undefined;
    /** Testing mode (https://testing): the sessions to open, and a note to show. */
    testingSessions(
        data: IScenarioFormData
    ): Promise<{ sessions: IScenarioFormData[]; note: string }>;
}

const PANELS: Record<string, DomainPanel> = { [fdPanel.domain]: fdPanel };

export const domainPanel = (domain: string | undefined): DomainPanel | undefined =>
    domain ? PANELS[domain.trim()] : undefined;

/** The role picked, renamed for `domain`: its panel's name for it, else BAP / BPP. */
export const roleForDomain = (domain: string, role: string): string => {
    const panel = domainPanel(domain);
    return panel
        ? panel.roleLabel(role)
        : Object.values(PANELS).reduce((r, p) => p.npType(r), role);
};

/** A request for a domain with no panel: every panel's own values dropped. */
export const withoutPanelFields = <T extends object>(data: T): T => {
    const out = { ...data } as Record<string, unknown>;
    for (const panel of Object.values(PANELS)) for (const f of panel.ownFields) delete out[f];
    return out as T;
};
