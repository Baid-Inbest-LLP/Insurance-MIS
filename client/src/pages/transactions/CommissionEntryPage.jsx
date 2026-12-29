import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { notifications } from "@mantine/notifications";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMe } from "../../hooks/useAuth";
import {
  useCommissionEntries,
  usePrefetchTransaction,
  useTransaction,
  useUpdateCommissionWorkflow,
} from "../../hooks/useTransactions";
import {
  COMMISSION_PAYMENT_STATUSES,
  TRANSACTION_KINDS,
} from "../../constants/transactions";
import { ROUTES } from "../../constants";
import { isHod, isStaffRole } from "../../constants/roles";
import { formatCurrency, formatDate } from "../../utils/format";
import { getApiErrorMessage } from "../../lib/queryClient";
import { transactionsApi } from "../../api/transaction.api";
import ControlCenterToolbar from "../control-center/ControlCenterToolbar";
import DataTable from "../../components/common/DataTable";
import FormModal from "../../components/common/form/FormModal";
import FormField from "../../components/common/form/FormField";
import { DateInput } from "@mantine/dates";
import { dateInputProps } from "../../components/common/form/DateField";
import Modal from "../../components/common/Modal";
import Skeleton from "../../components/common/Skeleton";
import RowActions from "../../components/common/RowActions";
import ReportFilters from "../reports/ReportFilters";
import useReportScope from "../reports/useReportScope";
import TransactionForm from "./TransactionForm";
import PolicyAuditDrawer from "./PolicyAuditDrawer";
import { downloadBlobResponse } from "../../utils/download";

const TABS = [
  ["pending-entry", "Pending"],
  ["received", "Commission Received"],
  ["reminder", "Reminder"],
];

const amount = (value) => (value === "" ? 0 : Number(value));
const isoDate = (value) => (value ? String(value).slice(0, 10) : "");
const moneyValue = (value) => Number(Number(value || 0).toFixed(2));

function WorkflowModal({ transaction, onClose }) {
  const { data: user } = useMe();
  const mutation = useUpdateCommissionWorkflow();
  const workflow = transaction.commissionWorkflow;
  // Approval is no longer a user-facing step. Processing a commission
  // automatically sends the compatible backend value as approved.
  const approvalStatus = "approved";
  const [paymentStatus, setPaymentStatus] = useState(
    workflow.paymentStatus ?? "pending_payment",
  );
  const latestPayment = workflow.payments?.[workflow.payments.length - 1];
  const initialPaymentAmount = Number(
    latestPayment?.amount ?? workflow.receivedAmount ?? 0,
  );
  const [editingCommission, setEditingCommission] = useState(false);
  const [values, setValues] = useState(() => ({
    insurerApprovalReference: workflow.insurerApprovalReference ?? "",
    paymentReference: workflow.paymentReference ?? "",
    receivedDate: isoDate(workflow.receivedDate),
    paymentAmount: initialPaymentAmount > 0 ? String(initialPaymentAmount) : "",
    reminderDate: isoDate(workflow.reminderDate),
    reminderNote: workflow.reminderNote ?? "",
    remarks: workflow.remarks ?? "",
    odCommission: transaction.commission?.odCommission ?? "",
    tpCommission: transaction.commission?.tpCommission ?? "",
    totalCommission: transaction.commission?.totalCommission ?? "",
    odCommissionPercent: transaction.commission?.odCommissionPercent ?? "",
    tpCommissionPercent: transaction.commission?.tpCommissionPercent ?? "",
    totalCommissionPercent:
      transaction.commission?.totalCommissionPercent ?? "",
    amount: transaction.commission?.amount ?? "",
    percent: transaction.commission?.percent ?? "",
  }));
  const entered = workflow.entryStatus === "entered";
  const canCorrect = !isStaffRole(user?.role) || isHod(user?.role);
  const paymentLocked = workflow.paymentStatus === "received" && !canCorrect;
  const isGi = transaction.kind === TRANSACTION_KINDS.GI;
  const set = (name, value) =>
    setValues((old) => {
      const next = { ...old, [name]: value };
      if (isGi && (name === "odCommission" || name === "tpCommission")) {
        next.totalCommission = String(
          moneyValue(amount(next.odCommission) + amount(next.tpCommission)),
        );
      }
      return next;
    });
  const commissionFields = isGi
    ? [
        "odCommission",
        "tpCommission",
        "odCommissionPercent",
        "tpCommissionPercent",
      ]
    : ["amount", "percent"];
  const commissionStarted = commissionFields.some(
    (field) => values[field] !== "",
  );

  useEffect(() => {
    if (!isGi) return;
    const calculatedTotal = String(
      moneyValue(amount(values.odCommission) + amount(values.tpCommission)),
    );
    const calculatedPercent = String(
      moneyValue(
        amount(values.odCommissionPercent) + amount(values.tpCommissionPercent),
      ),
    );
    setValues((current) =>
      current.totalCommission === calculatedTotal &&
      current.totalCommissionPercent === calculatedPercent
        ? current
        : {
            ...current,
            totalCommission: calculatedTotal,
            totalCommissionPercent: calculatedPercent,
          },
    );
  }, [
    isGi,
    values.odCommission,
    values.tpCommission,
    values.odCommissionPercent,
    values.tpCommissionPercent,
  ]);

  const submit = async (event) => {
    event.preventDefault();
    const data = {
      expectedVersion: workflow.version ?? 0,
      approvalStatus: "approved",
      remarks: values.remarks,
      reminderDate: values.reminderDate || null,
      reminderNote: values.reminderNote,
    };
    if (approvalStatus === "approved") {
      if ((!entered || editingCommission) && commissionStarted) {
        data.commission = isGi
          ? {
              odCommission: amount(values.odCommission),
              tpCommission: amount(values.tpCommission),
              totalCommission: amount(values.totalCommission),
              odCommissionPercent: amount(values.odCommissionPercent),
              tpCommissionPercent: amount(values.tpCommissionPercent),
              totalCommissionPercent: amount(values.totalCommissionPercent),
              status: paymentStatus === "received" ? "received" : "pending",
            }
          : {
              amount: amount(values.amount),
              percent: amount(values.percent),
              status: paymentStatus === "received" ? "received" : "pending",
            };
      }
      if (entered || data.commission) {
        const paymentAmount = amount(values.paymentAmount);
        const newPayment =
          paymentStatus !== (workflow.paymentStatus ?? "pending_payment") ||
          paymentAmount !== initialPaymentAmount;
        if ((newPayment && paymentAmount > 0 || paymentStatus === "received" && newPayment) && !values.paymentReference.trim()) {
          notifications.show({
            message: "Payment reference is required for a payment",
            color: "red",
          });
          return;
        }
        data.paymentStatus = paymentStatus;
        if (newPayment && paymentAmount > 0) data.paymentAmount = paymentAmount;
        data.paymentReference = values.paymentReference;
        if (newPayment && (paymentAmount > 0 || paymentStatus === "received")) {
          if (!values.receivedDate) {
            notifications.show({
              message: "Payment received date is required for a payment",
              color: "red",
            });
            return;
          }
          data.receivedDate = values.receivedDate;
        }
      }
    }
    try {
      await mutation.mutateAsync({ id: transaction._id, data });
      notifications.show({
        message: "Commission workflow updated",
        color: "green",
      });
      onClose();
    } catch (error) {
      notifications.show({
        message: getApiErrorMessage(
          error,
          "Could not update commission workflow",
        ),
        color: "red",
      });
    }
  };

  const amountFields = isGi
    ? [
        ["odCommission", "OD Commission"],
        ["tpCommission", "TP Commission"],
        ["totalCommission", "Total Commission"],
        ["odCommissionPercent", "OD Commission (%)"],
        ["tpCommissionPercent", "TP Commission (%)"],
        ["totalCommissionPercent", "Total Commission (%)"],
      ]
    : [
        ["amount", "Commission"],
        ["percent", "Commission (%)"],
      ];

  return (
    <FormModal
      open
      size="lg"
      title="Process Commission"
      subtitle={`${transaction.policyNo} - ${transaction.clientName}`}
      onClose={onClose}
      onSubmit={submit}
      submitting={mutation.isPending}
      submitLabel="Save commission"
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        </div>
        {approvalStatus === "approved" &&
          entered &&
          canCorrect &&
          !editingCommission && (
            <button
              type="button"
              className="btn-secondary text-sm"
              onClick={() => setEditingCommission(true)}
            >
              Correct commission amount
            </button>
          )}
        {approvalStatus === "approved" && (!entered || editingCommission) && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {amountFields.map(([name, label]) => (
              <FormField
                key={name}
                label={label}
                hint={
                  name === "totalCommission"
                    ? "Calculated from OD Commission + TP Commission"
                    : undefined
                }
              >
                <input
                  className="input-field"
                  type="number"
                  min="0"
                  step="0.01"
                  readOnly={name === "totalCommission"}
                  value={values[name]}
                  onChange={(event) => set(name, event.target.value)}
                />
              </FormField>
            ))}
          </div>
        )}
        {approvalStatus === "approved" && (entered || commissionStarted) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Commission Status">
              <select
                className="input-field"
                value={paymentStatus}
                disabled={paymentLocked}
                onChange={(event) => {
                  const nextStatus = event.target.value;
                  if (nextStatus !== paymentStatus) {
                    setValues((current) => ({
                      ...current,
                      paymentReference: "",
                      receivedDate: "",
                      paymentAmount:
                        nextStatus === "received" && workflow.outstandingAmount > 0
                          ? String(workflow.outstandingAmount)
                          : "",
                    }));
                  }
                  setPaymentStatus(nextStatus);
                }}
              >
                {COMMISSION_PAYMENT_STATUSES.map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </select>
            </FormField>
            {paymentStatus !== "received" && (
              <FormField label="Payment amount" hint="Enter each partial receipt separately">
                <input
                  className="input-field"
                  type="number"
                  min="0"
                  step="0.01"
                  value={values.paymentAmount}
                  disabled={paymentLocked}
                  onChange={(event) => set("paymentAmount", event.target.value)}
                />
              </FormField>
            )}
            <FormField label="Payment reference">
              <input
                className="input-field"
                value={values.paymentReference}
                disabled={paymentLocked}
                onChange={(event) =>
                  set("paymentReference", event.target.value)
                }
              />
            </FormField>
            {(values.paymentAmount !== "" && amount(values.paymentAmount) > 0 || paymentStatus === "received") && (
              <FormField label="Payment received date" required>
                <DateInput
                  {...dateInputProps}
                  value={values.receivedDate || null}
                  onChange={(value) => set("receivedDate", value ?? "")}
                  disabled={paymentLocked}
                />
              </FormField>
            )}
          </div>
        )}
        {approvalStatus === "approved" &&
          (entered || commissionStarted) &&
          paymentStatus === "pending_payment" && (
            <p className="company-form-section-hint">
              Pending payment means the commission has been approved and
              entered, but the insurer has not yet credited it to the company
              bank account.
            </p>
          )}
        {approvalStatus === "approved" && (entered || commissionStarted) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Reminder date">
              <DateInput
                {...dateInputProps}
                value={values.reminderDate || null}
                onChange={(value) => set("reminderDate", value ?? "")}
              />
            </FormField>
            <FormField label="Reminder note">
              <input
                className="input-field"
                value={values.reminderNote}
                onChange={(event) => set("reminderNote", event.target.value)}
              />
            </FormField>
          </div>
        )}
        <FormField label="Remarks">
          <textarea
            className="input-field min-h-20"
            value={values.remarks}
            onChange={(event) => set("remarks", event.target.value)}
          />
        </FormField>
      </div>
    </FormModal>
  );
}

function EditPolicyModal({ id, onClose }) {
  const { data: transaction, isLoading, error } = useTransaction(id);
  useEffect(() => {
    if (!error) return;
    notifications.show({
      message: getApiErrorMessage(error, "Could not load policy"),
      color: "red",
    });
    onClose();
  }, [error, onClose]);
  if (transaction)
    return <TransactionForm transaction={transaction} onClose={onClose} />;
  return (
    <Modal
      open
      size="xl"
      title="Edit Policy"
      subtitle="Loading policy details..."
      onClose={onClose}
    >
      <div className="p-6 space-y-4">
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="h-9 w-full" />
        ))}
      </div>
    </Modal>
  );
}

export default function CommissionEntryPage() {
  const { data: user } = useMe();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const prefetchTransaction = usePrefetchTransaction();
  const requestedTab = searchParams.get("tab");
  const tab = requestedTab === "completed-entry"
    ? "received"
    : ["pending-entry", "received", "reminder"].includes(requestedTab)
      ? requestedTab
      : "pending-entry";
  const requestedPage = Number(searchParams.get("page"));
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const urlSearch = searchParams.get("search") ?? "";
  const commissionStatus = searchParams.get("commissionStatus") ?? "";
  const approvalStatus = searchParams.get("approvalStatus") ?? "";
  const reminderFrom = searchParams.get("reminderFrom") ?? "";
  const reminderTo = searchParams.get("reminderTo") ?? "";
  const [search, setSearch] = useState(urlSearch);
  const [selected, setSelected] = useState(null);
  const [addingPolicy, setAddingPolicy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [historyId, setHistoryId] = useState(null);
  const updateQueueParams = useCallback(
    (changes, { replace = false } = {}) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          Object.entries(changes).forEach(([key, value]) => {
            if (value === "" || value === null || value === undefined)
              next.delete(key);
            else next.set(key, String(value));
          });
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );
  const scope = useReportScope({ allTypes: true });
  const scopeSignature = JSON.stringify(scope.params);
  const previousScopeSignature = useRef(scopeSignature);
  const hasActiveFilters = Boolean(
    urlSearch ||
      approvalStatus ||
      commissionStatus ||
      reminderFrom ||
      reminderTo ||
      Object.values(scope.filters).some(Boolean) ||
      searchParams.has("from") ||
      searchParams.has("to"),
  );

  // Filters are intentionally kept in the URL so Back/Forward and shared
  // links retain their state. Give users one reliable recovery path when a
  // previously saved combination no longer matches any commission entries.
  // The department is deliberately retained, so this cannot broaden access.
  const clearFilters = useCallback(() => {
    setSearch("");
    updateQueueParams(
      {
        search: "",
        approvalStatus: "",
        commissionStatus: "",
        reminderFrom: "",
        reminderTo: "",
        branch: "",
        lob: "",
        policyType: "",
        insurer: "",
        businessType: "",
        groupName: "",
        bqp: "",
        agent: "",
        source: "",
        productType: "",
        from: "",
        to: "",
        page: "",
      },
      { replace: true },
    );
  }, [updateQueueParams]);

  const [isExporting, setIsExporting] = useState(false);
  const downloadCommissionExcel = async () => {
    try {
      setIsExporting(true);
      const response = await transactionsApi.exportCommissionEntries({
        tab,
        ...(urlSearch && { search: urlSearch }),
        ...(approvalStatus && { approvalStatus }),
        ...(commissionStatus && { commissionStatus }),
        ...(tab === "reminder" && reminderFrom && { reminderFrom }),
        ...(tab === "reminder" && reminderTo && { reminderTo }),
        ...scope.params,
      });
      downloadBlobResponse(response, tab === "received" ? "commission-received.xlsx" : tab === "reminder" ? "commission-reminders.xlsx" : "pending-commission.xlsx");
    } catch (error) {
      notifications.show({
        message: getApiErrorMessage(error, "Could not download the Excel report"),
        color: "red",
      });
    } finally {
      setIsExporting(false);
    }
  };

  useEffect(() => {
    setSearch(urlSearch);
  }, [urlSearch]);

  useEffect(() => {
    const term = search.trim();
    if (term === urlSearch) return undefined;
    const timer = setTimeout(
      () => updateQueueParams({ search: term, page: "" }, { replace: true }),
      300,
    );
    return () => clearTimeout(timer);
  }, [search, updateQueueParams, urlSearch]);

  // Master/date filters share the report scope. If any one changes, return to
  // page one without losing the newly selected filter in the URL.
  useEffect(() => {
    if (previousScopeSignature.current === scopeSignature) return;
    previousScopeSignature.current = scopeSignature;
    if (page > 1) updateQueueParams({ page: "" }, { replace: true });
  }, [page, scopeSignature, updateQueueParams]);

  const { data, isLoading, isError, error, refetch } = useCommissionEntries(
    {
      tab,
      page,
      limit: 20,
      ...(urlSearch && { search: urlSearch }),
      ...(approvalStatus && { approvalStatus }),
      ...(commissionStatus && { commissionStatus }),
      ...(tab === "reminder" && reminderFrom && { reminderFrom }),
      ...(tab === "reminder" && reminderTo && { reminderTo }),
      ...scope.params,
    },
    scope.ready,
  );
  const rows = data?.transactions ?? [];
  useEffect(() => {
    const lastPage = data?.pagination?.pages;
    if (lastPage && page > lastPage)
      updateQueueParams(
        { page: lastPage > 1 ? lastPage : "" },
        { replace: true },
      );
  }, [data?.pagination?.pages, page, updateQueueParams]);
  const columns = useMemo(
    () => [
      {
        key: "policyPeriodFrom",
        header: "Policy Start Date",
        width: "11rem",
        render: (row) => formatDate(row.kind === "li" ? row.commencementDate : row.policyPeriodFrom),
      },
      {
        key: "policyPeriodTo",
        header: "Policy End Date",
        width: "11rem",
        render: (row) => formatDate(row.policyEndDate),
      },
      {
        key: "source",
        header: "Source",
        width: "10rem",
      },
      {
        key: "clientName",
        header: "Client",
        width: "15rem",
        className: "commission-client-cell",
      },
      {
        key: "policyNo",
        header: "Policy No.",
        width: "10rem",
        className: "commission-policy-number-cell",
      },
      {
        key: "insurer",
        header: "Insurer",
        width: "13rem",
        className: "commission-insurer-cell",
        render: (row) => row.insurer?.name ?? "-",
      },
      {
        key: "lob",
        header: "LOB",
        width: "11rem",
        render: (row) => row.lob?.name ?? "-",
      },
      {
        key: "businessType",
        header: "Type of Business",
        width: "13rem",
        render: (row) => row.businessType?.name ?? "-",
      },
      {
        key: "policyType",
        header: "Type of Insurance",
        width: "13rem",
        render: (row) => row.policyType?.name ?? "-",
      },
      {
        key: "groupName",
        header: "Group Name",
        width: "13rem",
        render: (row) => row.groupName?.name ?? "-",
      },
      {
        key: "bqp",
        header: "BQP",
        width: "11rem",
        render: (row) => row.bqp?.name ?? "-",
      },
      {
        key: "reference",
        header: "Reference",
        width: "13rem",
        className: "commission-reference-cell",
        render: (row) => row.reference ?? "-",
      },
      {
        key: "agentName",
        header: "Agent",
        width: "13rem",
        className: "commission-agent-cell",
        render: (row) => row.agent?.type === "agent" ? row.agent.name : "N/A",
      },
      {
        key: "salesPerson",
        header: "Sales",
        width: "13rem",
        className: "commission-agent-cell",
        render: (row) => row.agent?.type === "sales" ? row.agent.name : "N/A",
      },
      {
        key: "officeCode",
        header: "Office Code",
        width: "11rem",
        render: (row) => row.officeCode ?? "-",
      },
      {
        key: "branch",
        header: "Branch",
        width: "11rem",
        render: (row) => row.branch?.code ?? "-",
      },
      {
        key: "netPremium",
        header: "Net Premium",
        width: "10rem",
        align: "right",
        render: (row) => formatCurrency(row.netPremium),
      },
      {
        key: "addOn",
        header: "Add On",
        width: "9rem",
        align: "right",
        render: (row) => formatCurrency(row.addOn ?? 0),
      },
      {
        key: "gst",
        header: "GST (%)",
        width: "9rem",
        align: "right",
        render: (row) => formatCurrency(row.gst),
      },
      {
        key: "premium",
        header: "Gross Premium",
        width: "9rem",
        align: "right",
        render: (row) => formatCurrency(row.premium),
      },
      {
        key: "payment",
        header: "Commission Status",
        width: "11rem",
        className: "commission-payment-cell",
        render: (row) => {
          const status = COMMISSION_PAYMENT_STATUSES.find(
            (item) => item.value === row.commissionWorkflow.paymentStatus,
          );
          if (!status || row.commissionWorkflow.entryStatus !== "entered")
            return "-";
          return (
            <span
              className={`commission-payment-badge commission-payment-badge--${status.value}`}
            >
              {status.label}
            </span>
          );
        },
      },
      {
        key: "receivedAmount",
        header: "Received Amount",
        width: "11rem",
        align: "right",
        render: (row) => formatCurrency(row.commissionWorkflow?.receivedAmount ?? 0),
      },
      {
        key: "outstandingAmount",
        header: "Outstanding Amount",
        width: "12rem",
        align: "right",
        render: (row) => formatCurrency(row.commissionWorkflow?.outstandingAmount ?? 0),
      },
      ...(tab === "reminder" ? [
        {
          key: "reminderDate",
          header: "Reminder Date",
          width: "11rem",
          render: (row) => formatDate(row.commissionWorkflow?.reminderDate),
        },
        {
          key: "reminderNote",
          header: "Reminder Note",
          width: "16rem",
          render: (row) => row.commissionWorkflow?.reminderNote ?? "-",
        },
      ] : []),
      {
        key: "addedBy",
        header: "Added By",
        width: "10rem",
        className: "commission-added-by-cell",
        render: (row) => row.addedBy ?? "-",
      },
      {
        key: "actions",
        header: "Actions",
        width: "15rem",
        align: "center",
        className: "commission-actions-cell",
        render: (row) => {
          const staff = isStaffRole(user?.role);
          const permitted =
            !staff || isHod(user?.role) || row.createdBy === user?._id;
          return (
            <div className="commission-actions flex items-center justify-center gap-1">
              <RowActions
                onView={() =>
                  navigate(
                    `${ROUTES.TRANSACTIONS}/${row._id}?from=commission-entries`,
                  )
                }
                onEdit={() => setEditing(row._id)}
                onHistory={() => setHistoryId(row._id)}
                viewProps={{
                  title: "View policy",
                  ariaLabel: `View ${row.policyNo}`,
                  onPrefetch: () => prefetchTransaction(row._id),
                }}
                editProps={{
                  disabled: !permitted,
                  title: permitted
                    ? "Edit policy"
                    : "Policy details can only be edited by its owner or HOD",
                  ariaLabel: `Edit ${row.policyNo}`,
                  onPrefetch: () => prefetchTransaction(row._id),
                }}
                historyProps={{
                  title: "View policy activity",
                  ariaLabel: `View activity for ${row.policyNo}`,
                  onPrefetch: () => prefetchTransaction(row._id),
                }}
              />
              {tab !== "received" && <button
                type="button"
                className="btn-secondary whitespace-nowrap text-xs py-1.5 px-2"
                onClick={() => setSelected(row)}
              >
                Process
              </button>}
            </div>
          );
        },
      },
    ],
    [navigate, prefetchTransaction, tab, user?._id, user?.role],
  );

  return (
    <div className="space-y-4">
      <ControlCenterToolbar
        title="Commission Entry"
        subtitle={`Commission workflow for ${user?.departments?.length ? "your departments" : "all departments"}`}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search policy no. or client..."
        showAction
        actionLabel="Add Policy"
        onAction={() => setAddingPolicy(true)}
      />
      <ReportFilters scope={scope}>
        {tab === "reminder" && (
          <div className="flex flex-wrap items-center gap-2">
            <DateInput
              {...dateInputProps}
              value={reminderFrom || null}
              maxDate={reminderTo || undefined}
              onChange={(value) => updateQueueParams({ reminderFrom: value ?? "", page: "" })}
              aria-label="Reminder from date"
            />
            <span className="text-sm text-gray-400">to</span>
            <DateInput
              {...dateInputProps}
              value={reminderTo || null}
              minDate={reminderFrom || undefined}
              onChange={(value) => updateQueueParams({ reminderTo: value ?? "", page: "" })}
              aria-label="Reminder to date"
            />
          </div>
        )}
        <select
          className="input-field w-full sm:w-44"
          value={commissionStatus}
          onChange={(event) =>
            updateQueueParams({
              commissionStatus: event.target.value,
              page: "",
            })
          }
          aria-label="Commission Status"
        >
          <option value="">All commission statuses</option>
          {COMMISSION_PAYMENT_STATUSES.map((status) => (
            <option key={status.value} value={status.value}>
              {status.label}
            </option>
          ))}
        </select>
        {hasActiveFilters && (
          <button
            type="button"
            className="btn-secondary whitespace-nowrap"
            onClick={clearFilters}
          >
            Clear filters
          </button>
        )}
      </ReportFilters>
      <div className="card p-3 flex flex-wrap items-center gap-2">
        {TABS.map(([value, label]) => {
          const count =
              value === "pending-entry"
                ? data?.pagination?.tabCounts?.pending
                : value === "received"
                  ? data?.pagination?.tabCounts?.received
                  : data?.pagination?.tabCounts?.reminder;
          return (
            <button
              key={value}
              className={tab === value ? "btn-primary" : "btn-secondary"}
              onClick={() =>
                updateQueueParams({
                  tab: value === "pending-entry" ? "" : value,
                  commissionStatus:
                    value === "pending-entry" ? "" : commissionStatus,
                  page: "",
                })
              }
            >
              {label}
              {typeof count === "number" ? ` (${count})` : ""}
            </button>
          );
        })}
        <button
            type="button"
            className="btn-secondary ml-auto"
            onClick={downloadCommissionExcel}
            disabled={!scope.ready || isExporting}
          >
            {isExporting ? "Preparing Excel..." : "Download Excel"}
        </button>
      </div>
      <DataTable
        className="commission-table-card"
        columns={columns}
        data={rows}
        serialNumber
        loading={isLoading || (!scope.ready && !scope.isError)}
        emptyTitle={
          scope.isError || isError
            ? "Unable to load commission entries"
            : "No commission entries"
        }
        emptyDescription={
          scope.isError
            ? getApiErrorMessage(
                scope.error,
                "Could not load commission filters",
              )
            : isError
              ? getApiErrorMessage(error, "Please try again")
              : hasActiveFilters
                ? "No policies match the active filters. Clear them to show all policies in this stage."
                : "There are no policies in this stage."
        }
        emptyAction={
          scope.isError
            ? { label: "Try again", onClick: scope.refetch }
            : isError
              ? { label: "Try again", onClick: refetch }
              : hasActiveFilters
                ? { label: "Clear filters", onClick: clearFilters }
                : undefined
        }
        pagination={
          data?.pagination && {
            ...data.pagination,
            onPageChange: (nextPage) =>
              updateQueueParams({ page: nextPage > 1 ? nextPage : "" }),
          }
        }
      />
      {addingPolicy && (
        <TransactionForm onClose={() => setAddingPolicy(false)} />
      )}
      {editing && (
        <EditPolicyModal id={editing} onClose={() => setEditing(null)} />
      )}
      {selected && (
        <WorkflowModal
          transaction={selected}
          onClose={() => setSelected(null)}
        />
      )}
      <PolicyAuditDrawer
        transactionId={historyId}
        open={Boolean(historyId)}
        onClose={() => setHistoryId(null)}
      />
    </div>
  );
}
