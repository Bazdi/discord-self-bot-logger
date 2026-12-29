export type TimestampValue = string | number | Date | null | undefined;

function isValidDate(date: Date): boolean {
  return Number.isFinite(date.getTime());
}

export function parseTimestamp(value: TimestampValue): Date | null {
  if (value == null) return null;

  if (value instanceof Date) {
    return isValidDate(value) ? value : null;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const normalized = value < 1e12 ? value * 1000 : value;
    const date = new Date(normalized);
    return isValidDate(date) ? date : null;
  }

  const trimmed = value.trim();
  if (trimmed === '') return null;

  const numericValue = Number(trimmed);
  if (!Number.isNaN(numericValue)) {
    const normalized = numericValue < 1e12 ? numericValue * 1000 : numericValue;
    const date = new Date(normalized);
    return isValidDate(date) ? date : null;
  }

  const date = new Date(trimmed);
  return isValidDate(date) ? date : null;
}

export function parseTimestampMs(value: TimestampValue): number | null {
  return parseTimestamp(value)?.getTime() ?? null;
}

export function timestampMs(value: TimestampValue): number {
  return parseTimestamp(value)?.getTime() ?? 0;
}

export function formatDate(value: TimestampValue): string {
  return parseTimestamp(value)?.toLocaleDateString() ?? '-';
}

export function formatDateTime(value: TimestampValue): string {
  return parseTimestamp(value)?.toLocaleString() ?? '-';
}

export function formatDateAndTime(value: TimestampValue): string {
  const date = parseTimestamp(value);
  return date ? `${date.toLocaleDateString()} ${date.toLocaleTimeString()}` : '-';
}

export function formatTime(value: TimestampValue): string {
  const date = parseTimestamp(value);
  if (!date) return '-';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '-';
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');

  if (days > 0) return `${days}d ${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  if (minutes > 0) return `${minutes}m ${pad(seconds)}s`;
  return `${seconds}s`;
}

export function formatRelativeTime(value: TimestampValue, now: number = Date.now()): string {
  const ts = parseTimestampMs(value);
  if (ts == null) return '-';
  const diff = now - ts;
  const abs = Math.abs(diff);
  if (abs < 1000) return diff >= 0 ? 'just now' : 'in <1s';
  const seconds = Math.floor(abs / 1000);
  let label: string;
  if (seconds < 60) label = `${seconds}s`;
  else if (seconds < 3600) label = `${Math.floor(seconds / 60)}m`;
  else if (seconds < 86400) label = `${Math.floor(seconds / 3600)}h`;
  else label = `${Math.floor(seconds / 86400)}d`;
  if (diff >= 0) return abs < 5000 ? 'just now' : `${label} ago`;
  return `in ${label}`;
}

/** Format a Date as a local YYYY-MM-DD key (not UTC). */
export function formatDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Convert a timestamp to a local YYYY-MM-DD key. */
export function toLocalDateKey(value: TimestampValue): string | null {
  const date = parseTimestamp(value);
  return date ? formatDateKey(date) : null;
}

/** Parse a local YYYY-MM-DD string into a local Date at midnight, or null if invalid. */
export function parseDateKey(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/**
 * Local day bounds for a YYYY-MM-DD key.
 * `endMs` is the exclusive boundary (local midnight of the next day).
 */
export function localDayBounds(dateKey: string): { startMs: number; endMs: number } | null {
  const start = parseDateKey(dateKey);
  if (!start) return null;
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, 0, 0, 0, 0);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

export function formatDayLabel(value: TimestampValue, now: Date = new Date()): string {
  const date = parseTimestamp(value);
  if (!date) return '-';
  const dayKey = formatDateKey(date);
  const todayKey = formatDateKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey === todayKey) return 'Today';
  if (dayKey === formatDateKey(yesterday)) return 'Yesterday';
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatDateKeyLabel(dateKey: string): string {
  const date = parseDateKey(dateKey);
  if (!date) return dateKey;
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
