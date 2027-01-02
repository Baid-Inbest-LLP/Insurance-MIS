import { z } from 'zod';
import {
  PERSON_SOURCES,
  COMMISSION_APPROVAL_STATUSES,
  COMMISSION_PAYMENT_STATUSES,
  COMMISSION_STATUSES,
  FREQUENCIES,
  SOURCES,
  TRANSACTION_KINDS,
} from '../constants/transactions.js';
import { objectId } from './common.validator.js';

export const GST_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

// Forms send '' for an empty optional field; treat it as not provided.
const emptyToUndefined = (value) => (value === '' || value === null ? undefined : value);

const text = (label, max) =>
  z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} must be text` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must not exceed ${max} characters`);

const optionalText = (label, max) => z.preprocess(emptyToUndefined, text(label, max).optional());

export const date = (label) =>
  z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} must be a date` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be in YYYY-MM-DD format`)
    .refine((value) => {
      const parsed = new Date(value);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    }, `${label} is not a valid date`)
    .transform((value) => new Date(value));

const optionalDate = (label) => z.preprocess(emptyToUndefined, date(label).optional());

// Activity pagination uses an exact ISO timestamp plus an id as its cursor.
// It is deliberately different from a policy date, which accepts only a day.
const activityCursorDate = z
  .string({ required_error: 'Activity cursor date is required' })
  .datetime({ offset: true, message: 'Activity cursor date must be an ISO timestamp' })
  .transform((value) => new Date(value));

export const sourceSchema = z.enum(SOURCES, { message: `Source must be one of: ${SOURCES.join(', ')}` });

const amount = (label) =>
  z
    .number({ required_error: `${label} is required`, invalid_type_error: `${label} must be a number` })
    .min(0, `${label} cannot be negative`)
    .refine((value) => Number(value.toFixed(2)) === value, `${label} can have at most 2 decimal places`);

const optionalAmountWithDefault = (label, defaultValue = 0) =>
  z.preprocess(emptyToUndefined, amount(label).optional().default(defaultValue));

const percentage = (label) =>
  z
    .number({ required_error: `${label} is required`, invalid_type_error: `${label} must be a number` })
    .min(0, `${label} cannot be negative`)
    .max(100, `${label} cannot be more than 100`)
    .refine((value) => Number(value.toFixed(2)) === value, `${label} can have at most 2 decimal places`);

const years = (label) =>
  z
    .number({ required_error: `${label} is required`, invalid_type_error: `${label} must be a number` })
    .int(`${label} must be a whole number`)
    .min(1, `${label} must be at least 1`);

const commissionStatus = z.enum(COMMISSION_STATUSES, {
  message: `Commission status must be one of: ${COMMISSION_STATUSES.join(', ')}`,
});

const giCommission = z
  .object({
    odCommission: amount('OD commission'),
    tpCommission: amount('TP commission'),
    totalCommission: amount('Total commission'),
    odCommissionPercent: percentage('OD commission %'),
    tpCommissionPercent: percentage('TP commission %'),
    totalCommissionPercent: percentage('Total commission %'),
    status: commissionStatus,
  })
  .superRefine((commission, ctx) => {
    const expectedTotal = Number((commission.odCommission + commission.tpCommission).toFixed(2));
    if (commission.totalCommission !== expectedTotal) {
      ctx.addIssue({
        code: 'custom',
        path: ['totalCommission'],
        message: 'Total commission must equal OD commission + TP commission',
      });
    }
    const expectedPercent = Number((commission.odCommissionPercent + commission.tpCommissionPercent).toFixed(2));
    if (commission.totalCommissionPercent !== expectedPercent) {
      ctx.addIssue({
        code: 'custom',
        path: ['totalCommissionPercent'],
        message: 'Total commission % must equal OD commission % + TP commission %',
      });
    }
  });

const liCommission = z.object({
  amount: amount('Commission'),
  percent: percentage('Commission %'),
  status: commissionStatus,
});

const sharedFields = {
  department: objectId('department'),
  branch: objectId('branch'),
  insurerAddress: text('Insurer address', 250),
  officeCode: optionalText('Office code', 30),
  policyDate: date('Policy date'),
  entryDate: optionalDate('Date of entry'),
  policyNo: text('Policy number', 60),
  clientName: text('Client name', 120),
  insurer: objectId('insurer'),
  businessType: objectId('business type'),
  lob: z.preprocess(emptyToUndefined, objectId('line of business').optional()),
  policyType: z.preprocess(emptyToUndefined, objectId('type of policy').optional()),
  groupName: z.preprocess(emptyToUndefined, objectId('group name').optional()),
  bqp: z.preprocess(emptyToUndefined, objectId('Broker Qualified Person').optional()),
  productType: optionalText('Product type', 100),
  agent: z.preprocess(emptyToUndefined, objectId('agent').optional()),
  source: sourceSchema,
  netPremium: amount('Net premium'),
  addOn: optionalAmountWithDefault('Add On'),
  gst: amount('GST'),
  premium: amount('Premium'),
  reference: optionalText('Reference', 200),
  fileName: optionalText('File name', 255),
  folderName: optionalText('Folder name', 255),
};

const giSchema = z.object({
  ...sharedFields,
  kind: z.literal(TRANSACTION_KINDS.GI),
  lob: objectId('line of business'),
  clientGst: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(GST_PATTERN, 'Client GST is not a valid GST number')
      .optional(),
  ),
  vehicleNo: optionalText('Vehicle number', 20),
  maker: optionalText('Maker', 60),
  model: optionalText('Model', 60),
  mfgDate: optionalDate('MFG date'),
  ncb: z.preprocess(
    emptyToUndefined,
    z
      .number({ invalid_type_error: 'NCB must be a number' })
      .min(0, 'NCB cannot be negative')
      .max(100, 'NCB cannot be more than 100')
      .optional(),
  ),
  policyPeriodFrom: date('Policy period from'),
  policyPeriodTo: date('Policy period to'),
  odPremium: amount('OD premium').default(0),
  thirdPartyCover: amount('Third-party cover').default(0),
  agentStampDuty: amount('Agent stamp duty').default(0),
  commission: giCommission.optional(),
});

const liSchema = z.object({
  ...sharedFields,
  kind: z.literal(TRANSACTION_KINDS.LI),
  policyType: objectId('type of policy'),
  dateOfBirth: date('Date of birth'),
  commencementDate: date('Date of commencement'),
  paymentTermYears: years('Payment term'),
  policyTermYears: years('Policy term'),
  frequency: z.enum(FREQUENCIES, { message: `Frequency must be one of: ${FREQUENCIES.join(', ')}` }),
  nextDueDate: optionalDate('Next due date'),
  actualPaymentDate: date('Actual payment date'),
  premiumPerMonth: amount('Premium per month'),
  sumAssured: amount('Sum assured'),
  commission: liCommission.optional(),
});

const validateTransaction = (transaction, ctx) => {
    const addIssue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });

    if (transaction.kind === TRANSACTION_KINDS.GI) {
      const { odPremium, thirdPartyCover, agentStampDuty, netPremium } = transaction;
      if (netPremium.toFixed(2) !== (odPremium + thirdPartyCover + agentStampDuty).toFixed(2)) {
        addIssue('netPremium', 'Net premium must equal OD premium + third-party cover + agent stamp duty');
      }
      if (transaction.policyPeriodTo < transaction.policyPeriodFrom) {
        addIssue('policyPeriodTo', 'Policy period end must be on or after its start');
      }
    }

    if (transaction.kind === TRANSACTION_KINDS.LI && transaction.commencementDate < transaction.dateOfBirth) {
      addIssue('commencementDate', 'Date of commencement cannot be before date of birth');
    }

    if (transaction.premium.toFixed(2) !== (transaction.netPremium + transaction.addOn + transaction.gst).toFixed(2)) {
      addIssue('premium', 'Gross premium must equal net premium + Add On + GST');
    }

    if (PERSON_SOURCES.includes(transaction.source)) {
      if (!transaction.bqp) {
        addIssue('bqp', `BQP is required when the source is ${transaction.source}`);
      }
      if (!transaction.agent) {
        addIssue('agent', `A person is required when the source is ${transaction.source}`);
      }
    }
  };

// Used to create a transaction and to update one (a full replacement of its fields).
export const transactionBodySchema = z
  .discriminatedUnion('kind', [giSchema, liSchema], {
    errorMap: () => ({ message: `Kind must be one of: ${Object.values(TRANSACTION_KINDS).join(', ')}` }),
  })
  .superRefine(validateTransaction)
  .transform((transaction) =>
    PERSON_SOURCES.includes(transaction.source) ? transaction : { ...transaction, agent: undefined },
  );

// Financial corrections are intentionally separate from routine policy edits.
// They require an updated commission and an audit reason.
export const commissionCorrectionBodySchema = z
  .discriminatedUnion('kind', [
    giSchema.extend({
      commission: giCommission,
      correctionReason: text('Correction reason', 500),
      expectedVersion: z.coerce.number().int().min(0, 'Workflow version must be zero or greater'),
    }),
    liSchema.extend({
      commission: liCommission,
      correctionReason: text('Correction reason', 500),
      expectedVersion: z.coerce.number().int().min(0, 'Workflow version must be zero or greater'),
    }),
  ])
  .superRefine(validateTransaction)
  .transform((transaction) =>
    PERSON_SOURCES.includes(transaction.source) ? transaction : { ...transaction, agent: undefined },
  );

// `kind` picks the GI or LI reading; `department` is the transaction's department.
export const extractPolicyBodySchema = z
  .object({
    department: objectId('department'),
    kind: z.enum(Object.values(TRANSACTION_KINDS), {
      message: `Kind must be one of: ${Object.values(TRANSACTION_KINDS).join(', ')}`,
    }),
  })
  .strict();

export const transactionParamsSchema = z.object({ id: objectId('policy') }).strict();

export const policyActivityQuerySchema = z
  .object({
    before: activityCursorDate.optional(),
    beforeId: objectId('Activity cursor').optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (Boolean(value.before) !== Boolean(value.beforeId))
      ctx.addIssue({ code: 'custom', message: 'Activity cursor date and id must be supplied together' });
  });

export const commissionEntryQuerySchema = z.object({
  tab: z.enum(['pending-entry', 'completed-entry', 'received', 'reminder']).default('pending-entry'),
  approvalStatus: z.enum(COMMISSION_APPROVAL_STATUSES).optional(),
  commissionStatus: z.enum(COMMISSION_PAYMENT_STATUSES).optional(),
  kind: z.enum(Object.values(TRANSACTION_KINDS)).optional(),
  department: objectId('department').optional(),
  branch: objectId('branch').optional(),
  insurer: objectId('insurer').optional(),
  businessType: objectId('business type').optional(),
  lob: objectId('line of business').optional(),
  policyType: objectId('type of policy').optional(),
  groupName: objectId('group name').optional(),
  bqp: objectId('Broker Qualified Person').optional(),
  agent: objectId('agent').optional(),
  productType: z.string().trim().min(1).max(100).optional(),
  source: sourceSchema.optional(),
  from: date('From date').optional(),
  to: date('To date').optional(),
  reminderFrom: date('Reminder from date').optional(),
  reminderTo: date('Reminder to date').optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

const workflowText = (label, max) => z.preprocess(emptyToUndefined, text(label, max).optional());

export const commissionWorkflowBodySchema = z.object({
  expectedVersion: z.coerce.number().int().min(0, 'Workflow version must be zero or greater'),
  approvalStatus: z.enum(COMMISSION_APPROVAL_STATUSES).optional(),
  insurerApprovalReference: workflowText('Insurer approval reference', 100),
  paymentStatus: z.enum(COMMISSION_PAYMENT_STATUSES).optional(),
  paymentReference: workflowText('Payment reference', 100),
  receivedDate: optionalDate('Payment received date'),
  paymentAmount: z.coerce.number().min(0, 'Payment amount cannot be negative').optional(),
  reminderDate: optionalDate('Reminder date'),
  reminderNote: workflowText('Reminder note', 500),
  remarks: workflowText('Remarks', 500),
  commission: z.union([giCommission, liCommission]).optional(),
}).strict();

export const listTransactionsQuerySchema = z
  .object({
    kind: z.enum(Object.values(TRANSACTION_KINDS)).optional(),
    department: objectId('department').optional(),
    branch: objectId('branch').optional(),
    insurer: objectId('insurer').optional(),
    businessType: objectId('business type').optional(),
  lob: objectId('line of business').optional(),
  policyType: objectId('type of policy').optional(),
    groupName: objectId('group name').optional(),
    bqp: objectId('Broker Qualified Person').optional(),
    agent: objectId('agent').optional(),
    productType: z.string().trim().min(1).max(100).optional(),
    source: sourceSchema.optional(),
    from: date('From date').optional(),
    to: date('To date').optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
