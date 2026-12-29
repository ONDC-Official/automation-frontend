import { Router } from "express";
import { getReport } from "../controllers/gcrController";

const router = Router();

// public: the verify link of a compliance report made on the former GCR page
router.get("/reports/:reportId", getReport);

export default router;
