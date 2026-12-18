import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errMsg } from '../api.js';
import { useToasts } from '../store.js';

export default function Admin() {
  const push = useToasts((s) => s.push);
  const [rows, setRows] = useState(null);
  const [denied, setDenied] = useState(false);
  const load = () => api.get('/admin/reports').then((r) => setRows(r.data)).catch(() => setDenied(true));
  useEffect(() => { load(); }, []);
  const act = async (path, msg) => {
    try { await api.post(path); push(msg, 'ok'); load(); } catch (x) { push(errMsg(x), 'err'); }
  };
  if (denied) return <p className="muted">Admins only.</p>;
  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1>Reported listings</h1>
      {rows.length === 0 ? <p className="muted">No open reports. 🎉</p> : rows.map((r) => (
        <div className="card" key={r.itemId}>
          <div className="row"><h3><Link to={`/items/${r.itemId}`}>{r.title}</Link></h3><span className="pill bad">{r.reportCount} report{r.reportCount === 1 ? '' : 's'}</span></div>
          <p className="muted small">Seller: {r.sellerName} {r.sellerBanned && '(banned)'} · status: {r.status}</p>
          <ul className="bids">{r.reasons.map((x, i) => <li key={i}><span>{x.reason}</span><span className="muted small">{x.by}</span></li>)}</ul>
          <div className="btns">
            <button className="btn" onClick={() => act(`/admin/items/${r.itemId}/remove`, 'Listing removed')}>Remove listing</button>
            <button className="ghost" onClick={() => act(`/admin/users/${r.sellerId}/ban`, 'User banned')}>Ban seller</button>
            <button className="ghost" onClick={() => act(`/admin/reports/${r.itemId}/dismiss`, 'Dismissed')}>Dismiss</button>
          </div>
        </div>
      ))}
    </>
  );
}
