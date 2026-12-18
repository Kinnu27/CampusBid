import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api.js';
import { Countdown, money } from '../util.jsx';

export default function Dashboard() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get('/me/dashboard').then((r) => setD(r.data)); }, []);
  if (!d) return <p className="muted">Loading…</p>;
  const stats = [['Listed', d.totals.listed], ['Leading now', d.totals.leading], ['Auctions won', d.totals.won], ['Revenue', money(d.totals.revenue)]];
  const List = ({ title, rows, tag }) => (
    <div className="card"><h3>{title}</h3>
      {rows.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <ul className="bids">{rows.map((i) => (
          <li key={i.id}><Link to={`/items/${i.id}`}>{i.title}</Link>
            <span>{tag?.(i)} <strong>{money(i.currentPrice)}</strong> · <Countdown endsAt={i.endsAt} status={i.status} /></span></li>
        ))}</ul>
      )}
    </div>
  );
  return (
    <>
      <h1>Your dashboard</h1>
      <div className="stats">{stats.map(([k, v]) => <div className="card stat" key={k}><div className="muted small">{k}</div><div className="big">{v}</div></div>)}</div>
      <div className="card">
        <h3>Bidding activity</h3>
        {d.activity.length === 0 ? <p className="muted">No activity yet.</p> : (
          <div style={{ height: 220 }}><ResponsiveContainer>
            <BarChart data={d.activity}>
              <CartesianGrid stroke="#23263a" vertical={false} />
              <XAxis dataKey="day" stroke="#6b7090" fontSize={11} /><YAxis allowDecimals={false} stroke="#6b7090" fontSize={11} />
              <Tooltip contentStyle={{ background: '#12141c', border: '1px solid #2a2d45' }} />
              <Bar dataKey="bids" fill="#22d3ee" radius={[4, 4, 0, 0]} />
            </BarChart></ResponsiveContainer></div>
        )}
      </div>
      <div className="two">
        <List title="My listings" rows={d.selling} tag={(i) => <span className="pill">{i.status}</span>} />
        <List title="Items I bid on" rows={d.bidding} tag={(i) => i.won ? <span className="pill ok">won</span> : i.leading && i.status === 'active' ? <span className="pill ok">leading</span> : null} />
      </div>
    </>
  );
}
