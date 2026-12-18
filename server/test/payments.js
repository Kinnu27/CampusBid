// Orders, payments, ratings, moderation. Server must run with:
//   ALLOW_SHORT_AUCTIONS=1 ADMIN_EMAILS=admin@test.dev RAZORPAY_KEY_ID=rzp_test_x RAZORPAY_KEY_SECRET=secret RAZORPAY_WEBHOOK_SECRET=whsec
import crypto from 'crypto';
import pg from 'pg';
const API = process.env.API_URL || 'http://localhost:4000';
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (path, { method = 'GET', token, body, headers = {}, raw } = {}) => {
  const r = await fetch(`${API}${path.startsWith('/webhooks') ? '/api' : '/api'}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: raw ?? (body && JSON.stringify(body)),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const run = Date.now();
const reg = async (n, email) => (await call('/auth/register', { method: 'POST', body: { name: n, email: email || `${n}${run}@t.dev`, password: 'secret123' } })).data;
const hmac = (secret, d) => crypto.createHmac('sha256', secret).update(d).digest('hex');

const seller = await reg('seller'), buyer = await reg('buyer'), other = await reg('other'), admin = await reg('admin', 'admin@test.dev');
const mk = (t, token = seller.token) => call('/items', { method: 'POST', token, body: { title: t, startPrice: 100, durationSeconds: 3 } });

// --- Seller must have a UPI ID before listing
ok((await mk('No UPI yet')).status === 400, 'listing blocked until seller adds a UPI ID');
ok((await call('/me', { method: 'PUT', token: seller.token, body: { upiId: 'not a upi' } })).status === 400, 'invalid UPI ID rejected');
ok((await call('/me', { method: 'PUT', token: seller.token, body: { upiId: 'seller@okhdfcbank' } })).status === 200, 'valid UPI ID saved');

// --- Create 5 short auctions, buyer wins all
const ids = [];
for (let i = 0; i < 5; i++) { const r = await mk(`Item ${i}`); ids.push(r.data.id); }
ok(ids.every(Boolean), 'seller lists 5 items');
for (const id of ids) await call(`/items/${id}/bids`, { method: 'POST', token: buyer.token, body: { amount: 150 } });
await sleep(6500);

const orders = (await call('/me/orders', { token: buyer.token })).data;
ok(orders.length === 5 && orders.every((o) => o.status === 'awaiting_payment'), 'closing creates an order per winning item');
const [o1, o2, o3, o4] = orders.slice().sort((a, b) => a.id - b.id);
ok(o1.upi?.vpa === 'seller@okhdfcbank' && o1.upi.link.startsWith('upi://pay?pa=seller%40okhdfcbank'), 'buyer sees seller UPI + deep link');
const sellerView = (await call(`/orders/${o1.id}`, { token: seller.token })).data;
ok(sellerView.upi === null && sellerView.role === 'seller', 'seller view does not expose a pay link');
ok((await call(`/orders/${o1.id}`, { token: other.token })).status === 404, 'outsiders cannot read an order');

// --- UPI flow
ok((await call(`/orders/${o1.id}/claim-paid`, { method: 'POST', token: buyer.token, body: { reference: '12' } })).status === 400, 'bad UTR rejected');
ok((await call(`/orders/${o1.id}/claim-paid`, { method: 'POST', token: buyer.token, body: { reference: '412345678901' } })).status === 200, 'buyer claims UPI payment');
ok((await call(`/orders/${o1.id}/confirm-payment`, { method: 'POST', token: buyer.token })).status === 403, 'buyer cannot confirm own payment');
ok((await call(`/orders/${o1.id}/reject-payment`, { method: 'POST', token: seller.token })).status === 200, 'seller can reject (money not received)');
await call(`/orders/${o1.id}/claim-paid`, { method: 'POST', token: buyer.token, body: { reference: '412345678901' } });
ok((await call(`/orders/${o1.id}/confirm-payment`, { method: 'POST', token: seller.token })).status === 200, 'seller confirms UPI payment');
ok((await call(`/orders/${o1.id}/rate`, { method: 'POST', token: buyer.token, body: { stars: 5 } })).status === 409, 'cannot rate before completion');
ok((await call(`/orders/${o1.id}/received`, { method: 'POST', token: buyer.token })).status === 200, 'buyer marks item received');
ok((await call(`/orders/${o1.id}/rate`, { method: 'POST', token: buyer.token, body: { stars: 5, comment: 'Great seller' } })).status === 201, 'buyer rates seller');
ok((await call(`/orders/${o1.id}/rate`, { method: 'POST', token: buyer.token, body: { stars: 1 } })).status === 409, 'duplicate rating rejected');
ok((await call(`/orders/${o1.id}/rate`, { method: 'POST', token: seller.token, body: { stars: 4 } })).status === 201, 'seller rates buyer');
const rated = (await call(`/items/${o1.itemId}`)).data;
ok(rated.sellerRating === 5 && rated.sellerRatingCount === 1, 'seller rating appears on listings');

// --- Razorpay checkout signature + webhook
await db.query("UPDATE orders SET razorpay_order_id='order_TEST2' WHERE id=$1", [o2.id]);
ok((await call(`/orders/${o2.id}/razorpay/verify`, { method: 'POST', token: buyer.token, body: { razorpay_order_id: 'order_TEST2', razorpay_payment_id: 'pay_1', razorpay_signature: 'bad' } })).status === 400, 'forged checkout signature rejected');
const sig = hmac('secret', 'order_TEST2|pay_1');
ok((await call(`/orders/${o2.id}/razorpay/verify`, { method: 'POST', token: buyer.token, body: { razorpay_order_id: 'order_TEST2', razorpay_payment_id: 'pay_1', razorpay_signature: sig } })).status === 200, 'valid checkout signature marks order paid');
ok((await call(`/orders/${o2.id}`, { token: buyer.token })).data.status === 'paid', 'order is paid after Razorpay verify');

await db.query("UPDATE orders SET razorpay_order_id='order_TEST3' WHERE id=$1", [o3.id]);
const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_3', order_id: 'order_TEST3' } } } });
ok((await call('/webhooks/razorpay', { method: 'POST', raw: body, headers: { 'x-razorpay-signature': 'nope' } })).status === 400, 'webhook with bad signature rejected');
ok((await call('/webhooks/razorpay', { method: 'POST', raw: body, headers: { 'x-razorpay-signature': hmac('whsec', body) } })).status === 200, 'signed webhook accepted');
ok((await call(`/orders/${o3.id}`, { token: seller.token })).data.status === 'paid', 'webhook marks order paid');

// --- Cancellation only after deadline
ok((await call(`/orders/${o4.id}/cancel`, { method: 'POST', token: seller.token })).status === 409, 'seller cannot cancel before the deadline');
await db.query("UPDATE orders SET pay_by = now() - interval '1 minute' WHERE id=$1", [o4.id]);
ok((await call(`/orders/${o4.id}/cancel`, { method: 'POST', token: seller.token })).status === 200, 'seller can cancel after the deadline');

// --- Moderation
const live = (await call('/items', { method: 'POST', token: seller.token, body: { title: 'Sketchy listing', startPrice: 50, durationMinutes: 60 } })).data.id;
ok((await call(`/items/${live}/report`, { method: 'POST', token: seller.token, body: { reason: 'my own' } })).status === 400, 'cannot report own listing');
ok((await call(`/items/${live}/report`, { method: 'POST', token: other.token, body: { reason: 'Looks like a scam' } })).status === 201, 'user reports a listing');
ok((await call(`/items/${live}/report`, { method: 'POST', token: other.token, body: { reason: 'Looks like a scam' } })).status === 409, 'duplicate report rejected');
ok((await call('/admin/reports', { token: other.token })).status === 403, 'non-admin cannot see reports');
const reports = (await call('/admin/reports', { token: admin.token })).data;
ok(reports.some((r) => r.itemId === live && r.reportCount === 1), 'admin sees the report');
ok((await call(`/admin/items/${live}/remove`, { method: 'POST', token: admin.token })).status === 200, 'admin removes the listing');
ok((await call(`/items/${live}`)).status === 404, 'removed listing is hidden');
ok((await call(`/items/${live}/bids`, { method: 'POST', token: buyer.token, body: { amount: 80 } })).status === 409, 'cannot bid on removed listing');
ok((await call(`/admin/users/${seller.user.id}/ban`, { method: 'POST', token: admin.token })).status === 200, 'admin bans a user');
ok((await call('/auth/login', { method: 'POST', body: { email: `seller${run}@t.dev`, password: 'secret123' } })).status === 403, 'banned user cannot log in');
ok((await call('/me', { token: seller.token })).status === 403, 'banned user token is refused');

await db.end();
console.log(failed ? `\n${failed} test(s) failed` : '\nAll payment/order tests passed');
process.exit(failed ? 1 : 0);
