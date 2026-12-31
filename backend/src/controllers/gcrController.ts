import { Request, Response } from "express";
import logger from "@ondc/automation-logger";
import { GcrReportNotFoundError, getGcrReport } from "../services/gcrService";
import { getLoggerMeta } from "../utils/logger-meta-utilts";

export const getReport = async (req: Request, res: Response) => {
	try {
		res.send(await getGcrReport(req.params.reportId));
	} catch (error) {
		if (error instanceof GcrReportNotFoundError) {
			res.status(404).send({ message: error.message });
			return;
		}
		logger.error("Error fetching the GCR compliance report", getLoggerMeta(req), error);
		res.status(500).send({ message: "Error fetching the GCR compliance report" });
	}
};
