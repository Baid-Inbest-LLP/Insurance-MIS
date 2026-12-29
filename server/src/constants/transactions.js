export const TRANSACTION_KINDS = { GI: 'gi', LI: 'li' };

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

// Agent and Sales sources both select a person from the shared Agent collection.
export const AGENT_SOURCE = 'Agents';
export const SALES_SOURCE = 'Sales';
export const PERSON_SOURCES = [AGENT_SOURCE, SALES_SOURCE];

// `status` remains on old commission subdocuments for backwards compatibility.
// New commission workflow uses the explicit values below.
export const COMMISSION_STATUSES = ['received', 'pending'];
export const COMMISSION_APPROVAL_STATUSES = ['pending_approval', 'approved', 'rejected'];
export const COMMISSION_ENTRY_STATUSES = ['not_entered', 'entered'];
export const COMMISSION_PAYMENT_STATUSES = ['pending_payment', 'partially_received', 'received'];

export const FREQUENCIES = ['monthly', 'quarterly', 'half-yearly', 'yearly', 'single'];

// Transaction field -> the department master list it points into.
export const MASTER_FIELDS = {
  insurer: { slug: 'insurer', label: 'Insurer' },
  businessType: { slug: 'business-type', label: 'Business type' },
  lob: { slug: 'lob', label: 'Line of business' },
  policyType: { slug: 'policy-type', label: 'Type of policy' },
  groupName: { slug: 'group-name', label: 'Group name' },
  bqp: { slug: 'bqp', label: 'Broker Qualified Person' },
};
