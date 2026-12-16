import { Router } from "express";
import {
	createReport,
	createSession,
	evaluateSession,
	getReport,
	getSession,
	listGcrDomains,
	testPull,
} from "../controllers/gcrController";

/** Routes for the GCR compliance page (frontend: src/pages/gcr-compliance). */
const router = Router();

router.get("/domains", listGcrDomains);
router.post("/sessions", createSession);
router.get("/sessions/:sessionId", getSession);
router.post("/sessions/:sessionId/evaluate", evaluateSession);
router.post("/sessions/:sessionId/report", createReport);
// testing sessions only: the workbench sends the seller app's pull request (S3)
router.post("/sessions/:sessionId/test-pull", testPull);
// public: the verify link of a compliance report
router.get("/reports/:reportId", getReport);
// called by the seller app, not by the page; one URL for every seller app

export default router;
