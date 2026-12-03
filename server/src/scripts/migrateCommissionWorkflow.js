// One-time, idempotent migration for records created before commissionWorkflow.
// Run: pnpm --filter server migrate:commission-workflow
import mongoose from 'mongoose';
import { connectDatabase } from '../config/database.js';
import { Transaction } from '../models/Transaction.js';

const missingWorkflow = { $or: [{ commissionWorkflow: { $exists: false } }, { 'commissionWorkflow.approvalStatus': { $exists: false } }] };

const run = async () => {
  await connectDatabase();
  const pendingApproval = await Transaction.updateMany(
    { ...missingWorkflow, commission: { $exists: false } },
    { $set: { commissionWorkflow: { approvalStatus: 'pending_approval', entryStatus: 'not_entered', paymentStatus: null } } },
  );
  const paymentPending = await Transaction.updateMany(
    { ...missingWorkflow, 'commission.status': 'pending' },
    { $set: { commissionWorkflow: { approvalStatus: 'approved', entryStatus: 'entered', paymentStatus: 'pending_payment' } } },
  );
  const received = await Transaction.updateMany(
    { ...missingWorkflow, 'commission.status': 'received' },
    { $set: { commissionWorkflow: { approvalStatus: 'approved', entryStatus: 'entered', paymentStatus: 'received' } } },
  );
  console.log(`Commission workflow migration complete: ${pendingApproval.modifiedCount} awaiting approval, ${paymentPending.modifiedCount} pending payment, ${received.modifiedCount} received.`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
