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
const origin = config.clientOrigin === '*' ? true : config.clientOrigin.split(',');
const io = new Server(server, { cors: { origin, credentials: true } });

app.use(cors({ origin, credentials: true }));
app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } })); // raw body needed for webhook signatures

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    await redis.ping();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// Socket.IO: clients join a room per auction to receive live bids
io.use((socket, next) => {
  const t = socket.handshake.auth?.token;
  if (t) { try { socket.user = verifyToken(t); } catch { /* anonymous viewer */ } }
  next();
});
io.on('connection', (socket) => {
  if (socket.user) socket.join(`user:${socket.user.id}`); // private room for order updates
  socket.on('item:join', (id) => socket.join(`item:${Number(id)}`));
  socket.on('item:leave', (id) => socket.leave(`item:${Number(id)}`));
});

app.use('/api', buildRouter(io));
app.use('/api', buildOrdersRouter(io));
app.use('/api', buildAdminRouter(io));
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});


await initDb();
initNotify();
initAuctions(io);
await rescheduleActive();
server.listen(config.port, () => console.log(`CampusBid API on :${config.port}`));
