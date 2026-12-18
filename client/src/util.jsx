import { useEffect, useState } from 'react';

export const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

export function useCountdown(endsAt) {
  const [ms, setMs] = useState(() => new Date(endsAt).getTime() - Date.now());
  useEffect(() => {
    const t = setInterval(() => setMs(new Date(endsAt).getTime() - Date.now()), 500);
    return () => clearInterval(t);
  }, [endsAt]);
  return ms;
}

export function fmtLeft(ms) {
  if (ms <= 0) return 'Ended';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${String(x).padStart(2, '0')}s`;
}

export function Countdown({ endsAt, status }) {
  const ms = useCountdown(endsAt);
  const closed = status === 'closed' || ms <= 0;
  return <span className={`time ${!closed && ms < 60000 ? 'hot' : ''}`}>{closed ? 'Ended' : fmtLeft(ms)}</span>;
}

export const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="100%" height="100%" fill="#161826"/><text x="50%" y="52%" fill="#555a78" font-family="sans-serif" font-size="20" text-anchor="middle">No photo</text></svg>');
