import { Request, Response } from "express";
import logger from "@ondc/automation-logger";
import {
	createGcrSession,
	GcrRequestError,
	getGcrDomains,
	getGcrSession,
} from "../services/gcrService";
import {
	createGcrReport,
	evaluateGcr,
	getGcrReport,
} from "../services/gcrReportService";
import { sendTestPull } from "../services/gcrPullService";
import {
	OrganisationNotAllowedError,
	resolveSessionOwner,
} from "../services/sessionOwnerService";
import { getLoggerMeta } from "../utils/logger-meta-utilts";

const sendError = (req: Request, res: Response, error: any, fallback: string) => {
	if (error instanceof GcrRequestError) {
		res.status(error.status).send({
			...(error.code ? { code: error.code } : {}),
			message: error.message,
		});
		return;
	}
	if (error instanceof OrganisationNotAllowedError) {
		res.status(403).send({ message: error.message });
		return;
	}
	logger.error(fallback, getLoggerMeta(req), error);
	res.status(500).send({ message: fallback });
};

export const listGcrDomains = async (req: Request, res: Response) => {
	try {
		res.send(await getGcrDomains());
	} catch (error) {
		sendError(req, res, error, "Error fetching GCR domains");
	}
};

export const createSession = async (req: Request, res: Response) => {
	try {
		const owner = await resolveSessionOwner(
			req.headers.authorization,
			req.body?.userId,
			req.body?.orgId,
			getLoggerMeta(req)
		);
		const created = await createGcrSession(
			req.body ?? {},
			owner,
			getLoggerMeta(req)
		);
		res.status(201).send(created);
	} catch (error) {
		sendError(req, res, error, "Error creating GCR session");
	}
};

export const getSession = async (req: Request, res: Response) => {
	try {
		res.send(await getGcrSession(req.params.sessionId));
	} catch (error) {
		sendError(req, res, error, "Error fetching GCR session");
	}
};

export const evaluateSession = async (req: Request, res: Response) => {
	try {
		res.send(await evaluateGcr(req.params.sessionId));
	} catch (error) {
		sendError(req, res, error, "Error evaluating the GCR session");
	}
};

export const createReport = async (req: Request, res: Response) => {
	try {
		res.status(201).send(
			await createGcrReport(req.params.sessionId, getLoggerMeta(req))
		);
	} catch (error) {
		sendError(req, res, error, "Error generating the GCR compliance report");
	}
};

export const getReport = async (req: Request, res: Response) => {
	try {
		res.send(await getGcrReport(req.params.reportId));
	} catch (error) {
		sendError(req, res, error, "Error fetching the GCR compliance report");
	}
};

export const testPull = async (req: Request, res: Response) => {
	try {
		res.send(await sendTestPull(req.params.sessionId, getLoggerMeta(req)));
	} catch (error) {
		sendError(req, res, error, "Error sending the test pull request");
	}
};
