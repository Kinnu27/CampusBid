import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS items (
      id SERIAL PRIMARY KEY,
      seller_id INT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'other',
      image_url TEXT,
      start_price NUMERIC(10,2) NOT NULL,
      current_price NUMERIC(10,2) NOT NULL,
      highest_bidder_id INT REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
      ends_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS bids (
      id SERIAL PRIMARY KEY,
      item_id INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES users(id),
      amount NUMERIC(10,2) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS upi_id TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS banned BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE items DROP CONSTRAINT IF EXISTS items_status_check;
    ALTER TABLE items ADD CONSTRAINT items_status_check CHECK (status IN ('active','closed','removed'));
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      item_id INT NOT NULL UNIQUE REFERENCES items(id),
      buyer_id INT NOT NULL REFERENCES users(id),
      seller_id INT NOT NULL REFERENCES users(id),
      amount NUMERIC(10,2) NOT NULL,
      status TEXT NOT NULL DEFAULT 'awaiting_payment'
        CHECK (status IN ('awaiting_payment','payment_claimed','paid','completed','cancelled')),
      payment_method TEXT,
      payment_ref TEXT,
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      pay_by TIMESTAMPTZ NOT NULL,
      paid_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS ratings (
      id SERIAL PRIMARY KEY,
      order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      rater_id INT NOT NULL REFERENCES users(id),
      ratee_id INT NOT NULL REFERENCES users(id),
      stars INT NOT NULL CHECK (stars BETWEEN 1 AND 5),
      comment TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (order_id, rater_id)
    );
    CREATE TABLE IF NOT EXISTS reports (
      id SERIAL PRIMARY KEY,
      item_id INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      reporter_id INT NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (item_id, reporter_id)
    );
    CREATE INDEX IF NOT EXISTS idx_bids_item ON bids(item_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_items_status_end ON items(status, ends_at);
  `);
}
