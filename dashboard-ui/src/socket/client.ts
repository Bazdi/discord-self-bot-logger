import { io, Socket } from 'socket.io-client';

export const socket: Socket = io('/', {
  auth: (cb) => {
    let token: string | null = null;
    try {
      token = localStorage.getItem('dsbl_auth_token');
    } catch {
      token = null;
    }
    cb(token ? { token } : {});
  },
  withCredentials: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 30000,
  randomizationFactor: 0.5,
  transports: ['websocket', 'polling'],
});

export default socket;
