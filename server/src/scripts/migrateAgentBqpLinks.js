import '../config/index.js';
import { connectDatabase } from '../config/database.js';
import { Agent, Master } from '../models/index.js';

await connectDatabase();

const masters = await Master.find({ slug: 'bqp' }).select('department items').lean();
const matches = new Map();
for (const master of masters) {
  for (const item of master.items ?? []) {
    if (!item.isActive || item.deletedAt || !item.name) continue;
    const key = item.name.trim().toLowerCase();
    const values = matches.get(key) ?? [];
    values.push({ bqpId: item._id, bqpDepartmentId: master.department, bqp: item.name.trim() });
    matches.set(key, values);
  }
}

let linked = 0;
let ambiguous = 0;
const agents = await Agent.find({ bqp: { $exists: true, $nin: [null, ''] }, bqpId: null });
for (const agent of agents) {
  const options = matches.get(agent.bqp.trim().toLowerCase()) ?? [];
  if (options.length !== 1) {
    if (options.length > 1) ambiguous += 1;
    continue;
  }
  Object.assign(agent, options[0]);
  await agent.save();
  linked += 1;
}

console.log(`Agent BQP migration complete. ${linked} linked, ${ambiguous} ambiguous records left for review.`);
process.exit(0);
