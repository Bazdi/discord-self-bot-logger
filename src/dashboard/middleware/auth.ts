import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from '@/config/loader.js';
import { getSessionFromCookie } from '@/services/auth.js';

/** Constant-time string comparison that tolerates length mismatches. */
export function tokensMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  const headerToken = req.headers['x-auth-token'];
  if (typeof headerToken === 'string') return headerToken;
  const queryToken = req.query.token;
  if (typeof queryToken === 'string') return queryToken;
  return undefined;
}

const PUBLIC_API_PATHS = new Set(['/auth/status', '/auth/login', '/auth/logout']);

/**
 * Gate the dashboard API behind either a signed session cookie
 * (`dashboard.auth.enabled`) or the legacy shared `dashboard.authToken`.
 * When neither is configured the zero-config local experience is preserved.
 */
export function apiAuth(req: Request, res: Response, next: NextFunction): void {
  if (PUBLIC_API_PATHS.has(req.path)) {
    if (config.dashboard.auth.enabled) {
      const sessionUser = getSessionFromCookie(req.headers.cookie);
      if (sessionUser) req.user = sessionUser;
    }
    next();
    return;
  }

  const authEnabled = Boolean(config.dashboard.auth.enabled);
  const requiredToken = config.dashboard.authToken;

  if (!authEnabled && !requiredToken) {
    req.user = { username: 'local', role: 'admin', totpEnabled: false };
    next();
    return;
  }

  if (requiredToken && tokensMatch(extractToken(req), requiredToken)) {
    req.user = { username: 'api-token', role: 'admin', totpEnabled: false };
    next();
    return;
  }

  if (authEnabled) {
    const sessionUser = getSessionFromCookie(req.headers.cookie);
    if (sessionUser) {
      req.user = sessionUser;
      next();
      return;
    }
  }

  res.status(401).json({ error: 'Unauthorized' });
}

/** Requires an authenticated admin user for state-changing requests. */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required' });
    return;
  }
  next();
}

/** Global write protector: viewers may read the archive but not modify it. */
export function readOnlyForViewers(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required' });
    return;
  }
  next();
}
