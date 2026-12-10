import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import * as transactionService from "../services/transaction.service.js";
import * as policyExtractionService from "../services/policyExtraction.service.js";
import { buildBrandedWorkbook, sendWorkbook } from "../utils/excel.js";

// Lists transactions the user can see, newest policy date first.
export const listTransactions = asyncHandler(async (req, res) => {
  const { items, pagination } = await transactionService.listTransactions({
    actor: req.user,
    filters: req.validated.query,
  });

  ApiResponse.paginated(res, items, pagination);
});

// Returns one transaction with master item names filled in.
export const getTransaction = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const transaction = await transactionService.getTransaction({
    id,
    actor: req.user,
  });

  ApiResponse.success(res, transaction);
});

export const listPolicyActivities = asyncHandler(async (req, res) => {
  const { items, pagination } = await transactionService.listPolicyActivities({
    id: req.validated.params.id,
    actor: req.user,
    filters: req.validated.query,
  });
  ApiResponse.paginated(res, items, pagination);
});

// Reads a policy PDF into transaction fields; nothing is saved.
export const extractPolicy = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest("Policy PDF is required");

  const result = await policyExtractionService.extractPolicyFields({
    actor: req.user,
    department: req.body.department,
    kind: req.body.kind,
    file: req.file,
  });

  ApiResponse.success(res, result, "Policy read");
});

// Adds a GI or LI transaction, depending on `kind`.
export const createTransaction = asyncHandler(async (req, res) => {
  await transactionService.createTransaction({
    actor: req.user,
    data: req.body,
  });

  ApiResponse.created(res, null, "Policy created");
});

// Replaces the editable fields of a transaction.
export const updateTransaction = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  await transactionService.updateTransaction({
    id,
    actor: req.user,
    data: req.body,
  });

  ApiResponse.success(res, null, "Policy updated");
});

export const correctPolicyAndCommission = asyncHandler(async (req, res) => {
  await transactionService.correctPolicyAndCommission({
    id: req.validated.params.id,
    actor: req.user,
    data: req.body,
  });
  ApiResponse.success(res, null, "Policy and commission corrected");
});

// Soft-deletes a transaction.
export const deleteTransaction = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  await transactionService.deleteTransaction({ id, actor: req.user });

  ApiResponse.success(res, null, "Policy deleted");
});

export const listCommissionEntries = asyncHandler(async (req, res) => {
  const { items, pagination } = await transactionService.listCommissionEntries({
    actor: req.user,
    filters: req.validated.query,
  });
  ApiResponse.paginated(res, items, pagination);
});

export const exportCommissionEntries = asyncHandler(async (req, res) => {
  const tab = req.validated.query.tab;
  const rows = await transactionService.exportCommissionEntries({
    actor: req.user,
    filters: req.validated.query,
  });
  const title = tab === "completed-entry" ? "Commission Entered Policies" : "Pending Commission Policies";
  const workbook = buildBrandedWorkbook({
    sheetName: tab === "completed-entry" ? "Commission Entered" : "Pending",
    title,
    meta: [
      `Policy Date: ${req.validated.query.from?.toISOString().slice(0, 10) ?? "All"} to ${req.validated.query.to?.toISOString().slice(0, 10) ?? "Today"}`,
    ],
    columns: [
      { header: "Policy No.", key: "policyNo", width: 24 },
      { header: "Client", key: "clientName", width: 28 },
      { header: "Added By", key: "addedBy", width: 22 },
      { header: "Insurer", key: "insurer", width: 30 },
      { header: "Policy Date", key: "policyDate", width: 16, type: "date" },
      { header: "Premium", key: "premium", width: 18, type: "currency" },
      { header: "Approval", key: "approval", width: 20 },
      { header: "Commission Status", key: "commissionStatus", width: 20 },
      { header: "Commission", key: "commission", width: 18, type: "currency" },
    ],
    rows: rows.map((row) => ({
      ...row,
      insurer: row.insurer?.name ?? "-",
      approval: String(row.commissionWorkflow?.approvalStatus ?? "pending_approval").replaceAll("_", " "),
      commissionStatus: row.commissionWorkflow?.entryStatus === "entered"
        ? String(row.commissionWorkflow.paymentStatus ?? "pending_payment").replaceAll("_", " ")
        : "Not entered",
      commission: row.commission?.totalCommission ?? row.commission?.amount ?? 0,
    })),
  });
  await sendWorkbook(res, workbook, tab === "completed-entry" ? "commission-entered.xlsx" : "pending-commission.xlsx");
});

export const updateCommissionWorkflow = asyncHandler(async (req, res) => {
  await transactionService.updateCommissionWorkflow({
    id: req.validated.params.id,
    actor: req.user,
    data: req.body,
  });
  ApiResponse.success(res, null, "Commission workflow updated");
});
