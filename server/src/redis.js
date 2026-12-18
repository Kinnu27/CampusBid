import Redis from 'ioredis';
import { config } from './config.js';

// BullMQ requires maxRetriesPerRequest: null
export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });

// Fixed-window rate limiter backed by Redis
export function rateLimit({ windowSec, max, key }) {
  return async (req, res, next) => {
    try {
      const id = req.user?.id ?? req.ip;
      const k = `rl:${key}:${id}`;
      const n = await redis.incr(k);
      if (n === 1) await redis.expire(k, windowSec);
      if (n > max) return res.status(429).json({ error: 'Too many requests, slow down.' });
      next();
    } catch (e) {
      next(); // fail open if Redis hiccups
    }
  };
}
