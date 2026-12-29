import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import * as transactionService from "../services/transaction.service.js";
import * as policyExtractionService from "../services/policyExtraction.service.js";
import { buildBrandedWorkbook, sendWorkbook } from "../utils/excel.js";
import {
  reportBranding,
  reportMeta,
  resolveReportCompanyInfo,
} from "../utils/reportBranding.js";

// Lists transactions the user can see, newest policy date first.
export const listTransactions = asyncHandler(async (req, res) => {
  const { items, pagination } = await transactionService.listTransactions({
    actor: req.user,
    filters: req.validated.query,
  });

  ApiResponse.paginated(res, items, pagination);
});

export const exportTransactions = asyncHandler(async (req, res) => {
  const rows = await transactionService.exportTransactions({
    actor: req.user,
    filters: req.validated.query,
  });
  const companyInfo = await resolveReportCompanyInfo(
    rows.map((row) => row.branch?._id),
  );
  const workbook = buildBrandedWorkbook({
    sheetName: "Policies",
    title: "Policy Register",
    branding: {
      ...reportBranding,
      companyInfo: companyInfo || reportBranding.companyInfo,
    },
    meta: reportMeta(req.validated.query),
    columns: [
      { header: "Policy Start Date", key: "policyStartDate", width: 18 },
      { header: "Policy End Date", key: "policyEndDate", width: 18 },
      { header: "Source", key: "source", width: 16 },
      { header: "Client Name", key: "clientName", width: 28 },
      { header: "Policy No.", key: "policyNo", width: 24 },
      { header: "Insurer", key: "insurer", width: 24 },
      { header: "LOB", key: "lob", width: 20 },
      { header: "Business Type", key: "businessType", width: 20 },
      { header: "Type of Insurance", key: "policyType", width: 22 },
      { header: "Group Name", key: "groupName", width: 22 },
      { header: "BQP", key: "bqp", width: 22 },
      { header: "Reference", key: "reference", width: 24 },
      { header: "Agent", key: "agentName", width: 24 },
      { header: "Sales", key: "salesPerson", width: 24 },
      { header: "Office Code", key: "officeCode", width: 16 },
      { header: "Branch", key: "branch", width: 16 },
      { header: "Net Premium", key: "netPremium", width: 16 },
      { header: "Add On", key: "addOn", width: 14 },
      { header: "GST (%)", key: "gst", width: 14 },
      { header: "Gross Premium", key: "premium", width: 16 },
      { header: "Product Type", key: "productType", width: 22 },
      { header: "Commission", key: "commission", width: 16 },
      { header: "Added By", key: "addedBy", width: 22 },
    ],
    rows: rows.map((row) => ({
      ...row,
      addOn: row.addOn ?? 0,
      policyDate: row.policyDate?.toISOString?.().slice(0, 10) ?? row.policyDate,
      policyStartDate: (row.kind === "li" ? row.commencementDate : row.policyPeriodFrom)?.toISOString?.().slice(0, 10) ?? "",
      policyEndDate: row.policyEndDate?.toISOString?.().slice(0, 10) ?? "",
      kind: row.kind?.toUpperCase(),
      insurer: row.insurer?.name ?? "",
      policyType: row.policyType?.name ?? "",
      groupName: row.groupName?.name ?? "",
      businessType: row.businessType?.name ?? "",
      lob: row.lob?.name ?? "",
      bqp: row.bqp?.name ?? "",
      branch: row.branch?.code ?? "",
      agentName: row.agent?.type === "agent" ? row.agent.name : "N/A",
      salesPerson: row.agent?.type === "sales" ? row.agent.name : "N/A",
      commission: row.commission?.totalCommission ?? row.commission?.amount ?? "",
    })),
  });
  sendWorkbook(res, workbook, "policy-register.xlsx");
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
  const requestedTab = req.validated.query.tab;
  const tab = requestedTab === "completed-entry" ? "received" : requestedTab;
  const rows = await transactionService.exportCommissionEntries({
    actor: req.user,
    filters: req.validated.query,
  });
  const companyInfo = await resolveReportCompanyInfo(
    rows.map((row) => row.branch?._id),
  );
  const title = tab === "received" ? "Commission Received Policies" : tab === "reminder" ? "Commission Reminders" : "Pending Commission Policies";
  const workbook = buildBrandedWorkbook({
    sheetName: tab === "received" ? "Commission Received" : tab === "reminder" ? "Reminders" : "Pending",
    title,
    branding: {
      ...reportBranding,
      companyInfo: companyInfo || reportBranding.companyInfo,
    },
    meta: reportMeta(req.validated.query),
    columns: [
      { header: "Policy Start Date", key: "policyStartDate", width: 18, type: "date" },
      { header: "Policy End Date", key: "policyEndDate", width: 18, type: "date" },
      { header: "Source", key: "source", width: 16 },
      { header: "Client Name", key: "clientName", width: 28 },
      { header: "Policy No.", key: "policyNo", width: 24 },
      { header: "Insurer", key: "insurer", width: 30 },
      { header: "LOB", key: "lob", width: 20 },
      { header: "Type of Business", key: "businessType", width: 22 },
      { header: "Type of Insurance", key: "policyType", width: 22 },
      { header: "Group Name", key: "groupName", width: 22 },
      { header: "BQP", key: "bqp", width: 22 },
      { header: "Reference", key: "reference", width: 24 },
      { header: "Agent", key: "agentName", width: 24 },
      { header: "Sales", key: "salesPerson", width: 24 },
      { header: "Office Code", key: "officeCode", width: 16 },
      { header: "Branch", key: "branch", width: 16 },
      { header: "Net Premium", key: "netPremium", width: 16, type: "currency" },
      { header: "Add On", key: "addOn", width: 16, type: "currency" },
      { header: "GST (%)", key: "gst", width: 14, type: "currency" },
      { header: "Gross Premium", key: "premium", width: 18, type: "currency" },
      { header: "Commission Status", key: "commissionStatus", width: 20 },
      { header: "Received Amount", key: "receivedAmount", width: 18, type: "currency" },
      { header: "Outstanding Amount", key: "outstandingAmount", width: 20, type: "currency" },
      { header: "Reminder Date", key: "reminderDate", width: 16, type: "date" },
      { header: "Reminder Note", key: "reminderNote", width: 30 },
      { header: "Commission", key: "commission", width: 18, type: "currency" },
      { header: "Added By", key: "addedBy", width: 22 },
    ],
    rows: rows.map((row) => ({
      ...row,
      addOn: row.addOn ?? 0,
      policyStartDate: row.kind === "li" ? row.commencementDate : row.policyPeriodFrom,
      policyEndDate: row.policyEndDate,
      branch: row.branch?.code ?? "",
      insurer: row.insurer?.name ?? "-",
      lob: row.lob?.name ?? "-",
      businessType: row.businessType?.name ?? "-",
      policyType: row.policyType?.name ?? "-",
      groupName: row.groupName?.name ?? "-",
      bqp: row.bqp?.name ?? "-",
      agentName: row.agent?.type === "agent" ? row.agent.name : "N/A",
      salesPerson: row.agent?.type === "sales" ? row.agent.name : "N/A",
      commissionStatus: row.commissionWorkflow?.entryStatus === "entered"
        ? String(row.commissionWorkflow.paymentStatus ?? "pending_payment").replaceAll("_", " ")
        : "Not entered",
      receivedAmount: row.commissionWorkflow?.receivedAmount ?? 0,
      outstandingAmount: row.commissionWorkflow?.outstandingAmount ?? 0,
      reminderDate: row.commissionWorkflow?.reminderDate ?? null,
      reminderNote: row.commissionWorkflow?.reminderNote ?? "-",
      commission: row.commission?.totalCommission ?? row.commission?.amount ?? 0,
    })),
  });
  await sendWorkbook(res, workbook, tab === "received" ? "commission-received.xlsx" : tab === "reminder" ? "commission-reminders.xlsx" : "pending-commission.xlsx");
});

export const updateCommissionWorkflow = asyncHandler(async (req, res) => {
  await transactionService.updateCommissionWorkflow({
    id: req.validated.params.id,
    actor: req.user,
    data: req.body,
  });
  ApiResponse.success(res, null, "Commission workflow updated");
});
