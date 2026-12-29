import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { config } from '@/config/loader.js';
import { getSecret } from '@/config/secrets.js';
import { closeDatabase, getDatabasePath, initDatabase, sqlite } from '@/database/index.js';
import { getMeta, getMetaNumber, setMeta } from '@/services/meta.js';
import { notifyTelegram } from '@/services/telegram.js';
import { emitBackupProgress } from '@/dashboard/socket/broadcaster.js';
import { logger } from '@/utils/logger.js';
import { sql } from 'drizzle-orm';
import { db } from '@/database/index.js';

export interface BackupSnapshot {
  id: string;
  shortId: string;
  time: string;
  hostname: string;
  tags: string[];
  paths: string[];
}

interface CommandResult {
  stdout: string;
  stderr: string;
}

let running = false;
let schedulerTimer: NodeJS.Timeout | undefined;

export interface BackupProgress {
  phase: 'idle' | 'preparing' | 'uploading' | 'pruning' | 'finalizing' | 'done' | 'error';
  running: boolean;
  percentDone: number;
  filesDone: number;
  totalFiles: number;
  bytesDone: number;
  totalBytes: number;
  currentFiles: string[];
  startedAt: number | null;
  updatedAt: number | null;
  message: string | null;
}

let progress: BackupProgress = {
  phase: 'idle',
  running: false,
  percentDone: 0,
  filesDone: 0,
  totalFiles: 0,
  bytesDone: 0,
  totalBytes: 0,
  currentFiles: [],
  startedAt: null,
  updatedAt: null,
  message: null,
};
let lastProgressBroadcast = 0;

function setProgress(patch: Partial<BackupProgress>, forceBroadcast = false): void {
  progress = { ...progress, ...patch, updatedAt: Date.now() };
  const now = Date.now();
  if (forceBroadcast || now - lastProgressBroadcast >= 400) {
    lastProgressBroadcast = now;
    emitBackupProgress(progress);
  }
}

export function getBackupProgress(): BackupProgress {
  return { ...progress, currentFiles: [...progress.currentFiles] };
}

function parseResticStatusLine(line: string): void {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return;
  try {
    const msg = JSON.parse(trimmed) as Record<string, unknown>;
    if (msg.message_type !== 'status') return;
    const rawPercent = Number(msg.percent_done ?? 0);
    const filesDone = Number(msg.files_done ?? 0);
    const totalFiles = Number(msg.total_files ?? 0);
    const bytesDone = Number(msg.bytes_done ?? 0);
    const totalBytes = Number(msg.total_bytes ?? 0);
    const currentFiles = Array.isArray(msg.current_files)
      ? msg.current_files.slice(0, 5).map((f) => path.basename(String(f)))
      : [];
    setProgress({
      phase: 'uploading',
      percentDone: Number.isFinite(rawPercent) ? Math.max(0, Math.min(1, rawPercent)) : 0,
      filesDone: Number.isFinite(filesDone) ? filesDone : 0,
      totalFiles: Number.isFinite(totalFiles) ? totalFiles : 0,
      bytesDone: Number.isFinite(bytesDone) ? bytesDone : 0,
      totalBytes: Number.isFinite(totalBytes) ? totalBytes : 0,
      currentFiles,
      message: 'Uploading encrypted snapshot to Jottacloud',
    });
  } catch {
    // Ignore non-JSON or malformed progress lines.
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getResticEnv(): NodeJS.ProcessEnv {
  const cfg = config.backup;
  const env: NodeJS.ProcessEnv = { ...process.env };
  const password = getSecret('resticPassword');
  if (!password) {
    throw new Error('Restic password is not configured (set resticPassword in storage/secrets.json or RESTIC_PASSWORD).');
  }
  env.RESTIC_REPOSITORY = cfg.repository;
  env.RESTIC_PASSWORD = password;
  const rcloneConfig = cfg.rcloneConfig || getSecret('rcloneConfig');
  if (rcloneConfig) env.RCLONE_CONFIG = rcloneConfig;
  return env;
}

function runCommand(
  bin: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; timeoutMs?: number; onStdoutLine?: (line: string) => void } = {}
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      env: options.env ?? process.env,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let stdoutLineBuffer = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`${bin} timed out after ${options.timeoutMs ?? 0}ms`));
      }
    }, options.timeoutMs ?? 30 * 60 * 1000);

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      if (stdout.length > 5 * 1024 * 1024) stdout = stdout.slice(-2 * 1024 * 1024);
      if (options.onStdoutLine) {
        stdoutLineBuffer += text;
        let idx: number;
        while ((idx = stdoutLineBuffer.indexOf('\n')) >= 0) {
          const line = stdoutLineBuffer.slice(0, idx).replace(/\r$/, '');
          stdoutLineBuffer = stdoutLineBuffer.slice(idx + 1);
          try {
            options.onStdoutLine(line);
          } catch {
            // Progress callbacks must never break the command.
          }
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 5 * 1024 * 1024) stderr = stderr.slice(-2 * 1024 * 1024);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const detail = (stderr || stdout).trim().split(/\r?\n/).slice(-8).join(' | ');
        reject(new Error(`${bin} ${args[0] ?? ''} exited with code ${code}: ${detail}`));
      }
    });
  });
}

async function restic(
  args: string[],
  timeoutMs?: number,
  onStdoutLine?: (line: string) => void
): Promise<CommandResult> {
  return runCommand(config.backup.resticBinary || 'restic', args, {
    env: getResticEnv(),
    timeoutMs,
    onStdoutLine,
  });
}

export async function ensureRepository(): Promise<void> {
  try {
    await restic(['snapshots', '--json'], 2 * 60 * 1000);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/wrong password|decryption|invalid password/i.test(message)) {
      throw err;
    }
    if (/unable to open config file|repository does not exist|does not exist|Is there a repository/i.test(message)) {
      logger.info({ repository: config.backup.repository }, 'Initializing restic backup repository');
      await restic(['init'], 5 * 60 * 1000);
    } else {
      throw err;
    }
  }
}

export function parseSnapshotsJson(stdout: string): BackupSnapshot[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  let raw: any[] = [];
  if (trimmed.startsWith('[')) {
    raw = JSON.parse(trimmed);
  } else {
    raw = trimmed
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  return raw
    .filter((s) => s && typeof s.id === 'string')
    .map((s) => ({
      id: s.id,
      shortId: s.short_id ?? s.id.slice(0, 8),
      time: s.time ?? '',
      hostname: s.hostname ?? '',
      tags: Array.isArray(s.tags) ? s.tags : [],
      paths: Array.isArray(s.paths) ? s.paths : [],
    }))
    .sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

export async function listSnapshots(): Promise<BackupSnapshot[]> {
  await ensureRepository();
  const result = await restic(['snapshots', '--json', '--tag', 'discord-logger'], 2 * 60 * 1000);
  return parseSnapshotsJson(result.stdout);
}

export function getBackupState(): {
  enabled: boolean;
  repository: string;
  intervalHours: number;
  lastBackupAt: number | null;
  lastBackupError: string | null;
  includeAttachments: boolean;
  running: boolean;
} {
  return {
    enabled: config.backup.enabled,
    repository: config.backup.repository,
    intervalHours: config.backup.intervalHours,
    lastBackupAt: getMetaNumber('lastBackupAt') ?? null,
    lastBackupError: getMeta('lastBackupError') ?? null,
    includeAttachments: config.backup.includeAttachments,
    running,
  };
}

export interface BackupResult {
  snapshotId: string | null;
  stagedDbBytes: number;
  attachmentsIncluded: boolean;
  durationMs: number;
}

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function snapshotDatabase(targetFile: string): Promise<void> {
  // better-sqlite3's online backup API creates a consistent snapshot even in WAL mode.
  await (sqlite as any).backup(targetFile);
}

export async function runBackup(trigger: 'manual' | 'scheduled' = 'manual'): Promise<BackupResult> {
  if (running) {
    throw Object.assign(new Error('A backup is already running'), { statusCode: 409 });
  }
  running = true;
  const started = Date.now();
  progress = {
    phase: 'preparing',
    running: true,
    percentDone: 0,
    filesDone: 0,
    totalFiles: 0,
    bytesDone: 0,
    totalBytes: 0,
    currentFiles: [],
    startedAt: started,
    updatedAt: started,
    message: 'Preparing backup...',
  };
  setProgress({}, true);
  const cfg = config.backup;
  const stageRoot = path.join(process.cwd(), 'storage', '.backup-staging');
  const stageDir = path.join(stageRoot, timestampSlug());
  let keepStage = false;

  try {
    await ensureRepository();
    fs.mkdirSync(stageDir, { recursive: true });
    const stagedDb = path.join(stageDir, 'logs.db');
    setProgress({ phase: 'preparing', message: 'Creating database snapshot...' }, true);
    await snapshotDatabase(stagedDb);
    const stagedDbBytes = fs.statSync(stagedDb).size;

    let attachmentsIncluded = false;
    if (cfg.includeAttachments) {
      const attachmentsDir = path.resolve(process.cwd(), config.logging.attachments.path);
      if (fs.existsSync(attachmentsDir)) {
        const destDir = path.join(stageDir, 'attachments');
        setProgress({ phase: 'preparing', message: 'Staging attachments...' }, true);
        try {
          // Hardlink the immutable attachment files into staging: fast and no extra disk space.
          await runCommand('cp', ['-al', attachmentsDir, destDir], { timeoutMs: 2 * 60 * 1000 });
        } catch (err) {
          logger.warn({ err }, 'Hardlink attachment staging failed, falling back to async recursive copy');
          await fs.promises.cp(attachmentsDir, destDir, { recursive: true });
        }
        attachmentsIncluded = true;
      }
    }

    logger.info({ trigger, stageDir, stagedDbBytes, attachmentsIncluded }, 'Starting restic backup');
    setProgress({ phase: 'uploading', message: 'Starting encrypted upload to Jottacloud...' }, true);
    await restic(
      ['backup', '--json', '--tag', 'discord-logger', '--host', os.hostname(), stageDir],
      6 * 60 * 60 * 1000,
      parseResticStatusLine
    );

    setProgress(
      {
        phase: 'pruning',
        percentDone: 1,
        currentFiles: [],
        message: 'Applying retention policy...',
      },
      true
    );

    // Retention policy (optional prune).
    const keepArgs: string[] = [];
    if (cfg.keepDaily > 0) keepArgs.push('--keep-daily', String(cfg.keepDaily));
    if (cfg.keepWeekly > 0) keepArgs.push('--keep-weekly', String(cfg.keepWeekly));
    if (cfg.keepMonthly > 0) keepArgs.push('--keep-monthly', String(cfg.keepMonthly));
    if (keepArgs.length > 0) {
      await restic(['forget', '--tag', 'discord-logger', ...keepArgs, '--prune'], 2 * 60 * 60 * 1000);
    }

    setProgress({ phase: 'finalizing', message: 'Finalizing backup...' }, true);
    const snapshots = await listSnapshots();
    const newest = snapshots[0]?.id ?? null;
    setMeta('lastBackupAt', String(Date.now()));
    if (newest) setMeta('lastBackupSnapshot', newest);
    setMeta('lastBackupError', '');
    const durationMs = Date.now() - started;
    setProgress(
      {
        phase: 'done',
        running: false,
        percentDone: 1,
        currentFiles: [],
        message: 'Backup completed',
      },
      true
    );
    logger.info({ trigger, snapshotId: newest, durationMs }, 'Backup completed');
    return { snapshotId: newest, stagedDbBytes, attachmentsIncluded, durationMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setMeta('lastBackupError', message);
    setProgress(
      {
        phase: 'error',
        running: false,
        currentFiles: [],
        message: `Backup failed: ${message}`,
      },
      true
    );
    logger.error({ trigger, err }, 'Backup failed');
    await notifyTelegram(`🚨 Backup fehlgeschlagen: ${message}`);
    keepStage = true;
    throw err;
  } finally {
    running = false;
    progress.running = false;
    if (!keepStage) {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failures
      }
    }
  }
}

function findFileRecursive(dir: string, fileName: string): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === fileName) return full;
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, fileName);
      if (found) return found;
    }
  }
  return null;
}

function validateSqliteFile(filePath: string): { ok: boolean; detail: string; messages: number } {
  let check: Database.Database | undefined;
  try {
    check = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = check.pragma('integrity_check') as Array<{ integrity_check: string }>;
    const integrityOk = integrity.length > 0 && integrity.every((row) => row.integrity_check === 'ok');
    if (!integrityOk) {
      return { ok: false, detail: 'SQLite integrity_check failed', messages: 0 };
    }
    const tables = check
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('messages','channels','users')")
      .all() as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));
    if (!names.has('messages') || !names.has('channels') || !names.has('users')) {
      return { ok: false, detail: 'Backup database is missing expected tables', messages: 0 };
    }
    const count = check.prepare('SELECT COUNT(*) AS c FROM messages').get() as { c: number };
    return { ok: true, detail: 'ok', messages: count.c };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err), messages: 0 };
  } finally {
    try {
      check?.close();
    } catch {
      // ignore
    }
  }
}

export interface RestoreResult {
  snapshotId: string;
  messages: number;
  attachmentsRestored: boolean;
  durationMs: number;
}

export async function restoreBackup(snapshotId: string): Promise<RestoreResult> {
  if (!snapshotId || !/^[a-fA-F0-9]{6,64}$/.test(snapshotId)) {
    throw Object.assign(new Error('Invalid snapshot id'), { statusCode: 400 });
  }
  const started = Date.now();
  const snapshots = await listSnapshots();
  const snapshot = snapshots.find((s) => s.id === snapshotId || s.id.startsWith(snapshotId));
  if (!snapshot) {
    throw Object.assign(new Error('Snapshot not found'), { statusCode: 404 });
  }

  const stamp = timestampSlug();
  const stageRoot = path.join(process.cwd(), 'storage', '.restore-staging', stamp);
  const rollbackDir = path.join(process.cwd(), 'storage', '.restore-rollback', stamp);
  fs.mkdirSync(stageRoot, { recursive: true });
  fs.mkdirSync(rollbackDir, { recursive: true });

  try {
    logger.warn({ snapshotId: snapshot.id, stageRoot }, 'Restoring backup from restic');
    await restic(['restore', snapshot.id, '--target', stageRoot], 6 * 60 * 60 * 1000);

    const restoredDb = findFileRecursive(stageRoot, 'logs.db');
    if (!restoredDb) {
      throw new Error('Restored snapshot does not contain logs.db');
    }
    const validation = validateSqliteFile(restoredDb);
    if (!validation.ok) {
      throw new Error(`Restored database failed validation: ${validation.detail}`);
    }
    const restoredAttachments = path.join(path.dirname(restoredDb), 'attachments');
    const hasRestoredAttachments = fs.existsSync(restoredAttachments);

    const dbPath = path.resolve(getDatabasePath());
    const attachmentsDir = path.resolve(process.cwd(), config.logging.attachments.path);

    closeDatabase();
    for (const suffix of ['', '-wal', '-shm']) {
      const file = `${dbPath}${suffix}`;
      if (fs.existsSync(file)) fs.copyFileSync(file, path.join(rollbackDir, path.basename(file)));
    }

    let movedAttachments = false;
    try {
      if (hasRestoredAttachments) {
        if (fs.existsSync(attachmentsDir)) {
          fs.renameSync(attachmentsDir, path.join(rollbackDir, 'attachments'));
          movedAttachments = true;
        }
        fs.mkdirSync(path.dirname(attachmentsDir), { recursive: true });
        fs.cpSync(restoredAttachments, attachmentsDir, { recursive: true });
      }

      for (const suffix of ['', '-wal', '-shm']) {
        const file = `${dbPath}${suffix}`;
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      fs.copyFileSync(restoredDb, dbPath);

      initDatabase();
      const countRow = db.get(sql`SELECT COUNT(*) AS c FROM messages`) as { c: number };
      logger.warn({ snapshotId: snapshot.id, messages: countRow.c }, 'Backup restore completed');
      return {
        snapshotId: snapshot.id,
        messages: countRow.c,
        attachmentsRestored: hasRestoredAttachments,
        durationMs: Date.now() - started,
      };
    } catch (innerErr) {
      logger.error({ err: innerErr }, 'Restore failed, rolling back');
      try {
        closeDatabase();
      } catch {
        // ignore
      }
      try {
        for (const suffix of ['', '-wal', '-shm']) {
          const file = `${dbPath}${suffix}`;
          if (fs.existsSync(file)) fs.unlinkSync(file);
        }
        const rollbackDb = path.join(rollbackDir, path.basename(dbPath));
        if (fs.existsSync(rollbackDb)) fs.copyFileSync(rollbackDb, dbPath);
        if (movedAttachments) {
          const backupAttachments = path.join(rollbackDir, 'attachments');
          if (fs.existsSync(attachmentsDir)) fs.rmSync(attachmentsDir, { recursive: true, force: true });
          if (fs.existsSync(backupAttachments)) fs.renameSync(backupAttachments, attachmentsDir);
        }
        initDatabase();
      } catch (rollbackErr) {
        logger.error({ err: rollbackErr }, 'Rollback after failed restore also failed');
      }
      throw innerErr;
    }
  } finally {
    try {
      fs.rmSync(stageRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export function startBackupScheduler(): () => void {
  if (schedulerTimer) clearInterval(schedulerTimer);
  if (!config.backup.enabled) {
    logger.info('Automatic backups disabled');
    return () => undefined;
  }
  logger.info(
    { intervalHours: config.backup.intervalHours, repository: config.backup.repository },
    'Starting automatic backup scheduler'
  );
  const check = async () => {
    if (running) return;
    const last = getMetaNumber('lastBackupAt');
    const intervalMs = config.backup.intervalHours * 3600 * 1000;
    if (last && Date.now() - last < intervalMs) return;
    try {
      await runBackup('scheduled');
    } catch (err) {
      logger.error({ err }, 'Scheduled backup failed');
    }
  };
  const initial = setTimeout(() => void check(), 60 * 1000);
  initial.unref?.();
  schedulerTimer = setInterval(() => void check(), 10 * 60 * 1000);
  schedulerTimer.unref?.();
  return () => {
    clearTimeout(initial);
    if (schedulerTimer) clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  };
}
