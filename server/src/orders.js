import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db.js';
import { config } from './config.js';
import { requireAuth } from './auth.js';
import { notifyUser, scheduleReminder } from './notify.js';
import { createRazorpayOrder, razorpayEnabled, upiLink, verifyCheckoutSignature, verifyWebhookSignature } from './payments.js';

const orderSelect = `
  SELECT o.*, i.title, i.image_url, b.name AS buyer_name, s.name AS seller_name, s.upi_id AS seller_upi
  FROM orders o
  JOIN items i ON i.id=o.item_id
  JOIN users b ON b.id=o.buyer_id
  JOIN users s ON s.id=o.seller_id`;

async function shape(o, uid) {
  const isBuyer = o.buyer_id === uid;
  const { rows: ratings } = await pool.query('SELECT rater_id, stars, comment FROM ratings WHERE order_id=$1', [o.id]);
  const mine = ratings.find((r) => r.rater_id === uid);
  const theirs = ratings.find((r) => r.rater_id !== uid);
  const payable = ['awaiting_payment', 'payment_claimed'].includes(o.status);
  return {
    id: o.id, itemId: o.item_id, title: o.title, imageUrl: o.image_url, amount: Number(o.amount), status: o.status,
    role: isBuyer ? 'buyer' : 'seller', payBy: o.pay_by,
    overdue: o.status === 'awaiting_payment' && new Date(o.pay_by) < new Date(),
    buyer: { id: o.buyer_id, name: o.buyer_name }, seller: { id: o.seller_id, name: o.seller_name },
    paymentMethod: o.payment_method, paymentRef: o.payment_ref, paidAt: o.paid_at, completedAt: o.completed_at,
    // The seller's UPI ID is only shown to the buyer, and only while payment is pending
    upi: isBuyer && payable && o.seller_upi
      ? { vpa: o.seller_upi, link: upiLink({ vpa: o.seller_upi, name: o.seller_name, amount: o.amount, note: `CampusBid #${o.id}` }) }
      : null,
    razorpayEnabled: razorpayEnabled(),
    myRating: mine ? { stars: mine.stars, comment: mine.comment } : null,
    theirRating: theirs ? { stars: theirs.stars, comment: theirs.comment } : null,
  };
}

// Called when an auction closes with a winner
export async function createOrderForItem(item) {
  const payBy = new Date(Date.now() + config.payWindowHours * 3600_000);
  const { rows } = await pool.query(
    `INSERT INTO orders(item_id,buyer_id,seller_id,amount,pay_by) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT (item_id) DO NOTHING RETURNING id`,
    [item.id, item.highest_bidder_id, item.seller_id, item.current_price, payBy]);
  if (!rows[0]) return null;
  const id = rows[0].id;
  const link = `${config.appUrl}/orders/${id}`;
  await notifyUser(item.highest_bidder_id, `You won "${item.title}"!`,
    `Congratulations, you won "${item.title}" for Rs ${item.current_price}. Pay the seller within ${config.payWindowHours} hours:\n${link}`);
  await notifyUser(item.seller_id, `Your item "${item.title}" sold`,
    `"${item.title}" sold for Rs ${item.current_price}. The buyer has ${config.payWindowHours} hours to pay. Track it here:\n${link}`);
  await scheduleReminder(id, Math.floor(config.payWindowHours / 2) * 3600_000);
  return id;
}

export function buildOrdersRouter(io) {
  const r = Router();

  async function loadOrder(req, res) {
    const { rows } = await pool.query(`${orderSelect} WHERE o.id=$1`, [req.params.id]);
    const o = rows[0];
    if (!o || (o.buyer_id !== req.user.id && o.seller_id !== req.user.id)) { res.status(404).json({ error: 'Order not found' }); return null; }
    return o;
  }
  const push = (o, event) => io.to(`user:${o.buyer_id}`).to(`user:${o.seller_id}`).emit('orders:changed', { orderId: o.id, event });
  const bad = (res, msg, code = 409) => res.status(code).json({ error: msg });

  r.get('/me/orders', requireAuth, async (req, res) => {
    const { rows } = await pool.query(`${orderSelect} WHERE o.buyer_id=$1 OR o.seller_id=$1 ORDER BY o.created_at DESC`, [req.user.id]);
    res.json(await Promise.all(rows.map((o) => shape(o, req.user.id))));
  });

  r.get('/orders/:id', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    res.json(await shape(o, req.user.id));
  });

  // ---- UPI: buyer pays the seller directly, then reports the transaction reference (UTR) ----
  r.post('/orders/:id/claim-paid', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.buyer_id !== req.user.id) return bad(res, 'Only the buyer can do this', 403);
    if (o.status !== 'awaiting_payment') return bad(res, 'Order is not awaiting payment');
    const ref = z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'Enter the UPI transaction reference (UTR)').safeParse(req.body?.reference);
    if (!ref.success) return bad(res, ref.error.issues[0].message, 400);
    await pool.query("UPDATE orders SET status='payment_claimed', payment_method='upi', payment_ref=$1 WHERE id=$2", [ref.data, o.id]);
    await notifyUser(o.seller_id, `Payment claimed for "${o.title}"`,
      `${o.buyer_name} says they paid Rs ${o.amount} by UPI (ref ${ref.data}). Check your UPI app and confirm:\n${config.appUrl}/orders/${o.id}`);
    push(o, 'claimed');
    res.json({ ok: true });
  });

  r.post('/orders/:id/confirm-payment', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.seller_id !== req.user.id) return bad(res, 'Only the seller can do this', 403);
    if (o.status !== 'payment_claimed') return bad(res, 'No payment to confirm');
    await pool.query("UPDATE orders SET status='paid', paid_at=now() WHERE id=$1", [o.id]);
    await notifyUser(o.buyer_id, `Payment confirmed for "${o.title}"`, `${o.seller_name} confirmed your payment. Arrange the hand-over, then mark the item received.\n${config.appUrl}/orders/${o.id}`);
    push(o, 'paid');
    res.json({ ok: true });
  });

  r.post('/orders/:id/reject-payment', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.seller_id !== req.user.id) return bad(res, 'Only the seller can do this', 403);
    if (o.status !== 'payment_claimed') return bad(res, 'No payment to reject');
    await pool.query("UPDATE orders SET status='awaiting_payment', payment_ref=NULL, payment_method=NULL WHERE id=$1", [o.id]);
    await notifyUser(o.buyer_id, `Payment not received for "${o.title}"`, `${o.seller_name} could not find your payment. Please check the reference and try again.\n${config.appUrl}/orders/${o.id}`);
    push(o, 'rejected');
    res.json({ ok: true });
  });

  // ---- Razorpay (test mode demo checkout) ----
  r.post('/orders/:id/razorpay', requireAuth, async (req, res) => {
    if (!razorpayEnabled()) return bad(res, 'Online checkout is not configured', 503);
    const o = await loadOrder(req, res); if (!o) return;
    if (o.buyer_id !== req.user.id) return bad(res, 'Only the buyer can pay', 403);
    if (o.status !== 'awaiting_payment') return bad(res, 'Order is not awaiting payment');
    const rz = await createRazorpayOrder(Number(o.amount), `campusbid-${o.id}`);
    await pool.query('UPDATE orders SET razorpay_order_id=$1 WHERE id=$2', [rz.id, o.id]);
    res.json({ keyId: config.razorpay.keyId, orderId: rz.id, amount: rz.amount, currency: rz.currency, name: 'CampusBid', description: o.title });
  });

  async function markRazorpayPaid(orderRow, paymentId) {
    const { rowCount } = await pool.query(
      `UPDATE orders SET status='paid', payment_method='razorpay', razorpay_payment_id=$1, paid_at=now()
       WHERE id=$2 AND status IN ('awaiting_payment','payment_claimed')`, [paymentId, orderRow.id]);
    if (rowCount) {
      await notifyUser(orderRow.seller_id, `Payment received for "${orderRow.title}"`, `${orderRow.buyer_name} paid Rs ${orderRow.amount} online. Arrange the hand-over.\n${config.appUrl}/orders/${orderRow.id}`);
      push(orderRow, 'paid');
    }
    return rowCount > 0;
  }

  r.post('/orders/:id/razorpay/verify', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.buyer_id !== req.user.id) return bad(res, 'Only the buyer can pay', 403);
    const { razorpay_payment_id: pid, razorpay_signature: sig, razorpay_order_id: oid } = req.body || {};
    if (!o.razorpay_order_id || oid !== o.razorpay_order_id || !verifyCheckoutSignature(oid, pid, sig))
      return bad(res, 'Payment verification failed', 400);
    await markRazorpayPaid(o, pid);
    res.json({ ok: true });
  });

  // Server-to-server confirmation (covers the case where the buyer closes the tab after paying)
  r.post('/webhooks/razorpay', async (req, res) => {
    if (!verifyWebhookSignature(req.rawBody, req.headers['x-razorpay-signature'])) return res.status(400).json({ error: 'bad signature' });
    const p = req.body?.payload?.payment?.entity;
    if (req.body?.event === 'payment.captured' && p?.order_id) {
      const { rows } = await pool.query(`${orderSelect} WHERE o.razorpay_order_id=$1`, [p.order_id]);
      if (rows[0]) await markRazorpayPaid(rows[0], p.id);
    }
    res.json({ ok: true });
  });

  // ---- Fulfilment, cancellation, ratings ----
  r.post('/orders/:id/received', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.buyer_id !== req.user.id) return bad(res, 'Only the buyer can do this', 403);
    if (o.status !== 'paid') return bad(res, 'Order is not paid yet');
    await pool.query("UPDATE orders SET status='completed', completed_at=now() WHERE id=$1", [o.id]);
    await notifyUser(o.seller_id, `Order complete: "${o.title}"`, `${o.buyer_name} received the item. You can now rate each other.\n${config.appUrl}/orders/${o.id}`);
    push(o, 'completed');
    res.json({ ok: true });
  });

  r.post('/orders/:id/cancel', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.seller_id !== req.user.id) return bad(res, 'Only the seller can cancel', 403);
    if (o.status !== 'awaiting_payment' || new Date(o.pay_by) > new Date()) return bad(res, 'You can cancel only after the payment deadline passes with no payment');
    await pool.query("UPDATE orders SET status='cancelled' WHERE id=$1", [o.id]);
    await notifyUser(o.buyer_id, `Order cancelled: "${o.title}"`, `The seller cancelled this order because payment was not made in time.`);
    push(o, 'cancelled');
    res.json({ ok: true });
  });

  r.post('/orders/:id/rate', requireAuth, async (req, res) => {
    const o = await loadOrder(req, res); if (!o) return;
    if (o.status !== 'completed') return bad(res, 'You can rate once the order is complete');
    const p = z.object({ stars: z.coerce.number().int().min(1).max(5), comment: z.string().max(300).optional().default('') }).safeParse(req.body);
    if (!p.success) return bad(res, p.error.issues[0].message, 400);
    const ratee = o.buyer_id === req.user.id ? o.seller_id : o.buyer_id;
    try {
      await pool.query('INSERT INTO ratings(order_id,rater_id,ratee_id,stars,comment) VALUES($1,$2,$3,$4,$5)', [o.id, req.user.id, ratee, p.data.stars, p.data.comment]);
    } catch (e) { if (e.code === '23505') return bad(res, 'You already rated this order'); throw e; }
    push(o, 'rated');
    res.status(201).json({ ok: true });
  });

  return r;
}
