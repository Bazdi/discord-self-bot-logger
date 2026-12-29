import express from 'express';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { Server as HttpServer } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '@/utils/logger.js';
import { errorHandler } from '@/dashboard/middleware/errorHandler.js';
import { initSocketIO } from '@/dashboard/socket/index.js';
import { config } from '@/config/loader.js';
import { getStatus } from '@/services/status.js';
import { apiAuth, readOnlyForViewers } from '@/dashboard/middleware/auth.js';
import { initAuth } from '@/services/auth.js';

import healthRouter from '@/dashboard/routes/health.js';
import configRouter from '@/dashboard/routes/config.js';
import messagesRouter from '@/dashboard/routes/messages.js';
import searchRouter from '@/dashboard/routes/search.js';
import activityRouter from '@/dashboard/routes/activity.js';
import usersRouter from '@/dashboard/routes/users.js';
import statsRouter from '@/dashboard/routes/stats.js';
import exportRouter from '@/dashboard/routes/export.js';
import guildsRouter from '@/dashboard/routes/guilds.js';
import attachmentsRouter from '@/dashboard/routes/attachments.js';
import purgeRouter from '@/dashboard/routes/purge.js';
import backfillRouter from '@/dashboard/routes/backfill.js';
import authRouter from '@/dashboard/routes/auth.js';
import statusRouter from '@/dashboard/routes/status.js';
import backupsRouter from '@/dashboard/routes/backups.js';
import maintenanceRouter from '@/dashboard/routes/maintenance.js';

export type DashboardServer = HttpServer | HttpsServer;

export function startDashboardServer(host: string, port: number): DashboardServer {
  initAuth();
  const app = express();
  let server: DashboardServer;

  if (config.dashboard.tls.enabled) {
    const certFile = config.dashboard.tls.certFile;
    const keyFile = config.dashboard.tls.keyFile;
    if (!certFile || !keyFile) {
      throw new Error('dashboard.tls is enabled but certFile/keyFile are not configured');
    }
    server = createHttpsServer(
      {
        cert: fs.readFileSync(path.resolve(process.cwd(), certFile)),
        key: fs.readFileSync(path.resolve(process.cwd(), keyFile)),
      },
      app
    );
  } else {
    server = createServer(app);
  }

  const isLoopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';
  if (!isLoopback && !config.dashboard.authToken && !config.dashboard.auth.enabled) {
    logger.warn(
      `Dashboard bound to non-loopback host "${host}" without auth configured — ` +
        'the API and all logged Discord data are exposed to your network. ' +
        'Enable dashboard.auth or dashboard.authToken, or bind to 127.0.0.1.'
    );
  }

  initSocketIO(server as HttpServer);

  // Baseline security headers.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-XSS-Protection', '0');
    if (config.dashboard.tls.enabled || _req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Minimal unauthenticated health endpoint for local monitoring / uptime checks.
  app.get('/healthz', (_req, res) => {
    const bot = getStatus();
    const ok = bot.state === 'connected';
    res.status(ok ? 200 : 503).json({
      ok,
      bot: bot.state,
      mode: config.bot.mode,
      connectedAt: bot.connectedAt,
      lastMessageAt: bot.lastMessageAt,
      lastError: bot.lastError,
      reconnectCount: bot.reconnectCount,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: Date.now(),
    });
  });

  app.use('/api/v1', apiAuth);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', readOnlyForViewers);
  app.use('/api/v1/health', healthRouter);
  app.use('/api/v1/status', statusRouter);
  app.use('/api/v1/config', configRouter);
  app.use('/api/v1/messages', messagesRouter);
  app.use('/api/v1/search', searchRouter);
  app.use('/api/v1/activity', activityRouter);
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/stats', statsRouter);
  app.use('/api/v1/export', exportRouter);
  app.use('/api/v1/guilds', guildsRouter);
  app.use('/api/v1/attachments', attachmentsRouter);
  app.use('/api/v1/purge', purgeRouter);
  app.use('/api/v1/backfill', backfillRouter);
  app.use('/api/v1/backups', backupsRouter);
  app.use('/api/v1/maintenance', maintenanceRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const staticPath = path.resolve(process.cwd(), 'dashboard-ui', 'dist');
  app.use(express.static(staticPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(staticPath, 'index.html'));
  });

  app.use(errorHandler);

  server.listen(port, host, () => {
    const scheme = config.dashboard.tls.enabled ? 'https' : 'http';
    logger.info(`Dashboard server running at ${scheme}://${host}:${port}`);
  });

  return server;
}
