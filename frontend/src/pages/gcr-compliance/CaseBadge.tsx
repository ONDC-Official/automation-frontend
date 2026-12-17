import { Badge } from "@components/Shadcn/Badge";
import { STATUS_LABELS } from "@pages/gcr-compliance/constants";
import type { GcrCaseStatus } from "@store/api";

const STATUS_VARIANTS = {
    PASS: "success",
    FAIL: "error",
    NOT_RUN: "outline",
} as const;

/** A case's verdict from the last evaluation. */
export const CaseBadge = ({ status }: { status: GcrCaseStatus }) => (
    <Badge variant={STATUS_VARIANTS[status]} className="shrink-0">
        {STATUS_LABELS[status]}
    </Badge>
);
