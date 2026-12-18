import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { api, errMsg, getSocket } from '../api.js';
import { useToasts } from '../store.js';
import { money } from '../util.jsx';
import { StatusPill } from './Orders.jsx';

const STEPS = ['awaiting_payment', 'payment_claimed', 'paid', 'completed'];
const LABELS = ['Won', 'Payment sent', 'Payment confirmed', 'Item received'];

function loadRazorpay() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = resolve; s.onerror = () => reject(new Error('Could not load Razorpay'));
    document.body.appendChild(s);
  });
}

export default function OrderPage() {
  const { id } = useParams();
  const push = useToasts((s) => s.push);
  const [o, setO] = useState(null);
  const [ref, setRef] = useState('');
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  const load = useCallback(() => api.get(`/orders/${id}`).then((r) => setO(r.data)).catch(() => setMissing(true)), [id]);
  useEffect(() => {
    load();
    const s = getSocket();
    const h = (e) => { if (e.orderId === Number(id)) load(); };
    s.on('orders:changed', h);
    return () => s.off('orders:changed', h);
  }, [id, load]);

  async function act(path, body, okMsg) {
    setBusy(true);
    try { await api.post(`/orders/${id}/${path}`, body); if (okMsg) push(okMsg, 'ok'); await load(); }
    catch (x) { push(errMsg(x), 'err'); } finally { setBusy(false); }
  }

  async function payOnline() {
    setBusy(true);
    try {
      await loadRazorpay();
      const { data: c } = await api.post(`/orders/${id}/razorpay`);
      const rz = new window.Razorpay({
        key: c.keyId, order_id: c.orderId, amount: c.amount, currency: c.currency, name: c.name, description: c.description,
        theme: { color: '#7c5cff' },
        handler: async (resp) => {
          try { await api.post(`/orders/${id}/razorpay/verify`, resp); push('Payment successful', 'ok'); load(); }
          catch (x) { push(errMsg(x), 'err'); }
        },
      });
      rz.open();
    } catch (x) { push(errMsg(x), 'err'); } finally { setBusy(false); }
  }

  if (missing) return <p className="muted">Order not found.</p>;
  if (!o) return <p className="muted">Loading…</p>;
  const buyer = o.role === 'buyer', seller = !buyer;
  const step = STEPS.indexOf(o.status);

  return (
    <div className="narrow-wide">
      <Link to="/orders" className="muted small">← All orders</Link>
      <h1>{o.title} <StatusPill status={o.status} /></h1>
      <p className="muted">{buyer ? `You won this for ${money(o.amount)}. Seller: ${o.seller.name}` : `Sold for ${money(o.amount)} to ${o.buyer.name}`}</p>

      {o.status !== 'cancelled' && (
        <div className="stepper">{LABELS.map((l, i) => <div key={l} className={`st ${i <= step ? 'done' : ''}`}><span>{i + 1}</span>{l}</div>)}</div>
      )}

      {buyer && o.status === 'awaiting_payment' && (
        <div className="card">
          <h3>Pay {money(o.amount)}</h3>
          <p className="muted small">Pay before {new Date(o.payBy).toLocaleString()}.{o.overdue && ' The deadline has passed, so the seller may cancel.'}</p>
          {o.upi ? (
            <div className="pay-grid">
              <div className="qr"><QRCodeSVG value={o.upi.link} size={150} bgColor="#ffffff" fgColor="#0a0b10" includeMargin /></div>
              <div>
                <strong>Pay by UPI (direct to seller)</strong>
                <p className="muted small">Scan with any UPI app, or on your phone tap the button. Pay to <code>{o.upi.vpa}</code>.</p>
                <a className="btn" href={o.upi.link}>Open UPI app</a>
                <form className="inline" onSubmit={(e) => { e.preventDefault(); act('claim-paid', { reference: ref }, 'Marked as paid. Waiting for the seller to confirm.'); }}>
                  <input placeholder="UPI transaction ID (UTR) after paying" value={ref} onChange={(e) => setRef(e.target.value)} required />
                  <button className="btn" disabled={busy}>I've paid</button>
                </form>
              </div>
            </div>
          ) : <p className="err">The seller has no UPI ID on file. Contact them to arrange payment.</p>}
          {o.razorpayEnabled && (
            <div className="alt">
              <strong>Or pay online (demo checkout)</strong>
              <p className="muted small">Runs in Razorpay test mode: use test card 4111 1111 1111 1111, any future date and CVV. No real money moves.</p>
              <button className="ghost" onClick={payOnline} disabled={busy}>Pay with Razorpay (test)</button>
            </div>
          )}
        </div>
      )}
      {buyer && o.status === 'payment_claimed' && (
        <div className="card"><h3>Waiting for {o.seller.name} to confirm</h3><p className="muted">You reported UPI reference <code>{o.paymentRef}</code>. They will check their UPI app and confirm.</p></div>
      )}
      {seller && o.status === 'awaiting_payment' && (
        <div className="card"><h3>Waiting for {o.buyer.name} to pay</h3>
          <p className="muted">They have until {new Date(o.payBy).toLocaleString()}.</p>
          {o.overdue && <button className="ghost" disabled={busy} onClick={() => act('cancel', {}, 'Order cancelled')}>Cancel order (deadline passed)</button>}
        </div>
      )}
      {seller && o.status === 'payment_claimed' && (
        <div className="card"><h3>Confirm the payment</h3>
          <p className="muted">{o.buyer.name} says they paid {money(o.amount)} by UPI, reference <code>{o.paymentRef}</code>. Check your UPI app for a matching credit before confirming.</p>
          <div className="btns"><button className="btn" disabled={busy} onClick={() => act('confirm-payment', {}, 'Payment confirmed')}>Yes, I received it</button>
            <button className="ghost" disabled={busy} onClick={() => act('reject-payment', {}, 'Marked as not received')}>Not received</button></div>
        </div>
      )}
      {o.status === 'paid' && (
        <div className="card"><h3>Paid{o.paymentMethod === 'razorpay' ? ' online' : ' by UPI'}. Arrange the hand-over.</h3>
          <p className="muted">Meet on campus to exchange the item. Check it before you confirm.</p>
          {buyer && <button className="btn" disabled={busy} onClick={() => act('received', {}, 'Order complete')}>I received the item</button>}
          {seller && <p className="muted small">The buyer marks the item received to complete the order.</p>}
        </div>
      )}
      {o.status === 'completed' && (
        <div className="card"><h3>Order complete</h3>
          {o.myRating ? <p>You rated <strong>{'★'.repeat(o.myRating.stars)}</strong>{o.myRating.comment && ` "${o.myRating.comment}"`}</p> : (
            <form onSubmit={(e) => { e.preventDefault(); act('rate', { stars, comment }, 'Thanks for your review'); }}>
              <label>Rate {buyer ? o.seller.name : o.buyer.name}
                <div className="stars">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)}>★</button>)}</div>
              </label>
              <label>Comment (optional)<input value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} /></label>
              <button className="btn" disabled={busy}>Submit review</button>
            </form>)}
          {o.theirRating && <p className="muted">They rated you {'★'.repeat(o.theirRating.stars)}{o.theirRating.comment && ` "${o.theirRating.comment}"`}</p>}
        </div>
      )}
      {o.status === 'cancelled' && <div className="card"><h3>Cancelled</h3><p className="muted">This order was cancelled because payment was not made in time.</p></div>}
    </div>
  );
}
