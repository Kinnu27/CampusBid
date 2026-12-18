import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api.js';
import { useAuth, useToasts } from '../store.js';

export default function Create() {
  const nav = useNavigate();
  const user = useAuth((s) => s.user);
  const push = useToasts((s) => s.push);
  const [f, setF] = useState({ title: '', description: '', category: 'books', startPrice: '', durationMinutes: 60, imageUrl: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setBusy(true);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, v]) => { if (v !== '') fd.append(k, v); });
      if (file) fd.append('image', file);
      const { data } = await api.post('/items', fd);
      push('Listing is live!', 'ok'); nav(`/items/${data.id}`);
    } catch (x) { push(errMsg(x), 'err'); } finally { setBusy(false); }
  }
  if (!user?.upiId) return (
    <div className="card narrow"><h1>One quick step first</h1>
      <p className="muted">Add your UPI ID so winning buyers can pay you directly.</p>
      <Link className="btn" to="/profile">Add UPI ID</Link></div>
  );
  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>List an item</h1>
      <label>Title<input value={f.title} onChange={set('title')} required minLength={3} maxLength={100} /></label>
      <label>Description<textarea rows={3} value={f.description} onChange={set('description')} maxLength={1000} /></label>
      <div className="two">
        <label>Category<select value={f.category} onChange={set('category')}>{['books', 'electronics', 'furniture', 'clothing', 'cycles', 'other'].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Starting price (₹)<input type="number" min="1" value={f.startPrice} onChange={set('startPrice')} required /></label>
      </div>
      <label>Auction length
        <select value={f.durationMinutes} onChange={set('durationMinutes')}>
          <option value={5}>5 minutes (demo)</option><option value={60}>1 hour</option><option value={360}>6 hours</option>
          <option value={1440}>1 day</option><option value={4320}>3 days</option><option value={10080}>7 days</option>
        </select>
      </label>
      <label>Photo<input type="file" accept="image/*" onChange={(e) => setFile(e.target.files[0])} /></label>
      <label>…or image URL<input type="url" placeholder="https://" value={f.imageUrl} onChange={set('imageUrl')} /></label>
      <button className="btn" disabled={busy}>{busy ? 'Publishing…' : 'Start auction'}</button>
    </form>
  );
}
