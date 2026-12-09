import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { Team } from '../models/Team.js';
import { AuctionConfig } from '../models/AuctionConfig.js';
import { Problem } from '../models/Problem.js';
import { BidLog } from '../models/BidLog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ADJECTIVES = [
  'Quantum', 'Cyber', 'Hyper', 'Neon', 'Apex', 'Neural', 'Orbit', 'Solar', 'Pulse', 'Vertex',
  'Prism', 'Nova', 'Aether', 'Flux', 'Vector', 'Chrono', 'Titan', 'Vortex', 'Matrix', 'Zenith',
];
const NOUNS = [
  'Falcons', 'Kernels', 'Builders', 'Executors', 'Synthesizers',
  'Mavericks', 'Compilers', 'Pioneers', 'Architects', 'Sentinels',
];

function generatePasscode() {
  // 8-char unambiguous uppercase alphanumeric code
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function generateTeamName(index) {
  const adj = ADJECTIVES[(index - 1) % ADJECTIVES.length];
  const noun = NOUNS[Math.floor((index - 1) / ADJECTIVES.length) % NOUNS.length];
  return `${adj} ${noun} ${String(index).padStart(2, '0')}`;
}

async function seed() {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hackathon_bidding?replicaSet=rs0';
  const masterPasscode = process.env.MASTER_PASSCODE || 'MASTER-ADMIN-2026';
  const defaultBudget = Number(process.env.DEFAULT_TOTAL_BUDGET || 10000);

  await connectDB(mongoUri);

  console.log('[SEED] Clearing existing teams, auction config, problems, and bid logs...');
  await Promise.all([
    Team.deleteMany({}),
    AuctionConfig.deleteMany({}),
    Problem.deleteMany({}),
    BidLog.deleteMany({}),
  ]);

  await AuctionConfig.create({
    key: 'GLOBAL',
    totalBudget: defaultBudget,
    baseBidAmount: 500,
    bidIncrement: 100,
    timerSeconds: 30,
    maxProblemsPerTeam: 2,
    rulesLocked: false,
  });

  const csvRows = ['role,teamId,teamName,passcode,totalBudget'];
  const docsToInsert = [];

  // 1. Master Admin
  const masterHash = await bcrypt.hash(masterPasscode, 10);
  docsToInsert.push({
    teamId: 'MASTER',
    teamName: 'Master Auction Control',
    role: 'MASTER',
    passcodeHash: masterHash,
    totalBudget: 0,
    spentBudget: 0,
    lockedBudget: 0,
    wonProblems: [],
  });
  csvRows.push(`MASTER,MASTER,"Master Auction Control",${masterPasscode},0`);

  // 2. 100 Participant Teams (TEAM_001 to TEAM_100)
  for (let i = 1; i <= 100; i += 1) {
    const teamId = `TEAM_${String(i).padStart(3, '0')}`;
    const teamName = generateTeamName(i);
    const passcode = generatePasscode();
    const passcodeHash = await bcrypt.hash(passcode, 8);

    docsToInsert.push({
      teamId,
      teamName,
      role: 'PARTICIPANT',
      passcodeHash,
      totalBudget: defaultBudget,
      spentBudget: 0,
      lockedBudget: 0,
      wonProblems: [],
    });

    csvRows.push(`PARTICIPANT,${teamId},"${teamName}",${passcode},${defaultBudget}`);
  }

  await Team.insertMany(docsToInsert);

  const outputPath = path.resolve(__dirname, '../../seed-credentials.csv');
  fs.writeFileSync(outputPath, csvRows.join('\n'), 'utf8');

  console.log(`[SEED] Seeded 1 MASTER + 100 PARTICIPANT teams.`);
  console.log(`[SEED] Distributable credentials CSV written to: ${outputPath}`);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('[SEED] Failed:', err);
  process.exit(1);
});
