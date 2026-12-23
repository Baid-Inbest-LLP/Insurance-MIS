import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import * as importService from '../services/master-import.service.js';

const options = (req) => ({
  resource: req.validated.params.resource,
  departmentId: req.body?.departmentId || req.query.departmentId,
  slug: req.body?.slug || req.query.slug,
  type: req.body?.type || req.query.type,
});

export const preview = asyncHandler(async (req, res) => {
  const result = await importService.previewImport({ ...options(req), buffer: req.file?.buffer });
  ApiResponse.success(res, result, 'Control Centre import preview ready');
});

export const confirm = asyncHandler(async (req, res) => {
  const result = await importService.confirmImport({ ...options(req), rows: req.body.rows });
  ApiResponse.success(res, result, 'Control Centre records imported');
});
