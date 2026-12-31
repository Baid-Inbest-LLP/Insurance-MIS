import mongoose from "mongoose";
import {
	Agent,
	Branch,
	GiTransaction,
	LiTransaction,
	Master,
	PolicyActivity,
	Transaction,
} from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";
import { escapeRegex } from "../utils/searchUtils.js";
import { ROLES, isHod, isStaffRole } from "../constants/roles.js";
import { MASTER_FIELDS, TRANSACTION_KINDS } from "../constants/transactions.js";
import { assertActiveDepartments } from "./department.service.js";

// Fields a user may leave empty; an update that leaves one out clears it.
const SHARED_OPTIONAL_FIELDS = ["agent", "officeCode", "reference", "fileName", "folderName", "productType", "policyType", "groupName", "bqp"];
const OPTIONAL_FIELDS = {
	[TRANSACTION_KINDS.GI]: [
		...SHARED_OPTIONAL_FIELDS,
		"clientGst",
		"vehicleNo",
		"maker",
		"model",
		"mfgDate",
		"ncb",
	],
	[TRANSACTION_KINDS.LI]: [...SHARED_OPTIONAL_FIELDS, "nextDueDate"],
};

// A creation event is a snapshot, rather than an edit. Keep the field list
// explicit so internal values (workflow version, ids managed by Mongo, etc.)
// are never unintentionally exposed in the activity drawer.
const CREATION_AUDIT_FIELDS = {
	shared: [
		"department", "branch", "insurerAddress", "officeCode", "policyDate", "entryDate",
		"policyNo", "clientName", "insurer", "businessType", "lob", "policyType", "groupName", "bqp",
		"productType", "agent", "source", "netPremium", "addOn", "gst", "premium", "reference", "fileName", "folderName",
	],
	[TRANSACTION_KINDS.GI]: [
		"clientGst", "vehicleNo", "maker", "model", "mfgDate", "ncb", "policyPeriodFrom",
		"policyPeriodTo", "odPremium", "thirdPartyCover", "agentStampDuty",
	],
	[TRANSACTION_KINDS.LI]: [
		"commencementDate", "nextDueDate", "paymentTermYears", "policyTermYears", "frequency",
		"actualPaymentDate", "premiumPerMonth", "sumAssured",
	],
};

// These fields establish the financial basis on which commission is approved.
// They may only be changed through the audited correction workflow after entry.
const FINANCIAL_POLICY_FIELDS = {
	[TRANSACTION_KINDS.GI]: [
		"branch", "policyDate", "policyNo", "clientName", "insurer", "businessType", "lob", "policyType",
		"productType", "agent", "source", "netPremium", "addOn", "gst", "premium",
		"policyPeriodFrom", "policyPeriodTo", "odPremium", "thirdPartyCover", "agentStampDuty",
	],
	[TRANSACTION_KINDS.LI]: [
		"branch", "policyDate", "policyNo", "clientName", "insurer", "businessType", "lob", "policyType",
		"productType", "agent", "source", "netPremium", "addOn", "gst", "premium",
		"commencementDate", "paymentTermYears", "policyTermYears", "frequency", "actualPaymentDate",
		"premiumPerMonth", "sumAssured",
	],
};

const valuesEqual = (left, right) => {
	if (left === undefined || left === null || left === "") return right === undefined || right === null || right === "";
	if (right === undefined || right === null || right === "") return false;
	if (left instanceof Date || right instanceof Date)
		return new Date(left).getTime() === new Date(right).getTime();
	return String(left) === String(right);
};

const changedFields = (transaction, data, fields) =>
	fields.filter((field) => !valuesEqual(transaction[field], data[field]));

const AUDIT_FIELD_LABELS = {
	department: "Department", entryDate: "Entry date",
	policyDate: "Policy date", policyNo: "Policy number", clientName: "Client name",
	insurerAddress: "Insurer address", officeCode: "Office code", branch: "Branch",
	insurer: "Insurer", businessType: "Business type", lob: "LOB", policyType: "Type of policy", productType: "Product type",
	groupName: "Group name", bqp: "BQP", agent: "Agent", source: "Source", reference: "Reference", fileName: "File name", folderName: "Folder name",
	netPremium: "Net premium", addOn: "Add On", gst: "GST", premium: "Gross premium", odPremium: "OD premium",
	thirdPartyCover: "Third-party cover", agentStampDuty: "Agent stamp duty",
	policyPeriodFrom: "Policy period from", policyPeriodTo: "Policy period to",
	clientGst: "Client GST", vehicleNo: "Vehicle number", maker: "Maker", model: "Model",
	mfgDate: "Manufacturing date", ncb: "NCB (%)", commencementDate: "Commencement date",
	nextDueDate: "Next due date", paymentTermYears: "Payment term (years)",
	policyTermYears: "Policy term (years)", frequency: "Payment frequency",
	actualPaymentDate: "Actual payment date", premiumPerMonth: "Premium per month",
	sumAssured: "Sum assured",
	approvalStatus: "Approval", entryStatus: "Commission entry", paymentStatus: "Commission status",
	insurerApprovalReference: "Insurer approval reference", paymentReference: "Payment reference",
	receivedDate: "Payment received date", commission: "Commission",
	odCommission: "OD commission", tpCommission: "TP commission", totalCommission: "Total commission",
	odCommissionPercent: "OD commission (%)", tpCommissionPercent: "TP commission (%)",
	totalCommissionPercent: "Total commission (%)", amount: "Commission amount", percent: "Commission (%)",
};

const auditValue = (value) => {
	if (value === undefined || value === null || value === "") return null;
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	if (typeof value === "object" && value._id) return String(value._id);
	return String(value);
};

const auditChanges = (before, after, fields) =>
	fields
		.filter((field) => !valuesEqual(before[field], after[field]))
		.map((field) => ({
			field: AUDIT_FIELD_LABELS[field] ?? field,
			before: auditValue(before[field]),
			after: auditValue(after[field]),
		}));

const DETAIL_POPULATE = [
	{ path: "department", select: "name" },
	{ path: "branch", select: "label" },
	{ path: "agent", select: "name type reference bqp bqpId bqpDepartmentId" },
	{ path: "createdBy", select: "name" },
	{ path: "commissionWorkflowHistory.changedBy", select: "name" },
	{ path: "auditHistory.changedBy", select: "name" },
];

const COMMISSION_ACTIVITY_ACTIONS = new Set([
	"commission-approval",
	"commission-approval-entry",
	"commission-entry",
	"commission-payment",
	"policy-commission-correction",
	"commission-note",
]);

const createPolicyActivity = async (activity, session) => {
	const [record] = await PolicyActivity.create([activity], session ? { session } : undefined);
	return record;
};

// Policy data and its activity entry are one business event. Keeping both
// writes in a MongoDB transaction means an audit failure rolls back the policy
// mutation instead of returning an error after data has already changed.
const withPolicyActivityTransaction = async (work) => {
	const session = await Transaction.startSession();
	try {
		let result;
		await session.withTransaction(async () => {
			result = await work(session);
		});
		return result;
	} finally {
		await session.endSession();
	}
};

const policyActivityQuery = (transactionId, actor, { before, beforeId } = {}) => {
	const query = { transaction: transactionId };
	if (!canViewCommission(actor)) query.action = { $nin: [...COMMISSION_ACTIVITY_ACTIONS] };
	if (before && beforeId) {
		query.$or = [
			{ changedAt: { $lt: before } },
			{ changedAt: before, _id: { $lt: beforeId } },
		];
	}
	return query;
};

// The table only shows these fields; the full record comes from the details endpoint.
const LIST_FIELDS =
	"kind department branch policyDate policyPeriodFrom policyPeriodTo commencementDate policyTermYears officeCode policyNo clientName insurer businessType lob policyType groupName bqp source reference agent netPremium addOn gst premium createdBy";
const COMMISSION_LIST_FIELDS = `${LIST_FIELDS} commission commissionWorkflow`;
const COMMISSION_LIST_PROJECTION = {
	kind: 1,
	department: 1,
	branch: 1,
	policyDate: 1,
	policyPeriodFrom: 1,
	policyPeriodTo: 1,
	commencementDate: 1,
	policyTermYears: 1,
	officeCode: 1,
	policyNo: 1,
	clientName: 1,
	insurer: 1,
	businessType: 1,
	lob: 1,
	policyType: 1,
	groupName: 1,
	bqp: 1,
	source: 1,
	premium: 1,
	netPremium: 1,
	addOn: 1,
	gst: 1,
	createdBy: 1,
	agent: 1,
	reference: 1,
	commission: 1,
	commissionWorkflow: 1,
};
const LIST_POPULATE = [
	{ path: "branch", select: "label" },
	{ path: "agent", select: "name type reference bqp bqpId bqpDepartmentId" },
	{ path: "createdBy", select: "name" },
];

const lifePolicyEndDate = (commencementDate, policyTermYears) => {
	if (!commencementDate || !Number.isInteger(Number(policyTermYears))) return null;
	const end = new Date(commencementDate);
	end.setUTCFullYear(end.getUTCFullYear() + Number(policyTermYears));
	return end;
};

const hasDepartment = (actor, departmentId) =>
	actor.departments.some((id) => id.equals(departmentId));

// Staff roles work only inside their own departments; admin and superadmin work in all of them.
export const assertCanWorkIn = (actor, departmentId) => {
	if (isStaffRole(actor.role) && !hasDepartment(actor, departmentId))
		throw ApiError.forbidden("You do not have access to this department");
};

// Employees edit their own entries; a HOD edits any entry in their departments.
const canModify = (actor, transaction) => {
	if (!isStaffRole(actor.role)) return true;
	if (!hasDepartment(actor, transaction.department)) return false;
	return isHod(actor.role) || transaction.createdBy.equals(actor._id);
};

const assertCanRead = (actor, transaction) => {
	assertCanWorkIn(actor, transaction.department);
	// Commission employees process all policies in their permitted department;
	// other employees remain limited to their own policy records.
	const canReadDepartmentPolicy = actor.role === ROLES.EMP_COMMISSION && hasDepartment(actor, transaction.department);
	if (isStaffRole(actor.role) && !isHod(actor.role) && !canReadDepartmentPolicy && !transaction.createdBy.equals(actor._id))
		throw ApiError.forbidden("You do not have permission to view this policy");
};

// HOD commission visibility is explicitly granted; admins and commission
// employees retain their existing access while premium employees remain excluded.
export const canViewCommission = (actor) =>
	actor?.role === ROLES.SUPERADMIN ||
	actor?.role === ROLES.ADMIN ||
	actor?.role === ROLES.EMP_COMMISSION ||
	(actor?.role === ROLES.HOD && actor.commissionAccess === true);

// Commission work is deliberately narrower than policy editing. Commission
// employees can process any policy in an assigned department, but cannot alter
// its premium or policy details through the normal update endpoint.
const canManageCommissionWorkflow = (actor, transaction) => {
	if (!canViewCommission(actor)) return false;
	if (!isStaffRole(actor.role)) return true;
	return hasDepartment(actor, transaction.department) &&
		(isHod(actor.role) || actor.role === ROLES.EMP_COMMISSION);
};

const legacyWorkflow = (transaction) => {
	const saved = transaction.commissionWorkflow;
	if (saved?.approvalStatus) {
		const workflow = { ...(saved.toObject?.() ?? saved), version: saved.version ?? 0 };
		const total = transaction.kind === TRANSACTION_KINDS.GI
			? Number(transaction.commission?.totalCommission ?? 0)
			: Number(transaction.commission?.amount ?? 0);
		const receivedAmount = workflow.payments?.length
			? workflow.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0)
			: Number(workflow.receivedAmount ?? (workflow.paymentStatus === "received" ? total : 0));
		const outstandingAmount = Math.max(0, Number((total - receivedAmount).toFixed(2)));
		return {
			...workflow,
			receivedAmount: Number(receivedAmount.toFixed(2)),
			outstandingAmount,
			paymentStatus: workflow.entryStatus !== "entered"
				? null
				: outstandingAmount <= 0 && total > 0
					? "received"
					: receivedAmount > 0
						? "partially_received"
						: "pending_payment",
		};
	}
	if (!transaction.commission)
    return { approvalStatus: "pending_approval", entryStatus: "not_entered", paymentStatus: null, version: 0, receivedAmount: 0, outstandingAmount: 0 };
	const total = transaction.kind === TRANSACTION_KINDS.GI
		? Number(transaction.commission.totalCommission ?? 0)
		: Number(transaction.commission.amount ?? 0);
	return {
		approvalStatus: "approved",
		entryStatus: "entered",
		paymentStatus: transaction.commission.status === "received" ? "received" : "pending_payment",
        receivedAmount: transaction.commission.status === "received" ? total : 0,
        outstandingAmount: transaction.commission.status === "received" ? 0 : total,
    version: 0,
	};
};

const buildPolicySearchQuery = (search) => {
	const terms = String(search ?? "")
		.trim()
		.split(/\s+/)
		.filter(Boolean);
	if (!terms.length) return null;

	return {
		$and: terms.map((term) => {
			const pattern = escapeRegex(term);
			return {
				$or: [
					{ policyNo: { $regex: pattern, $options: "i" } },
					{ clientName: { $regex: pattern, $options: "i" } },
				],
			};
		}),
	};
};

const isoDateValue = (value) => (value ? new Date(value).toISOString().slice(0, 10) : "");

const canDelete = (actor, transaction) =>
	!isStaffRole(actor.role) ||
	(isHod(actor.role) && hasDepartment(actor, transaction.department));

const findLiveTransaction = async (id, session) => {
	const transaction = await Transaction.findOne({ _id: id, deletedAt: null }).session(session ?? null);
	if (!transaction) throw ApiError.notFound("Policy not found");
	return transaction;
};

const rethrowDuplicate = (error) => {
	if (error.code === 11000)
		throw ApiError.conflict(
			"This policy number is already recorded for this insurer on the same policy date",
		);
	throw error;
};

const assertActiveAgent = async (agentId) => {
	if (!(await Agent.exists({ _id: agentId, isActive: true, deletedAt: null })))
		throw ApiError.badRequest("Agent not found or inactive");
};

const assertAgentBqpCompatibility = async (agentId, bqpId) => {
	if (!agentId || !bqpId) return;
	const agent = await Agent.findOne({ _id: agentId, isActive: true, deletedAt: null })
		.select("bqpId")
		.lean();
	// Legacy agents without a BQP remain valid; linked agents must match the
	// policy BQP to prevent an old selection surviving a BQP change.
	if (agent?.bqpId && !agent.bqpId.equals(bqpId))
		throw ApiError.badRequest("The selected Agent or Sales Person is not mapped to this BQP");
};

const assertActiveBranch = async (branchId) => {
	if (!(await Branch.exists({ _id: branchId, isActive: true })))
		throw ApiError.badRequest("Branch not found or inactive");
};

// Each id must be a live, active item of that department's master list.
const assertMasterItems = async (departmentId, references) => {
	const fields = Object.keys(references).filter((field) => references[field]);
	if (!fields.length) return;

	// The database looks for each id inside its list, so the lists themselves are never loaded.
	const valid = await Master.find({
		department: departmentId,
		$or: fields.map((field) => ({
			slug: MASTER_FIELDS[field].slug,
			items: { $elemMatch: { _id: references[field], isActive: true, deletedAt: null } },
		})),
	})
		.select("slug")
		.lean();
	const validSlugs = new Set(valid.map((master) => master.slug));

	for (const field of fields) {
		const { slug, label } = MASTER_FIELDS[field];
		if (!validSlugs.has(slug))
			throw ApiError.badRequest(`${label} is not an active item of this department`);
	}
};

// On update, only references that changed are checked, so an old record stays editable
// after one of its master items is deactivated.
const assertReferences = async (data, existing = null) => {
	const changed = (field) => !existing || String(existing[field] ?? "") !== String(data[field] ?? "");
	const references = Object.fromEntries(
		Object.keys(MASTER_FIELDS)
			.filter((field) => data[field] && changed(field))
			.map((field) => [field, data[field]]),
	);

	await Promise.all([
		existing ? null : assertActiveDepartments([data.department]),
		changed("branch") ? assertActiveBranch(data.branch) : null,
		data.agent && changed("agent") ? assertActiveAgent(data.agent) : null,
		data.agent && data.bqp && (changed("agent") || changed("bqp"))
			? assertAgentBqpCompatibility(data.agent, data.bqp)
			: null,
		assertMasterItems(data.department, references),
	]);
};

// The distinct departments and master item ids a page of transactions refers to.
const collectMasterIds = (transactions) => {
	const departments = new Map();
	const items = new Map();
	for (const transaction of transactions) {
		departments.set(String(transaction.department), transaction.department);
		for (const field of Object.keys(MASTER_FIELDS))
			if (transaction[field]) items.set(String(transaction[field]), transaction[field]);
	}
	return { departmentIds: [...departments.values()], itemIds: [...items.values()] };
};

// Maps `departmentId:slug:itemId` to the item's current name, loading only the items in use.
const loadMasterNames = async ({ departmentIds, itemIds }) => {
	const masters = await Master.aggregate([
		{ $match: { department: { $in: departmentIds } } },
		{
			$project: {
				department: 1,
				slug: 1,
				items: {
					$filter: { input: "$items", as: "item", cond: { $in: ["$$item._id", itemIds] } },
				},
			},
		},
	]);
	const names = new Map();
	for (const master of masters)
		for (const item of master.items)
			names.set(`${master.department}:${master.slug}:${item._id}`, item.name);
	return names;
};

// A master item id as { _id, name }, or null when the transaction has none.
const masterItem = (transaction, field, names, departmentId) => {
	const id = transaction[field];
	return id
		? { _id: id, name: names.get(`${departmentId}:${MASTER_FIELDS[field].slug}:${id}`) ?? null }
		: null;
};

// The stored record without internal fields; master item ids become { _id, name }.
const toTransactionDto = (transaction, names) => {
	const { __v, deletedAt, updatedBy, fileName, folderName, branch, agent, ...dto } = transaction;
	dto.addOn = dto.addOn ?? 0;

	for (const field of Object.keys(MASTER_FIELDS))
		dto[field] = masterItem(transaction, field, names, transaction.department._id);

	dto.agent = agent ? { _id: agent._id, name: agent.name, type: agent.type ?? "agent", reference: agent.reference ?? null, bqp: agent.bqp ?? null, bqpId: agent.bqpId ?? null, bqpDepartmentId: agent.bqpDepartmentId ?? null } : null;
	// A historical policy must remain viewable even if a branch was removed by
	// an older deployment before branch archival was introduced.
	dto.branch = branch
		? { _id: branch._id, code: branch.label }
		: { _id: null, code: "Archived branch" };
	dto.commissionWorkflow = legacyWorkflow(transaction);
	return dto;
};

// A table row keeps the creator id for permission checks and adds the creator's
// display name separately for the policy/commission list columns.
const toListItem = ({ branch, createdBy, commission, commissionWorkflow, ...transaction }, names, { includeCommission = true } = {}) => {
	const item = {
		...transaction,
		addOn: transaction.addOn ?? 0,
		createdBy: createdBy?._id ?? createdBy,
		addedBy: createdBy?.name ?? "-",
		branch: branch
			? { _id: branch._id, code: branch.label }
			: { _id: null, code: "Archived branch" },
		policyEndDate: transaction.kind === TRANSACTION_KINDS.LI
			? lifePolicyEndDate(transaction.commencementDate, transaction.policyTermYears)
			: transaction.policyPeriodTo,
		insurer: masterItem(transaction, "insurer", names, transaction.department),
		businessType: masterItem(transaction, "businessType", names, transaction.department),
		lob: masterItem(transaction, "lob", names, transaction.department),
		policyType: masterItem(transaction, "policyType", names, transaction.department),
		groupName: masterItem(transaction, "groupName", names, transaction.department),
		bqp: masterItem(transaction, "bqp", names, transaction.department),
		agent: transaction.agent ? { _id: transaction.agent._id, name: transaction.agent.name, type: transaction.agent.type ?? "agent", reference: transaction.agent.reference ?? null, bqp: transaction.agent.bqp ?? null, bqpId: transaction.agent.bqpId ?? null, bqpDepartmentId: transaction.agent.bqpDepartmentId ?? null } : null,
	};
	if (includeCommission) {
		item.commission = commission;
		item.commissionWorkflow = legacyWorkflow({ ...transaction, commission, commissionWorkflow });
	}
	return item;
};

// `transactions` are plain records; the references named in `populate` are filled in
// while the master item names load.
const hydrate = async (transactions, { populate, toDto }) => {
	if (!transactions.length) return [];

	const [populated, names] = await Promise.all([
		Transaction.populate(transactions, populate),
		loadMasterNames(collectMasterIds(transactions)),
	]);
	return populated.map((transaction) => toDto(transaction, names));
};

// Staff only see their own departments; admin and superadmin see all.
export const listTransactions = async ({ actor, filters, exportAll = false }) => {
	const { page, limit, search, from, to, kind, department } = filters;
	const includeCommission = canViewCommission(actor);
	const query = { deletedAt: null };
	// Query dates are midnight UTC. Use the following midnight as an exclusive
	// upper bound so the selected "to" date includes every policy on that day.
	const endExclusive = to && new Date(to.getTime());
	if (endExclusive) endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);

	if (isStaffRole(actor.role)) {
		if (department) assertCanWorkIn(actor, department);
		query.department = department ?? { $in: actor.departments };
		// Employees may work in an assigned department, but their policy list and
		// dashboard drill-down must not expose another employee's client data.
		if (!isHod(actor.role)) query.createdBy = actor._id;
	} else if (department) {
		query.department = department;
	}
	if (kind) query.kind = kind;
	for (const field of ["branch", "insurer", "businessType", "lob", "policyType", "groupName", "bqp", "agent", "source"])
		if (filters[field]) query[field] = filters[field];
	// Dashboard product categories use a trimmed, case-insensitive key. Keep
	// drill-downs correct for legacy policies whose free-text product type used
	// a different casing or had surrounding whitespace.
	if (filters.productType) {
		query.productType = {
			$regex: `^\\s*${escapeRegex(filters.productType)}\\s*$`,
			$options: "i",
		};
	}
	if (from || endExclusive) {
		const policyStartRange = { ...(from && { $gte: from }), ...(endExclusive && { $lt: endExclusive }) };
		const dateCondition = kind === TRANSACTION_KINDS.GI
			? { policyPeriodFrom: policyStartRange }
			: kind === TRANSACTION_KINDS.LI
				? { commencementDate: policyStartRange }
				: { $or: [{ policyPeriodFrom: policyStartRange }, { commencementDate: policyStartRange }] };
		query.$and = [...(query.$and ?? []), dateCondition];
	}
	if (search) {
		const searchQuery = buildPolicySearchQuery(search);
		if (searchQuery) Object.assign(query, searchQuery);
	}

	const transactionsQuery = Transaction.find(query)
		.select(exportAll ? undefined : (includeCommission ? COMMISSION_LIST_FIELDS : LIST_FIELDS))
		.sort({ createdAt: -1, _id: -1 });
	if (!exportAll) transactionsQuery.skip((page - 1) * limit).limit(limit);

	const [total, transactions] = await Promise.all([
		Transaction.countDocuments(query),
		transactionsQuery.lean(),
	]);

	return {
		items: await hydrate(transactions, {
			populate: LIST_POPULATE,
			toDto: (transaction, names) => toListItem(transaction, names, { includeCommission }),
		}),
		pagination: { page, pages: Math.ceil(total / limit) || 1, total, limit },
	};
};

// Policy exports intentionally reuse the exact visibility and filter query used by the table,
// but fetch every matching record and all policy fields for a complete workbook.
export const exportTransactions = async ({ actor, filters }) => {
	const result = await listTransactions({
		actor,
		filters: { ...filters, page: 1, limit: 1 },
		exportAll: true,
	});
	return result.items;
};

export const getTransaction = async ({ id, actor }) => {
	const transaction = await Transaction.findOne({ _id: id, deletedAt: null }).lean();
	if (!transaction) throw ApiError.notFound("Policy not found");

	assertCanRead(actor, transaction);
	const [dto] = await hydrate([transaction], { populate: DETAIL_POPULATE, toDto: toTransactionDto });
	if (!canViewCommission(actor)) {
		delete dto.commission;
		delete dto.commissionWorkflow;
		delete dto.commissionWorkflowHistory;
		// Premium-only users may see the policy lifecycle, but never commission
		// decisions, amounts, or payment activity through the activity drawer.
		dto.auditHistory = (dto.auditHistory ?? []).filter((entry) =>
			["policy-created", "policy-updated", "policy-deleted"].includes(entry.action),
		);
	}
	return dto;
};

// Activity is intentionally a separate paged endpoint. A long-lived policy can
// have thousands of events, which must never be appended to the policy-detail
// payload or loaded by the drawer in one request.
export const listPolicyActivities = async ({ id, actor, filters }) => {
	const transaction = await Transaction.findOne({ _id: id, deletedAt: null })
		.select("department createdBy")
		.lean();
	if (!transaction) throw ApiError.notFound("Policy not found");
	assertCanRead(actor, transaction);

	const rows = await PolicyActivity.find(policyActivityQuery(transaction._id, actor, filters))
		.sort({ changedAt: -1, _id: -1 })
		.limit(filters.limit + 1)
		.populate({ path: "changedBy", select: "name" })
		.lean();
	const hasMore = rows.length > filters.limit;
	const items = hasMore ? rows.slice(0, filters.limit) : rows;
	const last = items.at(-1);
	return {
		items,
		pagination: {
			limit: filters.limit,
			nextCursor: hasMore
				? { before: last.changedAt.toISOString(), beforeId: String(last._id) }
				: null,
		},
	};
};

export const createTransaction = async ({ actor, data }) => {
	assertCanWorkIn(actor, data.department);
	if (data.commission)
		throw ApiError.badRequest("Add the policy first, then enter commission through Commission Entry");
	await assertReferences(data);

	const Model = data.kind === TRANSACTION_KINDS.GI ? GiTransaction : LiTransaction;
	try {
		await withPolicyActivityTransaction(async (session) => {
			const commissionWorkflow = {
				approvalStatus: "pending_approval",
				entryStatus: "not_entered",
				paymentStatus: null,
				version: 0,
			};
			const creationFields = [
				...CREATION_AUDIT_FIELDS.shared,
				...CREATION_AUDIT_FIELDS[data.kind],
			];
			const [transaction] = await Model.create([{
				...data,
				commissionWorkflow,
				createdBy: actor._id,
			}], { session });
			await createPolicyActivity({
				transaction: transaction._id,
				action: "policy-created",
				changedBy: actor._id,
				changedAt: new Date(),
				changes: auditChanges({}, data, creationFields),
			}, session);
		});
	} catch (error) {
		rethrowDuplicate(error);
	}
};

// `data` is the full set of fields: anything optional that it leaves out is cleared.
export const updateTransaction = async ({ id, actor, data, session = null }) => {
	if (!session)
		return withPolicyActivityTransaction((transactionSession) =>
			updateTransaction({ id, actor, data, session: transactionSession }),
		);

	const transaction = await findLiveTransaction(id, session);
	if (!canModify(actor, transaction))
		throw ApiError.forbidden("You do not have permission to edit this policy");

	const { kind, department, commission, ...fields } = data;
	if (commission)
		throw ApiError.badRequest("Update commission through Commission Entry so approval, payment, and audit history stay consistent");
	if (kind !== transaction.kind)
		throw ApiError.badRequest("Policy type cannot be changed");
	if (!transaction.department.equals(department))
		throw ApiError.badRequest("Department cannot be changed");
	if (legacyWorkflow(transaction).entryStatus === "entered") {
		const changed = changedFields(transaction, data, FINANCIAL_POLICY_FIELDS[kind]);
		if (changed.length)
			throw ApiError.conflict(
				"Commission has already been entered. Use Correct Policy & Commission to change premium-impacting policy details.",
			);
	}

	await assertReferences(data, transaction);

	const auditedFields = [...new Set([
		...Object.keys(fields),
		...OPTIONAL_FIELDS[kind].filter((field) => fields[field] === undefined && transaction[field] !== undefined),
	])];
	const beforePolicy = Object.fromEntries(auditedFields.map((field) => [field, transaction[field]]));
	for (const field of OPTIONAL_FIELDS[kind])
		if (fields[field] === undefined) transaction.set(field, undefined);
	const sent = Object.fromEntries(
		Object.entries(fields).filter(([, value]) => value !== undefined),
	);
	transaction.set({ ...sent, updatedBy: actor._id });
	const policyChanges = auditChanges(beforePolicy, transaction, auditedFields);
	try {
		await transaction.save({ session });
		if (policyChanges.length) {
			await createPolicyActivity({
				transaction: transaction._id,
				action: "policy-updated",
				changedBy: actor._id,
				changedAt: new Date(),
				changes: policyChanges,
			}, session);
		}
	} catch (error) {
		rethrowDuplicate(error);
	}
};

export const deleteTransaction = async ({ id, actor, session = null }) => {
	if (!session)
		return withPolicyActivityTransaction((transactionSession) =>
			deleteTransaction({ id, actor, session: transactionSession }),
		);

	const transaction = await findLiveTransaction(id, session);
	if (!canDelete(actor, transaction))
		throw ApiError.forbidden("You do not have permission to delete this policy");

	transaction.deletedAt = new Date();
	transaction.updatedBy = actor._id;
	await transaction.save({ session });
	await createPolicyActivity({
		transaction: transaction._id,
		action: "policy-deleted",
		changedBy: actor._id,
		changedAt: transaction.deletedAt,
		changes: [],
	}, session);
};

const commissionTabQuery = (tab, reminderFrom, reminderTo) => {
	const legacy = { commissionWorkflow: { $exists: false } };
	if (tab === "reminder") {
		// With no explicit reminder range, show today's reminders. A single
		// boundary remains open-ended instead of silently becoming one day.
		const start = reminderFrom ? new Date(reminderFrom) : null;
		const end = reminderTo ? new Date(reminderTo) : null;
		const reminderDate = {};
		if (start) {
			start.setUTCHours(0, 0, 0, 0);
			reminderDate.$gte = start;
		}
		if (end) {
			end.setUTCHours(0, 0, 0, 0);
			end.setUTCDate(end.getUTCDate() + 1);
			reminderDate.$lt = end;
		}
		if (!start && !end) {
			const today = new Date();
			today.setUTCHours(0, 0, 0, 0);
			const tomorrow = new Date(today);
			tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
			reminderDate.$gte = today;
			reminderDate.$lt = tomorrow;
		}
		return {
			"commissionWorkflow.reminderDate": reminderDate,
			"commissionWorkflow.entryStatus": "entered",
			"commissionWorkflow.paymentStatus": { $ne: "received" },
		};
	}
	if (tab === "pending-entry")
		return {
			$or: [
				{ "commissionWorkflow.approvalStatus": "pending_approval" },
				{ "commissionWorkflow.approvalStatus": "approved", "commissionWorkflow.entryStatus": "not_entered" },
				// Entered commissions remain pending until the complete amount is
				// received. This keeps pending and partial payments visible even
				// when no reminder has been set.
				{ "commissionWorkflow.entryStatus": "entered", "commissionWorkflow.paymentStatus": { $in: ["pending_payment", "partially_received"] } },
				// Rejected is not an entered commission. It stays in this work queue so
				// the insurer decision remains visible without inflating Entry Done.
				{ "commissionWorkflow.approvalStatus": "rejected" },
				{ ...legacy, $or: [{ commission: { $exists: false } }, { "commission.status": "pending" }] },
			],
		};
	// Entry Done means an amount has actually been recorded, regardless of
	// whether its payment is still pending or has arrived.
	return {
		$or: [
			{ "commissionWorkflow.entryStatus": "entered", "commissionWorkflow.paymentStatus": "received" },
			{ ...legacy, "commission.status": "received" },
		],
	};
};

// A department-scoped queue for commission staff. It intentionally does not
// apply the normal employee `createdBy` restriction: premium and commission
// entry are separate responsibilities.
export const listCommissionEntries = async ({ actor, filters, exportAll = false }) => {
	if (!canViewCommission(actor)) throw ApiError.forbidden("You do not have permission to manage commission");
	const { page, limit, search, from, to, reminderFrom, reminderTo, kind, department, approvalStatus, commissionStatus } = filters;
	const requestedTab = filters.tab;
	const activeTab = requestedTab === "completed-entry" ? "received" : requestedTab;
	// `find`/`countDocuments` cast validated string ids using the model schema,
	// whereas aggregation `$match` does not. Convert every id filter before
	// sharing this query with both code paths.
	const objectId = (value) => new mongoose.Types.ObjectId(value);
	const baseQuery = { deletedAt: null };
	const appendAnd = (condition) => {
		baseQuery.$and = [...(baseQuery.$and ?? []), condition];
	};
	// Keep the commission queue filters identical to the policy list. Date ranges
	// are inclusive of the selected final calendar day.
	const endExclusive = to && new Date(to.getTime());
	if (endExclusive) endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
	if (isStaffRole(actor.role)) {
		if (department) assertCanWorkIn(actor, department);
		baseQuery.department = department ? objectId(department) : { $in: actor.departments };
	} else if (department) baseQuery.department = objectId(department);
	if (kind) baseQuery.kind = kind;
	for (const field of ["branch", "insurer", "businessType", "lob", "policyType", "groupName", "bqp", "agent", "source"])
		if (filters[field]) baseQuery[field] = field === "source" ? filters[field] : objectId(filters[field]);
	if (approvalStatus) {
		const legacyApproval = approvalStatus === "pending_approval"
			? { commissionWorkflow: { $exists: false }, commission: { $exists: false } }
			: approvalStatus === "approved"
				? { commissionWorkflow: { $exists: false }, commission: { $exists: true } }
				: null;
		appendAnd({
			$or: [
				{ "commissionWorkflow.approvalStatus": approvalStatus },
				...(legacyApproval ? [legacyApproval] : []),
			],
		});
	}
	// Workflow status is the source of truth. The legacy condition keeps existing
	// records filterable until all historical policies have been migrated.
	if (commissionStatus) {
		const legacyStatus = commissionStatus === "received" ? "received" : "pending";
		appendAnd({
			$or: [
				{ "commissionWorkflow.paymentStatus": commissionStatus },
				{ commissionWorkflow: { $exists: false }, "commission.status": legacyStatus },
			],
		});
	}
	if (filters.productType) {
		baseQuery.productType = {
			$regex: `^\\s*${escapeRegex(filters.productType)}\\s*$`,
			$options: "i",
		};
	}
	const policyStartRange = from || endExclusive
		? { ...(from && { $gte: from }), ...(endExclusive && { $lt: endExclusive }) }
		: null;
	if (search) {
		const searchQuery = buildPolicySearchQuery(search);
		if (searchQuery) appendAnd(searchQuery);
	}
	const queueQuery = (queueTab) => {
		const conditions = [
			...(baseQuery.$and ?? []),
			// The commission page always exposes the shared visible date range. For
			// reminders, use it when no dedicated reminder range was supplied so the
			// list and its date filter stay in sync instead of silently showing today
			// only.
			commissionTabQuery(
				queueTab,
				reminderFrom,
				reminderTo,
			),
		];
		// Reminder tabs have their own date range. Do not also constrain them by
		// the policy start-date range used by the pending/received queues.
		if (policyStartRange && queueTab !== "reminder") {
			const dateCondition = kind === TRANSACTION_KINDS.GI
				? { policyPeriodFrom: policyStartRange }
				: kind === TRANSACTION_KINDS.LI
					? { commencementDate: policyStartRange }
					: { $or: [{ policyPeriodFrom: policyStartRange }, { commencementDate: policyStartRange }] };
			conditions.push(dateCondition);
		}
		return { ...baseQuery, $and: conditions };
	};
	const query = queueQuery(activeTab);
	const [total, pendingCount, receivedCount, reminderCount, transactions] = await Promise.all([
		Transaction.countDocuments(query),
		Transaction.countDocuments(queueQuery("pending-entry")),
		Transaction.countDocuments(queueQuery("received")),
		Transaction.countDocuments(queueQuery("reminder")),
		// Sort by record creation time so the newest added commission records are
		// shown first within the selected queue tab.
		Transaction.aggregate([
			{ $match: query },
			{ $sort: { createdAt: -1, _id: -1 } },
			...(exportAll ? [] : [
				{ $skip: (page - 1) * limit },
				{ $limit: limit },
			]),
			{ $project: COMMISSION_LIST_PROJECTION },
		]),
	]);
	const items = await hydrate(transactions, { populate: LIST_POPULATE, toDto: toListItem });
	return {
		items,
		pagination: {
			page,
			pages: Math.ceil(total / limit) || 1,
			total,
			limit,
			tabCounts: { pending: pendingCount, received: receivedCount, reminder: reminderCount },
		},
	};
};

// Exports use the same visibility, workflow and filter rules as the queue,
// but are not limited to the currently visible table page.
export const exportCommissionEntries = async ({ actor, filters }) => {
	const { items } = await listCommissionEntries({
		actor,
		filters: { ...filters, page: 1, limit: 1 },
		exportAll: true,
	});
	return items;
};

const isWorkflowCorrector = (actor) => !isStaffRole(actor.role) || isHod(actor.role);

const workflowAuditChanges = (before, after, beforeCommission, afterCommission) => {
	const changes = auditChanges(before, after, [
		"approvalStatus",
		"entryStatus",
		"paymentStatus",
		"insurerApprovalReference",
		"paymentReference",
		"receivedDate",
	]);
	const normalizedCommission = (commission) => {
		const value = commission?.toObject?.() ?? commission ?? null;
		if (!value) return {};
		// Payment/approval states are recorded separately, so do not create a
		// duplicate commission-change item when only a workflow status changes.
		const { status, ...amounts } = value;
		return amounts;
	};
	changes.push(...auditChanges(
		normalizedCommission(beforeCommission),
		normalizedCommission(afterCommission),
		[
			"odCommission", "tpCommission", "totalCommission",
			"odCommissionPercent", "tpCommissionPercent", "totalCommissionPercent",
			"amount", "percent",
		],
	));
	return changes;
};

// The persisted commission status is derived from the workflow payment status,
// so compare only the entered financial values when deciding whether a save
// actually changes commission data.
const commissionAmountsEqual = (left, right) => {
	const withoutStatus = (commission) =>
		Object.fromEntries(Object.entries(commission?.toObject?.() ?? commission ?? {}).filter(([key]) => key !== "status"));
	return JSON.stringify(withoutStatus(left)) === JSON.stringify(withoutStatus(right));
};

// Updates are atomic against the workflow version. That prevents a second
// processor from saving stale values over the first processor's decision.
export const updateCommissionWorkflow = async ({ id, actor, data, session = null }) => {
	if (!session)
		return withPolicyActivityTransaction((transactionSession) =>
			updateCommissionWorkflow({ id, actor, data, session: transactionSession }),
		);

	const transaction = await findLiveTransaction(id, session);
	if (!canManageCommissionWorkflow(actor, transaction))
		throw ApiError.forbidden("You do not have permission to manage commission for this policy");

	const current = legacyWorkflow(transaction);
	const currentVersion = current.version ?? 0;
	if (data.expectedVersion !== currentVersion)
		throw ApiError.conflict("This commission entry was updated by another user. Reload it before saving.");

	const approvalStatus = data.approvalStatus ?? current.approvalStatus;
	const hasStoredCommission = Boolean(transaction.commission);
	const hasCommission = Boolean(data.commission ?? transaction.commission);
	const totalCommission = transaction.kind === TRANSACTION_KINDS.GI
		? Number((data.commission ?? transaction.commission)?.totalCommission ?? 0)
		: Number((data.commission ?? transaction.commission)?.amount ?? 0);
	const suppliedPaymentAmount = data.paymentAmount === undefined ? 0 : Number(data.paymentAmount);
	if (!Number.isFinite(suppliedPaymentAmount) || suppliedPaymentAmount < 0)
		throw ApiError.badRequest("Payment amount cannot be negative");
	// Marking a pending or partial commission as Received means the outstanding
	// balance was paid in full. Record that balance even when the UI hides the
	// separate amount field for the Received status.
	const directReceiptAmount = data.paymentStatus === "received" &&
		current.paymentStatus !== "received" &&
		suppliedPaymentAmount === 0
		? Math.max(0, Number((totalCommission - Number(current.receivedAmount ?? 0)).toFixed(2)))
		: 0;
	const paymentAmount = suppliedPaymentAmount || directReceiptAmount;
	const paymentAmountChanged = paymentAmount > 0;
	const willCompletePayment = data.paymentStatus === "received" ||
		(paymentAmountChanged && totalCommission > 0 && paymentAmount >= Number(current.outstandingAmount ?? totalCommission));
	const reminderWillBeCleared = willCompletePayment && Boolean(current.reminderDate || current.reminderNote);
	const reminderDateChanged = data.reminderDate !== undefined &&
		isoDateValue(data.reminderDate) !== isoDateValue(current.reminderDate);
	const reminderNoteChanged = data.reminderNote !== undefined &&
		data.reminderNote !== (current.reminderNote ?? "");
	const approvalChanged = approvalStatus !== current.approvalStatus;
	const paymentChanged = data.paymentStatus && data.paymentStatus !== current.paymentStatus;
	const commissionAmountsChanged = Boolean(data.commission) &&
		!commissionAmountsEqual(transaction.commission, data.commission);
	const changingEnteredAmount = commissionAmountsChanged && current.entryStatus === "entered";
	const approvalReferenceChanged = data.insurerApprovalReference !== undefined &&
		data.insurerApprovalReference !== (current.insurerApprovalReference ?? "");
	const paymentReferenceChanged = data.paymentReference !== undefined &&
		data.paymentReference !== (current.paymentReference ?? "");
	const receivedDateChanged = data.receivedDate !== undefined &&
		new Date(data.receivedDate).getTime() !== new Date(current.receivedDate ?? 0).getTime();
	const remarksChanged = data.remarks !== undefined && data.remarks !== (current.remarks ?? "");
	const reopensDecision =
		(current.approvalStatus !== "pending_approval" && approvalStatus === "pending_approval") ||
		(current.approvalStatus === "rejected" && approvalStatus !== "rejected");
	const reversesPayment = current.paymentStatus === "received" && data.paymentStatus === "pending_payment";
	const correction = changingEnteredAmount || reopensDecision || reversesPayment ||
		(current.approvalStatus !== "pending_approval" && approvalReferenceChanged) ||
		(current.paymentStatus === "received" && (paymentReferenceChanged || receivedDateChanged));

	if (correction && !isWorkflowCorrector(actor))
		throw ApiError.forbidden("Only an HOD or administrator can correct an entered commission or received payment");
	if (correction && !data.remarks)
		throw ApiError.badRequest("A correction reason is required in remarks");
	if (approvalStatus === "pending_approval" && hasCommission)
		throw ApiError.badRequest("A policy with an entered commission cannot be returned to pending approval");
	if (approvalStatus === "rejected" && (data.commission || hasStoredCommission))
		throw ApiError.badRequest("A rejected commission cannot have a commission amount");
	if (data.commission && approvalStatus !== "approved")
		throw ApiError.badRequest("Approve the commission before entering an amount");
	if (data.commission) {
		const enteredAmount = transaction.kind === TRANSACTION_KINDS.GI
			? data.commission.totalCommission
			: data.commission.amount;
		if (enteredAmount <= 0 && !data.remarks)
			throw ApiError.badRequest("Enter a commission amount greater than zero, or add remarks explaining the nil commission");
	}
	if (paymentAmountChanged) {
		if (!data.receivedDate) throw ApiError.badRequest("Payment received date is required");
		if (!data.paymentReference?.trim()) throw ApiError.badRequest("Payment reference is required");
		if (!hasCommission || totalCommission <= 0) throw ApiError.badRequest("Enter the commission amount before recording a payment");
		const availableOutstanding = data.commission ? totalCommission : Number(current.outstandingAmount ?? totalCommission);
		if (paymentAmount > availableOutstanding)
			throw ApiError.badRequest("Payment amount cannot exceed the outstanding commission");
	}
	if (data.paymentStatus === "partially_received" && current.paymentStatus !== "partially_received" && !paymentAmountChanged)
		throw ApiError.badRequest("Enter the payment amount for a partial receipt");
	if (!approvalChanged && !paymentChanged && !commissionAmountsChanged && !approvalReferenceChanged &&
		!paymentReferenceChanged && !receivedDateChanged && !remarksChanged && !paymentAmountChanged &&
		!reminderDateChanged && !reminderNoteChanged && !reminderWillBeCleared)
		throw ApiError.badRequest("No commission workflow changes to save");

	const now = new Date();
	const next = {
		...current,
		approvalStatus,
		version: currentVersion + 1,
		...(data.insurerApprovalReference !== undefined && { insurerApprovalReference: data.insurerApprovalReference }),
		...(data.paymentReference !== undefined && { paymentReference: data.paymentReference }),
		...(data.remarks !== undefined && { remarks: data.remarks }),
		...(data.reminderDate !== undefined && { reminderDate: data.reminderDate || null }),
		...(data.reminderNote !== undefined && { reminderNote: data.reminderNote }),
	};
	if (willCompletePayment) {
		// A fully received commission no longer needs a reminder. Clearing it
		// prevents stale reminders from resurfacing after later corrections.
		next.reminderDate = null;
		next.reminderNote = "";
	}
	if (approvalStatus === "approved" && approvalChanged) next.approvalDate = now;
	if (approvalStatus === "rejected") {
		next.entryStatus = "not_entered";
		next.paymentStatus = null;
		next.receivedDate = null;
	} else if (data.commission) {
		next.entryStatus = "entered";
		next.entryDate = current.entryDate ?? now;
		next.enteredBy = current.enteredBy ?? actor._id;
		next.paymentStatus = data.paymentStatus ?? current.paymentStatus ?? "pending_payment";
	} else if (!hasCommission) {
		next.entryStatus = "not_entered";
		next.paymentStatus = null;
	}
	if (data.commission) {
		next.receivedAmount = 0;
		next.outstandingAmount = totalCommission;
		next.payments = [];
	}
	if (paymentAmountChanged) {
		const payments = [...(current.payments ?? [])];
		payments.push({
			amount: paymentAmount,
			receivedDate: data.receivedDate,
			paymentReference: data.paymentReference.trim(),
			remarks: data.remarks,
			createdBy: actor._id,
			createdAt: now,
		});
		next.payments = payments;
		next.receivedAmount = Number((Number(current.receivedAmount ?? 0) + paymentAmount).toFixed(2));
		next.outstandingAmount = Math.max(0, Number((totalCommission - next.receivedAmount).toFixed(2)));
		next.paymentStatus = next.outstandingAmount <= 0 ? "received" : "partially_received";
		next.receivedDate = data.receivedDate;
		next.paymentReference = data.paymentReference.trim();
	}
	if (data.paymentStatus) {
		if (next.entryStatus !== "entered")
			throw ApiError.badRequest("Enter the commission amount before updating payment status");
		next.paymentStatus = data.paymentStatus;
		if (data.paymentStatus === "received") {
			if (current.paymentStatus !== "received" && !data.receivedDate)
				throw ApiError.badRequest("Payment received date is required when marking commission as Received");
			next.receivedDate = data.receivedDate ?? current.receivedDate;
		}
		if (data.paymentStatus === "pending_payment") next.receivedDate = null;
	}
	if (next.entryStatus === "entered" && !paymentAmountChanged) {
		const receivedAmount = data.paymentStatus === "received"
			? totalCommission
			: Number(next.receivedAmount ?? 0);
		next.receivedAmount = receivedAmount;
		next.outstandingAmount = Math.max(0, Number((totalCommission - receivedAmount).toFixed(2)));
		if (next.outstandingAmount <= 0 && totalCommission > 0) next.paymentStatus = "received";
		else if (receivedAmount > 0) next.paymentStatus = "partially_received";
		else next.paymentStatus = "pending_payment";
	}
	if (
		next.paymentStatus === "received" &&
		current.paymentStatus !== "received" &&
		!next.paymentReference
	)
		throw ApiError.badRequest("A payment reference is required when marking commission as received");

	const storedCommission = transaction.commission?.toObject?.() ?? transaction.commission;
	// Keep the legacy commission status synchronized because the existing reports
	// and dashboard still aggregate from it while the richer workflow is adopted.
	const nextCommission = data.commission
		? { ...data.commission, status: next.paymentStatus === "received" ? "received" : "pending" }
		: storedCommission
			? { ...storedCommission, status: next.paymentStatus === "received" ? "received" : "pending" }
			: null;
	const action = correction
		? "correction"
		: approvalChanged && commissionAmountsChanged
			? "approval-entry"
			: data.commission
				? "commission-entry"
				: approvalChanged
					? "approval"
			: paymentChanged || paymentAmountChanged
					? "payment"
					: reminderDateChanged || reminderNoteChanged
						? "note"
					: "note";
	const auditAction = {
		approval: "commission-approval",
		"approval-entry": "commission-approval-entry",
		"commission-entry": "commission-entry",
		payment: "commission-payment",
		correction: "policy-commission-correction",
		note: "commission-note",
	}[action];
	const auditHistory = {
		action: auditAction,
		changedBy: actor._id,
		changedAt: now,
		...(data.remarks && { reason: data.remarks }),
		changes: workflowAuditChanges(current, next, transaction.commission, nextCommission),
	};
	const versionFilter =
		currentVersion === 0
			? { $or: [{ "commissionWorkflow.version": 0 }, { "commissionWorkflow.version": { $exists: false } }] }
			: { "commissionWorkflow.version": currentVersion };
	const updated = await transaction.constructor.updateOne(
		{ _id: transaction._id, deletedAt: null, ...versionFilter },
		{
			$set: {
				commissionWorkflow: next,
				updatedBy: actor._id,
				...((data.commission || paymentChanged) && nextCommission && { commission: nextCommission }),
			},
		},
		{ runValidators: true, session },
	);
	if (updated.modifiedCount !== 1)
		throw ApiError.conflict("This commission entry was updated by another user. Reload it before saving.");
	await createPolicyActivity({ transaction: transaction._id, ...auditHistory }, session);
};

// A financial correction is a single audited operation: the revised policy and
// its revised commission always save together. Receipt is reset only when a
// received commission amount itself changes.
export const correctPolicyAndCommission = async ({ id, actor, data, session = null }) => {
	if (!session)
		return withPolicyActivityTransaction((transactionSession) =>
			correctPolicyAndCommission({ id, actor, data, session: transactionSession }),
		);

	const transaction = await findLiveTransaction(id, session);
	if (!canModify(actor, transaction) || !isWorkflowCorrector(actor))
		throw ApiError.forbidden("Only an HOD or administrator can correct policy and commission values");
	const current = legacyWorkflow(transaction);
	if (current.entryStatus !== "entered" || !transaction.commission)
		throw ApiError.badRequest("A financial correction is available only after commission has been entered");
	if (data.expectedVersion !== (current.version ?? 0))
		throw ApiError.conflict("This commission workflow was updated by another user. Reload it before correcting.");
	if (data.kind !== transaction.kind || !transaction.department.equals(data.department))
		throw ApiError.badRequest("Policy type and department cannot be changed");

	await assertReferences(data, transaction);
	const beforeCommission = transaction.commission?.toObject?.() ?? transaction.commission;
	const { kind, department, correctionReason, expectedVersion, commission, ...fields } = data;
	const beforePolicy = Object.fromEntries(
		Object.keys(fields).map((field) => [field, transaction[field]]),
	);
	const commissionChanged = !commissionAmountsEqual(beforeCommission, commission);
	const now = new Date();
	const next = {
		...current,
		version: (current.version ?? 0) + 1,
		remarks: correctionReason,
		...(commissionChanged && current.paymentStatus === "received" && {
			paymentStatus: "pending_payment",
			receivedDate: null,
			paymentReference: undefined,
		}),
	};
	const nextCommission = {
		...commission,
		status: next.paymentStatus === "received" ? "received" : "pending",
	};
	for (const field of OPTIONAL_FIELDS[kind]) if (fields[field] === undefined) transaction.set(field, undefined);
	transaction.set({
		...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
		commission: nextCommission,
		commissionWorkflow: next,
		updatedBy: actor._id,
	});
	const correctionChanges = [
		...auditChanges(beforePolicy, transaction, Object.keys(fields)),
		...workflowAuditChanges(current, next, beforeCommission, nextCommission),
	];
	try {
		await transaction.save({ session });
		await createPolicyActivity({
			transaction: transaction._id,
			action: "policy-commission-correction",
			changedBy: actor._id,
			changedAt: now,
			reason: correctionReason,
			changes: correctionChanges,
		}, session);
	} catch (error) {
		rethrowDuplicate(error);
	}
};
