import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, errMsg, getSocket } from '../api.js';
import { useAuth, useToasts } from '../store.js';
import { Countdown, money, PLACEHOLDER, useCountdown } from '../util.jsx';

export default function ItemPage() {
  const { id } = useParams();
  const user = useAuth((s) => s.user);
  const push = useToasts((s) => s.push);
  const [item, setItem] = useState(null);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [orderId, setOrderId] = useState(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    try { const { data } = await api.get(`/items/${id}`); setItem(data); } catch { setNotFound(true); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // Join the auction room and apply live events
  useEffect(() => {
    const s = getSocket();
    s.emit('item:join', id);
    const onBid = (e) => {
      if (e.itemId !== Number(id)) return;
      setItem((cur) => cur && ({
        ...cur, currentPrice: e.amount, highestBidderId: e.bidderId, highestBidderName: e.bidderName, endsAt: e.endsAt,
        bidCount: cur.bidCount + 1,
        bids: [...cur.bids, { id: `${e.createdAt}`, amount: e.amount, createdAt: e.createdAt, bidderName: e.bidderName, userId: e.bidderId }],
      }));
      if (e.bidderId !== user?.id) push(`${e.bidderName} bid ${money(e.amount)}`);
      if (e.extended) push('Late bid: auction extended by 30s', 'warn');
    };
    const onClosed = (e) => { if (e.itemId === Number(id)) load(); };
    s.on('bid:new', onBid); s.on('auction:closed', onClosed);
    return () => { s.emit('item:leave', id); s.off('bid:new', onBid); s.off('auction:closed', onClosed); };
  }, [id, user?.id, load, push]);

  // When the auction is over and I'm the winner or the seller, link to the order
  useEffect(() => {
    if (!user || item?.status !== 'closed' || ![item.sellerId, item.highestBidderId].includes(user.id)) return;
    api.get('/me/orders').then((r) => setOrderId(r.data.find((o) => o.itemId === item.id)?.id ?? null)).catch(() => {});
  }, [item?.status, item?.id, user]);

  const ms = useCountdown(item?.endsAt ?? Date.now());
  if (notFound) return <p className="muted">Item not found.</p>;
  if (!item) return <p className="muted">Loading…</p>;

  const ended = item.status === 'closed' || ms <= 0;
  const isSeller = user?.id === item.sellerId;
  const minBid = item.currentPrice + (item.highestBidderId ? 1 : 0);
  const chart = [{ t: 'Start', price: item.startPrice }, ...item.bids.map((b) => ({ t: new Date(b.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }), price: b.amount }))];

  async function bid(e) {
    e.preventDefault(); setBusy(true);
    try { await api.post(`/items/${id}/bids`, { amount: Number(amount) }); setAmount(''); push('Bid placed!', 'ok'); }
    catch (x) { push(errMsg(x), 'err'); load(); } finally { setBusy(false); }
  }

  async function report(e) {
    e.preventDefault();
    try { await api.post(`/items/${id}/report`, { reason }); push('Thanks, a moderator will review it', 'ok'); setReporting(false); setReason(''); }
    catch (x) { push(errMsg(x), 'err'); }
  }

  return (
    <div className="detail">
      <div>
        <img className="hero-img" src={item.imageUrl || PLACEHOLDER} alt={item.title} />
        <div className="card">
          <h3>Price history</h3>
          <div style={{ height: 220 }}>
            <ResponsiveContainer>
              <AreaChart data={chart}>
                <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7c5cff" stopOpacity=".5" /><stop offset="100%" stopColor="#7c5cff" stopOpacity="0" /></linearGradient></defs>
                <CartesianGrid stroke="#23263a" vertical={false} />
                <XAxis dataKey="t" stroke="#6b7090" fontSize={11} />
                <YAxis stroke="#6b7090" fontSize={11} domain={['dataMin - 5', 'dataMax + 5']} />
                <Tooltip contentStyle={{ background: '#12141c', border: '1px solid #2a2d45' }} formatter={(v) => money(v)} />
                <Area type="stepAfter" dataKey="price" stroke="#7c5cff" fill="url(#g)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      <aside>
        <div className="card">
          <span className="pill">{item.category}</span>
          <h1>{item.title}</h1>
          <p className="muted">{item.description || 'No description.'}</p>
          <p className="muted small">Sold by {item.sellerName} {item.sellerRatingCount ? `· ★ ${item.sellerRating} (${item.sellerRatingCount})` : '· no reviews yet'}</p>
          <div className="price-box">
            <div><div className="muted small">{item.bidCount ? 'Current bid' : 'Starting price'}</div><div className="big">{money(item.currentPrice)}</div></div>
            <div><div className="muted small">Time left</div><div className="big"><Countdown endsAt={item.endsAt} status={item.status} /></div></div>
          </div>
          {item.highestBidderName && <p>{ended ? 'Won by' : 'Leading'}: <strong>{item.highestBidderId === user?.id ? 'You' : item.highestBidderName}</strong></p>}
          {ended ? <p className="muted">This auction has ended.{orderId && <> <Link to={`/orders/${orderId}`}>Go to your order →</Link></>}</p>
            : !user ? <p className="muted">Log in to place a bid.</p>
            : isSeller ? <p className="muted">This is your listing.</p>
            : (
              <form onSubmit={bid} className="bidform">
                <input type="number" min={minBid} step="1" placeholder={`Min ${money(minBid)}`} value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <button className="btn" disabled={busy}>Bid</button>
              </form>
            )}
          {user && !isSeller && (reporting ? (
            <form onSubmit={report} className="report">
              <input placeholder="What's wrong with this listing?" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={300} />
              <button className="ghost">Send</button><button type="button" className="ghost" onClick={() => setReporting(false)}>Cancel</button>
            </form>
          ) : <button className="linkbtn" onClick={() => setReporting(true)}>Report this listing</button>)}
        </div>
        <div className="card">
          <h3>Bids ({item.bids.length})</h3>
          {item.bids.length === 0 ? <p className="muted">No bids yet.</p> : (
            <ul className="bids">{[...item.bids].reverse().map((b) => (
              <li key={b.id}><span>{b.bidderName}</span><strong>{money(b.amount)}</strong></li>
            ))}</ul>
          )}
        </div>
      </aside>
    </div>
  );
}
