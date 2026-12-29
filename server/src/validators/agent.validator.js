import { z } from 'zod';
import { objectId } from './common.validator.js';

const emptyToUndefined = (value) => value === '' || value === null ? undefined : value;

const agentNameSchema = z
  .string({ required_error: 'Name is required', invalid_type_error: 'Name must be a string' })
  .trim()
  .min(1, 'Name is required')
  .max(120, 'Name must not exceed 120 characters')
  .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), {
    message: 'Name contains invalid characters',
  });

const isActiveSchema = z.boolean({ invalid_type_error: 'isActive must be a boolean' });
const agentTypeSchema = z.enum(['agent', 'sales'], {
  message: 'Type must be Agent or Sales',
});
const bqpSchema = z
  .string({ invalid_type_error: 'BQP must be a string' })
  .trim()
  .min(1, 'BQP is required')
  .max(120, 'BQP must not exceed 120 characters');
const optionalBqpId = z.preprocess(emptyToUndefined, objectId('BQP').optional());
const optionalBqpDepartmentId = z.preprocess(emptyToUndefined, objectId('BQP department').optional());

export const createAgentSchema = z
  .object({ name: agentNameSchema, type: agentTypeSchema.optional(), reference: z.string().trim().max(200).optional(), bqp: bqpSchema.optional(), bqpId: optionalBqpId, bqpDepartmentId: optionalBqpDepartmentId, clearBqp: z.boolean().optional(), isActive: isActiveSchema.optional() })
  .strict();

export const updateAgentSchema = z
  .object({ name: agentNameSchema.optional(), type: agentTypeSchema.optional(), reference: z.string().trim().max(200).optional(), bqp: bqpSchema.optional(), bqpId: optionalBqpId, bqpDepartmentId: optionalBqpDepartmentId, clearBqp: z.boolean().optional(), isActive: isActiveSchema.optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide a name or active status to update',
  });

export const agentParamsSchema = z.object({ id: objectId('agent') }).strict();

export const agentsQuerySchema = z
  .object({ activeOnly: z.enum(['true', 'false']).optional() })
  .strict();
