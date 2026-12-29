import { sqlite } from '@/database/index.js';

export function getMeta(key: string): string | null {
  try {
    const row = sqlite
      .prepare('SELECT value FROM app_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export function setMeta(key: string, value: string): void {
  try {
    sqlite
      .prepare(
        `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, Math.floor(Date.now() / 1000));
  } catch {
    // metadata is best effort
  }
}

export function getMetaNumber(key: string): number | null {
  const raw = getMeta(key);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function getMetaJson<T>(key: string, fallback: T): T {
  const raw = getMeta(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function setMetaJson(key: string, value: unknown): void {
  setMeta(key, JSON.stringify(value));
}
