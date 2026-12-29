import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '@/database/index.js';
import { config } from '@/config/loader.js';
import { ensureSessionSecret, getSecret } from '@/config/secrets.js';
import { sql } from 'drizzle-orm';
import { logger } from '@/utils/logger.js';

export type AuthRole = 'admin' | 'viewer';

export interface AuthUser {
  username: string;
  role: AuthRole;
  totpEnabled: boolean;
}

export interface AuthUserRecord extends AuthUser {
  passwordHash: string;
  totpSecret: string | null;
}

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CRYPT64_ALPHABET = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

let bootstrapDone = false;
let sessionSecretCache: string | null = null;

/* ------------------------------------------------------------------ */
/*  Password hashing                                                   */
/* ------------------------------------------------------------------ */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function toCrypt64(value: number, count: number): string {
  let out = '';
  let v = value;
  for (let i = 0; i < count; i++) {
    out += CRYPT64_ALPHABET[v & 0x3f];
    v >>= 6;
  }
  return out;
}

/** Apache APR1 (md5crypt) used by `.htpasswd`. */
export function apr1Hash(password: string, salt: string): string {
  const magic = '$apr1$';
  let ctx = crypto.createHash('md5');
  ctx.update(password + magic + salt);
  const final = crypto.createHash('md5').update(password + salt + password).digest();
  for (let pl = password.length; pl > 0; pl -= 16) {
    ctx.update(final.subarray(0, Math.min(16, pl)));
  }
  for (let i = password.length; i > 0; i >>= 1) {
    if (i & 1) ctx.update(Buffer.from([0]));
    else ctx.update(password[0] ?? '\0');
  }
  let result = ctx.digest();
  for (let i = 0; i < 1000; i++) {
    const c = crypto.createHash('md5');
    if (i & 1) c.update(password);
    else c.update(result);
    if (i % 3) c.update(salt);
    if (i % 7) c.update(password);
    if (i & 1) c.update(result);
    else c.update(password);
    result = c.digest();
  }
  const groups: Array<[number, number?, number?]> = [
    [0, 6, 12],
    [1, 7, 13],
    [2, 8, 14],
    [3, 9, 15],
    [4, 10, 5],
  ];
  let encoded = '';
  for (const [a, b, c] of groups) {
    encoded += toCrypt64((result[a] << 16) | (result[b!] << 8) | result[c!], 4);
  }
  encoded += toCrypt64(result[11], 2);
  return `${magic}${salt}$${encoded}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored) return false;
  try {
    if (stored.startsWith('scrypt$')) {
      const parts = stored.split('$');
      if (parts.length !== 3) return false;
      const salt = Buffer.from(parts[1], 'hex');
      const expected = Buffer.from(parts[2], 'hex');
      const actual = crypto.scryptSync(password, salt, expected.length, SCRYPT_PARAMS);
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    }
    if (stored.startsWith('$apr1$')) {
      const rest = stored.slice('$apr1$'.length);
      const salt = rest.slice(0, rest.indexOf('$'));
      return timingSafeStringEqual(apr1Hash(password, salt), stored);
    }
    if (stored.startsWith('plain$')) {
      return timingSafeStringEqual(password, stored.slice('plain$'.length));
    }
    // Legacy unknown format: treat as plain text only when explicitly prefixed.
    return false;
  } catch (err) {
    logger.warn({ err }, 'Password verification failed');
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  TOTP (RFC 6238)                                                    */
/* ------------------------------------------------------------------ */

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function hotp(secret: Buffer, counter: number, digits = 6): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', secret).update(buf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, '0');
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function generateTotpCode(secret: string, timestamp = Date.now()): string {
  const counter = Math.floor(timestamp / 30000);
  return hotp(base32Decode(secret), counter);
}

export function verifyTotp(secret: string, code: string | undefined, window = 1): boolean {
  if (!secret || typeof code !== 'string') return false;
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  const key = base32Decode(secret);
  if (key.length === 0) return false;
  const counter = Math.floor(Date.now() / 30000);
  for (let offset = -window; offset <= window; offset++) {
    if (timingSafeStringEqual(hotp(key, counter + offset), normalized)) return true;
  }
  return false;
}

export function buildOtpAuthUrl(username: string, secret: string): string {
  const issuer = 'Discord Logger';
  const label = encodeURIComponent(`${issuer}:${username}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/* ------------------------------------------------------------------ */
/*  User & session storage                                             */
/* ------------------------------------------------------------------ */

function mapUserRow(row: Record<string, unknown> | undefined): AuthUserRecord | null {
  if (!row) return null;
  return {
    username: String(row.username),
    role: (row.role === 'admin' ? 'admin' : 'viewer') as AuthRole,
    passwordHash: String(row.password_hash),
    totpSecret: (row.totp_secret as string | null) ?? null,
    totpEnabled: Boolean(row.totp_enabled),
  };
}

export function getUserRecord(username: string): AuthUserRecord | null {
  const row = db.get(
    sql`SELECT username, role, password_hash, totp_secret, totp_enabled FROM auth_users WHERE username = ${username} LIMIT 1`
  ) as Record<string, unknown> | undefined;
  return mapUserRow(row);
}

export function listUsers(): AuthUser[] {
  const rows = db.all(sql`SELECT username, role, totp_enabled FROM auth_users ORDER BY username`) as Array<{
    username: string;
    role: string;
    totp_enabled: number;
  }>;
  return rows.map((row) => ({
    username: row.username,
    role: row.role === 'admin' ? 'admin' : 'viewer',
    totpEnabled: Boolean(row.totp_enabled),
  }));
}

export function createUser(username: string, password: string, role: AuthRole = 'viewer'): AuthUser {
  const normalized = username.trim();
  if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(normalized)) {
    throw Object.assign(new Error('Invalid username'), { statusCode: 400 });
  }
  if (!password || password.length < 8) {
    throw Object.assign(new Error('Password must be at least 8 characters'), { statusCode: 400 });
  }
  const existing = getUserRecord(normalized);
  if (existing) {
    throw Object.assign(new Error('User already exists'), { statusCode: 409 });
  }
  const now = Math.floor(Date.now() / 1000);
  db.run(sql`
    INSERT INTO auth_users (username, password_hash, role, totp_secret, totp_enabled, created_at, updated_at)
    VALUES (${normalized}, ${hashPassword(password)}, ${role}, NULL, 0, ${now}, ${now})
  `);
  return { username: normalized, role, totpEnabled: false };
}

export function deleteUser(username: string): void {
  const user = getUserRecord(username);
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
  if (user.role === 'admin') {
    const admins = db.get(sql`SELECT COUNT(*) AS c FROM auth_users WHERE role = 'admin'`) as { c: number };
    if (admins.c <= 1) {
      throw Object.assign(new Error('Cannot delete the last admin user'), { statusCode: 400 });
    }
  }
  db.run(sql`DELETE FROM auth_sessions WHERE username = ${username}`);
  db.run(sql`DELETE FROM auth_users WHERE username = ${username}`);
}

export function setUserPassword(username: string, password: string): void {
  if (!password || password.length < 8) {
    throw Object.assign(new Error('Password must be at least 8 characters'), { statusCode: 400 });
  }
  const user = getUserRecord(username);
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
  db.run(sql`
    UPDATE auth_users SET password_hash = ${hashPassword(password)}, updated_at = ${Math.floor(Date.now() / 1000)}
    WHERE username = ${username}
  `);
}

export function changeOwnPassword(username: string, currentPassword: string, newPassword: string): void {
  const user = getUserRecord(username);
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    throw Object.assign(new Error('Current password is incorrect'), { statusCode: 400 });
  }
  setUserPassword(username, newPassword);
}

export function setTotpSecret(username: string, secret: string): void {
  const user = getUserRecord(username);
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
  db.run(sql`
    UPDATE auth_users SET totp_secret = ${secret}, totp_enabled = 0, updated_at = ${Math.floor(Date.now() / 1000)}
    WHERE username = ${username}
  `);
}

export function enableTotp(username: string, code: string): void {
  const user = getUserRecord(username);
  if (!user?.totpSecret) throw Object.assign(new Error('2FA setup has not been started'), { statusCode: 400 });
  if (!verifyTotp(user.totpSecret, code)) {
    throw Object.assign(new Error('Invalid 2FA code'), { statusCode: 400 });
  }
  db.run(sql`
    UPDATE auth_users SET totp_enabled = 1, updated_at = ${Math.floor(Date.now() / 1000)}
    WHERE username = ${username}
  `);
}

export function disableTotp(username: string, code: string): void {
  const user = getUserRecord(username);
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
  if (!user.totpEnabled) return;
  if (!user.totpSecret || !verifyTotp(user.totpSecret, code)) {
    throw Object.assign(new Error('Invalid 2FA code'), { statusCode: 400 });
  }
  db.run(sql`
    UPDATE auth_users SET totp_secret = NULL, totp_enabled = 0, updated_at = ${Math.floor(Date.now() / 1000)}
    WHERE username = ${username}
  `);
}

export type LoginResult =
  | {
      ok: true;
      user: AuthUser;
    }
  | {
      ok: false;
      status: number;
      error: string;
      requiresTotp?: boolean;
    };

export function authenticateUser(username: string, password: string, totpCode?: string): LoginResult {
  const user = getUserRecord(username);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return { ok: false, status: 401, error: 'Invalid username or password' };
  }
  if (user.totpEnabled) {
    if (!totpCode) {
      return { ok: false, status: 401, error: '2FA code required', requiresTotp: true };
    }
    if (!verifyTotp(user.totpSecret ?? '', totpCode)) {
      return { ok: false, status: 401, error: 'Invalid 2FA code' };
    }
  }
  return {
    ok: true,
    user: { username: user.username, role: user.role, totpEnabled: user.totpEnabled },
  };
}

/* ------------------------------------------------------------------ */
/*  Bootstrap                                                          */
/* ------------------------------------------------------------------ */

const AUTH_USERNAME_RE = /^[a-zA-Z0-9_.-]{2,64}$/;

export function initAuth(): void {
  if (bootstrapDone) return;
  bootstrapDone = true;
  try {
    const count = db.get(sql`SELECT COUNT(*) AS c FROM auth_users`) as { c: number };
    if (count.c === 0) {
      let created = 0;
      const authCfg = config.dashboard.auth;

      // 1. Optional password file in htpasswd format (supports $apr1$ hashes).
      if (authCfg.passwordFile) {
        const filePath = path.isAbsolute(authCfg.passwordFile)
          ? authCfg.passwordFile
          : path.resolve(process.cwd(), authCfg.passwordFile);
        try {
          const contents = fs.readFileSync(filePath, 'utf8');
          for (const rawLine of contents.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const idx = line.indexOf(':');
            if (idx <= 0) continue;
            const username = line.slice(0, idx).trim();
            const storedHash = line.slice(idx + 1).trim();
            if (!AUTH_USERNAME_RE.test(username) || !storedHash) continue;
            const role: AuthRole = username === authCfg.username ? 'admin' : 'viewer';
            db.run(sql`
              INSERT OR IGNORE INTO auth_users (username, password_hash, role, totp_secret, totp_enabled, created_at, updated_at)
              VALUES (${username}, ${storedHash}, ${role}, NULL, 0, ${Math.floor(Date.now() / 1000)}, ${Math.floor(Date.now() / 1000)})
            `);
            created++;
          }
        } catch (err) {
          logger.warn({ err, filePath }, 'Could not read dashboard.auth.passwordFile');
        }
      }

      // 2. Secrets file / environment password for the configured admin user.
      if (created === 0) {
        const secretPassword = getSecret('dashboardPassword');
        const secretHash = getSecret('dashboardPasswordHash');
        if (secretPassword || secretHash) {
          const username = authCfg.username || 'admin';
          const passwordHash = secretHash || hashPassword(secretPassword!);
          db.run(sql`
            INSERT OR IGNORE INTO auth_users (username, password_hash, role, totp_secret, totp_enabled, created_at, updated_at)
            VALUES (${username}, ${passwordHash}, 'admin', NULL, 0, ${Math.floor(Date.now() / 1000)}, ${Math.floor(Date.now() / 1000)})
          `);
          created++;
        }
      }

      if (created > 0) {
        logger.info({ users: created }, 'Bootstrapped initial dashboard auth users');
      } else if (authCfg.enabled) {
        logger.warn(
          'Dashboard auth is enabled but no users exist. Set DISCORD_LOGGER_DASHBOARD_PASSWORD or dashboardPassword in storage/secrets.json (or provide dashboard.auth.passwordFile).'
        );
      }
    }

    if (config.dashboard.auth.enabled) {
      sessionSecretCache = ensureSessionSecret();
    }
  } catch (err) {
    logger.error({ err }, 'Failed to initialize auth');
  }
}

function getSessionSecret(): string {
  if (!sessionSecretCache) {
    sessionSecretCache = ensureSessionSecret();
  }
  return sessionSecretCache;
}

/* ------------------------------------------------------------------ */
/*  Sessions & cookies                                                 */
/* ------------------------------------------------------------------ */

export const SESSION_COOKIE = 'dsbl_session';

export interface CookieOptions {
  secure?: boolean;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function signSessionPayload(payload: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('hex');
}

export function createSession(
  username: string,
  meta: { userAgent?: string; ip?: string } = {}
): { cookieValue: string; expiresAt: Date; maxAgeSeconds: number } {
  const ttlHours = Math.max(1, config.dashboard.auth.sessionTtlHours || 24);
  const maxAgeSeconds = ttlHours * 3600;
  const sessionId = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const expiresMs = now + maxAgeSeconds * 1000;
  db.run(sql`
    INSERT INTO auth_sessions (id, username, created_at, expires_at, user_agent, ip)
    VALUES (${sessionId}, ${username}, ${Math.floor(now / 1000)}, ${Math.floor(expiresMs / 1000)}, ${meta.userAgent ?? null}, ${meta.ip ?? null})
  `);
  const payload = `${sessionId}.${expiresMs}`;
  const signature = signSessionPayload(payload);
  return { cookieValue: `${payload}.${signature}`, expiresAt: new Date(expiresMs), maxAgeSeconds };
}

export function buildSessionCookie(cookieValue: string, maxAgeSeconds: number, options: CookieOptions = {}): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(cookieValue)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (options.secure || config.dashboard.auth.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(options: CookieOptions = {}): string {
  const parts = [`${SESSION_COOKIE}=`, 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (options.secure || config.dashboard.auth.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function destroySessionFromCookie(cookieHeader: string | undefined): void {
  const cookies = parseCookies(cookieHeader);
  const raw = cookies[SESSION_COOKIE];
  if (!raw) return;
  const parts = raw.split('.');
  if (parts.length !== 3) return;
  const sessionId = parts[0];
  if (!/^[a-f0-9]{16,}$/.test(sessionId)) return;
  db.run(sql`DELETE FROM auth_sessions WHERE id = ${sessionId}`);
}

export function getSessionFromCookie(cookieHeader: string | undefined): AuthUser | null {
  const cookies = parseCookies(cookieHeader);
  const raw = cookies[SESSION_COOKIE];
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [sessionId, expiresMsStr, signature] = parts;
  const payload = `${sessionId}.${expiresMsStr}`;
  let expectedSig: string;
  try {
    expectedSig = signSessionPayload(payload);
  } catch {
    return null;
  }
  if (!timingSafeStringEqual(signature, expectedSig)) return null;
  const expiresMs = Number(expiresMsStr);
  if (!Number.isFinite(expiresMs) || expiresMs < Date.now()) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = db.get(sql`
    SELECT au.username, au.role, au.totp_enabled
    FROM auth_sessions s
    JOIN auth_users au ON au.username = s.username
    WHERE s.id = ${sessionId} AND s.expires_at > ${nowSec}
    LIMIT 1
  `) as { username: string; role: string; totp_enabled: number } | undefined;
  if (!row) return null;
  return {
    username: row.username,
    role: row.role === 'admin' ? 'admin' : 'viewer',
    totpEnabled: Boolean(row.totp_enabled),
  };
}

export function cleanupExpiredSessions(): void {
  try {
    db.run(sql`DELETE FROM auth_sessions WHERE expires_at < ${Math.floor(Date.now() / 1000)}`);
  } catch {
    // ignore
  }
}

export function isAuthEnabled(): boolean {
  return Boolean(config.dashboard.auth.enabled);
}
