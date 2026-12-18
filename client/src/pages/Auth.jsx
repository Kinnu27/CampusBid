import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../store.js';
import { errMsg } from '../api.js';

export default function Auth({ mode }) {
  const authenticate = useAuth((s) => s.authenticate);
  const nav = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await authenticate(mode, form); nav('/'); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  }
  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      {mode === 'register' && <label>Name<input value={form.name} onChange={set('name')} required minLength={2} /></label>}
      <label>Email<input type="email" value={form.email} onChange={set('email')} required /></label>
      <label>Password<input type="password" value={form.password} onChange={set('password')} required minLength={6} /></label>
      {err && <p className="err">{err}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</button>
      <p className="muted">{mode === 'login' ? <>New here? <Link to="/register">Sign up</Link></> : <>Have an account? <Link to="/login">Log in</Link></>}</p>
    </form>
  );
}
