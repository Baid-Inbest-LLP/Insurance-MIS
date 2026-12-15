import { Agent, Branch, Department, Master, Transaction } from '../models/index.js';
import { MASTER_FIELDS, TRANSACTION_KINDS } from '../constants/transactions.js';
import { ROLES, isStaffRole } from '../constants/roles.js';
import { assertCanWorkIn, canViewCommission } from './transaction.service.js';
import { toObjectId } from '../utils/mongoAggregation.js';
import { getFinancialYearStart, getIndiaBusinessDate } from '../utils/financialYear.js';
import { ApiError } from '../utils/ApiError.js';

const round = (value) => Math.round(((value ?? 0) + Number.EPSILON) * 100) / 100;
const COMMISSION_AMOUNT = { $ifNull: ['$commission.totalCommission', '$commission.amount'] };
// Workflow payment status is authoritative for new entries. Fall back to the
// legacy embedded status so older records remain visible until migration is
// complete.
const COMMISSION_PAYMENT_STATUS = {
  $ifNull: ['$commissionWorkflow.paymentStatus', '$commission.status'],
};
const RECEIVED_COMMISSION_AMOUNT = {
  $cond: [{ $eq: [COMMISSION_PAYMENT_STATUS, 'received'] }, COMMISSION_AMOUNT, 0],
};
const PENDING_COMMISSION_AMOUNT = {
  $cond: [
    { $in: [COMMISSION_PAYMENT_STATUS, ['pending_payment', 'pending']] },
    COMMISSION_AMOUNT,
    0,
  ],
};
const COMPANY_COMMISSION_ROLES = new Set([ROLES.SUPERADMIN, ROLES.ADMIN, ROLES.HOD]);
const canViewCompanyCommission = (actor) => COMPANY_COMMISSION_ROLES.has(actor.role);
const NORMALIZED_CLIENT_NAME = {
  $toUpper: {
    $trim: {
      input: { $ifNull: ['$clientName', ''] },
    },
  },
};
// Product type is free text.  Use one stable key for comparisons and charts so
// legacy values such as "Motor", "motor", and " Motor " are one category
// without changing the value stored on an individual policy.
const NORMALIZED_PRODUCT_TYPE = {
  $toUpper: {
    $trim: {
      input: { $ifNull: ['$productType', ''] },
    },
  },
};

const normalizedProductType = (value) => String(value).trim().toUpperCase();

const permittedDepartmentKinds = async (actor) => {
  if (!isStaffRole(actor.role)) return new Set(Object.values(TRANSACTION_KINDS));
  const departments = await Department.find({ _id: { $in: actor.departments }, isActive: true })
    .select('code')
    .lean();
  return new Set(departments.map((department) => String(department.code).trim().toLowerCase()));
};

// Dashboard filters are query-string input, including drill-down URLs. Verify
// referenced records before aggregating so an inactive or cross-department
// value produces a useful validation error rather than a plausible empty chart.
const assertValidDashboardFilters = async ({ actor, filters }) => {
  if (filters.department) assertCanWorkIn(actor, filters.department);

  if (filters.kind) {
    const permittedKinds = await permittedDepartmentKinds(actor);
    if (!permittedKinds.has(filters.kind))
      throw ApiError.forbidden('You do not have access to this insurance type');
  }

  const requestedMasterFields = Object.keys(MASTER_FIELDS).filter((field) => Boolean(filters[field]));
  const permittedDepartmentIds = filters.department
    ? [toObjectId(filters.department)]
    : isStaffRole(actor.role)
      ? actor.departments
      : null;

  const [selectedDepartment, branch, agent, masters] = await Promise.all([
    filters.department
      ? Department.exists({ _id: filters.department, isActive: true })
      : null,
    filters.branch ? Branch.exists({ _id: filters.branch, isActive: true }) : null,
    filters.agent ? Agent.exists({ _id: filters.agent, isActive: true, deletedAt: null }) : null,
    requestedMasterFields.length
      ? Master.find({
          ...(permittedDepartmentIds && { department: { $in: permittedDepartmentIds } }),
          $or: requestedMasterFields.map((field) => ({
            slug: MASTER_FIELDS[field].slug,
            items: {
              $elemMatch: {
                _id: filters[field],
                isActive: true,
                deletedAt: null,
              },
            },
          })),
        })
          .select('department slug')
          .lean()
      : [],
  ]);

  if (filters.department && !selectedDepartment)
    throw ApiError.badRequest('Department not found or inactive');
  if (filters.branch && !branch) throw ApiError.badRequest('Branch not found or inactive');
  if (filters.agent && !agent) throw ApiError.badRequest('Agent not found or inactive');

  // Admin reports may intentionally span departments. In that case still
  // reject a master item belonging only to an inactive department.
  const activeMasterDepartments = new Set(
    (
      masters.length
        ? await Department.find({
            _id: { $in: [...new Set(masters.map((master) => master.department))] },
            isActive: true,
          })
            .select('_id')
            .lean()
        : []
    ).map((department) => String(department._id)),
  );
  const validMasterSlugs = new Set(
    masters
      .filter((master) => activeMasterDepartments.has(String(master.department)))
      .map((master) => master.slug),
  );

  for (const field of requestedMasterFields) {
    const { slug, label } = MASTER_FIELDS[field];
    if (!validMasterSlugs.has(slug))
      throw ApiError.badRequest(`${label} is not an active item of an accessible department`);
  }
};

const dashboardDateRange = (filters) => {
  const from = filters.from ?? getFinancialYearStart();
  const to = filters.to ?? getIndiaBusinessDate();
  const endExclusive = new Date(to.getTime());
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  return { from, to, endExclusive };
};

const completeMonthlySeries = (monthly, { from, to }, { includeCommission = true } = {}) => {
  const byMonth = new Map(monthly.map((row) => [`${row._id.year}-${String(row._id.month).padStart(2, '0')}`, row]));
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const lastMonth = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  const result = [];

  while (cursor <= lastMonth) {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth() + 1;
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const row = byMonth.get(key);
    result.push({
      month: key,
      policies: row?.policies ?? 0,
      premium: round(row?.premium),
      ...(includeCommission && {
        commission: round(row?.commission),
        receivedCommission: round(row?.receivedCommission),
      }),
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }

  return result;
};

const dashboardMatch = (actor, filters) => {
  if (filters.department) assertCanWorkIn(actor, filters.department);
  const { from, endExclusive } = dashboardDateRange(filters);

  return {
    deletedAt: null,
    ...(isStaffRole(actor.role) && {
      department: filters.department ? toObjectId(filters.department) : { $in: actor.departments },
    }),
    // Commission employees process the department queue, so their dashboard
    // must use the same department scope as Commission Entry. Premium staff
    // remain limited to their own policy entries.
    ...(actor.role === ROLES.EMP_PREMIUM && { createdBy: actor._id }),
    ...(!isStaffRole(actor.role) && filters.department && { department: toObjectId(filters.department) }),
    ...Object.fromEntries(
      ['branch', 'lob', 'insurer', 'businessType', 'groupName', 'bqp', 'agent']
        .filter((field) => filters[field])
        .map((field) => [field, toObjectId(filters[field])]),
    ),
    ...(filters.source && { source: filters.source }),
    ...(filters.kind && { kind: filters.kind }),
    ...(filters.productType && {
      $expr: { $eq: [NORMALIZED_PRODUCT_TYPE, normalizedProductType(filters.productType)] },
    }),
    policyDate: { $gte: from, ...(endExclusive && { $lt: endExclusive }) },
  };
};

const dashboardContext = (actor, filters) => ({
  match: dashboardMatch(actor, filters),
  departmentIds: filters.department ? [toObjectId(filters.department)] : isStaffRole(actor.role) ? actor.departments : [],
  includeCommission: canViewCommission(actor),
});

const contextDepartmentIds = async ({ departmentIds, match }) =>
  departmentIds.length ? departmentIds : Transaction.distinct('department', match);

const groupBy = (field, extra = {}, sortField = 'premium') => [
  { $group: { _id: `$${field}`, policies: { $sum: 1 }, premium: { $sum: '$premium' }, ...extra } },
  { $sort: { [sortField]: -1, _id: 1 } },
];

const groupProductTypes = ({ includeCommission = false, sortField = 'premium' } = {}) => [
    {
      $group: {
        _id: NORMALIZED_PRODUCT_TYPE,
        // Retain a readable, deterministic spelling for the chart label while
        // grouping comparisons by the normalized key above.
        name: {
          $min: {
            $trim: { input: { $ifNull: ['$productType', ''] } },
          },
        },
        policies: { $sum: 1 },
        premium: { $sum: '$premium' },
        ...(includeCommission && { commission: { $sum: COMMISSION_AMOUNT } }),
      },
    },
    { $sort: { [sortField]: -1, _id: 1 } },
  ];

const productTypeRows = (groups) =>
  groups.map((group) => ({
    id: group._id || null,
    name: group.name || 'Unspecified',
    isDrillable: Boolean(group._id),
    policies: group.policies,
    premium: round(group.premium),
    ...(group.commission !== undefined && { commission: round(group.commission) }),
  }));

const mapNames = async (departmentIds, masterField, ids) => {
  const relevant = ids.filter(Boolean);
  if (!relevant.length) return new Map();
  const masters = await Master.aggregate([
    { $match: { department: { $in: departmentIds }, slug: MASTER_FIELDS[masterField].slug } },
    { $unwind: '$items' },
    { $match: { 'items._id': { $in: relevant } } },
    { $project: { _id: 0, id: '$items._id', name: '$items.name' } },
  ]);
  return new Map(masters.map((item) => [String(item.id), item.name]));
};

const namedRows = (groups, names, { includeCommission = false } = {}) =>
  groups.map((group) => ({
    id: group._id ? String(group._id) : null,
    name: names.get(String(group._id)) ?? 'Unspecified',
    isDrillable: Boolean(group._id),
    policies: group.policies,
    premium: round(group.premium),
    ...(includeCommission && { commission: round(group.commission) }),
  }));

// A panel asks only for its own aggregation. This avoids recalculating every
// dashboard chart when a user changes the financial year in one component.
export const getDashboardSection = async ({ actor, filters }) => {
  await assertValidDashboardFilters({ actor, filters });
  const { match, departmentIds, includeCommission } = dashboardContext(actor, filters);
  const includeCompanyCommission = canViewCompanyCommission(actor);
  const section = filters.section;
  const withMeta = (data) => ({
    permissions: {
      commission: includeCommission,
      companyCommission: includeCompanyCommission,
    },
    ...data,
  });

  if (section === 'years') {
    const { policyDate: _policyDate, ...accessMatch } = match;
    const years = await Transaction.aggregate([
      { $match: { ...accessMatch, policyDate: { $exists: true } } },
      { $project: { year: { $year: '$policyDate' }, month: { $month: '$policyDate' } } },
      { $project: { financialYear: { $cond: [{ $lt: ['$month', 4] }, { $subtract: ['$year', 1] }, '$year'] } } },
      { $group: { _id: '$financialYear' } },
      { $sort: { _id: -1 } },
    ]);
    return withMeta({ years: years.map((row) => row._id) });
  }

  if (section === 'overview') {
    const [summary] = await Transaction.aggregate([
      { $match: match },
      { $group: {
        _id: null,
        policies: { $sum: 1 },
        premium: { $sum: '$premium' },
        netPremium: { $sum: '$netPremium' },
        commission: { $sum: COMMISSION_AMOUNT },
        receivedCommission: { $sum: RECEIVED_COMMISSION_AMOUNT },
        pendingCommission: { $sum: PENDING_COMMISSION_AMOUNT },
        commissionEntries: { $sum: { $cond: [{ $ne: ['$commission', null] }, 1, 0] } },
        clients: { $addToSet: NORMALIZED_CLIENT_NAME },
      } },
    ]);
    return withMeta({ kpis: {
      policies: summary?.policies ?? 0,
      premium: round(summary?.premium),
      netPremium: round(summary?.netPremium),
      activeClientNames: summary?.clients?.filter(Boolean).length ?? 0,
      ...(includeCommission && { commission: round(summary?.commission) }),
      ...(includeCommission && { receivedCommission: round(summary?.receivedCommission) }),
      ...(includeCommission && { pendingCommission: round(summary?.pendingCommission) }),
      ...(includeCommission && { commissionEntries: summary?.commissionEntries ?? 0 }),
    } });
  }

  if (section === 'monthly') {
    const monthly = await Transaction.aggregate([
      { $match: match },
      {
        $group: {
          _id: { year: { $year: '$policyDate' }, month: { $month: '$policyDate' } },
          policies: { $sum: 1 },
          premium: { $sum: '$premium' },
          ...(includeCommission && { commission: { $sum: COMMISSION_AMOUNT } }),
          ...(includeCommission && { receivedCommission: { $sum: RECEIVED_COMMISSION_AMOUNT } }),
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]);
    return withMeta({
      monthly: completeMonthlySeries(monthly, dashboardDateRange(filters), { includeCommission }),
    });
  }

  if (section === 'commission-status') {
    if (!includeCommission) return withMeta({ commissionStatus: [] });
    const [summary] = await Transaction.aggregate([
      { $match: match },
      { $group: {
        _id: null,
        received: { $sum: RECEIVED_COMMISSION_AMOUNT },
        pending: { $sum: PENDING_COMMISSION_AMOUNT },
      } },
    ]);
    return withMeta({ commissionStatus: [
      { id: 'received', name: 'Received', premium: round(summary?.received), policies: 0, isDrillable: false },
      { id: 'pending_payment', name: 'Pending', premium: round(summary?.pending), policies: 0, isDrillable: false },
    ] });
  }

  if (section === 'monthly-commission') {
    if (!includeCommission) return withMeta({ monthly: [] });
    const monthly = await Transaction.aggregate([
      { $match: match },
      { $group: { _id: { year: { $year: '$policyDate' }, month: { $month: '$policyDate' } }, policies: { $sum: 1 }, premium: { $sum: '$premium' }, commission: { $sum: COMMISSION_AMOUNT }, receivedCommission: { $sum: RECEIVED_COMMISSION_AMOUNT } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]);
    return withMeta({ monthly: completeMonthlySeries(monthly, dashboardDateRange(filters)) });
  }

  if (section === 'od-tp-commission') {
    if (!includeCommission) return withMeta({ odTpCommission: [] });
    const [summary] = await Transaction.aggregate([
      { $match: match },
      { $group: { _id: null, od: { $sum: { $ifNull: ['$commission.odCommission', 0] } }, tp: { $sum: { $ifNull: ['$commission.tpCommission', 0] } } } },
    ]);
    return withMeta({ odTpCommission: [
      { id: 'od', name: 'OD Commission', premium: round(summary?.od), policies: 0, isDrillable: false },
      { id: 'tp', name: 'TP Commission', premium: round(summary?.tp), policies: 0, isDrillable: false },
    ] });
  }

  if (section === 'products') {
    const commissionView = includeCommission;
    if (filters.kind === TRANSACTION_KINDS.LI) {
      const groups = await Transaction.aggregate([
        { $match: match },
        ...groupBy('policyType', commissionView ? { commission: { $sum: COMMISSION_AMOUNT } } : {}, commissionView ? 'commission' : 'premium'),
      ]);
      const names = await mapNames(await contextDepartmentIds({ departmentIds, match }), 'policyType', groups.map((group) => group._id));
      return withMeta({ productTypes: namedRows(groups, names, { includeCommission: commissionView }) });
    }
    const groups = await Transaction.aggregate([
      { $match: match },
      ...groupProductTypes({ includeCommission: commissionView, sortField: commissionView ? 'commission' : 'premium' }),
    ]);
    return withMeta({ productTypes: productTypeRows(groups) });
  }

  if (section === 'sources') {
    const commissionView = includeCommission;
    const groups = await Transaction.aggregate([
      { $match: match },
      ...groupBy(
        'source',
        commissionView ? { commission: { $sum: COMMISSION_AMOUNT } } : {},
        commissionView ? 'commission' : 'premium',
      ),
    ]);
    return withMeta({ sources: groups.map((group) => ({
      id: group._id || null,
      name: group._id || 'Unspecified',
      isDrillable: Boolean(group._id),
      policies: group.policies,
      premium: round(group.premium),
      ...(commissionView && { commission: round(group.commission) }),
    })) });
  }

  if (section === 'companies' || section === 'business-types') {
    const field = section === 'companies' ? 'insurer' : 'businessType';
    const commissionView = includeCommission;
    const showCommission = includeCompanyCommission || commissionView;
    const groups = await Transaction.aggregate([
      { $match: match },
      ...groupBy(
        field,
        showCommission
          ? { commission: { $sum: COMMISSION_AMOUNT } }
          : {},
        commissionView ? 'commission' : 'premium',
      ),
    ]);
    const names = await mapNames(await contextDepartmentIds({ departmentIds, match }), field, groups.map((group) => group._id));
    return withMeta({
      [section === 'companies' ? 'insurers' : 'businessTypes']: namedRows(groups, names, {
        includeCommission: showCommission,
      }),
    });
  }

  if (section === 'offices') {
    const commissionView = includeCommission;
    const groups = await Transaction.aggregate([
      { $match: match },
      ...groupBy(
        'branch',
        commissionView ? { commission: { $sum: COMMISSION_AMOUNT } } : {},
        commissionView ? 'commission' : 'premium',
      ),
    ]);
    const branches = await Branch.find({ _id: { $in: groups.map((group) => group._id).filter(Boolean) } }).select('label').lean();
    return withMeta({ offices: namedRows(
      groups,
      new Map(branches.map((branch) => [String(branch._id), branch.label])),
      { includeCommission: commissionView },
    ) });
  }

  if (section === 'recent') {
    if (includeCommission) {
      const recent = await Transaction.aggregate([
        { $match: { ...match, $or: [
          { 'commissionWorkflow.entryStatus': 'entered' },
          { 'commissionWorkflow.paymentStatus': 'received' },
          { 'commission.status': { $in: ['pending', 'received'] } },
        ] } },
        { $addFields: {
          activityDate: {
            $cond: [
              { $eq: ['$commissionWorkflow.paymentStatus', 'received'] },
              '$commissionWorkflow.receivedDate',
              { $ifNull: ['$commissionWorkflow.entryDate', '$updatedAt'] },
            ],
          },
        } },
        { $sort: { activityDate: -1, _id: -1 } },
        { $limit: 8 },
        { $project: {
          policyDate: 1,
          policyNo: 1,
          clientName: 1,
          insurer: 1,
          premium: 1,
          commission: 1,
          commissionWorkflow: 1,
          activityDate: 1,
        } },
      ]);
      const allDepartmentIds = await contextDepartmentIds({ departmentIds, match });
      const insurers = await mapNames(allDepartmentIds, 'insurer', recent.map((row) => row.insurer));
      return withMeta({ recentCommissionEntries: recent.map((row) => ({
        _id: row._id,
        policyNo: row.policyNo,
        clientName: row.clientName,
        policyDate: row.policyDate,
        activityDate: row.activityDate,
        insurer: insurers.get(String(row.insurer)) ?? 'Unspecified',
        commission: round(row.commission?.totalCommission ?? row.commission?.amount),
        status: row.commissionWorkflow?.paymentStatus === 'received' || row.commission?.status === 'received'
          ? 'Received'
          : 'Commission entered',
      })) });
    }
    const recent = await Transaction.find(match).select('policyDate policyNo clientName premium insurer branch source').sort({ policyDate: -1, _id: -1 }).limit(8).lean();
    const allDepartmentIds = await contextDepartmentIds({ departmentIds, match });
    const [insurers, branches] = await Promise.all([
      mapNames(allDepartmentIds, 'insurer', recent.map((row) => row.insurer)),
      Branch.find({ _id: { $in: recent.map((row) => row.branch) } }).select('label').lean(),
    ]);
    const branchNames = new Map(branches.map((branch) => [String(branch._id), branch.label]));
    return withMeta({ recentPolicies: recent.map((row) => ({ _id: row._id, policyDate: row.policyDate, policyNo: row.policyNo, clientName: row.clientName, premium: round(row.premium), insurer: insurers.get(String(row.insurer)) ?? 'Unspecified', office: branchNames.get(String(row.branch)) ?? 'Unspecified', source: row.source })) });
  }

  return withMeta({});
};

export const getDashboard = async ({ actor, filters }) => {
  // The public endpoint is section-only. Keeping dashboard queries bounded to
  // one panel prevents one browser request from launching every aggregation.
  if (filters.section) return getDashboardSection({ actor, filters });
  throw ApiError.badRequest('Dashboard section is required');

  /* Legacy all-dashboard aggregation retained below only temporarily for
     source-history reference. It is intentionally unreachable and can be
     removed after the next release cycle. */
  await assertValidDashboardFilters({ actor, filters });
  const match = dashboardMatch(actor, filters);
  const departmentIds = filters.department ? [toObjectId(filters.department)] : isStaffRole(actor.role) ? actor.departments : [];
  const includeCommission = canViewCommission(actor);
  const includeCompanyCommission = canViewCompanyCommission(actor);

  const [summaryRows, monthly, insurerGroups, lobGroups, branchGroups, sourceGroups, businessGroups, productGroups, recent, commissionStatusRows, odTpRows] =
    await Promise.all([
      Transaction.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            policies: { $sum: 1 },
            premium: { $sum: '$premium' },
            netPremium: { $sum: '$netPremium' },
            commission: { $sum: COMMISSION_AMOUNT },
            clients: { $addToSet: NORMALIZED_CLIENT_NAME },
          },
        },
      ]),
      Transaction.aggregate([
        { $match: match },
        {
          $group: {
            _id: { year: { $year: '$policyDate' }, month: { $month: '$policyDate' } },
            policies: { $sum: 1 },
            premium: { $sum: '$premium' },
            commission: { $sum: COMMISSION_AMOUNT },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
      Transaction.aggregate([
        { $match: match },
        ...groupBy(
          'insurer',
          includeCompanyCommission ? { commission: { $sum: COMMISSION_AMOUNT } } : {},
        ),
      ]),
      Transaction.aggregate([{ $match: match }, ...groupBy('lob')]),
      Transaction.aggregate([{ $match: match }, ...groupBy('branch')]),
      Transaction.aggregate([{ $match: match }, ...groupBy('source')]),
      Transaction.aggregate([{ $match: match }, ...groupBy('businessType')]),
      Transaction.aggregate([{ $match: match }, ...groupProductTypes()]),
      Transaction.find(match)
        .select('policyDate policyNo clientName premium insurer branch source')
        .sort({ policyDate: -1, _id: -1 })
        .limit(8)
        .lean(),
      Transaction.aggregate([
        { $match: match },
        { $group: { _id: null, received: { $sum: { $cond: [{ $eq: ['$commission.status', 'received'] }, COMMISSION_AMOUNT, 0] } }, pending: { $sum: { $cond: [{ $eq: ['$commission.status', 'pending'] }, COMMISSION_AMOUNT, 0] } } } },
      ]),
      Transaction.aggregate([
        { $match: match },
        { $group: { _id: null, od: { $sum: { $ifNull: ['$commission.odCommission', 0] } }, tp: { $sum: { $ifNull: ['$commission.tpCommission', 0] } } } },
      ]),
    ]);

  // Admins can span departments, so load every department that occurs in their
  // result set before resolving embedded master-list names.
  const allDepartmentIds = departmentIds.length
    ? departmentIds
    : await Transaction.distinct('department', match);
  const idsFor = (groups) => groups.map((group) => group._id).filter(Boolean);
  const [insurers, lobs, businesses, branches] = await Promise.all([
    mapNames(allDepartmentIds, 'insurer', idsFor(insurerGroups)),
    mapNames(allDepartmentIds, 'lob', idsFor(lobGroups)),
    mapNames(allDepartmentIds, 'businessType', idsFor(businessGroups)),
    Branch.find({ _id: { $in: idsFor(branchGroups) } }).select('label').lean(),
  ]);
  const branchNames = new Map(branches.map((branch) => [String(branch._id), branch.label]));
  const recentInsurers = await mapNames(allDepartmentIds, 'insurer', recent.map((row) => row.insurer));
  const recentBranches = await Branch.find({ _id: { $in: recent.map((row) => row.branch) } }).select('label').lean();
  const recentBranchNames = new Map(recentBranches.map((branch) => [String(branch._id), branch.label]));
  const summary = summaryRows[0] ?? { policies: 0, premium: 0, netPremium: 0, commission: 0, clients: [] };
  const commissionStatus = commissionStatusRows[0] ?? { received: 0, pending: 0 };
  const odTp = odTpRows[0] ?? { od: 0, tp: 0 };

  return {
    permissions: {
      commission: includeCommission,
      companyCommission: includeCompanyCommission,
    },
    appliedFilters: { ...filters, from: filters.from ?? getFinancialYearStart() },
    kpis: {
      policies: summary.policies,
      premium: round(summary.premium),
      netPremium: round(summary.netPremium),
      activeClientNames: summary.clients.filter(Boolean).length,
      ...(includeCommission && { commission: round(summary.commission) }),
    },
    monthly: completeMonthlySeries(monthly, dashboardDateRange(filters)),
    ...(includeCommission && {
      commissionStatus: [
        { id: 'received', name: 'Received', premium: round(commissionStatus.received), policies: 0, isDrillable: false },
        { id: 'pending_payment', name: 'Pending', premium: round(commissionStatus.pending), policies: 0, isDrillable: false },
      ],
      odTpCommission: [
        { id: 'od', name: 'OD Commission', premium: round(odTp.od), policies: 0, isDrillable: false },
        { id: 'tp', name: 'TP Commission', premium: round(odTp.tp), policies: 0, isDrillable: false },
      ],
    }),
    insurers: namedRows(insurerGroups, insurers, {
      includeCommission: includeCompanyCommission,
    }).slice(0, 10),
    lobs: namedRows(lobGroups, lobs),
    offices: namedRows(branchGroups, branchNames),
    sources: sourceGroups.map((group) => ({ id: group._id || null, name: group._id || 'Unspecified', isDrillable: Boolean(group._id), policies: group.policies, premium: round(group.premium) })),
    businessTypes: namedRows(businessGroups, businesses),
    productTypes: productTypeRows(productGroups),
    recentPolicies: recent.map((row) => ({
      _id: row._id,
      policyDate: row.policyDate,
      policyNo: row.policyNo,
      clientName: row.clientName,
      premium: round(row.premium),
      insurer: recentInsurers.get(String(row.insurer)) ?? 'Unspecified',
      office: recentBranchNames.get(String(row.branch)) ?? 'Unspecified',
      source: row.source,
    })),
  };
};
