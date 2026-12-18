import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { notifications } from "@mantine/notifications";
import { useMe } from "../../hooks/useAuth";
import {
  useDeleteTransaction,
  useDrafts,
  usePrefetchTransaction,
  useTransaction,
  useTransactions,
} from "../../hooks/useTransactions";
import { ROUTES } from "../../constants";
import { isHod, isStaffRole, ROLES } from "../../constants/roles";
import { getApiErrorMessage } from "../../lib/queryClient";
import { formatCurrency, formatDate } from "../../utils/format";
import ControlCenterToolbar from "../control-center/ControlCenterToolbar";
import ConfirmModal from "../../components/common/ConfirmModal";
import DataTable from "../../components/common/DataTable";
import Modal from "../../components/common/Modal";
import Skeleton from "../../components/common/Skeleton";
import RowActions from "../../components/common/RowActions";
import ReportFilters from "../reports/ReportFilters";
import useReportScope from "../reports/useReportScope";
import DraftsModal from "./DraftsModal";
import KindBadge from "./KindBadge";
import TransactionForm from "./TransactionForm";
import PolicyAuditDrawer from "./PolicyAuditDrawer";
import { transactionsApi } from "../../api/transaction.api";
import { downloadBlobResponse } from "../../utils/download";
import ExcelImportTools from "../../components/common/ExcelImportTools";

const LIMIT = 20;

const POLICY_IMPORT_COLUMNS = [
  { key: "policyDate", label: "Policy Date", width: 16 },
  { key: "policyNo", label: "Policy No.", width: 24 },
  { key: "clientName", label: "Client Name", width: 28 },
  { key: "insurer", label: "Insurer", width: 24 },
  { key: "branch", label: "Branch", width: 20 },
  { key: "premium", label: "Premium", width: 16 },
  { key: "reference", label: "Reference", width: 24 },
  { key: "fileName", label: "File Name", width: 28 },
  { key: "folderName", label: "Folder Name", width: 28 },
];

// A table row has only the columns, so the full record is loaded for the form. The modal opens at once
// and shows placeholders until the record is there (usually it already is, loaded when the button was hovered).
function EditTransactionForm({ id, onClose }) {
  const { data: transaction, isFetching, error } = useTransaction(id);
  // Once the form is up it stays up; saving refetches the record and must not swap the form for placeholders.
  const shown = useRef(false);
  if (transaction && !isFetching) shown.current = true;

  useEffect(() => {
    if (!error) return;
    notifications.show({
      message: getApiErrorMessage(error, "Failed to load policy"),
      color: "red",
    });
    onClose();
  }, [error, onClose]);

  if (shown.current)
    return <TransactionForm transaction={transaction} onClose={onClose} />;

  return (
    <Modal
      open
      size="xl"
      title="Edit Policy"
      subtitle="Loading the policy details..."
      onClose={onClose}
    >
      <div className="p-6 space-y-4">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <Skeleton key={row} className="h-9 w-full" />
        ))}
      </div>
    </Modal>
  );
}

export default function TransactionListPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: user } = useMe();
  const urlSearch = searchParams.get("search") ?? "";
  const pageValue = Number(searchParams.get("page"));
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1;
  const [search, setSearch] = useState(urlSearch);
  // "new" while adding, the id of the transaction being edited, or null when the form is closed.
  const [editing, setEditing] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [showDrafts, setShowDrafts] = useState(false);
  // The draft being finished in the form, or null.
  const [resumingDraft, setResumingDraft] = useState(null);
  const [historyId, setHistoryId] = useState(null);
  const [isExporting, setIsExporting] = useState(false);

  const updateListParams = useCallback(
    (changes, { replace = false } = {}) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(changes).forEach(([key, value]) => {
        if (value === "" || value === null || value === undefined) next.delete(key);
        else next.set(key, String(value));
      });
      if (next.toString() !== searchParams.toString()) {
        setSearchParams(next, { replace });
      }
    },
    [searchParams, setSearchParams],
  );

  // Keep the input in sync when Back/Forward restores a previous list state.
  useEffect(() => {
    setSearch(urlSearch);
  }, [urlSearch]);

  // Search changes are URL-backed after the existing debounce. Replacing the
  // entry keeps browser history useful while still preserving a return from a
  // policy detail page to the exact filtered list.
  useEffect(() => {
    const term = search.trim();
    if (term === urlSearch) return undefined;
    const timer = setTimeout(() => {
      updateListParams({ search: term, page: "" }, { replace: true });
    }, 300);
    return () => clearTimeout(timer);
  }, [search, urlSearch, updateListParams]);

  // Type, filters and dates; changing one goes back to the first page.
  const scope = useReportScope({
    allTypes: true,
    onChange: () => updateListParams({ page: "" }, { replace: true }),
  });
  const params = {
    page,
    limit: LIMIT,
    ...(urlSearch && { search: urlSearch }),
    ...scope.params,
  };
  const { data, isLoading, isFetching, isError, error, refetch } = useTransactions(params, scope.ready);
  const transactions = data?.transactions ?? [];
  const deleteTransaction = useDeleteTransaction();
  const prefetchTransaction = usePrefetchTransaction();
  const {
    data: drafts = [],
    isError: draftsError,
    error: draftsLoadError,
    refetch: refetchDrafts,
  } = useDrafts();

  // A delete or external change can remove the current page. Never leave the
  // user stranded on a page which no longer exists.
  useEffect(() => {
    const pages = data?.pagination?.pages;
    if (pages && page > pages) updateListParams({ page: pages > 1 ? pages : "" }, { replace: true });
  }, [data?.pagination?.pages, page, updateListParams]);

  const staff = isStaffRole(user?.role);
  const departmentIds = (user?.departments ?? []).map(
    (department) => department._id,
  );
  const canEdit = (transaction) =>
    !staff ||
    (departmentIds.includes(transaction.department) &&
      (isHod(user.role) || transaction.createdBy === user._id));
  const canDelete = (transaction) =>
    !staff ||
    (isHod(user.role) && departmentIds.includes(transaction.department));
  // Department type is useful to administrators working across GI and LI. HODs
  // and employees are already scoped to their own assigned department(s), so it
  // is redundant noise in their policy table.
  const showTypeColumn = [ROLES.ADMIN, ROLES.SUPERADMIN].includes(user?.role);

  const closeForm = useCallback(() => setEditing(null), []);

  const handleDelete = () => {
    deleteTransaction.mutate(confirmDelete._id, {
      onSuccess: () =>
        notifications.show({ message: "Policy deleted", color: "green" }),
      onError: (err) =>
        notifications.show({
          message: getApiErrorMessage(err, "Delete failed"),
          color: "red",
        }),
      onSettled: () => setConfirmDelete(null),
    });
  };

  const columns = [
    {
      key: "policyDate",
      header: "Policy Date",
      align: "center",
      render: (t) => formatDate(t.policyDate),
    },
    ...(showTypeColumn ? [{
      key: "kind",
      header: "Type",
      align: "center",
      render: (t) => <KindBadge kind={t.kind} />,
    }] : []),
    { key: "policyNo", header: "Policy No.", align: "center" },
    {
      key: "clientName",
      header: "Client Name",
      align: "center",
      render: (t) => <span className="settings-user-name">{t.clientName}</span>,
    },
    {
      key: "addedBy",
      header: "Added By",
      align: "center",
      render: (t) => t.addedBy ?? "-",
    },
    {
      key: "insurer",
      header: "Insurer",
      align: "center",
      render: (t) => t.insurer?.name ?? "-",
    },
    {
      key: "businessType",
      header: "Business Type",
      align: "center",
      render: (t) => t.businessType?.name ?? "-",
    },
    {
      key: "lob",
      header: "LOB",
      align: "center",
      render: (t) => t.kind === "li" ? "-" : (t.lob?.name ?? "-"),
    },
    {
      key: "policyType",
      header: "Type of Policy",
      align: "center",
      render: (t) => t.kind === "li" ? (t.policyType?.name ?? "-") : "-",
    },
    {
      key: "groupName",
      header: "Group Name",
      align: "center",
      render: (t) => t.groupName?.name ?? "-",
    },
    {
      key: "bqp",
      header: "BQP",
      align: "center",
      render: (t) => t.bqp?.name ?? "-",
    },
    {
      key: "agent",
      header: "Agent / Sales / Self",
      align: "center",
      render: (t) => t.agent ? `${t.agent.name} (${t.agent.type ?? "agent"})` : "-",
    },
    { key: "reference", header: "Reference", align: "center", render: (t) => t.reference ?? "-" },
    { key: "fileName", header: "File Name", align: "center", render: (t) => t.fileName ?? "-" },
    { key: "folderName", header: "Folder Name", align: "center", render: (t) => t.folderName ?? "-" },
    {
      key: "branch",
      header: "Branch",
      align: "center",
      render: (t) => t.branch.code,
    },
    {
      key: "netPremium",
      header: "Net Premium",
      align: "right",
      render: (t) => formatCurrency(t.netPremium),
    },
    {
      key: "gst",
      header: "GST",
      align: "right",
      render: (t) => formatCurrency(t.gst),
    },
    {
      key: "premium",
      header: "Premium",
      align: "right",
      render: (t) => formatCurrency(t.premium),
    },
    { key: "source", header: "Source", align: "center" },
    {
      key: "actions",
      header: "Actions",
      align: "center",
      render: (t) => (
        <RowActions
          onView={() => navigate(`${ROUTES.TRANSACTIONS}/${t._id}`)}
          onEdit={() => setEditing(t._id)}
          onHistory={() => setHistoryId(t._id)}
          onDelete={canDelete(t) ? () => setConfirmDelete(t) : undefined}
          viewProps={{
            title: "View Policy",
            ariaLabel: `View ${t.policyNo}`,
            onPrefetch: () => prefetchTransaction(t._id),
          }}
          editProps={{
            disabled: !canEdit(t),
            title: canEdit(t)
              ? "Edit Policy"
              : "You do not have permission to edit this policy",
            ariaLabel: `Edit ${t.policyNo}`,
            onPrefetch: () => prefetchTransaction(t._id),
          }}
          historyProps={{
            title: "View policy activity",
            ariaLabel: `View activity for ${t.policyNo}`,
            onPrefetch: () => prefetchTransaction(t._id),
          }}
          deleteProps={{
            title: "Delete Policy",
            ariaLabel: `Delete ${t.policyNo}`,
          }}
        />
      ),
    },
  ];

  const total = data?.pagination?.total ?? 0;

  const exportPolicies = async () => {
    setIsExporting(true);
    try {
      const response = await transactionsApi.exportAll({
        ...(urlSearch && { search: urlSearch }),
        ...scope.params,
      });
      downloadBlobResponse(response, "policy-register.xlsx");
    } catch (err) {
      notifications.show({ message: getApiErrorMessage(err, "Could not export policies"), color: "red" });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div>
      <ControlCenterToolbar
        title="Policies"
        subtitle={`${total} polic${total !== 1 ? "ies" : "y"}${isFetching && !isLoading ? " · updating…" : ""}`}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search policy no. or client..."
        actions={
          <>
          <ExcelImportTools
            title="Policy"
            description="Validate the policy template before bulk saving is enabled."
            filename="policy-data-template.xlsx"
            sheetName="Policies"
            columns={POLICY_IMPORT_COLUMNS}
            requiredKeys={["policyDate", "policyNo", "clientName"]}
          />
          <button
            type="button"
            className="btn-secondary whitespace-nowrap w-full sm:w-auto"
            onClick={exportPolicies}
            disabled={isExporting || isLoading}
          >
            {isExporting ? "Preparing Excel..." : "Download Excel"}
          </button>
          {draftsError ? (
            <button
              type="button"
              className="btn-secondary whitespace-nowrap w-full sm:w-auto"
              onClick={() => refetchDrafts()}
              title={getApiErrorMessage(draftsLoadError, "Could not load drafts")}
            >
              Retry drafts
            </button>
          ) : drafts.length > 0 && (
            <button
              type="button"
              className="btn-secondary whitespace-nowrap w-full sm:w-auto"
              onClick={() => setShowDrafts(true)}
            >
              Drafts ({drafts.length})
            </button>
          )}
          </>
        }
        showAction
        actionLabel="Add Policy"
        onAction={() => setEditing("new")}
      />

      <ReportFilters scope={scope} />

      <DataTable
        className="policy-table-card"
        columns={columns}
        data={transactions}
        loading={isLoading || (!scope.ready && !scope.isError)}
        autoLayout
        noWrap
        serialNumber
        emptyTitle={scope.isError || isError ? "Unable to load policies" : "No policies found"}
        emptyDescription={
          scope.isError
            ? getApiErrorMessage(scope.error, "Could not load policy filters")
            : isError
              ? getApiErrorMessage(error, "Could not load policies")
              : "Add a policy or change the filters"
        }
        emptyAction={
          scope.isError
            ? { label: "Try again", onClick: () => scope.refetch() }
            : isError
              ? { label: "Try again", onClick: () => refetch() }
              : undefined
        }
        pagination={
          data?.pagination && {
            ...data.pagination,
            onPageChange: (nextPage) => updateListParams({ page: nextPage > 1 ? nextPage : "" }),
          }
        }
      />

      {editing === "new" && <TransactionForm onClose={closeForm} />}
      {editing && editing !== "new" && (
        <EditTransactionForm key={editing} id={editing} onClose={closeForm} />
      )}

      {showDrafts && (
        <DraftsModal
          drafts={drafts}
          onResume={(draft) => {
            setShowDrafts(false);
            setResumingDraft(draft);
          }}
          onClose={() => setShowDrafts(false)}
        />
      )}
      {resumingDraft && (
        <TransactionForm
          draft={resumingDraft}
          onClose={() => setResumingDraft(null)}
        />
      )}

      <PolicyAuditDrawer transactionId={historyId} open={Boolean(historyId)} onClose={() => setHistoryId(null)} />

      <ConfirmModal
        open={!!confirmDelete}
        title="Delete Policy"
        message={`Are you sure you want to delete policy "${confirmDelete?.policyNo}"?`}
        confirmLabel="Delete"
        variant="danger"
        loading={deleteTransaction.isPending}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
