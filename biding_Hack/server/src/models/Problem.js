import mongoose from 'mongoose';

const problemSchema = new mongoose.Schema(
  {
    problemId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    statement: {
      type: String,
      required: true,
      trim: true,
    },
    order: {
      type: Number,
      default: 0,
      index: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'LIVE', 'SOLD', 'UNSOLD'],
      default: 'PENDING',
      index: true,
    },
    currentBid: {
      type: Number,
      default: 0,
      min: 0,
    },
    leadingTeam: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Team',
      default: null,
    },
    leadingTeamId: {
      type: String,
      default: null,
    },
    leadingTeamName: {
      type: String,
      default: null,
    },
    winningTeamId: {
      type: String,
      default: null,
    },
    winningTeamName: {
      type: String,
      default: null,
    },
    winningBid: {
      type: Number,
      default: 0,
    },
    ignoredTeams: {
      type: [String],
      default: [],
    },
    endsAt: {
      type: Date,
      default: null,
    },
    isPaused: {
      type: Boolean,
      default: false,
    },
    remainingMsOnPause: {
      type: Number,
      default: 0,
    },
    soldAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export const Problem = mongoose.model('Problem', problemSchema);
