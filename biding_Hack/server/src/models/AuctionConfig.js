import mongoose from 'mongoose';

const auctionConfigSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'GLOBAL',
      unique: true,
    },
    totalBudget: {
      type: Number,
      required: true,
      default: 10000,
      min: 100,
    },
    baseBidAmount: {
      type: Number,
      required: true,
      default: 500,
      min: 1,
    },
    bidIncrement: {
      type: Number,
      required: true,
      default: 100,
      min: 1,
    },
    timerSeconds: {
      type: Number,
      required: true,
      default: 30,
      min: 5,
      max: 600,
    },
    maxProblemsPerTeam: {
      type: Number,
      default: 2,
      immutable: true,
    },
    rulesLocked: {
      type: Boolean,
      default: false,
    },
    activeProblemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Problem',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export const AuctionConfig = mongoose.model('AuctionConfig', auctionConfigSchema);

export async function getOrCreateConfig(session = null) {
  let config = await AuctionConfig.findOne({ key: 'GLOBAL' }).session(session);
  if (!config) {
    const [created] = await AuctionConfig.create([{ key: 'GLOBAL', maxProblemsPerTeam: 2 }], { session });
    config = created;
  }
  return config;
}
