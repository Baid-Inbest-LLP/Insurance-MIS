import '../config/index.js';
import { connectDatabase } from '../config/database.js';
import { Agent } from '../models/index.js';

await connectDatabase();
const result = await Agent.updateMany(
  { type: { $exists: false } },
  { $set: { type: 'agent' } },
);
console.log(`Agent type migration complete: ${result.modifiedCount} records updated.`);
process.exit(0);
