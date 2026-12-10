import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

// Activity records are intentionally stored outside Transaction. A busy policy
// can be corrected and processed many times without making the policy document
// unbounded or approaching MongoDB's document-size limit.
const changeSchema = new mongoose.Schema(
  {
    field: { type: String, required: true, maxlength: 100 },
    before: { type: String, default: null },
    after: { type: String, default: null },
  },
  { _id: false, strict: "throw" },
);

export const POLICY_ACTIVITY_ACTIONS = [
  "policy-created",
  "policy-updated",
  "policy-deleted",
  "commission-approval",
  "commission-approval-entry",
  "commission-entry",
  "commission-payment",
  "policy-commission-correction",
  "commission-note",
];

const policyActivitySchema = new mongoose.Schema(
  {
    transaction: {
      type: ObjectId,
      ref: "Transaction",
      required: true,
      index: true,
    },
    action: { type: String, enum: POLICY_ACTIVITY_ACTIONS, required: true },
    changedBy: { type: ObjectId, ref: "User", required: true },
    changedAt: { type: Date, required: true, default: Date.now },
    reason: { type: String, trim: true, maxlength: 500 },
    changes: { type: [changeSchema], default: [] },

    // These snapshots are used only while importing old workflow history.
    // New activities use the compact, user-facing `changes` array.
    before: { type: mongoose.Schema.Types.Mixed, default: undefined },
    after: { type: mongoose.Schema.Types.Mixed, default: undefined },
    legacy: { type: Boolean, default: false },
    // A stable import key makes the one-time migration safe to rerun.
    legacyKey: { type: String, select: false },
  },
  { timestamps: false, strict: "throw" },
);

policyActivitySchema.index({ transaction: 1, changedAt: -1, _id: -1 });
policyActivitySchema.index(
  { transaction: 1, legacyKey: 1 },
  { unique: true, partialFilterExpression: { legacyKey: { $type: "string" } } },
);

// Keep the Mongo collection name explicit for operational visibility.
export const PolicyActivity = mongoose.model(
  "PolicyActivity",
  policyActivitySchema,
  "PolicyActivity",
);
