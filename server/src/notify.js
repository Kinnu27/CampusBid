import { Queue, Worker } from 'bullmq';
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { pool } from './db.js';
import { redis } from './redis.js';

const transport = config.smtpUrl
  ? nodemailer.createTransport(config.smtpUrl)
  : nodemailer.createTransport({ jsonTransport: true }); // dev: no SMTP configured, log instead
let queue;

export function initNotify() {
  queue = new Queue('email', { connection: redis });
  new Worker('email', async (job) => {
    if (job.name === 'remind') return remindIfUnpaid(job.data.orderId);
    const { to, subject, text } = job.data;
    await transport.sendMail({ from: config.mailFrom, to, subject, text });
    if (!config.smtpUrl) console.log(`[mail:dev] to=${to} | ${subject}`);
  }, { connection: redis, concurrency: 3 });
}

// Fire-and-forget: queue an email to a user, retried with backoff if SMTP is down
export async function notifyUser(userId, subject, text) {
  try {
    const { rows } = await pool.query('SELECT email FROM users WHERE id=$1', [userId]);
    if (!rows[0]) return;
    await queue.add('send', { to: rows[0].email, subject, text: `${text}\n\n- CampusBid\n${config.appUrl}` },
      { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: 50 });
  } catch (e) { console.error('notify failed', e.message); }
}

export async function scheduleReminder(orderId, delayMs) {
  await queue.add('remind', { orderId }, { delay: delayMs, jobId: `remind-${orderId}`, removeOnComplete: true });
}

async function remindIfUnpaid(orderId) {
  const { rows } = await pool.query(
    `SELECT o.*, i.title FROM orders o JOIN items i ON i.id=o.item_id WHERE o.id=$1`, [orderId]);
  const o = rows[0];
  if (!o || o.status !== 'awaiting_payment') return;
  await notifyUser(o.buyer_id, `Reminder: pay for "${o.title}"`,
    `You won "${o.title}" for Rs ${o.amount}. Please pay the seller before ${new Date(o.pay_by).toLocaleString()}.\n${config.appUrl}/orders/${o.id}`);
}
