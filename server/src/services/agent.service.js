import { Agent, Master } from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";

const rethrowDuplicate = (error) => {
	if (error.code === 11000)
		throw ApiError.conflict("An Agent or Sales Person with this name already exists in the same category");
	throw error;
};

const findLiveAgent = async (id) => {
	const agent = await Agent.findOne({ _id: id, deletedAt: null });
	if (!agent) throw ApiError.notFound("Agent not found");
	return agent;
};

const resolveBqp = async ({ bqpId, bqpDepartmentId }) => {
	if (bqpId === undefined && bqpDepartmentId === undefined) return null;
	if (!bqpId || !bqpDepartmentId) throw ApiError.badRequest("BQP and BQP department are required together");
	const master = await Master.findOne({ department: bqpDepartmentId, slug: "bqp" }).lean();
	const item = master?.items?.find((entry) => String(entry._id) === String(bqpId) && entry.isActive && !entry.deletedAt);
	if (!item) throw ApiError.badRequest("Selected BQP was not found or is inactive");
	return { bqpId, bqpDepartmentId, bqp: item.name };
};

// Returns the live agents newest-first, optionally including inactive ones.
export const listAgents = ({ includeInactive = false }) =>
	Agent.find({ deletedAt: null, type: { $in: ["agent", "sales"] }, ...(!includeInactive && { isActive: true }) })
		.select("name type reference bqp bqpId bqpDepartmentId isActive")
		.sort({ createdAt: -1, _id: -1 })
		.lean();

// Returns the new agent so a form can select it straight away.
export const createAgent = async ({ name, type = "agent", reference, bqp, bqpId, bqpDepartmentId, clearBqp, isActive }) => {
	try {
		const resolvedBqp = clearBqp ? null : await resolveBqp({ bqpId, bqpDepartmentId });
		const agent = await Agent.create({ name, type, reference, ...(resolvedBqp ?? { bqp }), isActive });
		return { _id: agent._id, name: agent.name, type: agent.type, reference: agent.reference, bqp: agent.bqp, bqpId: agent.bqpId, bqpDepartmentId: agent.bqpDepartmentId };
	} catch (error) {
		rethrowDuplicate(error);
	}
};

// Updates an agent's name or active status.
export const updateAgent = async ({ id, name, type, reference, bqp, bqpId, bqpDepartmentId, clearBqp, isActive }) => {
	const agent = await findLiveAgent(id);
	if (name !== undefined) agent.name = name;
	if (type !== undefined) agent.type = type;
	if (reference !== undefined) agent.reference = reference;
	if (bqp !== undefined) agent.bqp = bqp;
	const resolvedBqp = clearBqp ? null : await resolveBqp({ bqpId, bqpDepartmentId });
	if (clearBqp) {
		agent.bqp = undefined;
		agent.bqpId = null;
		agent.bqpDepartmentId = null;
	} else if (resolvedBqp) Object.assign(agent, resolvedBqp);
	if (isActive !== undefined) agent.isActive = isActive;

	try {
		await agent.save();
	} catch (error) {
		rethrowDuplicate(error);
	}
};

// Soft-deletes an agent; transactions that used it keep pointing at it.
export const deleteAgent = async ({ id }) => {
	const agent = await findLiveAgent(id);
	agent.deletedAt = new Date();
	agent.isActive = false;
	await agent.save();
};
