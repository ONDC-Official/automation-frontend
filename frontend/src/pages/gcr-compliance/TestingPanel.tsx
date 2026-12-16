import Alert from "@components/Shadcn/Alert";
import type { GcrRole, IGcrTestingPartner } from "@store/api";
import { ROLE_LABELS, TESTING_START_ORDER } from "@pages/gcr-compliance/constants";
import { testingPartnerPath } from "@pages/gcr-compliance/helpers";

/** Shown on a `https://testing` session: where the mock app runs and how to drive it. */
export const TestingPanel = ({ role, partner }: { role: GcrRole; partner: IGcrTestingPartner }) => (
    <Alert
        variant="info"
        className="py-3"
        message={
            <span>
                Testing mode: the workbench also plays the {ROLE_LABELS[role].toLowerCase()}.{" "}
                <a
                    href={testingPartnerPath(partner)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline"
                >
                    Open the mock app
                </a>{" "}
                in a new tab and keep it open. {TESTING_START_ORDER[role]}
            </span>
        }
    />
);
