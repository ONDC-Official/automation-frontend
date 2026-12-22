// FLOWGEN (new file): FD naming helpers shared by the session form and the report.
//   Investor App ⇄ BAP, Deposit Issuer ⇄ BPP; subscriber id from the URL host when not declared.
/** FD (ONDC:FIS14:FD) names its participants by role; the stored npType stays BAP / BPP. */
export const FD_DOMAIN = "ONDC:FIS14:FD";

/** Subscriber id for an FD declaration: the declaration's own, else the subscriber URL's host. */
export const fdSubscriberId = (
    declared: unknown,
    subscriberUrl: string | undefined
): string | undefined => {
    if (typeof declared === "string" && declared.trim() !== "") return declared.trim();
    try {
        return subscriberUrl ? new URL(subscriberUrl).hostname || undefined : undefined;
    } catch {
        return undefined;
    }
};

/** The declaration with participant.subscriberId filled in (see fdSubscriberId). */
export const withFdSubscriberId = <T>(decl: T, subscriberUrl: string | undefined): T => {
    const p = (decl as { participant?: Record<string, unknown> })?.participant;
    if (!p) return decl;
    const subscriberId = fdSubscriberId(p.subscriberId, subscriberUrl);
    return subscriberId ? ({ ...decl, participant: { ...p, subscriberId } } as T) : decl;
};
export const FD_ROLE_OPTIONS = ["Investor App", "Deposit Issuer"];

/** A role label picked in the form → the npType stored (BAP investor app, BPP issuer). */
export const fdNpType = (v: string | undefined): string =>
    v === "Investor App" ? "BAP" : v === "Deposit Issuer" ? "BPP" : (v ?? "");

/** The npType (or a role label) as FD names it. */
export const fdRoleLabel = (npType: string | undefined): string =>
    npType === "BPP" || npType === "Deposit Issuer"
        ? "Deposit Issuer"
        : npType === "BAP" || npType === "Investor App"
          ? "Investor App"
          : (npType ?? "");

/** How the app type is shown for a session: FD by role, Beckn as BAP / BPP. */
export const npTypeLabel = (domain: string | undefined, npType: string | undefined): string =>
    domain === FD_DOMAIN ? fdRoleLabel(npType) : (npType ?? "");
