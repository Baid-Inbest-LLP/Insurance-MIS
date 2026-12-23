import { z } from 'zod';
import { objectId } from './common.validator.js';
import { MASTER_SLUGS } from '../constants/masterSlugs.js';

export const masterImportParamsSchema = z.object({
  resource: z.enum(['agents', 'departments', 'branches', 'catalog']),
}).strict();

export const masterImportBodySchema = z.object({
  rows: z.array(z.object({}).passthrough()).min(1).max(5000),
  departmentId: objectId('department').optional(),
  slug: z.enum(MASTER_SLUGS).optional(),
  type: z.enum(['agent', 'sales']).optional(),
}).strict();
