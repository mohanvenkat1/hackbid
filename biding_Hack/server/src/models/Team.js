import mongoose from 'mongoose';

const teamSchema = new mongoose.Schema(
  {
    teamId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    teamName: {
      type: String,
      required: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ['MASTER', 'PARTICIPANT'],
      required: true,
      default: 'PARTICIPANT',
    },
    passcodeHash: {
      type: String,
      required: true,
    },
    totalBudget: {
      type: Number,
      required: true,
      default: 10000,
      min: 0,
    },
    spentBudget: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lockedBudget: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    wonProblems: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Problem',
      },
    ],
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

teamSchema.virtual('availableBudget').get(function () {
  return Math.max(0, this.totalBudget - this.spentBudget - this.lockedBudget);
});

teamSchema.methods.toSafeProfile = function () {
  return {
    _id: this._id,
    teamId: this.teamId,
    teamName: this.teamName,
    role: this.role,
    totalBudget: this.totalBudget,
    spentBudget: this.spentBudget,
    lockedBudget: this.lockedBudget,
    availableBudget: Math.max(0, this.totalBudget - this.spentBudget - this.lockedBudget),
    wonProblems: this.wonProblems,
  };
};

export const Team = mongoose.model('Team', teamSchema);
