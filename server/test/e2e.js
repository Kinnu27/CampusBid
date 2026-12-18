// End-to-end test against a running API: node test/e2e.js  (API_URL defaults to http://localhost:4000)
import { io } from 'socket.io-client';
const API = process.env.API_URL || 'http://localhost:4000';
let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failed++; };
const call = async (path, { method = 'GET', token, body } = {}) => {
  const r = await fetch(`${API}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now();
const reg = async (n) => (await call('/auth/register', { method: 'POST', body: { name: n, email: `${n}${run}@t.dev`, password: 'secret123' } })).data;

const seller = await reg('seller');
const bidders = [];
for (let i = 0; i < 8; i++) bidders.push(await reg(`bidder${i}`));

await call('/me', { method: 'PUT', token: seller.token, body: { upiId: 'seller@okicici' } });
const created = await call('/items', { method: 'POST', token: seller.token, body: { title: 'Engineering Mathematics book', startPrice: 100, durationMinutes: 1, category: 'books' } });
ok(created.status === 201, 'seller creates a listing');
const id = created.data.id;

const sock = io(API, { auth: { token: bidders[0].token } });
const events = [];
sock.on('bid:new', (e) => events.push(e));
sock.emit('item:join', id);
await sleep(300);

ok((await call(`/items/${id}/bids`, { method: 'POST', token: seller.token, body: { amount: 150 } })).status === 403, 'seller cannot bid on own item');
ok((await call(`/items/${id}/bids`, { method: 'POST', token: bidders[0].token, body: { amount: 50 } })).status === 409, 'bid below start price rejected');

// Race: 8 bidders all bid 200 at once. Exactly one must win.
const race = await Promise.all(bidders.map((b) => call(`/items/${id}/bids`, { method: 'POST', token: b.token, body: { amount: 200 } })));
const wins = race.filter((r) => r.status === 201).length;
ok(wins === 1, `concurrent identical bids: exactly 1 accepted (got ${wins})`);
await sleep(300);
ok(events.length === 1, `live bid event pushed over Socket.IO (got ${events.length})`);

const item = (await call(`/items/${id}`)).data;
ok(item.currentPrice === 200 && item.bids.length === 1, 'price and bid history consistent after race');
const prices = item.bids.map((b) => b.amount);
ok(prices.every((p, i) => i === 0 || p > prices[i - 1]), 'bid history strictly increasing');

// Anti-sniping: bid inside last 30s extends the end time (auction is 60s, so wait until <30s left)
const before = new Date(item.endsAt).getTime();
await sleep(Math.max(0, before - Date.now() - 20_000));
const snipe = await call(`/items/${id}/bids`, { method: 'POST', token: bidders[1].token, body: { amount: 250 } });
ok(snipe.status === 201 && snipe.data.extended === true && new Date(snipe.data.endsAt).getTime() > before, 'late bid extends the auction (anti-sniping)');

// Auction closes via queue
const after = new Date(snipe.data.endsAt).getTime();
await sleep(Math.max(0, after - Date.now()) + 2500);
const closed = (await call(`/items/${id}`)).data;
ok(closed.status === 'closed' && closed.highestBidderName === 'bidder1', 'queue closed the auction with correct winner');
ok((await call(`/items/${id}/bids`, { method: 'POST', token: bidders[2].token, body: { amount: 999 } })).status === 409, 'bids after close rejected');

const dash = await call('/me/dashboard', { token: bidders[1].token });
ok(dash.data.totals?.won === 1, 'dashboard shows the won auction');
sock.close();
console.log(failed ? `\n${failed} test(s) failed` : '\nAll tests passed');
process.exit(failed ? 1 : 0);
