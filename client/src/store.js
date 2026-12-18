import { create } from 'zustand';
import { api, resetSocket } from './api.js';

const saved = (() => { try { return JSON.parse(localStorage.getItem('cb_user')); } catch { return null; } })();

export const useAuth = create((set) => ({
  user: saved,
  async authenticate(mode, form) {
    const { data } = await api.post(`/auth/${mode}`, form);
    localStorage.setItem('cb_token', data.token);
    localStorage.setItem('cb_user', JSON.stringify(data.user));
    resetSocket();
    set({ user: data.user });
  },
  setUser(user) {
    localStorage.setItem('cb_user', JSON.stringify(user));
    set({ user });
  },
  logout() {
    localStorage.removeItem('cb_token');
    localStorage.removeItem('cb_user');
    resetSocket();
    set({ user: null });
  },
}));

export const useToasts = create((set) => ({
  toasts: [],
  push(text, kind = 'info') {
    const id = Math.random();
    set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3500);
  },
}));
