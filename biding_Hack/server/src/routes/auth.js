import express from 'express';
import bcrypt from 'bcryptjs';
import { Team } from '../models/Team.js';
import { requireAuth, signToken } from '../middleware/auth.js';

const router = express.Router();

router.post('/login', async (req, res) => {
  try {
    const { teamId, passcode } = req.body || {};
    if (!teamId || !passcode) {
      return res.status(400).json({ error: 'Team ID and Passcode are required.' });
    }

    const normalizedId = String(teamId).trim().toUpperCase();
    const team = await Team.findOne({ teamId: normalizedId }).populate(
      'wonProblems',
      'problemId statement winningBid'
    );

    if (!team) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const valid = await bcrypt.compare(String(passcode).trim(), team.passcodeHash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const token = signToken({ role: team.role, teamId: team.teamId });
    return res.json({
      token,
      user: team.toSafeProfile(),
    });
  } catch (err) {
    console.error('[AUTH] Login error:', err);
    return res.status(500).json({ error: 'Authentication service error.' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const team = await Team.findOne({ teamId: req.user.teamId }).populate(
      'wonProblems',
      'problemId statement winningBid'
    );
    if (!team) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    return res.json({ user: team.toSafeProfile() });
  } catch (err) {
    console.error('[AUTH] /me error:', err);
    return res.status(500).json({ error: 'Failed to load profile.' });
  }
});

export default router;
