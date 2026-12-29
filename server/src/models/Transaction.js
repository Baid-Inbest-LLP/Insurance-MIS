import mongoose from 'mongoose';
import {
  COMMISSION_APPROVAL_STATUSES,
  COMMISSION_ENTRY_STATUSES,
  COMMISSION_PAYMENT_STATUSES,
  COMMISSION_STATUSES,
  FREQUENCIES,
  SOURCES,
  TRANSACTION_KINDS,
} from '../constants/transactions.js';

const { ObjectId } = mongoose.Schema.Types;

const amount = (options = {}) => ({ type: Number, required: true, min: 0, ...options });

// Master list items are embedded in a `masters` document, so they are stored as plain ids.
const masterItemId = (options = {}) => ({ type: ObjectId, required: true, ...options });

const percentage = () => ({ type: Number, required: true, min: 0, max: 100 });
const commissionStatus = { type: String, enum: COMMISSION_STATUSES, required: true };

const commissionPaymentSchema = new mongoose.Schema(
  {
    amount: amount(),
    receivedDate: { type: Date, required: true },
    paymentReference: { type: String, trim: true, maxlength: 100, required: true },
    remarks: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true, strict: 'throw' },
);

// Stored separately from the amount subdocuments: a policy can wait for insurer
// approval before there is an amount to enter.
const commissionWorkflowSchema = new mongoose.Schema(
  {
    approvalStatus: { type: String, enum: COMMISSION_APPROVAL_STATUSES, default: 'pending_approval', required: true },
    entryStatus: { type: String, enum: COMMISSION_ENTRY_STATUSES, default: 'not_entered', required: true },
    paymentStatus: { type: String, enum: COMMISSION_PAYMENT_STATUSES, default: null },
    version: { type: Number, min: 0, default: 0, required: true },
    approvalDate: { type: Date, default: null },
    insurerApprovalReference: { type: String, trim: true, maxlength: 100 },
    entryDate: { type: Date, default: null },
    enteredBy: { type: ObjectId, ref: 'User', default: null },
    receivedDate: { type: Date, default: null },
    paymentReference: { type: String, trim: true, maxlength: 100 },
    payments: { type: [commissionPaymentSchema], default: [] },
    receivedAmount: { type: Number, min: 0, default: 0 },
    outstandingAmount: { type: Number, min: 0, default: 0 },
    reminderDate: { type: Date, default: null },
    reminderNote: { type: String, trim: true, maxlength: 500 },
    lastReminderDate: { type: Date, default: null },
    remarks: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false, strict: 'throw' },
);

const commissionWorkflowHistorySchema = new mongoose.Schema(
  {
    action: { type: String, enum: ['approval', 'commission-entry', 'payment', 'correction', 'note'], required: true },
    changedBy: { type: ObjectId, ref: 'User', required: true },
    changedAt: { type: Date, required: true, default: Date.now },
    reason: { type: String, trim: true, maxlength: 500 },
    before: { type: mongoose.Schema.Types.Mixed, required: true },
    after: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { _id: false, strict: 'throw' },
);

// Legacy policy-level audit shape, retained only for backwards compatibility
// while existing documents are moved into the PolicyActivity collection.
const auditChangeSchema = new mongoose.Schema(
  {
    field: { type: String, required: true, maxlength: 100 },
    before: { type: String, default: null },
    after: { type: String, default: null },
  },
  { _id: false, strict: 'throw' },
);

const auditHistorySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: [
        'policy-created',
        'policy-updated',
        'policy-deleted',
        'commission-approval',
        'commission-entry',
        'commission-payment',
        'policy-commission-correction',
        'commission-note',
      ],
      required: true,
    },
    changedBy: { type: ObjectId, ref: 'User', required: true },
    changedAt: { type: Date, required: true, default: Date.now },
    reason: { type: String, trim: true, maxlength: 500 },
    changes: { type: [auditChangeSchema], default: [] },
  },
  { _id: false, strict: 'throw' },
);

// One collection for GI and LI; `kind` picks the extra fields.
const transactionSchema = new mongoose.Schema(
  {
    department: { type: ObjectId, ref: 'Department', required: true },
    branch: { type: ObjectId, ref: 'Branch', required: true },
    insurerAddress: { type: String, required: true, trim: true, maxlength: 250 },
    officeCode: { type: String, trim: true, maxlength: 30 },

    policyDate: { type: Date, required: true },
    entryDate: { type: Date, required: true, default: Date.now },
    policyNo: { type: String, required: true, trim: true, uppercase: true, maxlength: 60 },
    clientName: { type: String, required: true, trim: true, uppercase: true, maxlength: 120 },

    insurer: masterItemId(),
    businessType: masterItemId(),
    lob: masterItemId({ required: false }),
    policyType: masterItemId({ required: false }),
    // Optional, department-controlled attribution values. They are optional so
    // existing policies remain valid after the feature is enabled.
    groupName: masterItemId({ required: false }),
    bqp: masterItemId({ required: false }),
    // The plan or product name, typed in by hand.
    productType: { type: String, trim: true, maxlength: 100 },
    agent: { type: ObjectId, ref: 'Agent' },
    source: { type: String, enum: SOURCES, required: true },

    netPremium: amount(),
    addOn: amount({ required: false, default: 0 }),
    gst: amount(),
    premium: amount(),
    reference: { type: String, trim: true, maxlength: 200 },
    fileName: { type: String, trim: true, maxlength: 255 },
    folderName: { type: String, trim: true, maxlength: 255 },

    createdBy: { type: ObjectId, ref: 'User', required: true },
    updatedBy: { type: ObjectId, ref: 'User' },
    deletedAt: { type: Date, default: null },
    // Do not apply a schema default here: old records must remain distinguishable
    // from new workflow records until the migration has run.
    commissionWorkflow: { type: commissionWorkflowSchema, default: undefined },
    // Legacy embedded history is retained only so existing records can be
    // displayed and migrated. New activity is stored in PolicyActivity.
    commissionWorkflowHistory: { type: [commissionWorkflowHistorySchema], default: [] },
    auditHistory: { type: [auditHistorySchema], default: [] },
  },
  { timestamps: true, strict: 'throw', discriminatorKey: 'kind' },
);

// Policy numbers are not globally unique: renewals, endorsements, and imported
// records may legitimately reuse the same number. Keep search/filter indexes
// below, but do not reject a save because another policy has the same number.
transactionSchema.index({ department: 1, policyDate: -1 });
transactionSchema.index({ insurer: 1, policyDate: -1 });
transactionSchema.index({ lob: 1, policyDate: -1 });
transactionSchema.index({ agent: 1, policyDate: -1 });
transactionSchema.index({ branch: 1, policyDate: -1 });
transactionSchema.index({ createdAt: -1, _id: -1 });

// Commission is optional on a transaction. Amounts and percentages are entered by hand, so both are stored.

const giCommissionSchema = new mongoose.Schema(
  {
    odCommission: amount(),
    tpCommission: amount(),
    totalCommission: amount(),
    odCommissionPercent: percentage(),
    tpCommissionPercent: percentage(),
    totalCommissionPercent: percentage(),
    status: commissionStatus,
  },
  { _id: false, strict: 'throw' },
);

const liCommissionSchema = new mongoose.Schema(
  { amount: amount(), percent: percentage(), status: commissionStatus },
  { _id: false, strict: 'throw' },
);

const giSchema = new mongoose.Schema(
  {
    clientGst: { type: String, trim: true, uppercase: true, maxlength: 15 },
    vehicleNo: { type: String, trim: true, uppercase: true, maxlength: 20 },
    maker: { type: String, trim: true, maxlength: 60 },
    model: { type: String, trim: true, maxlength: 60 },
    mfgDate: { type: Date },
    ncb: { type: Number, min: 0, max: 100 },
    policyPeriodFrom: { type: Date, required: true },
    policyPeriodTo: { type: Date, required: true },
    odPremium: amount({ required: false, default: 0 }),
    thirdPartyCover: amount({ required: false, default: 0 }),
    agentStampDuty: amount({ required: false, default: 0 }),
    commission: { type: giCommissionSchema },
  },
  { strict: 'throw' },
);

const liSchema = new mongoose.Schema(
  {
    dateOfBirth: { type: Date, required: true },
    commencementDate: { type: Date, required: true },
    paymentTermYears: { type: Number, required: true, min: 1, validate: Number.isInteger },
    policyTermYears: { type: Number, required: true, min: 1, validate: Number.isInteger },
    frequency: { type: String, enum: FREQUENCIES, required: true },
    nextDueDate: { type: Date },
    actualPaymentDate: { type: Date, required: true },
    premiumPerMonth: amount(),
    sumAssured: amount(),
    commission: { type: liCommissionSchema },
  },
  { strict: 'throw' },
);

export const Transaction = mongoose.model('Transaction', transactionSchema);
export const GiTransaction = Transaction.discriminator('GiTransaction', giSchema, {
  value: TRANSACTION_KINDS.GI,
});
export const LiTransaction = Transaction.discriminator('LiTransaction', liSchema, {
  value: TRANSACTION_KINDS.LI,
});
