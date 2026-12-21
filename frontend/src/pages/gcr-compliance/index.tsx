import { useSearchParams } from "react-router-dom";
import { RunView } from "@pages/gcr-compliance/RunView";
import { SetupView } from "@pages/gcr-compliance/SetupView";

/** GCR compliance: the setup form, or the run view once `?sessionId=` is set. */
const GcrCompliancePage = () => {
    const [searchParams] = useSearchParams();
    const sessionId = searchParams.get("sessionId");

    return sessionId ? <RunView key={sessionId} sessionId={sessionId} /> : <SetupView />;
};

export default GcrCompliancePage;
