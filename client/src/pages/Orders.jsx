import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, getSocket } from '../api.js';
import { money, PLACEHOLDER } from '../util.jsx';

export const STATUS = {
  awaiting_payment: ['Awaiting payment', ''], payment_claimed: ['Payment to confirm', 'warn'],
  paid: ['Paid', 'ok'], completed: ['Completed', 'ok'], cancelled: ['Cancelled', 'bad'],
};
export const StatusPill = ({ status }) => <span className={`pill ${STATUS[status][1]}`}>{STATUS[status][0]}</span>;

export default function Orders() {
  const [orders, setOrders] = useState(null);
  const load = useCallback(() => api.get('/me/orders').then((r) => setOrders(r.data)), []);
  useEffect(() => { load(); const s = getSocket(); s.on('orders:changed', load); return () => s.off('orders:changed', load); }, [load]);
  if (!orders) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1>Your orders</h1>
      {orders.length === 0 ? <p className="muted">When you win an auction or sell an item, the order shows up here.</p> : (
        <div className="orders">{orders.map((o) => (
          <Link to={`/orders/${o.id}`} className="card order-row" key={o.id}>
            <img src={o.imageUrl || PLACEHOLDER} alt="" />
            <div>
              <h3>{o.title}</h3>
              <div className="muted small">{o.role === 'buyer' ? `Bought from ${o.seller.name}` : `Sold to ${o.buyer.name}`}</div>
            </div>
            <div className="right"><strong>{money(o.amount)}</strong><br /><StatusPill status={o.status} />
              {o.role === 'buyer' && o.status === 'awaiting_payment' && <div className="small hot">{o.overdue ? 'Overdue' : 'Pay now'}</div>}
              {o.role === 'seller' && o.status === 'payment_claimed' && <div className="small hot">Confirm payment</div>}
            </div>
          </Link>
        ))}</div>
      )}
    </>
  );
}
