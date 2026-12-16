import type { GcrCaseStatus, GcrRole } from "@store/api";

export const GCR_ANALYTICS_CATEGORY = "GCR_COMPLIANCE-FLOWS";

export const GUEST_BANNER_MESSAGE =
    "You can run the cases, but a compliance report needs login and a rerun.";

export const NP_PULL_HINT =
    "Call the on-demand pull URL above, signed with your subscriber ID, to start this case.";

export const ROLE_OPTIONS: { label: string; value: GcrRole }[] = [
    { label: "Seller app", value: "seller" },
    { label: "Buyer app", value: "buyer" },
];

export const ROLE_LABELS: Record<GcrRole, string> = {
    seller: "Seller app",
    buyer: "Buyer app",
};

export const STATUS_LABELS: Record<GcrCaseStatus, string> = {
    PASS: "Passed",
    FAIL: "Failed",
    NOT_RUN: "Not run",
};

/** Typed as the subscriber URL, it runs the cases against the workbench's own mock app. */
export const TESTING_SUBSCRIBER_URL = "https://testing";

export const UNAVAILABLE_DOMAINS_HINT =
    "A greyed-out domain or version is deployed, but its spec lacks something GCR needs. It becomes available by itself once a redeploy of its spec adds it.";

export const SUBSCRIBER_URL_HINT = `No app to test yet? Enter ${TESTING_SUBSCRIBER_URL} to run the cases against the workbench's own mock app.`;

export const TEST_PULL_HINT = "Start this case in the mock app's tab, then send the pull request.";

// The tab that receives a case's first request must be started first.
export const TESTING_START_ORDER: Record<GcrRole, string> = {
    seller: "For each case, press Start in the mock app's tab first, then here.",
    buyer: "For each case, press Start here first, then in the mock app's tab.",
};
