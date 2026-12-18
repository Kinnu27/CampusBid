import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db.js';
import { requireAuth, requireAdmin } from './auth.js';
import { removeCloseJob, refreshActiveGauge } from './auctions.js';
import { notifyUser } from './notify.js';
import { rateLimit } from './redis.js';

export function buildAdminRouter(io) {
  const r = Router();

  // Any signed-in user can report a listing (once per listing)
  r.post('/items/:id/report', requireAuth, rateLimit({ windowSec: 60, max: 10, key: 'report' }), async (req, res) => {
    const p = z.object({ reason: z.string().trim().min(5, 'Please describe the problem (at least 5 characters)').max(300) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
    const { rows } = await pool.query('SELECT id, seller_id FROM items WHERE id=$1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Item not found' });
    if (rows[0].seller_id === req.user.id) return res.status(400).json({ error: "You can't report your own listing" });
    try {
      await pool.query('INSERT INTO reports(item_id,reporter_id,reason) VALUES($1,$2,$3)', [req.params.id, req.user.id, p.data.reason]);
    } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'You already reported this listing' }); throw e; }
    res.status(201).json({ ok: true });
  });

  r.get('/admin/reports', requireAuth, requireAdmin, async (_req, res) => {
    const { rows } = await pool.query(`
      SELECT i.id AS item_id, i.title, i.status, i.seller_id, s.name AS seller_name, s.banned AS seller_banned,
             count(*)::int AS report_count, max(rp.created_at) AS last_reported,
             json_agg(json_build_object('reason', rp.reason, 'by', u.name) ORDER BY rp.created_at) AS reasons
      FROM reports rp
      JOIN items i ON i.id=rp.item_id JOIN users s ON s.id=i.seller_id JOIN users u ON u.id=rp.reporter_id
      WHERE rp.status='open'
      GROUP BY i.id, s.id ORDER BY report_count DESC, last_reported DESC`);
    res.json(rows.map((x) => ({
      itemId: x.item_id, title: x.title, status: x.status, sellerId: x.seller_id, sellerName: x.seller_name,
      sellerBanned: x.seller_banned, reportCount: x.report_count, lastReported: x.last_reported, reasons: x.reasons,
    })));
  });

  r.post('/admin/items/:id/remove', requireAuth, requireAdmin, async (req, res) => {
    const { rows } = await pool.query("UPDATE items SET status='removed' WHERE id=$1 AND status<>'removed' RETURNING id, seller_id, title", [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Item not found or already removed' });
    await pool.query("UPDATE reports SET status='resolved' WHERE item_id=$1", [req.params.id]);
    await removeCloseJob(rows[0].id);
    await refreshActiveGauge();
    await notifyUser(rows[0].seller_id, `Your listing "${rows[0].title}" was removed`, 'A moderator removed your listing after it was reported for breaking the rules.');
    io.emit('auction:list-changed');
    res.json({ ok: true });
  });

  r.post('/admin/reports/:itemId/dismiss', requireAuth, requireAdmin, async (req, res) => {
    await pool.query("UPDATE reports SET status='resolved' WHERE item_id=$1", [req.params.itemId]);
    res.json({ ok: true });
  });

  r.post('/admin/users/:id/ban', requireAuth, requireAdmin, async (req, res) => {
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: "You can't ban yourself" });
    const { rowCount } = await pool.query('UPDATE users SET banned=true WHERE id=$1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'User not found' });
    // Take down their live listings too
    const { rows } = await pool.query("UPDATE items SET status='removed' WHERE seller_id=$1 AND status='active' RETURNING id", [req.params.id]);
    for (const i of rows) await removeCloseJob(i.id);
    await refreshActiveGauge();
    io.emit('auction:list-changed');
    res.json({ ok: true, removedListings: rows.length });
  });

  return r;
}
