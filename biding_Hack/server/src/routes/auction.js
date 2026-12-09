import express from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getOrCreateConfig } from '../models/AuctionConfig.js';
import { Problem } from '../models/Problem.js';
import { BidLog } from '../models/BidLog.js';
import { Team } from '../models/Team.js';
import {
  placeBidAtomic,
  ignoreLotAtomic,
  AuctionError,
} from '../services/auctionTransactions.js';

const router = express.Router();

router.use(requireAuth);

router.get('/state', async (req, res) => {
  try {
    const [config, activeLot, problems, team] = await Promise.all([
      getOrCreateConfig(),
      Problem.findOne({ status: 'LIVE' }).lean(),
      Problem.find()
        .select('problemId statement status order currentBid leadingTeamId leadingTeamName winningTeamId winningTeamName winningBid')
        .sort({ order: 1, createdAt: 1 })
        .lean(),
      Team.findOne({ teamId: req.user.teamId })
        .populate('wonProblems', 'problemId statement winningBid')
        .exec(),
    ]);

    const bidHistory = activeLot
      ? await BidLog.find({ problem: activeLot._id }).sort({ createdAt: -1 }).limit(50).lean()
      : [];

    return res.json({
      serverNow: Date.now(),
      config,
      activeLot,
      bidHistory,
      problems,
      user: team ? team.toSafeProfile() : null,
    });
  } catch (err) {
    console.error('[AUCTION] State error:', err);
    return res.status(500).json({ error: 'Failed to load auction state.' });
  }
});

router.post('/bid', requireRole('PARTICIPANT'), async (req, res) => {
  try {
    const { problemId } = req.body || {};
    const result = await placeBidAtomic({ teamId: req.user.teamId, problemId });

    const io = req.app.get('io');
    io?.emit('lot:bid_updated', {
      lot: result.lot,
      bidLog: result.bidLog,
      serverNow: Date.now(),
    });
    io?.to(`team:${result.updatedTeam.teamId}`).emit('team:wallet_updated', {
      team: result.updatedTeam,
    });
    if (result.previousLeader) {
      io?.to(`team:${result.previousLeader.teamId}`).emit('team:wallet_updated', {
        team: result.previousLeader,
      });
    }

    return res.json(result);
  } catch (err) {
    if (err instanceof AuctionError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    console.error('[AUCTION] Bid error:', err);
    return res.status(500).json({ error: 'Failed to place bid.' });
  }
});

router.post('/ignore', requireRole('PARTICIPANT'), async (req, res) => {
  try {
    const { problemId } = req.body || {};
    const result = await ignoreLotAtomic({ teamId: req.user.teamId, problemId });

    const io = req.app.get('io');
    io?.to(`team:${req.user.teamId}`).emit('lot:ignored', {
      problemId: result.lot.problemId,
      ignoredTeams: result.lot.ignoredTeams,
    });

    return res.json(result);
  } catch (err) {
    if (err instanceof AuctionError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    console.error('[AUCTION] Ignore error:', err);
    return res.status(500).json({ error: 'Failed to ignore lot.' });
  }
});

export default router;
