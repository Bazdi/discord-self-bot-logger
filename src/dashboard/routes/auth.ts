import { Router } from 'express';
import {
  authenticateUser,
  buildClearSessionCookie,
  buildOtpAuthUrl,
  buildSessionCookie,
  changeOwnPassword,
  cleanupExpiredSessions,
  createSession,
  createUser,
  deleteUser,
  destroySessionFromCookie,
  disableTotp,
  enableTotp,
  generateTotpSecret,
  initAuth,
  isAuthEnabled,
  listUsers,
  setTotpSecret,
  type AuthRole,
} from '@/services/auth.js';
import { config } from '@/config/loader.js';
import { logger } from '@/utils/logger.js';

const router = Router();

function isSecureRequest(req: { secure?: boolean }): boolean {
  return Boolean(req.secure) || config.dashboard.auth.cookieSecure;
}

router.get('/status', (req, res) => {
  initAuth();
  const authEnabled = isAuthEnabled();
  const user = req.user ?? null;
  res.json({
    data: {
      authEnabled,
      authenticated: authEnabled ? Boolean(user) : true,
      user: user && user.username !== 'api-token' && user.username !== 'local' ? user : null,
      require2fa: Boolean(config.dashboard.auth.require2fa),
    },
  });
});

router.post('/login', (req, res, next) => {
  try {
    initAuth();
    if (!isAuthEnabled()) {
      res.status(400).json({ error: 'Dashboard auth is disabled' });
      return;
    }
    const { username, password, totp } = (req.body ?? {}) as {
      username?: string;
      password?: string;
      totp?: string;
    };
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      res.status(400).json({ error: 'username and password are required' });
      return;
    }
    const result = authenticateUser(username, password, typeof totp === 'string' ? totp : undefined);
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.requiresTotp ? { requiresTotp: true } : {}),
      });
      return;
    }
    cleanupExpiredSessions();
    const session = createSession(result.user.username, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    res.setHeader(
      'Set-Cookie',
      buildSessionCookie(session.cookieValue, session.maxAgeSeconds, { secure: isSecureRequest(req) })
    );
    res.json({ data: { user: result.user, expiresAt: session.expiresAt } });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  try {
    destroySessionFromCookie(req.headers.cookie);
  } catch {
    // ignore
  }
  res.setHeader('Set-Cookie', buildClearSessionCookie({ secure: isSecureRequest(req) }));
  res.json({ success: true });
});

function requireAuthenticated(req: import('express').Request, res: import('express').Response): boolean {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

function requireAdminUser(req: import('express').Request, res: import('express').Response): boolean {
  if (!requireAuthenticated(req, res)) return false;
  if (req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required' });
    return false;
  }
  return true;
}

router.post('/password', (req, res, next) => {
  try {
    if (!requireAuthenticated(req, res)) return;
    const { currentPassword, newPassword } = (req.body ?? {}) as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      res.status(400).json({ error: 'currentPassword and newPassword are required' });
      return;
    }
    if (req.user!.username === 'api-token' || req.user!.username === 'local') {
      res.status(400).json({ error: 'Password changes are not available for the shared API token' });
      return;
    }
    changeOwnPassword(req.user!.username, currentPassword, newPassword);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/2fa/setup', (req, res, next) => {
  try {
    if (!requireAuthenticated(req, res)) return;
    if (req.user!.username === 'api-token' || req.user!.username === 'local') {
      res.status(400).json({ error: '2FA is not available for the shared API token' });
      return;
    }
    if (req.user!.totpEnabled) {
      res.status(409).json({ error: '2FA is already enabled. Disable it first to re-generate a secret.' });
      return;
    }
    const secret = generateTotpSecret();
    setTotpSecret(req.user!.username, secret);
    res.json({ data: { secret, otpauthUrl: buildOtpAuthUrl(req.user!.username, secret) } });
  } catch (err) {
    next(err);
  }
});

router.post('/2fa/enable', (req, res, next) => {
  try {
    if (!requireAuthenticated(req, res)) return;
    const { code } = (req.body ?? {}) as { code?: string };
    if (typeof code !== 'string') {
      res.status(400).json({ error: 'code is required' });
      return;
    }
    enableTotp(req.user!.username, code);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/2fa/disable', (req, res, next) => {
  try {
    if (!requireAuthenticated(req, res)) return;
    const { code } = (req.body ?? {}) as { code?: string };
    if (typeof code !== 'string') {
      res.status(400).json({ error: 'code is required' });
      return;
    }
    disableTotp(req.user!.username, code);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/users', (req, res, next) => {
  try {
    if (!requireAdminUser(req, res)) return;
    initAuth();
    res.json({ data: listUsers() });
  } catch (err) {
    next(err);
  }
});

router.post('/users', (req, res, next) => {
  try {
    if (!requireAdminUser(req, res)) return;
    const { username, password, role } = (req.body ?? {}) as {
      username?: string;
      password?: string;
      role?: AuthRole;
    };
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'username and password are required' });
      return;
    }
    if (role !== undefined && role !== 'admin' && role !== 'viewer') {
      res.status(400).json({ error: 'role must be admin or viewer' });
      return;
    }
    const user = createUser(username, password, role ?? 'viewer');
    logger.info({ username: user.username, role: user.role }, 'Created dashboard user');
    res.status(201).json({ data: user });
  } catch (err) {
    next(err);
  }
});

router.delete('/users/:username', (req, res, next) => {
  try {
    if (!requireAdminUser(req, res)) return;
    if (req.params.username === req.user!.username) {
      res.status(400).json({ error: 'Cannot delete the currently logged-in user' });
      return;
    }
    deleteUser(req.params.username);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
