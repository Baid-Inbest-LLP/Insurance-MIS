import '../config/index.js';
import { connectDatabase } from '../config/database.js';
import { Transaction } from '../models/index.js';

await connectDatabase();

const indexes = await Transaction.collection.indexes();
const uniquePolicyIndex = indexes.find(
  (index) => index.name === 'insurer_1_policyNo_1_policyDate_1',
);
if (uniquePolicyIndex) await Transaction.collection.dropIndex(uniquePolicyIndex.name);

console.log(
  uniquePolicyIndex
    ? 'Duplicate policy numbers are now allowed.'
    : 'The unique policy-number index was already removed.',
);
process.exit(0);
