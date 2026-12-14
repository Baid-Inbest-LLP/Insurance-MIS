import { Router } from "express";
import * as transactions from "../controllers/transaction.controller.js";
import * as drafts from "../controllers/transactionDraft.controller.js";
import { authenticate } from "../middleware/auth.js";
import { uploadPdfInMemory } from "../middleware/upload.js";
import { validate } from "../middleware/validate.js";
import {
	extractPolicyBodySchema,
	listTransactionsQuerySchema,
	commissionEntryQuerySchema,
	commissionWorkflowBodySchema,
	commissionCorrectionBodySchema,
	policyActivityQuerySchema,
	transactionBodySchema,
	transactionParamsSchema,
} from "../validators/transaction.validator.js";
import { draftBodySchema, draftParamsSchema } from "../validators/draft.validator.js";

const router = Router();

router.use(authenticate);

router.get(
"/",
	validate(listTransactionsQuerySchema, "query"),
	transactions.listTransactions,
);
router.get(
	"/export",
	validate(listTransactionsQuerySchema, "query"),
	transactions.exportTransactions,
);
router.post(
	"/extract-policy",
	uploadPdfInMemory("policy"),
	validate(extractPolicyBodySchema),
	transactions.extractPolicy,
);

router.get(
	"/commission-entries/export",
	validate(commissionEntryQuerySchema, "query"),
	transactions.exportCommissionEntries,
);
router.get(
	"/commission-entries",
	validate(commissionEntryQuerySchema, "query"),
	transactions.listCommissionEntries,
);
router.put(
	"/:id/correct-policy-commission",
	validate(transactionParamsSchema, "params"),
	validate(commissionCorrectionBodySchema),
	transactions.correctPolicyAndCommission,
);
router.put(
	"/:id/commission-workflow",
	validate(transactionParamsSchema, "params"),
	validate(commissionWorkflowBodySchema),
	transactions.updateCommissionWorkflow,
);

// Drafts come before "/:id" so "drafts" is not read as a transaction id.
router.get("/drafts", drafts.listDrafts);
router.post("/drafts", validate(draftBodySchema), drafts.createDraft);
router.put(
	"/drafts/:id",
	validate(draftParamsSchema, "params"),
	validate(draftBodySchema),
	drafts.updateDraft,
);
router.delete(
	"/drafts/:id",
	validate(draftParamsSchema, "params"),
	drafts.deleteDraft,
);

router.get(
	"/:id/activity",
	validate(transactionParamsSchema, "params"),
	validate(policyActivityQuerySchema, "query"),
	transactions.listPolicyActivities,
);
router.get(
	"/:id",
	validate(transactionParamsSchema, "params"),
	transactions.getTransaction,
);
router.post(
	"/",
	validate(transactionBodySchema),
	transactions.createTransaction,
);
router.put(
	"/:id",
	validate(transactionParamsSchema, "params"),
	validate(transactionBodySchema),
	transactions.updateTransaction,
);
router.delete(
	"/:id",
	validate(transactionParamsSchema, "params"),
	transactions.deleteTransaction,
);

export default router;
