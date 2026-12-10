import { useEffect, useId, useRef, useState } from 'react';
import { usePolicyActivities, useTransaction } from '../../hooks/useTransactions';
import { getApiErrorMessage } from '../../lib/queryClient';
import useDialogAccessibility from '../../components/common/useDialogAccessibility';
import Skeleton from '../../components/common/Skeleton';

const ACTION_LABELS = {
  'policy-created': 'Policy created',
  'policy-updated': 'Policy updated',
  'policy-deleted': 'Policy deleted',
  'commission-approval': 'Commission approval updated',
  'commission-approval-entry': 'Commission approved and entered',
  'commission-entry': 'Commission entered',
  'commission-payment': 'Commission status updated',
  'policy-commission-correction': 'Policy and commission corrected',
  'commission-note': 'Commission note added',
  approval: 'Commission approval updated',
  payment: 'Commission status updated',
  correction: 'Policy and commission corrected',
  note: 'Commission note added',
};

const formatAuditDate = (value) => {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));
};

const COMMISSION_FIELDS = [
  ['odCommission', 'OD commission', 'currency'],
  ['tpCommission', 'TP commission', 'currency'],
  ['totalCommission', 'Total commission', 'currency'],
  ['odCommissionPercent', 'OD commission (%)', 'percent'],
  ['tpCommissionPercent', 'TP commission (%)', 'percent'],
  ['totalCommissionPercent', 'Total commission (%)', 'percent'],
  ['amount', 'Commission amount', 'currency'],
  ['percentage', 'Commission (%)', 'percent'],
];

const sameValue = (left, right) => String(left ?? '') === String(right ?? '');

const displayValue = (value, type) => {
  if (value === undefined || value === null || value === '') return null;
  if (type === 'currency') return `₹${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  if (type === 'percent') return `${value}%`;
  return String(value).replaceAll('_', ' ');
};

const legacyWorkflowChanges = (entry) => {
  const before = entry.before ?? {};
  const after = entry.after ?? {};
  const changes = [
    ['approvalStatus', 'Approval'],
    ['entryStatus', 'Commission entry'],
    ['paymentStatus', 'Commission status'],
    ['insurerApprovalReference', 'Insurer approval reference'],
    ['paymentReference', 'Payment reference'],
    ['receivedDate', 'Payment received date'],
  ].flatMap(([key, field]) => (
    sameValue(before[key], after[key])
      ? []
      : [{ field, before: displayValue(before[key]), after: displayValue(after[key]) }]
  ));

  return changes.concat(COMMISSION_FIELDS.flatMap(([key, field, type]) => {
    const beforeValue = before.commission?.[key];
    const afterValue = after.commission?.[key];
    return sameValue(beforeValue, afterValue)
      ? []
      : [{ field, before: displayValue(beforeValue, type), after: displayValue(afterValue, type) }];
  }));
};

const legacyEntry = (entry) => ({
  ...entry,
  changes: legacyWorkflowChanges(entry),
  legacy: true,
});

const legacyActionFor = (action) => ({
  'commission-approval': 'approval',
  'commission-approval-entry': 'approval-entry',
  'commission-entry': 'commission-entry',
  'commission-payment': 'payment',
  'policy-commission-correction': 'correction',
  'commission-note': 'note',
}[action]);

const isSameActivity = (auditEntry, workflowEntry) => {
  const auditTime = new Date(auditEntry.changedAt).getTime();
  const workflowTime = new Date(workflowEntry.changedAt).getTime();
  return legacyActionFor(auditEntry.action) === workflowEntry.action
    && Number.isFinite(auditTime)
    && Number.isFinite(workflowTime)
    && auditTime === workflowTime;
};

const ActivityIcon = ({ className = 'h-5 w-5' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l2.5 1.5M21 12a9 9 0 1 1-2.64-6.36" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M21 4v5h-5" />
  </svg>
);

const EmptyActivityIcon = () => (
  <svg className="h-10 w-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5h6m-6 4h6m-6 4h3m6-7v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2Z" />
  </svg>
);

export default function PolicyAuditDrawer({ transactionId, open, onClose }) {
  const titleId = useId();
  const panelRef = useRef(null);
  const [shouldRender, setShouldRender] = useState(open);
  const [isVisible, setIsVisible] = useState(open);
  const { data: policy, isLoading: policyLoading, isError: policyError, error: policyLoadError, refetch: refetchPolicy } = useTransaction(transactionId, open);
  const {
    data: activityData,
    isLoading: activitiesLoading,
    isError: activitiesError,
    error: activitiesLoadError,
    refetch: refetchActivities,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = usePolicyActivities(transactionId, open);
  useDialogAccessibility(open, panelRef, { onClose });

  useEffect(() => {
    let frameId;
    let visibleFrameId;
    let closeTimer;

    if (open) {
      setShouldRender(true);
      // Render one complete off-canvas frame before starting the transition.
      // Without the second frame, React/the browser can batch both states and
      // the drawer appears abruptly instead of sliding in.
      frameId = requestAnimationFrame(() => {
        visibleFrameId = requestAnimationFrame(() => setIsVisible(true));
      });
    } else {
      setIsVisible(false);
      closeTimer = window.setTimeout(() => setShouldRender(false), 220);
    }

    return () => {
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(visibleFrameId);
      window.clearTimeout(closeTimer);
    };
  }, [open]);

  if (!shouldRender) return null;

  // New operations write auditHistory while older operations exist only in
  // commissionWorkflowHistory. Merge them so moving to the new format never
  // hides a policy's earlier activity. A workflow row matching a newer audit
  // row is the same action and is removed as a duplicate.
  // Migrated legacy workflow entries are now returned through auditHistory
  // from PolicyActivity. Convert their before/after snapshots to the same
  // display format as the remaining embedded legacy entries.
  const activityEntries = activityData?.pages.flatMap((page) => page.items) ?? [];
  const auditEntries = [...(policy?.auditHistory ?? []), ...activityEntries].map((entry) =>
    entry.legacy && entry.before && entry.after ? legacyEntry(entry) : entry,
  );
  const legacyEntries = (policy?.commissionWorkflowHistory ?? [])
    .filter((workflowEntry) => !auditEntries.some((auditEntry) => isSameActivity(auditEntry, workflowEntry)))
    .map(legacyEntry);
  const entries = [...auditEntries, ...legacyEntries].sort(
    (left, right) => new Date(left.changedAt).getTime() - new Date(right.changedAt).getTime(),
  );

  return (
    <div
      className={`fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] transition-opacity duration-200 ease-out ${
        isVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
      aria-hidden={!open}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-dialog-root="true"
        className={`absolute inset-y-0 right-0 flex w-full max-w-xl flex-col overflow-hidden bg-white shadow-2xl transition-transform duration-200 ease-out dark:bg-[#25262b] ${
          isVisible ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <header className="bg-gradient-to-br from-primary-800 via-primary-700 to-primary-600 px-6 py-6 text-white">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white ring-1 ring-inset ring-white/20">
                <ActivityIcon className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-semibold tracking-tight">Policy Activity</h2>
                <p className="mt-0.5 text-sm text-blue-100">A complete record of policy and commission changes</p>
              </div>
            </div>
            <button type="button" onClick={onClose} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-blue-100 transition hover:bg-white/15 hover:text-white" aria-label="Close policy activity">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          {policy && <div className="mt-5 rounded-xl border border-white/15 bg-slate-950/10 px-4 py-3">
            <p className="truncate text-sm font-semibold text-white">{policy.policyNo || 'Policy'}</p>
            <p className="mt-0.5 truncate text-xs text-blue-100">{policy.clientName || 'Policy activity timeline'}</p>
          </div>}
        </header>

        <div className="flex-1 overflow-y-auto bg-slate-50 p-5 dark:bg-[#1f2024] sm:p-6">
          {(policyLoading || activitiesLoading) && <div className="space-y-4">{[1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-24 w-full" />)}</div>}
          {(policyError || activitiesError) && (
            <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-red-200 bg-red-50 px-6 text-center dark:border-red-900/60 dark:bg-red-950/20">
              <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300">!</span>
              <p className="text-base font-semibold text-red-900 dark:text-red-100">Unable to load policy activity</p>
              <p className="mt-1 max-w-sm text-sm text-red-700 dark:text-red-200">{getApiErrorMessage(policyLoadError ?? activitiesLoadError, 'Please try again.')}</p>
              <button type="button" className="btn-secondary mt-4" onClick={() => { refetchPolicy(); refetchActivities(); }}>Try again</button>
            </div>
          )}
          {!policyLoading && !activitiesLoading && !policyError && !activitiesError && entries.length === 0 && (
            <div className="flex min-h-80 flex-col items-center justify-center rounded-2xl border border-dashed border-primary-200 bg-white px-8 text-center shadow-sm dark:border-primary-900/70 dark:bg-[#25262b]">
              <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-50 text-primary-700 dark:bg-primary-950/50 dark:text-primary-300">
                <EmptyActivityIcon />
              </span>
              <p className="text-base font-semibold text-gray-900 dark:text-gray-100">No activity recorded yet</p>
              <p className="mt-2 max-w-sm text-sm leading-6 text-gray-600 dark:text-gray-400">New policy, edit, approval, commission entry, and payment actions will appear here.</p>
            </div>
          )}
          {!policyLoading && !activitiesLoading && !policyError && !activitiesError && entries.length > 0 && (
            <>
              <div className="mb-5 flex items-center justify-between">
                <p className="text-sm font-medium text-gray-600 dark:text-gray-300">{entries.length} loaded {entries.length === 1 ? 'activity' : 'activities'}</p>
                <span className="rounded-full bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-700 dark:bg-primary-950/50 dark:text-primary-300">Newest first</span>
              </div>
              <ol className="relative space-y-4 before:absolute before:bottom-5 before:left-5 before:top-5 before:w-px before:bg-gray-200 dark:before:bg-gray-700">
              {entries.slice().reverse().map((entry, index) => (
                <li key={`${entry.changedAt}-${index}`} className="relative rounded-xl border border-gray-200 bg-white p-4 pl-12 shadow-sm dark:border-gray-700 dark:bg-[#25262b]">
                  <span className="absolute left-3.5 top-5 flex h-3 w-3 rounded-full border-2 border-white bg-primary-600 shadow-sm dark:border-[#1f2024]" />
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 dark:text-gray-100">{ACTION_LABELS[entry.action] ?? 'Policy updated'}</p>
                      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        {entry.changedBy?.name ?? 'System'} · {formatAuditDate(entry.changedAt)}
                      </p>
                    </div>
                    {entry.legacy && <span className="rounded-full bg-gray-100 px-2 py-1 text-xs font-medium text-gray-500 dark:bg-gray-800 dark:text-gray-400">Previous log</span>}
                  </div>
                  {entry.reason && <p className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700 dark:bg-gray-800/60 dark:text-gray-300">{entry.reason}</p>}
                  {entry.changes?.length > 0 && (
                    <dl className="mt-3 divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-100 text-sm dark:divide-gray-800 dark:border-gray-700">
                      {entry.changes.map((change, changeIndex) => (
                        <div key={`${change.field}-${changeIndex}`} className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-3 px-3 py-2.5">
                          <dt className="font-medium text-gray-700 dark:text-gray-300">{change.field}</dt>
                          <dd className="break-words text-right text-gray-600 dark:text-gray-400">
                            <span>{change.before ?? '—'}</span>
                            <span className="mx-1 text-gray-400">→</span>
                            <span>{change.after ?? '—'}</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              ))}
              </ol>
              {hasNextPage && <div className="mt-5 text-center">
                <button type="button" className="btn-secondary" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                  {isFetchingNextPage ? 'Loading activity…' : 'Load older activity'}
                </button>
              </div>}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
