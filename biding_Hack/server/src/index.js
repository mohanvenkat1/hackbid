import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { connectDB } from './config/db.js';
import authRoutes from './routes/auth.js';
import masterRoutes from './routes/master.js';
import auctionRoutes from './routes/auction.js';
import { initSocketServer } from './socket/index.js';

const PORT = Number(process.env.PORT || 5000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const RAW_ORIGINS = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const ALLOWED_ORIGINS = RAW_ORIGINS.split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser requests (curl, health checks) or matching origins
    if (!origin) return callback(null, true);
    const normalized = origin.replace(/\/+$/, '');
    if (ALLOWED_ORIGINS.includes('*') || ALLOWED_ORIGINS.includes(normalized)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
};

const MONGODB_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hackathon_bidding?replicaSet=rs0';

const app = express();
const httpServer = http.createServer(app);

app.use(helmet());
app.use(
  cors({
    origin: CLIENT_ORIGIN,
    credentials: true,
  })
);
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

app.use('/api/auth', authRoutes);
app.use('/api/master', masterRoutes);
app.use('/api/auction', auctionRoutes);

// Global error handler (including Multer errors)
app.use((err, _req, res, _next) => {
  console.error('[SERVER] Unhandled error:', err);
  res.status(400).json({ error: err.message || 'Request failed.' });
});

async function bootstrap() {
  await connectDB(MONGODB_URI);
  const io = initSocketServer(httpServer, CLIENT_ORIGIN);
  const io = initSocketServer(httpServer, corsOptions);
  app.set('io', io);

  httpServer.listen(PORT, () => {
    console.log(`[SERVER] Hackathon Bidding Server running on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[SERVER] Fatal startup error:', err);
  process.exit(1);
});
