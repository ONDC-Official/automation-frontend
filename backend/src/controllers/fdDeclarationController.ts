// FLOWGEN (new file): the new-session form's two FD helpers, both thin proxies to config-service.
//   getFdDeclarationSamples → the "load a sample" dropdown. previewFdDeclaration → the
//   "Check declaration" button: the same generator as session creation, but nothing is stored.
import { Request, Response } from "express";
import axios from "axios";
import logger from "@ondc/automation-logger";

const configService = () => process.env.CONFIG_SERVICE as string;

/** GET /sessions/fd/declaration-samples → the config service's sample declarations, by name. */
export const getFdDeclarationSamples = async (_req: Request, res: Response) => {
	try {
		const r = await axios.get(`${configService()}/ui/fd/declarations/samples`);
		res.send(r.data);
	} catch (e: any) {
		logger.error("Error fetching FD sample declarations", {}, e);
		res.status(e?.response?.status ?? 502).send(e?.response?.data ?? { message: "Config service unavailable" });
	}
};

/**
 * POST /sessions/fd/preview {domain, version, npType, declaration} → what a session would get:
 * the declaration's findings and checks, and the generated flows (runnable or not). Nothing is stored.
 */
export const previewFdDeclaration = async (req: Request, res: Response) => {
	try {
		const { domain, version, npType, declaration } = req.body ?? {};
		const r = await axios.post(`${configService()}/ui/fd/flows`, { domain, version, npType, declaration });
		const d = r.data?.data ?? {};
		res.send({
			data: {
				role: d.role,
				findings: d.findings ?? [],
				checks: d.checks ?? [],
				notes: d.notes ?? [],
				skipped: d.skipped ?? [],
				schemeIds: d.schemeIds,
				plan: d.plan ?? [],
			},
		});
	} catch (e: any) {
		const status = e?.response?.status;
		if (status && status >= 400 && status < 500) {
			res.status(status).send(e.response.data);
			return;
		}
		logger.error("Error previewing FD declaration", {}, e);
		res.status(502).send({ message: "Config service unavailable" });
	}
};
