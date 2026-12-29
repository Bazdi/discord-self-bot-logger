import type { Server as HTTPServer } from 'node:http';
import type { Server as HTTPSServer } from 'node:https';
import { Server as SocketIOServer } from 'socket.io';
import { logger } from '@/utils/logger.js';
import { registerSocketHandlers } from '@/dashboard/socket/handlers.js';
import { config } from '@/config/loader.js';
import { tokensMatch } from '@/dashboard/middleware/auth.js';
import { getSessionFromCookie, initAuth } from '@/services/auth.js';

let io: SocketIOServer | undefined;

export function initSocketIO(server: HTTPServer | HTTPSServer): SocketIOServer {
  initAuth();
  io = new SocketIOServer(server, {
    cors: { origin: process.env.NODE_ENV === 'production' ? false : '*' },
    transports: ['websocket', 'polling'],
  });

  io.use((socket, next) => {
    const authEnabled = Boolean(config.dashboard.auth.enabled);
    const requiredToken = config.dashboard.authToken;
    if (!authEnabled && !requiredToken) return next();

    const provided = socket.handshake.auth?.token;
    if (requiredToken && tokensMatch(typeof provided === 'string' ? provided : undefined, requiredToken)) {
      return next();
    }
    if (authEnabled) {
      const sessionUser = getSessionFromCookie(socket.handshake.headers.cookie);
      if (sessionUser) {
        return next();
      }
    }
    next(new Error('Unauthorized'));
  });

  io.on('connection', (socket) => {
    logger.info({ socketId: socket.id }, 'Socket connected');
    registerSocketHandlers(socket);

    socket.on('disconnect', (reason) => {
      logger.info({ socketId: socket.id, reason }, 'Socket disconnected');
    });
  });

  return io;
}

export function getIO(): SocketIOServer {
  if (!io) {
    throw new Error('Socket.IO has not been initialized');
  }
  return io;
}

export { io };
