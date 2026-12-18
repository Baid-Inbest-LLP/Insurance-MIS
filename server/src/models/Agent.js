import mongoose from 'mongoose';

// Agents are shared by every department, so they live in their own collection.
const agentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    // Existing agents default to the current/general agent category. The field
    // is intentionally additive so old records and policy references remain valid.
    type: { type: String, enum: ['agent', 'sales', 'self'], default: 'agent', required: true },
    // Optional Control Centre metadata. Existing policy behavior only needs the
    // agent id/name, so older records remain valid when these are absent.
    reference: { type: String, trim: true, maxlength: 200 },
    bqp: { type: String, trim: true, maxlength: 120 },
    isActive: { type: Boolean, default: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: 'throw' },
);

// Names are unique ignoring case; soft-deleted agents are excluded.
agentSchema.index(
  { name: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
    partialFilterExpression: { deletedAt: { $type: 'null' } },
  },
);

export const Agent = mongoose.model('Agent', agentSchema);
