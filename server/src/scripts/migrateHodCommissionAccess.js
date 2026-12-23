import '../config/index.js';
import { connectDatabase } from '../config/database.js';
import { User } from '../models/index.js';

await connectDatabase();

const result = await User.updateMany(
  { role: 'hod', commissionAccess: { $exists: false } },
  { $set: { commissionAccess: false } },
);

console.log(`HOD commission access migration complete. ${result.modifiedCount ?? 0} HOD users restricted by default.`);
process.exit(0);
