import ExcelJS from 'exceljs';
import { Agent, Branch, Company, Department, LocationCity, Master } from '../models/index.js';
import { MASTER_SLUGS } from '../constants/masterSlugs.js';
import { ApiError } from '../utils/ApiError.js';
import * as masterValueService from './master-value.service.js';

const MAX_ROWS = 5000;
const normalize = (value) => String(value ?? '').trim();
const key = (value) => normalize(value).toLowerCase();
const booleanValue = (value, fallback = true) => {
  if (value === undefined || value === null || normalize(value) === '') return fallback;
  const valueKey = key(value);
  if (['true', 'yes', 'y', '1', 'active'].includes(valueKey)) return true;
  if (['false', 'no', 'n', '0', 'inactive'].includes(valueKey)) return false;
  return null;
};

const RESOURCE_CONFIG = {
  agents: {
    columns: ['Name', 'BQP', 'Is Active'],
    required: ['Name', 'BQP'],
  },
  departments: {
    columns: ['Name', 'Code', 'Is Active'],
    required: ['Name', 'Code'],
  },
  branches: {
    columns: ['Company', 'Company Code', 'Branch Label', 'Branch Name', 'Branch Code', 'City', 'State', 'Zip Code', 'Country', 'Is Default', 'Is Active'],
    required: ['Company', 'Branch Label', 'Branch Name', 'City'],
  },
  catalog: {
    columns: ['Name', 'Is Active'],
    required: ['Name'],
  },
};

const getConfig = (resource) => {
  const config = RESOURCE_CONFIG[resource];
  if (!config) throw ApiError.badRequest('Unsupported Control Centre import type');
  return config;
};

const readRows = async (buffer) => {
  if (!buffer) throw ApiError.badRequest('Excel file is required');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw ApiError.badRequest('The workbook does not contain a worksheet');

  const headers = worksheet.getRow(1).values.slice(1).map(normalize);
  if (!headers.length || headers.every((header) => !header)) throw ApiError.badRequest('The first row must contain column headings');
  const rows = [];
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = row.values.slice(1);
    if (values.every((value) => normalize(value) === '')) return;
    const data = Object.fromEntries(headers.map((header, index) => [header, normalize(values[index])]));
    rows.push({ rowNumber, data });
  });
  if (rows.length > MAX_ROWS) throw ApiError.badRequest(`Import cannot exceed ${MAX_ROWS} rows`);
  return { headers, rows };
};

const validateHeaders = (headers, config) => {
  const normalizedHeaders = headers.map(key);
  const expected = config.columns.map(key);
  const missing = config.required.filter((header) => !normalizedHeaders.includes(key(header)));
  const unknown = headers.filter((header) => header && !expected.includes(key(header)));
  if (missing.length) throw ApiError.badRequest('Required columns are missing', [{ field: 'file', message: missing.join(', ') }]);
  return { unknown };
};

const get = (data, label) => {
  const target = key(label);
  const entry = Object.entries(data).find(([name]) => key(name) === target);
  return entry?.[1] ?? '';
};

const duplicateInRows = (rows, value, field) => rows.some((row) => row.data[field] === value);

const validateAgentRows = async (rows, { type: selectedType } = {}) => {
  const [liveAgents, bqpMasters] = await Promise.all([
    Agent.find({ deletedAt: null }).select('name type').lean(),
    Master.find({ slug: 'bqp' }).select('department items.name items._id items.isActive items.deletedAt').lean(),
  ]);
  const names = new Set(liveAgents.map((agent) => `${key(agent.name)}|${key(agent.type || 'agent')}`));
  const bqpMatches = new Map();
  for (const master of bqpMasters) {
    for (const item of master.items ?? []) {
      if (item.isActive && !item.deletedAt && item.name) {
        const nameKey = key(item.name);
        const matches = bqpMatches.get(nameKey) ?? [];
        matches.push({ bqpId: item._id, bqpDepartmentId: master.department, bqp: item.name });
        bqpMatches.set(nameKey, matches);
      }
    }
  }
  const fileNames = new Set();
  return rows.map((row) => {
    const data = row.data;
    const errors = [];
    const name = normalize(get(data, 'Name'));
    const type = key(selectedType || get(data, 'Agent Type') || 'agent');
    const bqp = normalize(get(data, 'BQP'));
    const bqpOptions = bqpMatches.get(key(bqp)) ?? [];
    const active = booleanValue(get(data, 'Is Active'));
    if (!name) errors.push('Name is required');
    if (!bqp) errors.push('BQP is required');
    if (!['agent', 'sales'].includes(type)) errors.push('Agent Type must be Agent or Sales');
    if (active === null) errors.push('Is Active must be Yes or No');
    if (bqp && bqpOptions.length === 0) errors.push('BQP was not found in the active BQP master list');
    if (bqpOptions.length > 1) errors.push('BQP name is ambiguous across departments');
    const nameTypeKey = `${key(name)}|${type}`;
    if (names.has(nameTypeKey)) errors.push('This name already exists in the same category');
    if (fileNames.has(nameTypeKey)) errors.push('Duplicate name in this file for the same category');
    fileNames.add(nameTypeKey);
    const selectedBqp = bqpOptions[0];
    return { ...row, normalized: { name, type, reference: normalize(get(data, 'Reference')), ...(selectedBqp ?? { bqp }), isActive: active ?? true }, errors };
  });
};

const validateDepartmentRows = async (rows) => {
  const existing = await Department.find().select('name code').lean();
  const names = new Set(existing.map((item) => key(item.name)));
  const codes = new Set(existing.map((item) => key(item.code)));
  const fileNames = new Set();
  const fileCodes = new Set();
  return rows.map((row, index) => {
    const data = row.data;
    const errors = [];
    const name = normalize(get(data, 'Name'));
    const code = normalize(get(data, 'Code')).toUpperCase();
    const active = booleanValue(get(data, 'Is Active'));
    if (!name) errors.push('Name is required');
    if (!code) errors.push('Code is required');
    if (code && !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code)) errors.push('Code contains invalid characters');
    if (names.has(key(name))) errors.push('Department name already exists');
    if (codes.has(key(code))) errors.push('Department code already exists');
    if (fileNames.has(key(name)) || fileCodes.has(key(code))) errors.push('Duplicate department in this file');
    fileNames.add(key(name));
    fileCodes.add(key(code));
    return { ...row, normalized: { name, code, isActive: active ?? true }, errors };
  });
};

const validateBranchRows = async (rows) => {
  const [companies, cities] = await Promise.all([Company.find().select('name code').lean(), LocationCity.find({ isActive: true }).select('name').lean()]);
  const companyByName = new Map(companies.map((item) => [key(item.name), item]));
  const companyByCode = new Map(companies.filter((item) => item.code).map((item) => [key(item.code), item]));
  const cityByName = new Map(cities.map((item) => [key(item.name), item]));
  return rows.map((row) => {
    const data = row.data;
    const errors = [];
    const company = companyByCode.get(key(get(data, 'Company Code'))) || companyByName.get(key(get(data, 'Company')));
    const city = cityByName.get(key(get(data, 'City')));
    const label = normalize(get(data, 'Branch Label'));
    const name = normalize(get(data, 'Branch Name'));
    const code = normalize(get(data, 'Branch Code'));
    const active = booleanValue(get(data, 'Is Active'));
    const isDefault = booleanValue(get(data, 'Is Default'), false);
    if (!company) errors.push('Company or Company Code was not found');
    if (!label) errors.push('Branch Label is required');
    if (!name) errors.push('Branch Name is required');
    if (!city) errors.push('Active city was not found');
    if (active === null || isDefault === null) errors.push('Is Active and Is Default must be Yes or No');
    return { ...row, normalized: { company: company?._id, label, name, code, city: city?._id, state: normalize(get(data, 'State')), zipCode: normalize(get(data, 'Zip Code')), country: normalize(get(data, 'Country')) || 'India', isDefault: isDefault ?? false, isActive: active ?? true }, errors };
  });
};

const validateCatalogRows = async (rows, { departmentId, slug }) => {
  if (!departmentId || !slug || !MASTER_SLUGS.includes(slug)) throw ApiError.badRequest('A valid department and catalog are required');
  const master = await Master.findOne({ department: departmentId, slug }).lean();
  const names = new Set((master?.items ?? []).filter((item) => !item.deletedAt).map((item) => key(item.name)));
  const fileNames = new Set();
  return rows.map((row, index) => {
    const name = normalize(get(row.data, 'Name'));
    const active = booleanValue(get(row.data, 'Is Active'));
    const errors = [];
    if (!name) errors.push('Name is required');
    if (active === null) errors.push('Is Active must be Yes or No');
    if (names.has(key(name))) errors.push('This item already exists');
    if (fileNames.has(key(name))) errors.push('Duplicate item in this file');
    fileNames.add(key(name));
    return { ...row, normalized: { name, isActive: active ?? true }, errors };
  });
};

const validateRows = async (resource, rows, options = {}) => {
  if (resource === 'agents') return validateAgentRows(rows, options);
  if (resource === 'departments') return validateDepartmentRows(rows);
  if (resource === 'branches') return validateBranchRows(rows);
  return validateCatalogRows(rows, options);
};

export const previewImport = async ({ resource, buffer, departmentId, slug, type }) => {
  const config = getConfig(resource);
  const parsed = await readRows(buffer);
  const headerInfo = validateHeaders(parsed.headers, config);
  const rows = await validateRows(resource, parsed.rows, { departmentId, slug, type });
  return {
    resource,
    headers: parsed.headers,
    unknownHeaders: headerInfo.unknown,
    totalRows: rows.length,
    validRows: rows.filter((row) => row.errors.length === 0).length,
    invalidRows: rows.filter((row) => row.errors.length > 0).length,
    valid: rows.every((row) => row.errors.length === 0),
    rows: rows.map(({ rowNumber, data, normalized, errors }) => ({ rowNumber, data, normalized, errors })),
  };
};

export const confirmImport = async ({ resource, rows, departmentId, slug, type }) => {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS) throw ApiError.badRequest('Import rows are required and must be within the row limit');
  const validated = await validateRows(resource, rows.map((row, index) => ({ rowNumber: row.rowNumber || index + 2, data: row.data || row })), { departmentId, slug, type });
  const invalid = validated.filter((row) => row.errors.length > 0);
  if (invalid.length) throw ApiError.badRequest('Import validation failed', invalid.map((row) => ({ field: `row ${row.rowNumber}`, message: row.errors.join('; ') })));

  if (resource === 'agents') await Agent.insertMany(validated.map((row) => row.normalized));
  else if (resource === 'departments') await Department.insertMany(validated.map((row) => row.normalized));
  else if (resource === 'branches') await Branch.insertMany(validated.map((row) => row.normalized));
  else {
    for (const row of validated) await masterValueService.createItem({ departmentId, slug, ...row.normalized });
  }
  return { resource, importedRows: validated.length };
};
