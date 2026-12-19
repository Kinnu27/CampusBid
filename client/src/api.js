
import axios from 'axios';
import { io } from 'socket.io-client';

// Backend URL
export const API_URL = (
  import.meta.env.VITE_API_URL?.trim() ||
  (import.meta.env.PROD
    ? 'https://campusbid-vwic.onrender.com'
    : '')
).replace(/\/+$/, '');

export const api = axios.create({
  baseURL: `${API_URL}/api`,
  timeout: 60000
});

console.log('API URL:', API_URL);

// Authentication
export const getToken = () =>
  localStorage.getItem('cb_token');

api.interceptors.request.use((cfg) => {
  const t = getToken();

  if (t) {
    cfg.headers.Authorization = `Bearer ${t}`;
  }

  return cfg;
});

// Error handling
export const errMsg = (e) =>
  e?.response?.data?.error ||
  e.message ||
  'Something went wrong';

// Socket.IO connection
let socket;

export function getSocket() {
  if (!socket) {
    socket = io(API_URL || undefined, {
      auth: {
        token: getToken()
      },
      transports: ['websocket', 'polling']
    });
  }

  return socket;
}

export function resetSocket() {
  socket?.close();
  socket = null;
}
