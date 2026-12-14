import { z } from 'zod';
import { date, sourceSchema } from './transaction.validator.js';
import { objectId } from './common.validator.js';

// Every report is for one department and an optional policy-date range, and can be narrowed by branch, LOB,
// insurer, business type, agent or source.
export const reportQuerySchema = z
  .object({
    department: objectId('department'),
    from: date('From date').optional(),
    to: date('To date').optional(),
    branch: objectId('branch').optional(),
    lob: objectId('line of business').optional(),
    policyType: objectId('type of policy').optional(),
    insurer: objectId('insurer').optional(),
    businessType: objectId('business type').optional(),
    agent: objectId('agent').optional(),
    groupName: objectId('group name').optional(),
    bqp: objectId('Broker Qualified Person').optional(),
    // Plain transaction fields, not master-item ids. Used by the shared report filter bar and dashboard drill-down links.
    source: sourceSchema.optional(),
    productType: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine(({ from, to }) => !from || !to || to >= from, {
    path: ['to'],
    message: 'To date must be on or after the from date',
  });
