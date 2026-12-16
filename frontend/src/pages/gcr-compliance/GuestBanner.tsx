import Alert from "@components/Shadcn/Alert";
import { GUEST_BANNER_MESSAGE } from "@pages/gcr-compliance/constants";

/** Shown to guests: their runs can't become a stored compliance report. */
export const GuestBanner = () => (
    <Alert variant="warning" className="py-3" message={GUEST_BANNER_MESSAGE} />
);
