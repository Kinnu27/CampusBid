import 'express-async-errors';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { z } from 'zod';
import { pool } from './db.js';
import { config } from './config.js';
import { sign, requireAuth, publicUser } from './auth.js';
import { notifyUser } from './notify.js';
import { rateLimit } from './redis.js';
import { scheduleClose, refreshActiveGauge } from './auctions.js';
import { bidsPlaced, bidsRejected, bidLatency } from './metrics.js';

const hasCloudinary = Boolean(config.cloudinary.cloud_name && config.cloudinary.api_key);
if (hasCloudinary) cloudinary.config(config.cloudinary);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const itemSelect = `
  SELECT i.*, s.name AS seller_name, h.name AS highest_bidder_name,
         (SELECT count(*)::int FROM bids b WHERE b.item_id=i.id) AS bid_count,
         (SELECT round(avg(stars)::numeric,1)::float FROM ratings rt WHERE rt.ratee_id=i.seller_id) AS seller_rating,
         (SELECT count(*)::int FROM ratings rt WHERE rt.ratee_id=i.seller_id) AS seller_rating_count
  FROM items i
  JOIN users s ON s.id=i.seller_id
  LEFT JOIN users h ON h.id=i.highest_bidder_id`;

const shape = (r) => ({
  id: r.id, title: r.title, description: r.description, category: r.category, imageUrl: r.image_url,
  startPrice: Number(r.start_price), currentPrice: Number(r.current_price), status: r.status,
  endsAt: r.ends_at, sellerId: r.seller_id, sellerName: r.seller_name,
  highestBidderId: r.highest_bidder_id, highestBidderName: r.highest_bidder_name, bidCount: r.bid_count,
  sellerRating: r.seller_rating, sellerRatingCount: r.seller_rating_count,
});

export function buildRouter(io) {
  const r = Router();

  // ---------- Auth ----------
  const creds = z.object({
    name: z.string().min(2).max(60),
    email: z.string().email(),
    password: z.string().min(6).max(100),
  });
  r.post('/auth/register', rateLimit({ windowSec: 60, max: 10, key: 'register' }), async (req, res) => {
    const p = creds.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
    const { name, email, password } = p.data;
    try {
      const hash = await bcrypt.hash(password, 10);
      const { rows } = await pool.query(
        'INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email,upi_id',
        [name, email.toLowerCase(), hash]);
      res.status(201).json({ user: publicUser(rows[0]), token: sign(rows[0]) });
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'Email already registered' });
      throw e;
    }
  });
  r.post('/auth/login', rateLimit({ windowSec: 60, max: 20, key: 'login' }), async (req, res) => {
    const { email, password } = req.body || {};
    const { rows } = await pool.query('SELECT * FROM users WHERE email=$1', [String(email || '').toLowerCase()]);
    const u = rows[0];
    if (!u || !(await bcrypt.compare(String(password || ''), u.password_hash)))
      return res.status(401).json({ error: 'Invalid email or password' });
    if (u.banned) return res.status(403).json({ error: 'Your account has been suspended' });
    res.json({ user: publicUser(u), token: sign(u) });
  });

  // ---------- Profile ----------
  r.get('/me', requireAuth, async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM users WHERE id=$1', [req.user.id]);
    const rt = await pool.query('SELECT round(avg(stars)::numeric,1)::float AS avg, count(*)::int AS n FROM ratings WHERE ratee_id=$1', [req.user.id]);
    res.json({ ...publicUser(rows[0]), rating: rt.rows[0].avg, ratingCount: rt.rows[0].n });
  });
  r.put('/me', requireAuth, async (req, res) => {
    const p = z.object({ upiId: z.string().trim().regex(/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$/, 'Enter a valid UPI ID, like name@okhdfcbank') }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
    const { rows } = await pool.query('UPDATE users SET upi_id=$1 WHERE id=$2 RETURNING *', [p.data.upiId, req.user.id]);
    res.json(publicUser(rows[0]));
  });

  // ---------- Items ----------
  r.get('/items', async (req, res) => {
    const { status = 'active', category, q } = req.query;
    const where = ['i.status = $1'];
    const params = [status === 'closed' ? 'closed' : 'active'];
    if (category) { params.push(category); where.push(`i.category = $${params.length}`); }
    if (q) { params.push(`%${q}%`); where.push(`i.title ILIKE $${params.length}`); }
    const order = params[0] === 'active' ? 'i.ends_at ASC' : 'i.ends_at DESC';
    const { rows } = await pool.query(`${itemSelect} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 60`, params);
    res.json(rows.map(shape));
  });

  r.get('/items/:id', async (req, res) => {
    const { rows } = await pool.query(`${itemSelect} WHERE i.id=$1`, [req.params.id]);
    if (!rows[0] || rows[0].status === 'removed') return res.status(404).json({ error: 'Item not found' });
    const bids = await pool.query(
      `SELECT b.id, b.amount, b.created_at, u.name AS bidder_name, b.user_id
       FROM bids b JOIN users u ON u.id=b.user_id WHERE b.item_id=$1 ORDER BY b.created_at ASC`, [req.params.id]);
    res.json({
      ...shape(rows[0]),
      bids: bids.rows.map((b) => ({ id: b.id, amount: Number(b.amount), createdAt: b.created_at, bidderName: b.bidder_name, userId: b.user_id })),
    });
  });

  const newItem = z.object({
    title: z.string().min(3).max(100),
    description: z.string().max(1000).optional().default(''),
    category: z.enum(['books', 'electronics', 'furniture', 'clothing', 'cycles', 'other']).default('other'),
    startPrice: z.coerce.number().positive().max(1_000_000),
    durationMinutes: z.coerce.number().int().min(1).max(60 * 24 * 7).optional(),
    durationSeconds: z.coerce.number().int().min(1).max(3600).optional(), // honoured only when ALLOW_SHORT_AUCTIONS=1 (tests)
    imageUrl: z.string().url().optional(),
  });
  r.post('/items', requireAuth, rateLimit({ windowSec: 60, max: 10, key: 'create' }), upload.single('image'), async (req, res) => {
    const p = newItem.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
    const d = p.data;
    const ms = config.allowShortAuctions && d.durationSeconds ? d.durationSeconds * 1000 : (d.durationMinutes ?? 0) * 60_000;
    if (!ms) return res.status(400).json({ error: 'Choose an auction length' });
    const me = await pool.query('SELECT upi_id FROM users WHERE id=$1', [req.user.id]);
    if (!me.rows[0]?.upi_id) return res.status(400).json({ error: 'Add your UPI ID in your profile before listing, so buyers can pay you.' });
    let imageUrl = d.imageUrl || null;
    if (req.file && hasCloudinary) {
      imageUrl = await new Promise((resolve, reject) => {
        cloudinary.uploader.upload_stream({ folder: 'campusbid' }, (err, out) => (err ? reject(err) : resolve(out.secure_url)))
          .end(req.file.buffer);
      });
    }
    const endsAt = new Date(Date.now() + ms);
    const { rows } = await pool.query(
      `INSERT INTO items(seller_id,title,description,category,image_url,start_price,current_price,ends_at)
       VALUES($1,$2,$3,$4,$5,$6,$6,$7) RETURNING id`,
      [req.user.id, d.title, d.description, d.category, imageUrl, d.startPrice, endsAt]);
    await scheduleClose(rows[0].id, endsAt);
    await refreshActiveGauge();
    io.emit('auction:list-changed');
    res.status(201).json({ id: rows[0].id });
  });

  // ---------- Bidding (the interesting part) ----------
  // A row lock (SELECT ... FOR UPDATE) serialises concurrent bids on one item, so two people
  // can never both win with the same price and the price can only go up.
  r.post('/items/:id/bids', requireAuth, rateLimit({ windowSec: 10, max: 20, key: 'bid' }), async (req, res) => {
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });
    const end = bidLatency.startTimer();
    const client = await pool.connect();
    const reject = (code, msg, reason) => { bidsRejected.inc({ reason }); return res.status(code).json({ error: msg }); };
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM items WHERE id=$1 FOR UPDATE', [req.params.id]);
      const item = rows[0];
      if (!item) { await client.query('ROLLBACK'); return reject(404, 'Item not found', 'missing'); }
      if (item.seller_id === req.user.id) { await client.query('ROLLBACK'); return reject(403, "You can't bid on your own item", 'own_item'); }
      if (item.status !== 'active' || new Date(item.ends_at) <= new Date()) { await client.query('ROLLBACK'); return reject(409, 'Auction has ended', 'ended'); }
      const min = Number(item.current_price) + (item.highest_bidder_id ? config.minIncrement : 0);
      if (amount < min) { await client.query('ROLLBACK'); return reject(409, `Bid must be at least ${min}`, 'too_low'); }
      if (item.highest_bidder_id === req.user.id) { await client.query('ROLLBACK'); return reject(409, 'You are already the highest bidder', 'self_outbid'); }

      let endsAt = new Date(item.ends_at);
      let extended = false;
      if (endsAt.getTime() - Date.now() <= config.antiSnipeWindowMs) {
        endsAt = new Date(endsAt.getTime() + config.antiSnipeExtendMs);
        extended = true;
      }
      const bid = await client.query('INSERT INTO bids(item_id,user_id,amount) VALUES($1,$2,$3) RETURNING id, created_at', [item.id, req.user.id, amount]);
      await client.query('UPDATE items SET current_price=$1, highest_bidder_id=$2, ends_at=$3 WHERE id=$4', [amount, req.user.id, endsAt, item.id]);
      await client.query('COMMIT');

      if (extended) await scheduleClose(item.id, endsAt);
      if (item.highest_bidder_id && item.highest_bidder_id !== req.user.id)
        notifyUser(item.highest_bidder_id, `You were outbid on "${item.title}"`,
          `${req.user.name} bid Rs ${amount}. Bid again before it ends:\n${config.appUrl}/items/${item.id}`);
      bidsPlaced.inc();
      const payload = {
        itemId: item.id, amount, bidderId: req.user.id, bidderName: req.user.name,
        createdAt: bid.rows[0].created_at, endsAt, extended,
      };
      io.to(`item:${item.id}`).emit('bid:new', payload);
      io.emit('auction:list-changed');
      res.status(201).json(payload);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
      end();
    }
  });

  // ---------- Dashboard ----------
  r.get('/me/dashboard', requireAuth, async (req, res) => {
    const uid = req.user.id;
    const [selling, bidding, activity] = await Promise.all([
      pool.query(`${itemSelect} WHERE i.seller_id=$1 ORDER BY i.created_at DESC`, [uid]),
      pool.query(`${itemSelect} WHERE i.id IN (SELECT DISTINCT item_id FROM bids WHERE user_id=$1) ORDER BY i.ends_at DESC`, [uid]),
      pool.query(
        `SELECT to_char(date_trunc('day', created_at),'YYYY-MM-DD') AS day, count(*)::int AS bids, sum(amount)::float AS volume
         FROM bids WHERE item_id IN (SELECT id FROM items WHERE seller_id=$1) OR user_id=$1
         GROUP BY 1 ORDER BY 1`, [uid]),
    ]);
    const bidItems = bidding.rows.map(shape).map((i) => ({
      ...i, leading: i.highestBidderId === uid, won: i.status === 'closed' && i.highestBidderId === uid,
    }));
    res.json({
      selling: selling.rows.map(shape),
      bidding: bidItems,
      activity: activity.rows,
      totals: {
        listed: selling.rowCount,
        won: bidItems.filter((i) => i.won).length,
        leading: bidItems.filter((i) => i.status === 'active' && i.leading).length,
        revenue: selling.rows.filter((i) => i.status === 'closed' && i.highest_bidder_id).reduce((s, i) => s + Number(i.current_price), 0),
      },
    });
  });

  return r;
}
