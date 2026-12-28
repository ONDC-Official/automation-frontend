import type { DomainPanel } from "@pages/scenario/domainPanels";
import {
    FD_DOMAIN,
    FD_ROLE_OPTIONS,
    FdDeclarationFields,
    fdNpType,
    fdRoleLabel,
    fdTestingDeclaration,
    findingsOf,
    parseDeclaration,
} from "@pages/scenario/FdDeclarationFields";
import { withFdSubscriberId } from "@utils/fd-role";

/** FD (ONDC:FIS14:FD) on the new-session pages: its roles, its declaration block, its requests. */
export const fdPanel: DomainPanel = {
    domain: FD_DOMAIN,
    roleOptions: FD_ROLE_OPTIONS,
    roleLabel: fdRoleLabel,
    npType: fdNpType,
    Fields: FdDeclarationFields,
    ownFields: ["fdDeclarationText", "subscriberId"],

    // The declaration typed or loaded as JSON text is parsed, its participant.subscriberId filled
    // from the subscriber URL's host when absent, and the role label mapped back to BAP/BPP.
    toRequest(data) {
        const { fdDeclarationText, config: _config, ...rest } = data;
        const fdDeclaration = withFdSubscriberId(
            parseDeclaration(fdDeclarationText).value as
                | { participant?: { subscriberId?: string } }
                | undefined,
            rest.subscriberUrl
        );
        return {
            ...rest,
            npType: fdNpType(rest.npType),
            subscriberId: fdDeclaration?.participant?.subscriberId?.trim(),
            fdDeclaration,
        };
    },

    // A refused FD session (ui-backend SessionRequestError) shows its first findings.
    refusal(body) {
        const message = (body as { message?: string } | undefined)?.message;
        if (!message) return undefined;
        const errs = (findingsOf(body) ?? []).filter((f) => f.level === "error");
        if (!errs.length) return message;
        const shown = errs
            .slice(0, 3)
            .map((f) => `${f.scope}: ${f.message}`)
            .join("; ");
        return `${message}: ${shown}${errs.length > 3 ? ` (+${errs.length - 3} more)` : ""}`;
    },

    // Both sessions get the same flows, generated for the form's declaration's role (an investor
    // app's, or an issuer's on its own schemes; else the investor sample); the backend points each
    // session at the workbench's own investor-app or issuer endpoint.
    async testingSessions(data) {
        const { declaration } = await fdTestingDeclaration(data.fdDeclaration);
        return {
            sessions: ["BPP", "BAP"].map((npType) => ({
                ...data,
                npType,
                fdTesting: true,
                fdDeclaration: declaration,
            })),
            note: "FD testing: start a flow in the Investor App (BAP) tab first, then the same flow in the Deposit Issuer (BPP) tab.",
        };
    },
};
