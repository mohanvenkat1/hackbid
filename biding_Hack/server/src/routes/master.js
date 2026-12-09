import express from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { parseProblemsFromPdf } from '../utils/pdfProblemParser.js';
import { Problem } from '../models/Problem.js';
import { Team } from '../models/Team.js';
import { getOrCreateConfig } from '../models/AuctionConfig.js';
import { closeLotAtomic, pushNextLotAtomic, AuctionError } from '../services/auctionTransactions.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are accepted.'));
    }
  },
});

router.use(requireAuth, requireRole('MASTER'));

// 1. PDF Ingestion & Line-by-Line Preview
router.post('/parse-pdf', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file uploaded.' });
    }
    const problems = await parseProblemsFromPdf(req.file.buffer);
    return res.json({ problems });
  } catch (err) {
    console.error('[MASTER] PDF parse error:', err);
    return res.status(400).json({ error: err.message || 'Failed to parse PDF.' });
  }
});

// 2. Save Edited Problem Queue
router.post('/problems/queue', async (req, res) => {
  try {
    const { problems } = req.body || {};
    if (!Array.isArray(problems) || problems.length === 0) {
      return res.status(400).json({ error: 'Provide a non-empty array of problems.' });
    }

    const sanitized = [];
    const seenIds = new Set();

    for (let i = 0; i < problems.length; i += 1) {
      const problemId = String(problems[i].problemId || '').trim();
      const statement = String(problems[i].statement || '').trim();
      if (!problemId || !statement) {
        return res.status(400).json({ error: `Row ${i + 1} is missing Problem ID or Statement.` });
      }
      if (seenIds.has(problemId.toUpperCase())) {
        return res.status(400).json({ error: `Duplicate Problem ID detected: ${problemId}` });
      }
      seenIds.add(problemId.toUpperCase());
      sanitized.push({
        problemId,
        statement,
        order: i + 1,
        status: 'PENDING',
      });
    }

    // Upsert or insert new PENDING problems without overwriting SOLD/LIVE/UNSOLD ones
    const existing = await Problem.find({ problemId: { $in: sanitized.map((p) => p.problemId) } });
    const existingMap = new Map(existing.map((p) => [p.problemId, p]));

    const ops = sanitized.map((item) => {
      const found = existingMap.get(item.problemId);
      if (found && found.status !== 'PENDING') {
        return null; // Preserve completed/live lots
      }
      return Problem.updateOne(
        { problemId: item.problemId },
        { $set: { statement: item.statement, order: item.order, status: 'PENDING' } },
        { upsert: true }
      );
    }).filter(Boolean);

    if (ops.length > 0) {
      await Promise.all(ops);
    }

    const allProblems = await Problem.find().sort({ order: 1, createdAt: 1 }).lean();
    req.app.get('io')?.emit('queue:updated', { problems: allProblems });

    return res.json({ problems: allProblems });
  } catch (err) {
    console.error('[MASTER] Queue save error:', err);
    return res.status(500).json({ error: 'Failed to save problems to queue.' });
  }
});

// 3. Get Master Dashboard State
router.get('/state', async (_req, res) => {
  try {
    const [config, problems, teams] = await Promise.all([
      getOrCreateConfig(),
      Problem.find().sort({ order: 1, createdAt: 1 }).lean(),
      Team.find({ role: 'PARTICIPANT' })
        .select('teamId teamName totalBudget spentBudget lockedBudget wonProblems')
        .populate('wonProblems', 'problemId winningBid')
        .sort({ teamId: 1 })
        .lean(),
    ]);

    return res.json({ config, problems, teams });
  } catch (err) {
    console.error('[MASTER] State error:', err);
    return res.status(500).json({ error: 'Failed to load Master Control state.' });
  }
});

// 4. Update & Lock Global Auction Rules
router.put('/config', async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    const { totalBudget, baseBidAmount, bidIncrement, timerSeconds, rulesLocked } = req.body || {};

    if (config.rulesLocked && rulesLocked !== false) {
      return res.status(409).json({ error: 'Auction rules are locked.' });
    }

    if (totalBudget !== undefined) config.totalBudget = Math.max(100, Number(totalBudget));
    if (baseBidAmount !== undefined) config.baseBidAmount = Math.max(1, Number(baseBidAmount));
    if (bidIncrement !== undefined) config.bidIncrement = Math.max(1, Number(bidIncrement));
    if (timerSeconds !== undefined) {
      config.timerSeconds = Math.min(600, Math.max(5, Number(timerSeconds)));
    }
    if (typeof rulesLocked === 'boolean') {
      config.rulesLocked = rulesLocked;
    }

    await config.save();

    // Sync participant totalBudget if no lot has been sold/live yet
    const activeOrSold = await Problem.exists({ status: { $in: ['LIVE', 'SOLD'] } });
    if (!activeOrSold && totalBudget !== undefined) {
      await Team.updateMany(
        { role: 'PARTICIPANT' },
        { $set: { totalBudget: config.totalBudget } }
      );
      req.app.get('io')?.emit('wallets:reset', { totalBudget: config.totalBudget });
    }

    req.app.get('io')?.emit('config:updated', { config: config.toObject() });
    return res.json({ config });
  } catch (err) {
    console.error('[MASTER] Config update error:', err);
    return res.status(500).json({ error: 'Failed to update auction rules.' });
  }
});

// 5. Push Next Problem Live
router.post('/lot/push-next', async (req, res) => {
  try {
    const { problemId } = req.body || {};
    const { lot, config } = await pushNextLotAtomic({ problemId });
    const allProblems = await Problem.find().sort({ order: 1, createdAt: 1 }).lean();

    const io = req.app.get('io');
    io?.emit('lot:live', { lot, config, serverNow: Date.now() });
    io?.emit('queue:updated', { problems: allProblems });

    return res.json({ lot, config });
  } catch (err) {
    if (err instanceof AuctionError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    console.error('[MASTER] Push next error:', err);
    return res.status(500).json({ error: 'Failed to push next problem live.' });
  }
});

// 6. Pause / Resume Timer
router.post('/lot/pause-resume', async (req, res) => {
  try {
    const config = await getOrCreateConfig();
    const lot = await Problem.findOne({ status: 'LIVE' });
    if (!lot) {
      return res.status(409).json({ error: 'No LIVE problem lot to pause or resume.' });
    }

    if (!lot.isPaused) {
      const remaining = lot.endsAt ? Math.max(0, lot.endsAt.getTime() - Date.now()) : 0;
      lot.isPaused = true;
      lot.remainingMsOnPause = remaining;
      lot.endsAt = null;
    } else {
      const resumeMs = lot.remainingMsOnPause > 0 ? lot.remainingMsOnPause : config.timerSeconds * 1000;
      lot.isPaused = false;
      lot.endsAt = new Date(Date.now() + resumeMs);
      lot.remainingMsOnPause = 0;
    }

    await lot.save();

    req.app.get('io')?.emit('lot:timer_toggled', {
      lot: lot.toObject(),
      serverNow: Date.now(),
    });

    return res.json({ lot });
  } catch (err) {
    console.error('[MASTER] Pause/resume error:', err);
    return res.status(500).json({ error: 'Failed to toggle timer.' });
  }
});

// 7. Force Close Lot
router.post('/lot/force-close', async (req, res) => {
  try {
    const result = await closeLotAtomic({ force: true });
    if (!result.closed) {
      return res.status(409).json({ error: 'No LIVE lot to close.' });
    }

    const allProblems = await Problem.find().sort({ order: 1, createdAt: 1 }).lean();
    const io = req.app.get('io');
    io?.emit('lot:closed', { lot: result.lot });
    io?.emit('queue:updated', { problems: allProblems });
    if (result.winningTeam) {
      io?.to(`team:${result.winningTeam.teamId}`).emit('team:wallet_updated', {
        team: result.winningTeam,
      });
    }

    return res.json({ lot: result.lot });
  } catch (err) {
    console.error('[MASTER] Force close error:', err);
    return res.status(500).json({ error: 'Failed to force close lot.' });
  }
});

// 8. Export Final Allocations CSV
router.get('/export-csv', async (_req, res) => {
  try {
    const problems = await Problem.find().sort({ order: 1, createdAt: 1 }).lean();
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

    const header = 'problemId,statement,status,winningTeamId,winningTeamName,winningBid,soldAt';
    const rows = problems.map((p) =>
      [
        escapeCsv(p.problemId),
        escapeCsv(p.statement),
        escapeCsv(p.status),
        escapeCsv(p.winningTeamId || ''),
        escapeCsv(p.winningTeamName || ''),
        p.winningBid || 0,
        p.soldAt ? new Date(p.soldAt).toISOString() : '',
      ].join(',')
    );

    const csv = [header, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hackathon-final-allocations.csv"');
    return res.send(csv);
  } catch (err) {
    console.error('[MASTER] Export CSV error:', err);
    return res.status(500).json({ error: 'Failed to export CSV.' });
  }
});

export default router;
