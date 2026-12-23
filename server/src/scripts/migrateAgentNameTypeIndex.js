import '../config/index.js';
import { connectDatabase } from '../config/database.js';
import { Agent } from '../models/index.js';

await connectDatabase();

const indexes = await Agent.collection.indexes();
const oldIndex = indexes.find((index) => index.name === 'name_1');
if (oldIndex) await Agent.collection.dropIndex(oldIndex.name);

await Agent.collection.createIndex(
  { name: 1, type: 1 },
  {
    name: 'agent_name_type_live_unique',
    unique: true,
    collation: { locale: 'en', strength: 2 },
    partialFilterExpression: { deletedAt: { $type: 'null' } },
  },
);

console.log('Agent name/type index migration complete.');
process.exit(0);
