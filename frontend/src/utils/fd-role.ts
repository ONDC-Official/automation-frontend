/** FD (ONDC:FIS14:FD) names its participants by role; the stored npType stays BAP / BPP. */
export const FD_DOMAIN = "ONDC:FIS14:FD";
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
