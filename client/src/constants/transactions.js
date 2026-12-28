export const TRANSACTION_KINDS = { GI: 'gi', LI: 'li' };

export const KIND_LABELS = { gi: 'GI', li: 'LI' };

export const SOURCES = [
  'Sales',
  'Agents',
  'Direct',
  'Telecalling',
  'MD',
  'Referral',
  'Marketing',
  'Others',
];

// Entries from this source need an agent; for any other source there is no agent.
export const AGENT_SOURCE = 'Agents';

export const FREQUENCIES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'half-yearly', label: 'Half-yearly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'single', label: 'Single' },
];

export const COMMISSION_STATUSES = [
  { value: 'received', label: 'Received', className: 'commission-status-received' },
  { value: 'pending', label: 'Pending payment', className: 'commission-status-pending' },
];

export const COMMISSION_APPROVAL_STATUSES = [
  { value: 'pending_approval', label: 'Pending insurer approval' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

export const COMMISSION_PAYMENT_STATUSES = [
  { value: 'pending_payment', label: 'Pending' },
  { value: 'partially_received', label: 'Partially Received' },
  { value: 'received', label: 'Received' },
];
