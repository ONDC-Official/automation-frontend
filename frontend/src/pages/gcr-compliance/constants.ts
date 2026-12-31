import type { GcrCaseStatus, GcrRole } from "@store/api";

export const ROLE_LABELS: Record<GcrRole, string> = {
    seller: "Seller app",
    buyer: "Buyer app",
};

export const STATUS_LABELS: Record<GcrCaseStatus, string> = {
    PASS: "Passed",
    FAIL: "Failed",
    NOT_RUN: "Not run",
};
