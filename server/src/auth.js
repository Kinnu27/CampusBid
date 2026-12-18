import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { pool } from './db.js';

export const isAdminEmail = (email) => config.adminEmails.includes(String(email).toLowerCase());

export const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, upiId: u.upi_id ?? null, isAdmin: isAdminEmail(u.email),
});

export const sign = (u) =>
  jwt.sign({ id: u.id, name: u.name, admin: isAdminEmail(u.email) }, config.jwtSecret, { expiresIn: '7d' });

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

export async function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  let payload;
  try { payload = verifyToken(token); } catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
  const { rows } = await pool.query('SELECT banned FROM users WHERE id=$1', [payload.id]);
  if (!rows[0]) return res.status(401).json({ error: 'Account not found' });
  if (rows[0].banned) return res.status(403).json({ error: 'Your account has been suspended' });
  req.user = payload;
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user?.admin) return res.status(403).json({ error: 'Admins only' });
  next();
}
