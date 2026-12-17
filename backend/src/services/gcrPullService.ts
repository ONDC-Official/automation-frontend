import logger from "@ondc/automation-logger";
import axios from "../utils/axios";
import {
	GcrRequestError,
	gcrSubscriberId,
	loadGcrSession,
	registerPullSession,
} from "./gcrService";

/**
 * On-demand pull (test case S3). Seller apps call the pull URL on the API
 * service, which hands the request to the mock service: that is where it is
 * verified and where the case starts. Testing sessions have no seller app to
 * call it, so the page asks for the request here and the mock sends its own.
 */
export const sendTestPull = async (sessionId: string, loggerMeta: any) => {
	const session = await loadGcrSession(sessionId);
	if (!session.gcr.testingPartner) {
		throw new GcrRequestError(
			403,
			"Only a testing session can send its own pull request",
		);
	}
	const signer = gcrSubscriberId();
	// every testing session signs as the workbench: this one takes the request
	await registerPullSession(signer, session.domain, session.version, sessionId);
	const mockUrl = `${process.env.MOCK_SERVICE}/${session.domain}/${session.version}/gcr/test-pull`;
	try {
		const response = await axios.post(mockUrl, {
			session_id: sessionId,
			subscriber_id: signer,
		});
		return response.data;
	} catch (e: any) {
		const status = e?.response?.status;
		const data = e?.response?.data;
		if (status && data?.message) {
			throw new GcrRequestError(status, data.message, data.code);
		}
		logger.error("GCR test pull: the mock service did not answer", loggerMeta, e);
		throw e;
	}
};
