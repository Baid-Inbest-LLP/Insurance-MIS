// One-time, idempotent migration of embedded policy history.
// Run: pnpm --filter server migrate:policy-activity
import mongoose from "mongoose";
import { connectDatabase } from "../config/database.js";
import { PolicyActivity, Transaction } from "../models/index.js";

const WORKFLOW_ACTIONS = {
  approval: "commission-approval",
  "commission-entry": "commission-entry",
  payment: "commission-payment",
  correction: "policy-commission-correction",
  note: "commission-note",
};

// Recent versions wrote both a structured audit entry and the older workflow
// snapshot for the same action. Keep the richer audit entry and avoid creating
// a duplicate activity during migration.
const hasEquivalentAuditEntry = (auditHistory, workflowEntry, action) =>
  auditHistory.some(
    (auditEntry) =>
      auditEntry.action === action &&
      new Date(auditEntry.changedAt).getTime() === new Date(workflowEntry.changedAt).getTime(),
  );

const migrateTransaction = async (transaction) => {
  const auditHistory = transaction.auditHistory ?? [];
  const workflowHistory = transaction.commissionWorkflowHistory ?? [];
  const operations = [];

  auditHistory.forEach((entry, index) => {
    operations.push({
      updateOne: {
        filter: { transaction: transaction._id, legacyKey: `audit:${index}` },
        update: {
          $setOnInsert: {
            transaction: transaction._id,
            action: entry.action,
            changedBy: entry.changedBy,
            changedAt: entry.changedAt,
            reason: entry.reason,
            changes: entry.changes ?? [],
            legacyKey: `audit:${index}`,
          },
        },
        upsert: true,
      },
    });
  });

  workflowHistory.forEach((entry, index) => {
    const action = WORKFLOW_ACTIONS[entry.action];
    if (!action || hasEquivalentAuditEntry(auditHistory, entry, action)) return;
    operations.push({
      updateOne: {
        filter: { transaction: transaction._id, legacyKey: `workflow:${index}` },
        update: {
          $setOnInsert: {
            transaction: transaction._id,
            action,
            changedBy: entry.changedBy,
            changedAt: entry.changedAt,
            reason: entry.reason,
            before: entry.before,
            after: entry.after,
            legacy: true,
            legacyKey: `workflow:${index}`,
          },
        },
        upsert: true,
      },
    });
  });

  if (operations.length) await PolicyActivity.bulkWrite(operations, { ordered: false });
  await Transaction.updateOne(
    { _id: transaction._id },
    { $set: { auditHistory: [], commissionWorkflowHistory: [] } },
  );
  return operations.length;
};

const run = async () => {
  await connectDatabase();
  let transactions = 0;
  let activities = 0;
  const cursor = Transaction.find({
    $or: [
      { "auditHistory.0": { $exists: true } },
      { "commissionWorkflowHistory.0": { $exists: true } },
    ],
  }).lean().cursor();

  for await (const transaction of cursor) {
    activities += await migrateTransaction(transaction);
    transactions += 1;
  }

  console.log(`Policy activity migration complete: ${activities} activities moved from ${transactions} policies.`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
