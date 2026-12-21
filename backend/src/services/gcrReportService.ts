import { randomBytes } from "crypto";
import { RedisService } from "@ondc/ondc-automation-cache-lib";
import logger from "@ondc/automation-logger";
import axios from "../utils/axios";
import { GcrSessionData } from "../interfaces/newSessionData";
import { upsertSessionInDb } from "./dbService";
import {
	GcrRequestError,
	GcrSession,
	getGcrDomains,
	gcrStateKey,
	gcrSubscriberId,
	hasReportOwner,
	loadGcrSession,
	saveGcrState,
} from "./gcrService";

/**
 * Evaluation and reports of a GCR compliance session.
 *
 * The report service reads what was recorded for the session's cases and
 * decides pass or fail per case. A report is the stored, immutable result of an
 * evaluation in which every mandatory case passed.
 */

export type GcrCaseStatus = "PASS" | "FAIL" | "NOT_RUN";

export interface GcrCaseResult {
	flowId: string;
	caseId: string;
	title: string;
	mandatory: boolean;
	status: GcrCaseStatus;
	transactionId?: string;
	failed: string[];
}

export interface GcrEvaluation {
	verdict: "COMPLIANT" | "NOT_COMPLIANT";
	evaluatedAt: string;
	npSubscriberId?: string;
	cases: GcrCaseResult[];
}

interface ReportMeta {
	reportId: string;
	subscriberUrl: string;
	domain: string;
	version: string;
	sessionId: string;
	orgId?: string;
	userId?: string;
	buildVersion?: string;
	verifyUrl?: string;
}

const dbHeaders = () => ({
	"Content-Type": "application/json",
	"x-api-key": process.env.DB_SERVICE_API_KEY as string,
});

export const verifyPathOf = (reportId: string) => `/gcr-compliance/report/${reportId}`;

/** e.g. GCR-RET10-20261209-4f9a1c */
export const newReportId = (domain: string, now = new Date()) => {
	const day = now.toISOString().slice(0, 10).replace(/-/g, "");
	const name = domain.replace(/^ONDC:/, "").replace(/[^A-Za-z0-9]/g, "");
	return `GCR-${name}-${day}-${randomBytes(3).toString("hex")}`;
};

const runEvaluation = async (
	sessionId: string,
	session: GcrSession,
	report?: ReportMeta,
): Promise<GcrEvaluation & { html?: string }> => {
	const { role, testBuyerId, pull, cases } = session.gcr;
	const response = await axios.post(`${process.env.REPORTING_SERVICE}/gcr/evaluate`, {
		sessionId,
		role,
		gcrSubscriberId: gcrSubscriberId(),
		testBuyerId,
		pull: pull ?? null,
		cases: cases.map(({ flowId, caseId, title, mandatory }) => ({
			flowId,
			caseId,
			title,
			mandatory,
		})),
		...(report ? { report } : {}),
	});
	return response.data;
};

/** Without the per-check detail and the HTML, which the page does not need. */
const toStored = (result: GcrEvaluation): GcrEvaluation => ({
	verdict: result.verdict,
	evaluatedAt: result.evaluatedAt,
	npSubscriberId: result.npSubscriberId,
	cases: result.cases.map(
		({ flowId, caseId, title, mandatory, status, transactionId, failed }) => ({
			flowId,
			caseId,
			title,
			mandatory,
			status,
			transactionId,
			failed,
		}),
	),
});

/** Merges into the state as it is now: a pull request may arrive while we evaluate. */
const patchGcrState = async (sessionId: string, patch: (gcr: GcrSessionData) => GcrSessionData) => {
	const raw = await RedisService.getKey(gcrStateKey(sessionId));
	if (raw) await saveGcrState(sessionId, patch(JSON.parse(raw)));
};

export const evaluateGcr = async (sessionId: string): Promise<GcrEvaluation> => {
	const session = await loadGcrSession(sessionId);
	const evaluation = toStored(await runEvaluation(sessionId, session));
	await patchGcrState(sessionId, (gcr) => ({ ...gcr, evaluation }));
	return evaluation;
};

export const createGcrReport = async (sessionId: string, loggerMeta: any) => {
	const session = await loadGcrSession(sessionId);
	if (!hasReportOwner(session)) {
		throw new GcrRequestError(
			403,
			"Log in and rerun the cases to generate a compliance report",
			"LOGIN_REQUIRED",
		);
	}

	const reportId = newReportId(session.domain);
	const verifyPath = verifyPathOf(reportId);
	const frontendUrl = (process.env.FRONTEND_URL ?? "").replace(/\/+$/, "");
	const { build } = await getGcrDomains().catch(() => ({ build: { version: undefined } }));
	const meta: ReportMeta = {
		reportId,
		subscriberUrl: session.subscriberUrl,
		domain: session.domain,
		version: session.version,
		sessionId,
		orgId: session.orgId,
		userId: session.userId,
		buildVersion: build.version,
		...(frontendUrl ? { verifyUrl: `${frontendUrl}${verifyPath}` } : {}),
	};

	const { html, ...result } = await runEvaluation(sessionId, session, meta);
	const evaluation = toStored(result);
	if (evaluation.verdict !== "COMPLIANT" || !html) {
		await patchGcrState(sessionId, (gcr) => ({ ...gcr, evaluation }));
		throw new GcrRequestError(
			409,
			"Every mandatory case must pass before a report can be generated",
			"NOT_COMPLIANT",
		);
	}

	const { sessionId: _sessionId, reportId: _reportId, verifyUrl: _verifyUrl, ...facts } = meta;
	await axios.post(
		`${process.env.DB_SERVICE}/report/gcr`,
		{
			reportId,
			sessionId,
			html,
			summary: {
				...facts,
				sessionId,
				role: session.gcr.role,
				subscriberId: evaluation.npSubscriberId,
				verdict: evaluation.verdict,
				evaluatedAt: evaluation.evaluatedAt,
				cases: evaluation.cases,
			},
		},
		{ headers: dbHeaders() },
	);

	const createdAt = new Date().toISOString();
	await patchGcrState(sessionId, (gcr) => ({
		...gcr,
		evaluation,
		reports: [...(gcr.reports ?? []), { reportId, verifyPath, createdAt }],
	}));
	// automation-db requires npType on every upsert, an update included
	upsertSessionInDb(sessionId, {
		npType: session.npType,
		compliance: { verdict: evaluation.verdict, reportId, evaluatedAt: evaluation.evaluatedAt },
	}).catch((e) => logger.error("DB compliance update failed", loggerMeta, e));

	logger.info("GCR compliance report created", loggerMeta, { sessionId, reportId });
	return { reportId, verifyPath };
};

/** Public: anyone with the report ID can verify it. */
export const getGcrReport = async (reportId: string) => {
	if (!/^GCR-[A-Za-z0-9-]{1,80}$/.test(reportId)) {
		throw new GcrRequestError(404, "Report not found");
	}
	const response = await axios.get(
		`${process.env.DB_SERVICE}/report/gcr/${encodeURIComponent(reportId)}`,
		{ headers: dbHeaders(), validateStatus: (status) => status === 200 || status === 404 },
	);
	if (response.status === 404) {
		throw new GcrRequestError(404, "Report not found");
	}
	const { summary, createdAt, html } = response.data;
	return { reportId, verdict: summary?.verdict, createdAt, summary, html };
};
