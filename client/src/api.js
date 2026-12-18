import axios from 'axios';
import { io } from 'socket.io-client';

// In production set VITE_API_URL to the deployed API origin (e.g. https://campusbid-api.onrender.com)
export const API_URL = import.meta.env.VITE_API_URL || '';
export const api = axios.create({ baseURL: `${API_URL}/api` });

export const getToken = () => localStorage.getItem('cb_token');
api.interceptors.request.use((cfg) => {
  const t = getToken();
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

export const errMsg = (e) => e?.response?.data?.error || e.message || 'Something went wrong';

let socket;
export function getSocket() {
  if (!socket) socket = io(API_URL || undefined, { auth: { token: getToken() }, transports: ['websocket', 'polling'] });
  return socket;
}
export function resetSocket() { socket?.close(); socket = null; }
