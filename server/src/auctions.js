import { Queue, Worker } from 'bullmq';
import { pool } from './db.js';
import { redis } from './redis.js';
import { auctionsClosed, activeAuctions } from './metrics.js';
import { createOrderForItem } from './orders.js';

const QUEUE = 'auction-close';
let queue;
let io;

export function initAuctions(socketServer) {
  io = socketServer;
  queue = new Queue(QUEUE, { connection: redis });
  new Worker(QUEUE, (job) => closeAuction(job.data.itemId), { connection: redis, concurrency: 5 });
}

const jobId = (itemId) => `close-${itemId}`;

// (Re)schedule the delayed job that closes an auction at endsAt
export async function scheduleClose(itemId, endsAt) {
  const delay = Math.max(0, new Date(endsAt).getTime() - Date.now());
  const existing = await queue.getJob(jobId(itemId));
  if (existing) await existing.remove().catch(() => {});
  await queue.add('close', { itemId }, { delay, jobId: jobId(itemId), removeOnComplete: true, removeOnFail: 100 });
}

export async function removeCloseJob(itemId) {
  const j = await queue.getJob(jobId(itemId));
  if (j) await j.remove().catch(() => {});
}

export async function closeAuction(itemId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM items WHERE id=$1 FOR UPDATE', [itemId]);
    const item = rows[0];
    if (!item || item.status !== 'active') { await client.query('ROLLBACK'); return; }
    // Anti-sniping may have pushed the end time forward: re-queue instead of closing early.
    if (new Date(item.ends_at).getTime() > Date.now() + 500) {
      await client.query('ROLLBACK');
      await scheduleClose(itemId, item.ends_at);
      return;
    }
    await client.query("UPDATE items SET status='closed' WHERE id=$1", [itemId]);
    await client.query('COMMIT');
    auctionsClosed.inc();
    await refreshActiveGauge();
    io?.to(`item:${itemId}`).emit('auction:closed', {
      itemId: Number(itemId), winnerId: item.highest_bidder_id, finalPrice: Number(item.current_price),
    });
    io?.emit('auction:list-changed');
    if (item.highest_bidder_id) await createOrderForItem(item);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// On boot, re-schedule any auction that is still active (queue survives in Redis, this is a safety net)
export async function rescheduleActive() {
  const { rows } = await pool.query("SELECT id, ends_at FROM items WHERE status='active'");
  for (const r of rows) await scheduleClose(r.id, r.ends_at);
  activeAuctions.set(rows.length);
}

export async function refreshActiveGauge() {
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM items WHERE status='active'");
  activeAuctions.set(rows[0].n);
}
