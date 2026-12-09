import mongoose from 'mongoose';
import { Team } from '../models/Team.js';
import { Problem } from '../models/Problem.js';
import { getOrCreateConfig } from '../models/AuctionConfig.js';
import { BidLog } from '../models/BidLog.js';

export class AuctionError extends Error {
  constructor(message, statusCode = 400, code = 'AUCTION_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function runTransaction(work) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Atomically places a fixed-increment bid on the currently LIVE problem.
 * Validates: lot LIVE, timer active, wonProblems < 2, not ignored,
 * not already highest bidder, and availableBudget >= nextBid.
 */
export async function placeBidAtomic({ teamId, problemId }) {
  return runTransaction(async (session) => {
    const config = await getOrCreateConfig(session);
    const lot = problemId
      ? await Problem.findOne({ problemId }).session(session)
      : await Problem.findOne({ status: 'LIVE' }).session(session);

    if (!lot || lot.status !== 'LIVE') {
      throw new AuctionError('No active LIVE problem lot to bid on.', 409, 'LOT_NOT_LIVE');
    }

    if (lot.isPaused) {
      throw new AuctionError('Auction timer is currently paused.', 409, 'TIMER_PAUSED');
    }

    if (!lot.endsAt || lot.endsAt.getTime() <= Date.now()) {
      throw new AuctionError('Bidding window for this lot has expired.', 409, 'TIMER_EXPIRED');
    }

    const team = await Team.findOne({ teamId }).session(session);
    if (!team || team.role !== 'PARTICIPANT') {
      throw new AuctionError('Only participant teams may place bids.', 403, 'FORBIDDEN_ROLE');
    }

    if (team.wonProblems.length >= config.maxProblemsPerTeam) {
      throw new AuctionError(
        `Team has already won the maximum of ${config.maxProblemsPerTeam} problems.`,
        403,
        'MAX_PROBLEMS_WON'
      );
    }

    if (lot.ignoredTeams.includes(team.teamId)) {
      throw new AuctionError('You have ignored this lot and are in Spectator Mode.', 403, 'LOT_IGNORED');
    }

    if (lot.leadingTeamId === team.teamId) {
      throw new AuctionError('Your team is already the highest bidder.', 409, 'ALREADY_LEADING');
    }

    const nextBid =
      lot.currentBid > 0 && lot.leadingTeamId
        ? lot.currentBid + config.bidIncrement
        : config.baseBidAmount;

    const availableBudget = team.totalBudget - team.spentBudget - team.lockedBudget;
    if (availableBudget < nextBid) {
      throw new AuctionError(
        `Insufficient available budget (${availableBudget}) for bid of ${nextBid}.`,
        409,
        'INSUFFICIENT_BUDGET'
      );
    }

    const previousLeaderId = lot.leadingTeamId;
    const previousBid = lot.currentBid;

    // 1. Unlock previous highest bidder's lockedBudget
    if (previousLeaderId && previousBid > 0) {
      await Team.updateOne(
        { teamId: previousLeaderId },
        { $inc: { lockedBudget: -previousBid } },
        { session }
      );
    }

    // 2. Lock new bidder's lockedBudget
    const updatedTeam = await Team.findOneAndUpdate(
      { teamId: team.teamId },
      { $inc: { lockedBudget: nextBid } },
      { new: true, session }
    ).populate('wonProblems', 'problemId statement winningBid');

    // 3. Update active Problem lot & reset timer
    const newEndsAt = new Date(Date.now() + config.timerSeconds * 1000);
    lot.currentBid = nextBid;
    lot.leadingTeam = team._id;
    lot.leadingTeamId = team.teamId;
    lot.leadingTeamName = team.teamName;
    lot.endsAt = newEndsAt;
    await lot.save({ session });

    // 4. Append immutable BidLog
    const [bidLog] = await BidLog.create(
      [
        {
          problem: lot._id,
          problemId: lot.problemId,
          team: team._id,
          teamId: team.teamId,
          teamName: team.teamName,
          amount: nextBid,
        },
      ],
      { session }
    );

    const previousLeader = previousLeaderId
      ? await Team.findOne({ teamId: previousLeaderId })
          .populate('wonProblems', 'problemId statement winningBid')
          .session(session)
      : null;

    return {
      lot: lot.toObject(),
      bidLog: bidLog.toObject(),
      updatedTeam: updatedTeam.toSafeProfile(),
      previousLeader: previousLeader ? previousLeader.toSafeProfile() : null,
      nextBid: lot.currentBid + config.bidIncrement,
    };
  });
}

/**
 * Free-pass ignore: adds teamId to ignoredTeams and puts team into Spectator Mode
 * for the active lot. Blocked if the team is currently the highest bidder.
 */
export async function ignoreLotAtomic({ teamId, problemId }) {
  return runTransaction(async (session) => {
    const config = await getOrCreateConfig(session);
    const lot = problemId
      ? await Problem.findOne({ problemId }).session(session)
      : await Problem.findOne({ status: 'LIVE' }).session(session);

    if (!lot || lot.status !== 'LIVE') {
      throw new AuctionError('No active LIVE problem lot to ignore.', 409, 'LOT_NOT_LIVE');
    }

    const team = await Team.findOne({ teamId }).session(session);
    if (!team || team.role !== 'PARTICIPANT') {
      throw new AuctionError('Only participant teams may ignore a lot.', 403, 'FORBIDDEN_ROLE');
    }

    if (team.wonProblems.length >= config.maxProblemsPerTeam) {
      throw new AuctionError('Team is already locked out after winning 2 problems.', 403, 'MAX_PROBLEMS_WON');
    }

    if (lot.leadingTeamId === team.teamId) {
      throw new AuctionError(
        'Cannot ignore this lot while your team is the highest bidder.',
        409,
        'CANNOT_IGNORE_WHILE_LEADING'
      );
    }

    const updatedLot = await Problem.findOneAndUpdate(
      { _id: lot._id, status: 'LIVE' },
      { $addToSet: { ignoredTeams: team.teamId } },
      { new: true, session }
    );

    return { lot: updatedLot.toObject(), teamId: team.teamId };
  });
}

/**
 * Atomically closes a LIVE lot (either on timer expiry or Master force-close).
 * Converts leadingTeam's lockedBudget -> spentBudget and appends to wonProblems.
 */
export async function closeLotAtomic({ problemId = null, force = false } = {}) {
  return runTransaction(async (session) => {
    const config = await getOrCreateConfig(session);
    const query = problemId ? { problemId, status: 'LIVE' } : { status: 'LIVE' };
    const lot = await Problem.findOne(query).session(session);

    if (!lot) {
      return { closed: false, reason: 'NO_LIVE_LOT' };
    }

    if (!force) {
      if (lot.isPaused) {
        return { closed: false, reason: 'PAUSED' };
      }
      if (lot.endsAt && lot.endsAt.getTime() > Date.now()) {
        return { closed: false, reason: 'NOT_EXPIRED' };
      }
    }

    let winningTeamProfile = null;

    if (lot.leadingTeamId && lot.currentBid > 0) {
      lot.status = 'SOLD';
      lot.winningTeamId = lot.leadingTeamId;
      lot.winningTeamName = lot.leadingTeamName;
      lot.winningBid = lot.currentBid;
      lot.soldAt = new Date();
      lot.endsAt = null;
      lot.isPaused = false;
      lot.remainingMsOnPause = 0;

      const updatedWinner = await Team.findOneAndUpdate(
        { teamId: lot.leadingTeamId },
        {
          $inc: { lockedBudget: -lot.currentBid, spentBudget: lot.currentBid },
          $addToSet: { wonProblems: lot._id },
        },
        { new: true, session }
      ).populate('wonProblems', 'problemId statement winningBid');

      if (updatedWinner) {
        winningTeamProfile = updatedWinner.toSafeProfile();
      }
    } else {
      lot.status = 'UNSOLD';
      lot.endsAt = null;
      lot.isPaused = false;
      lot.remainingMsOnPause = 0;
    }

    await lot.save({ session });

    config.activeProblemId = null;
    await config.save({ session });

    return {
      closed: true,
      lot: lot.toObject(),
      winningTeam: winningTeamProfile,
    };
  });
}

/**
 * Atomically promotes the next PENDING problem (or a specific problemId) to LIVE.
 */
export async function pushNextLotAtomic({ problemId = null } = {}) {
  return runTransaction(async (session) => {
    const config = await getOrCreateConfig(session);

    const existingLive = await Problem.findOne({ status: 'LIVE' }).session(session);
    if (existingLive) {
      throw new AuctionError(
        `Problem ${existingLive.problemId} is currently LIVE. Close it before pushing the next problem.`,
        409,
        'LOT_ALREADY_LIVE'
      );
    }

    const nextLot = problemId
      ? await Problem.findOne({ problemId, status: 'PENDING' }).session(session)
      : await Problem.findOne({ status: 'PENDING' }).sort({ order: 1, createdAt: 1 }).session(session);

    if (!nextLot) {
      throw new AuctionError('No PENDING problems remaining in the auction queue.', 404, 'QUEUE_EMPTY');
    }

    if (!config.rulesLocked) {
      config.rulesLocked = true;
    }

    nextLot.status = 'LIVE';
    nextLot.currentBid = 0;
    nextLot.leadingTeam = null;
    nextLot.leadingTeamId = null;
    nextLot.leadingTeamName = null;
    nextLot.ignoredTeams = [];
    nextLot.isPaused = false;
    nextLot.remainingMsOnPause = 0;
    nextLot.endsAt = new Date(Date.now() + config.timerSeconds * 1000);
    await nextLot.save({ session });

    config.activeProblemId = nextLot._id;
    await config.save({ session });

    return {
      lot: nextLot.toObject(),
      config: config.toObject(),
    };
  });
}
