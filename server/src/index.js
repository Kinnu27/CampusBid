import 'express-async-errors';
import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { config } from './config.js';
import { initDb, pool } from './db.js';
import { redis } from './redis.js';
import { verifyToken } from './auth.js';
import { initAuctions, rescheduleActive } from './auctions.js';
import { buildRouter } from './routes.js';
import { buildOrdersRouter } from './orders.js';
import { buildAdminRouter } from './admin.js';
import { initNotify } from './notify.js';
import { register } from './metrics.js';

const app = express();
const server = http.createServer(app);

// CORS configuration
// CORS configuration
const origin = [
  'https://campus-bid-lime.vercel.app',
  'https://campus-bid-tau.vercel.app',
  'http://localhost:5173',
  ...config.clientOrigin
    .split(',')
    .map(url => url.trim().replace(/\/+$/, ''))
    .filter(url => url && url !== '*')
];

console.log('Allowed CORS origins:', origin);

const corsOptions = {
  origin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
};

// Socket.IO configuration
const io = new Server(server, {
  cors: corsOptions
});

// Express middleware
app.use(cors(corsOptions));

app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));

// Root route
app.get('/', (_req, res) => {
  res.json({
    message: 'CampusBid API is running successfully',
    status: 'running'
  });
});

// Health check
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    await redis.ping();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// PostgreSQL test
app.get('/health/db', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ postgres: 'connected' });
  } catch (err) {
    console.error('PostgreSQL error:', err);
    res.status(503).json({ postgres: 'failed' });
  }
});

// Redis test
app.get('/health/redis', async (_req, res) => {
  try {
    await redis.ping();
    res.json({ redis: 'connected' });
  } catch (err) {
    console.error('Redis error:', err);
    res.status(503).json({ redis: 'failed' });
  }
});
// Metrics
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// Socket.IO authentication
io.use((socket, next) => {
  const t = socket.handshake.auth?.token;

  if (t) {
    try {
      socket.user = verifyToken(t);
    } catch {
      // Anonymous viewer
    }
  }

  next();
});

// Real-time auction connections
io.on('connection', (socket) => {
  if (socket.user) {
    socket.join(`user:${socket.user.id}`);
  }

  socket.on('item:join', (id) => {
    socket.join(`item:${Number(id)}`);
  });

  socket.on('item:leave', (id) => {
    socket.leave(`item:${Number(id)}`);
  });
});

// API routes
app.use('/api', buildRouter(io));
app.use('/api', buildOrdersRouter(io));
app.use('/api', buildAdminRouter(io));

// Error handler
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({
    error: 'Internal server error'
  });
});

// Initialize services
await initDb();
initNotify();
initAuctions(io);
await rescheduleActive();

// Start server
server.listen(config.port, () => {
  console.log(`CampusBid API on :${config.port}`);
});
