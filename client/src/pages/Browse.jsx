import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, getSocket } from '../api.js';
import { Countdown, money, PLACEHOLDER } from '../util.jsx';

const CATS = ['all', 'books', 'electronics', 'furniture', 'clothing', 'cycles', 'other'];

export default function Browse() {
  const [items, setItems] = useState([]);
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('active');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await api.get('/items', { params: { status: tab, category: cat === 'all' ? undefined : cat, q: q || undefined } });
    setItems(data); setLoading(false);
  }, [cat, q, tab]);

  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  // Live updates: refresh the grid whenever any bid, listing or close happens
  useEffect(() => {
    const s = getSocket();
    let timer;
    const h = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
    s.on('auction:list-changed', h);
    return () => { s.off('auction:list-changed', h); clearTimeout(timer); };
  }, [load]);

  return (
    <>
      <section className="hero">
        <h1>Buy and sell on campus, <em>live</em>.</h1>
        <p>Bid in real time on books, cycles, gadgets and more from students around you.</p>
      </section>
      <div className="toolbar">
        <input placeholder="Search items…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="tabs">
          {['active', 'closed'].map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'active' ? 'Live' : 'Ended'}</button>)}
        </div>
      </div>
      <div className="chips">{CATS.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
      {loading ? <p className="muted">Loading…</p> : items.length === 0 ? <p className="muted">Nothing here yet. Be the first to list something!</p> : (
        <div className="grid">
          {items.map((i) => (
            <Link to={`/items/${i.id}`} key={i.id} className="item">
              <img src={i.imageUrl || PLACEHOLDER} alt="" loading="lazy" />
              <div className="body">
                <h3>{i.title}</h3>
                <div className="row"><strong>{money(i.currentPrice)}</strong><Countdown endsAt={i.endsAt} status={i.status} /></div>
                <div className="muted small">{i.bidCount} bid{i.bidCount === 1 ? '' : 's'} · {i.category}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
