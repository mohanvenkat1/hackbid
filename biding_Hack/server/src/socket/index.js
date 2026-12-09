import { Server } from 'socket.io';
import { verifyToken } from '../middleware/auth.js';
import { Problem } from '../models/Problem.js';
import {
  placeBidAtomic,
  ignoreLotAtomic,
  closeLotAtomic,
  AuctionError,
} from '../services/auctionTransactions.js';

export function initSocketServer(httpServer, clientOrigin) {
  const io = new Server(httpServer, {
    cors: {
      origin: clientOrigin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
    pingTimeout: 20000,
    pingInterval: 10000,
  });

  // JWT Socket Authentication
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Unauthorized: missing token'));
    }
    try {
      const decoded = verifyToken(token);
      socket.user = { role: decoded.role, teamId: decoded.teamId };
      return next();
    } catch {
      return next(new Error('Unauthorized: invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const { role, teamId } = socket.user;
    socket.join(`role:${role}`);
    socket.join(`team:${teamId}`);

    socket.on('bid:place', async (payload = {}, ack) => {
      if (role !== 'PARTICIPANT') {
        return ack?.({ ok: false, error: 'Only participants can place bids.' });
      }
      try {
        const result = await placeBidAtomic({
          teamId,
          problemId: payload?.problemId,
        });

        io.emit('lot:bid_updated', {
          lot: result.lot,
          bidLog: result.bidLog,
          serverNow: Date.now(),
        });

        io.to(`team:${result.updatedTeam.teamId}`).emit('team:wallet_updated', {
          team: result.updatedTeam,
        });

        if (result.previousLeader) {
          io.to(`team:${result.previousLeader.teamId}`).emit('team:wallet_updated', {
            team: result.previousLeader,
          });
        }

        return ack?.({ ok: true, lot: result.lot });
      } catch (err) {
        if (err instanceof AuctionError) {
          return ack?.({ ok: false, error: err.message, code: err.code });
        }
        console.error('[SOCKET] bid:place error:', err);
        return ack?.({ ok: false, error: 'Server error placing bid.' });
      }
    });

    socket.on('lot:ignore', async (payload = {}, ack) => {
      if (role !== 'PARTICIPANT') {
        return ack?.({ ok: false, error: 'Only participants can ignore a lot.' });
      }
      try {
        const result = await ignoreLotAtomic({
          teamId,
          problemId: payload?.problemId,
        });

        io.to(`team:${teamId}`).emit('lot:ignored', {
          problemId: result.lot.problemId,
          ignoredTeams: result.lot.ignoredTeams,
        });

        return ack?.({ ok: true, problemId: result.lot.problemId });
      } catch (err) {
        if (err instanceof AuctionError) {
          return ack?.({ ok: false, error: err.message, code: err.code });
        }
        console.error('[SOCKET] lot:ignore error:', err);
        return ack?.({ ok: false, error: 'Server error ignoring lot.' });
      }
    });
  });

  // Server-Authoritative Countdown Loop (checks expiry every 500ms, syncs every 1000ms)
  let tickCount = 0;
  let closingInFlight = false;

  const timerInterval = setInterval(async () => {
    tickCount += 1;
    try {
      const liveLot = await Problem.findOne({ status: 'LIVE' })
        .select('problemId endsAt isPaused remainingMsOnPause')
        .lean();

      if (!liveLot) return;

      if (!liveLot.isPaused && liveLot.endsAt && new Date(liveLot.endsAt).getTime() <= Date.now()) {
        if (closingInFlight) return;
        closingInFlight = true;
        try {
          const result = await closeLotAtomic({ problemId: liveLot.problemId, force: false });
          if (result.closed) {
            const allProblems = await Problem.find().sort({ order: 1, createdAt: 1 }).lean();
            io.emit('lot:closed', { lot: result.lot });
            io.emit('queue:updated', { problems: allProblems });
            if (result.winningTeam) {
              io.to(`team:${result.winningTeam.teamId}`).emit('team:wallet_updated', {
                team: result.winningTeam,
              });
            }
          }
        } finally {
          closingInFlight = false;
        }
        return;
      }

      if (tickCount % 2 === 0) {
        io.emit('timer:sync', {
          problemId: liveLot.problemId,
          serverNow: Date.now(),
          endsAt: liveLot.endsAt,
          isPaused: liveLot.isPaused,
          remainingMsOnPause: liveLot.remainingMsOnPause,
        });
      }
    } catch (err) {
      console.error('[TIMER] Countdown loop error:', err);
    }
  }, 500);

  io.on('close', () => clearInterval(timerInterval));

  return io;
}
