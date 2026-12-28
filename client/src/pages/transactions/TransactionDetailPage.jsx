import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ROUTES } from "../../constants";
import {
  COMMISSION_PAYMENT_STATUSES,
  FREQUENCIES,
  TRANSACTION_KINDS,
} from "../../constants/transactions";
import { useMe } from "../../hooks/useAuth";
import { usePolicyActivities, useTransaction } from "../../hooks/useTransactions";
import { canViewCommission } from "../../lib/commission";
import { getApiErrorMessage } from "../../lib/queryClient";
import { ageOn, maturityDate } from "../../lib/policyDates";
import { formatAgentType, formatCurrency, formatDate } from "../../utils/format";
import Skeleton from "../../components/common/Skeleton";
import KindBadge from "./KindBadge";
import PolicyAuditDrawer from "./PolicyAuditDrawer";

const day = (value) => (value ? String(value).slice(0, 10) : "");
const date = (value) => (value ? formatDate(value) : null);
const percent = (value) =>
  value === undefined || value === null ? null : `${value}%`;
const money = (value) =>
  value === undefined || value === null ? null : formatCurrency(value);

const COMMISSION_ACTIVITY_ACTIONS = new Set([
  "commission-approval",
  "commission-approval-entry",
  "commission-entry",
  "commission-payment",
  "policy-commission-correction",
  "commission-note",
]);

const LEGACY_WORKFLOW_ACTIONS = {
  approval: "commission-approval",
  "commission-entry": "commission-entry",
  payment: "commission-payment",
  correction: "policy-commission-correction",
  note: "commission-note",
};

const COMMISSION_ACTIVITY_LABELS = {
  "commission-approval": "Commission approval updated",
  "commission-approval-entry": "Commission approved and entered",
  "commission-entry": "Commission entry updated",
  "commission-payment": "Commission payment updated",
  "policy-commission-correction": "Policy and commission corrected",
  "commission-note": "Commission note updated",
};

function Detail({ label, children }) {
  const empty = children === undefined || children === null || children === "";
  return (
    <div>
      <p className="detail-label">{label}</p>
      <p className="detail-value">{empty ? "-" : children}</p>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="card p-6">
      <h3 className="company-form-section-title mb-4">{title}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-6 gap-y-5">
        {children}
      </div>
    </section>
  );
}

function Stat({ label, children }) {
  return (
    <div className="card p-4">
      <p className="detail-label">{label}</p>
      <p className="detail-stat">{children || "-"}</p>
    </div>
  );
}

export default function TransactionDetailPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { data: user } = useMe();
  const { data: transaction, isLoading, error } = useTransaction(id);
	const { data: activityData } = usePolicyActivities(id, Boolean(user) && canViewCommission(user));
  const [showHistory, setShowHistory] = useState(false);
  const returnToCommissionEntry = searchParams.get("from") === "commission-entries";

  const backLink = (
    <Link
      to={returnToCommissionEntry ? ROUTES.COMMISSION_ENTRIES : ROUTES.TRANSACTIONS}
      className="btn-secondary whitespace-nowrap"
    >
      ← {returnToCommissionEntry ? "Commission Entry" : "Policies"}
    </Link>
  );

  if (isLoading) {
    return (
      <div className="card p-6 space-y-3">
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="h-4 w-full" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="card text-center py-16">
        <p className="company-empty-title">
          {getApiErrorMessage(error, "Policy not found")}
        </p>
        <div className="mt-4">{backLink}</div>
      </div>
    );
  }

  const t = transaction;
  const paymentStatus = COMMISSION_PAYMENT_STATUSES.find((item) => item.value === t.commissionWorkflow?.paymentStatus);
  // New entries are loaded as the first bounded PolicyActivity page. The
  // drawer can load older pages without making this detail request unbounded.
  // Include embedded workflow history only until its migration has run, while
  // excluding any row already represented by its structured audit equivalent.
  const externalCommissionHistory = [
    ...(t.auditHistory ?? []),
    ...(activityData?.pages.flatMap((page) => page.items) ?? []),
  ].filter((entry) =>
    COMMISSION_ACTIVITY_ACTIONS.has(entry.action),
  );
  const commissionHistory = [
    ...externalCommissionHistory,
    ...(t.commissionWorkflowHistory ?? [])
      .map((entry) => ({ ...entry, action: LEGACY_WORKFLOW_ACTIONS[entry.action] ?? entry.action }))
      .filter(
        (entry) =>
          !externalCommissionHistory.some(
            (auditEntry) =>
              auditEntry.action === entry.action &&
              new Date(auditEntry.changedAt).getTime() === new Date(entry.changedAt).getTime(),
          ),
      ),
  ];
  const isGi = t.kind === TRANSACTION_KINDS.GI;

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="control-center-toolbar-title text-lg font-semibold text-gray-900">
            {t.policyNo} <KindBadge kind={t.kind} />
          </h2>
          <p className="control-center-toolbar-subtitle text-sm text-gray-500 mt-0.5">
            {t.clientName} · {t.department.name}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setShowHistory(true)}>
            View Activity
          </button>
          {backLink}
        </div>
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="Gross Premium">{money(t.premium)}</Stat>
        <Stat label="Policy Date">{date(t.policyDate)}</Stat>
        <Stat label="Insurer">{t.insurer?.name}</Stat>
        <Stat label={isGi ? "Line of Business" : "Type of Policy"}>{isGi ? t.lob?.name : t.policyType?.name}</Stat>
      </div>

      <Section title="Policy">
        <Detail label="Policy No.">{t.policyNo}</Detail>
        <Detail label="Policy Date">{date(t.policyDate)}</Detail>
        <Detail label="Date of Entry">{date(t.entryDate)}</Detail>
        <Detail label="Client Name">{t.clientName}</Detail>
        <Detail label="Branch">{t.branch.code}</Detail>
        <Detail label="Insurer">{t.insurer?.name}</Detail>
        <Detail label="Insurer Address">{t.insurerAddress}</Detail>
        <Detail label="Office Code">{t.officeCode}</Detail>
        <Detail label="Business Type">{t.businessType?.name}</Detail>
        {isGi ? <Detail label="Line of Business">{t.lob?.name}</Detail> : <Detail label="Type of Policy">{t.policyType?.name}</Detail>}
        <Detail label="Group Name">{t.groupName?.name}</Detail>
        <Detail label="Product Type">{t.productType}</Detail>
        <Detail label="Agent">{t.agent?.name}</Detail>
        <Detail label="Agent Type">{formatAgentType(t.agent?.type)}</Detail>
        <Detail label="Agent Reference">{t.agent?.reference}</Detail>
        <Detail label="Agent BQP">{t.agent?.bqp}</Detail>
        <Detail label="BQP">{t.bqp?.name}</Detail>
        <Detail label="Source">{t.source}</Detail>
        <Detail label="Reference">{t.reference}</Detail>
        <Detail label="File Name">{t.fileName}</Detail>
        <Detail label="Folder Name">{t.folderName}</Detail>
      </Section>

      {isGi ? (
        <Section title="Vehicle & Cover">
          <Detail label="Client GST">{t.clientGst}</Detail>
          <Detail label="Vehicle No.">{t.vehicleNo}</Detail>
          <Detail label="MFG Date">{date(t.mfgDate)}</Detail>
          <Detail label="Maker">{t.maker}</Detail>
          <Detail label="Model">{t.model}</Detail>
          <Detail label="NCB">
            {t.ncb === undefined ? null : `${t.ncb}%`}
          </Detail>
          <Detail label="Policy Period From">{date(t.policyPeriodFrom)}</Detail>
          <Detail label="Policy Period To">{date(t.policyPeriodTo)}</Detail>
        </Section>
      ) : (
        <Section title="Life Policy">
          <Detail label="Date of Birth">{date(t.dateOfBirth)}</Detail>
          <Detail label="Date of Commencement">
            {date(t.commencementDate)}
          </Detail>
          <Detail label="Age">
            {ageOn(day(t.dateOfBirth), day(t.commencementDate))}
          </Detail>
          <Detail label="Payment Term (Y)">{t.paymentTermYears}</Detail>
          <Detail label="Policy Term (Y)">{t.policyTermYears}</Detail>
          <Detail label="Maturity Date">
            {date(maturityDate(day(t.commencementDate), t.policyTermYears))}
          </Detail>
          <Detail label="Frequency">
            {FREQUENCIES.find((item) => item.value === t.frequency)?.label}
          </Detail>
          <Detail label="Next Due Date">{date(t.nextDueDate)}</Detail>
          <Detail label="Actual Payment Date">
            {date(t.actualPaymentDate)}
          </Detail>
        </Section>
      )}

      <Section title="Premium">
        {isGi ? (
          <>
            <Detail label="OD Premium">{money(t.odPremium)}</Detail>
            <Detail label="Third-party Cover">
              {money(t.thirdPartyCover)}
            </Detail>
            <Detail label="Agent Stamp Duty">{money(t.agentStampDuty)}</Detail>
          </>
        ) : (
          <>
            <Detail label="Premium Per Month">
              {money(t.premiumPerMonth)}
            </Detail>
            <Detail label="Sum Assured">{money(t.sumAssured)}</Detail>
          </>
        )}
        <Detail label="Net Premium">{money(t.netPremium)}</Detail>
        <Detail label="Add On">{money(t.addOn ?? 0)}</Detail>
        <Detail label="GST (%)">{money(t.gst)}</Detail>
        <Detail label="Gross Premium">{money(t.premium)}</Detail>
      </Section>

      {canViewCommission(user) && (
        <Section title="Commission Workflow">
          <Detail label="Entry Status">
            {t.commissionWorkflow?.entryStatus === "entered" ? "Entered" : "Not entered"}
          </Detail>
          <Detail label="Payment Status">
            {t.commissionWorkflow?.entryStatus === "entered"
              ? paymentStatus?.label ?? "Pending payment"
              : "Not applicable"}
          </Detail>
          {t.commissionWorkflow?.entryStatus === "entered" && (
            <>
              <Detail label="Payment Reference">{t.commissionWorkflow?.paymentReference}</Detail>
              <Detail label="Payment Received Date">{date(t.commissionWorkflow?.receivedDate)}</Detail>
              <Detail label="Received Amount">{money(t.commissionWorkflow?.receivedAmount ?? 0)}</Detail>
              <Detail label="Outstanding Amount">{money(t.commissionWorkflow?.outstandingAmount ?? 0)}</Detail>
              <Detail label="Reminder Date">{date(t.commissionWorkflow?.reminderDate)}</Detail>
              <Detail label="Reminder Note">{t.commissionWorkflow?.reminderNote}</Detail>
            </>
          )}
          <Detail label="Workflow Remarks">{t.commissionWorkflow?.remarks}</Detail>
          {t.commission ? (
            <>
              {isGi ? (
                <>
                  <Detail label="OD Commission">
                    {money(t.commission.odCommission)}
                  </Detail>
                  <Detail label="TP Commission">
                    {money(t.commission.tpCommission)}
                  </Detail>
                  <Detail label="Total Commission">
                    {money(t.commission.totalCommission)}
                  </Detail>
                  <Detail label="OD Commission (%)">
                    {percent(t.commission.odCommissionPercent)}
                  </Detail>
                  <Detail label="TP Commission (%)">
                    {percent(t.commission.tpCommissionPercent)}
                  </Detail>
                  <Detail label="Total Commission (%)">
                    {percent(t.commission.totalCommissionPercent)}
                  </Detail>
                </>
              ) : (
                <>
                  <Detail label="Commission">
                    {money(t.commission.amount)}
                  </Detail>
                  <Detail label="Commission (%)">
                    {percent(t.commission.percent)}
                  </Detail>
                </>
              )}
              {/*
                <Detail label="Commission Approval">{approvalStatus?.label ?? "Pending insurer approval"}</Detail>
              <Detail label="Commission Entry">{t.commissionWorkflow?.entryStatus === "entered" ? "Entered" : "Not entered"}</Detail>
              <Detail label="Commission Payment Status">
                <span className={commissionStatus.className}>{paymentStatus?.label ?? commissionStatus.label ?? "—"}</span>
              </Detail>
              */}
            </>
          ) : (
            <Detail label="Commission">No commission added yet</Detail>
          )}
          {t.commissionWorkflow?.payments?.length > 0 && (
            <div className="col-span-full mt-2">
              <p className="detail-label">Payment History</p>
              <div className="mt-2 space-y-2">
                {t.commissionWorkflow.payments.map((payment) => (
                  <div key={payment._id ?? `${payment.paymentReference}-${payment.receivedDate}`} className="text-sm text-gray-300">
                    {money(payment.amount)} · {date(payment.receivedDate)} · {payment.paymentReference}
                    {payment.remarks ? ` · ${payment.remarks}` : ""}
                  </div>
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {canViewCommission(user) && commissionHistory.length > 0 && (
        <section className="card p-6">
          <h3 className="company-form-section-title mb-4">Commission Workflow History</h3>
          <div className="space-y-3">
            {commissionHistory
              .slice()
              .sort((left, right) => new Date(right.changedAt).getTime() - new Date(left.changedAt).getTime())
              .map((entry, index) => (
              <div key={`${entry.changedAt}-${index}`} className="border-b border-gray-100 pb-3 last:border-0 last:pb-0">
                <p className="detail-value">
                  {COMMISSION_ACTIVITY_LABELS[entry.action] ?? String(entry.action ?? 'update').replaceAll('-', ' ')}
                  {' · '}
                  {entry.changedBy?.name ?? 'System'}
                  {' · '}
                  {formatDate(entry.changedAt)}
                </p>
                {entry.reason && <p className="company-form-section-hint mt-1">{entry.reason}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      <Section title="Record">
        <Detail label="Created By">{t.createdBy?.name}</Detail>
        <Detail label="Created On">{date(t.createdAt)}</Detail>
        <Detail label="Last Updated">{date(t.updatedAt)}</Detail>
      </Section>
      <PolicyAuditDrawer transactionId={id} open={showHistory} onClose={() => setShowHistory(false)} />
    </div>
  );
}
