import { z } from 'zod';
import { date } from './transaction.validator.js';
import { objectId } from './common.validator.js';
import { SOURCES } from '../constants/transactions.js';
import { TRANSACTION_KINDS } from '../constants/transactions.js';

export const DASHBOARD_SECTIONS = ['overview', 'monthly', 'products', 'companies', 'sources', 'offices', 'business-types', 'recent', 'years', 'commission-status', 'monthly-commission', 'od-tp-commission'];

// Dashboard filters are deliberately optional.  The server derives the user's
// permitted departments from their authenticated account; this optional value
// only narrows that already-authorised scope.
export const dashboardQuerySchema = z
  .object({
    department: objectId('department').optional(),
    kind: z.enum(Object.values(TRANSACTION_KINDS)).optional(),
    from: date('From date').optional(),
    to: date('To date').optional(),
    branch: objectId('branch').optional(),
    lob: objectId('line of business').optional(),
    insurer: objectId('insurer').optional(),
    businessType: objectId('business type').optional(),
    agent: objectId('agent').optional(),
    groupName: objectId('group name').optional(),
    bqp: objectId('Broker Qualified Person').optional(),
    source: z.enum(SOURCES, { message: `Source must be one of: ${SOURCES.join(', ')}` }).optional(),
    productType: z.string().trim().min(1).max(100).optional(),
    section: z.enum(DASHBOARD_SECTIONS, { required_error: 'Dashboard section is required' }),
  })
  .strict()
  .refine(({ from, to }) => !from || !to || to >= from, {
    path: ['to'],
    message: 'To date must be on or after the from date',
  });
