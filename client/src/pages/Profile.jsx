import { useEffect, useState } from 'react';
import { api, errMsg } from '../api.js';
import { useAuth, useToasts } from '../store.js';

export default function Profile() {
  const { user, setUser } = useAuth();
  const push = useToasts((s) => s.push);
  const [me, setMe] = useState(null);
  const [upi, setUpi] = useState(user?.upiId || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/me').then((r) => { setMe(r.data); setUpi(r.data.upiId || ''); }); }, []);

  async function save(e) {
    e.preventDefault(); setBusy(true);
    try { const { data } = await api.put('/me', { upiId: upi }); setUser(data); push('UPI ID saved', 'ok'); }
    catch (x) { push(errMsg(x), 'err'); } finally { setBusy(false); }
  }
  return (
    <form className="card narrow" onSubmit={save}>
      <h1>Your profile</h1>
      <p className="muted">{user.name} · {user.email}</p>
      {me && <p>Rating: {me.ratingCount ? <strong>★ {me.rating} <span className="muted">({me.ratingCount} review{me.ratingCount === 1 ? '' : 's'})</span></strong> : <span className="muted">No reviews yet</span>}</p>}
      <label>UPI ID (where buyers pay you)
        <input value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="yourname@okhdfcbank" required />
      </label>
      <p className="muted small">Shown only to the buyer of an item you sold, and only while their payment is pending. Money goes directly from the buyer to you.</p>
      <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
