import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import apiClient, { getApiErrorMessage } from '../../api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime, type TimestampValue } from '../../utils/datetime';
import { useSocket } from '../../socket/hooks';
import { formatFileSize } from '../../lib/attachments';

interface BackupSnapshot {
  id: string;
  shortId: string;
  time: string | null;
}

interface BackupProgress {
  phase: string;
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

interface BackupsInfo {
  snapshots: BackupSnapshot[];
  lastBackupAt: TimestampValue;
  enabled: boolean;
  repository: string | null;
  snapshotsError: string | null;
  lastBackupError: string | null;
  running: boolean;
  progress: BackupProgress | null;
}

function normalizeProgress(raw: unknown): BackupProgress | null {
  let obj = asRecord(raw);
  if (!obj) return null;
  if (obj.data && typeof obj.data === 'object') {
    obj = asRecord(obj.data) ?? obj;
  }
  if (!obj || typeof obj.phase !== 'string') return null;
  const num = (value: unknown, fallback = 0) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return {
    phase: obj.phase,
    running: Boolean(obj.running),
    percentDone: num(obj.percentDone),
    filesDone: num(obj.filesDone),
    totalFiles: num(obj.totalFiles),
    bytesDone: num(obj.bytesDone),
    totalBytes: num(obj.totalBytes),
    currentFiles: Array.isArray(obj.currentFiles)
      ? obj.currentFiles.filter((item): item is string => typeof item === 'string')
      : [],
    startedAt: typeof obj.startedAt === 'number' ? obj.startedAt : null,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : null,
    message: typeof obj.message === 'string' ? obj.message : null,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unwrapData(raw: unknown): Record<string, unknown> {
  const obj = asRecord(raw) ?? {};
  const inner = asRecord(obj.data);
  return inner ?? obj;
}

function normalizeSnapshots(raw: unknown): BackupSnapshot[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = asRecord(raw);
    if (obj) list = Object.values(obj);
  }

  const snapshots: BackupSnapshot[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      if (item.trim()) snapshots.push({ id: item.trim(), shortId: item.trim(), time: null });
      continue;
    }
    const row = asRecord(item);
    if (!row) continue;
    const id =
      (typeof row.id === 'string' && row.id) ||
      (typeof row.snapshotId === 'string' && row.snapshotId) ||
      (typeof row.snapshot_id === 'string' && row.snapshot_id) ||
      (typeof row.shortId === 'string' && row.shortId) ||
      (typeof row.short_id === 'string' && row.short_id) ||
      (typeof row.short === 'string' && row.short) ||
      '';
    if (!id) continue;
    const shortId =
      (typeof row.shortId === 'string' && row.shortId) ||
      (typeof row.short_id === 'string' && row.short_id) ||
      (typeof row.short === 'string' && row.short) ||
      id.slice(0, 8);
    const rawTime = row.time ?? row.timestamp ?? row.createdAt ?? row.created_at;
    const time = typeof rawTime === 'string' && rawTime ? rawTime : null;
    snapshots.push({ id, shortId, time });
  }
  return snapshots;
}

function normalizeBackups(raw: unknown): BackupsInfo {
  const payload = unwrapData(raw);
  const snapshots = normalizeSnapshots(payload.snapshots);
  const rawLast = payload.lastBackupAt ?? payload.last_backup_at;
  const lastBackupAt =
    typeof rawLast === 'string' || typeof rawLast === 'number' || rawLast instanceof Date
      ? (rawLast as TimestampValue)
      : null;
  const repository =
    typeof payload.repository === 'string' && payload.repository
      ? payload.repository
      : null;
  return {
    snapshots,
    lastBackupAt,
    enabled: Boolean(payload.enabled),
    repository,
    snapshotsError:
      typeof payload.snapshotsError === 'string' && payload.snapshotsError
        ? payload.snapshotsError
        : null,
    lastBackupError:
      typeof payload.lastBackupError === 'string' && payload.lastBackupError
        ? payload.lastBackupError
        : null,
    running: Boolean(payload.running),
    progress: normalizeProgress(payload.progress),
  };
}

export function BackupsSection() {
  const socket = useSocket();
  const [info, setInfo] = useState<BackupsInfo | null>(null);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'run' | 'restore' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState('');
  const [confirmRestore, setConfirmRestore] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiClient.get<unknown>('/backups', { timeoutMs: 2 * 60 * 1000 });
      const normalized = normalizeBackups(res.data);
      setInfo(normalized);
      if (normalized.progress) setProgress(normalized.progress);
      setSelectedSnapshotId((prev) =>
        prev && normalized.snapshots.some((snapshot) => snapshot.id === prev)
          ? prev
          : normalized.snapshots[0]?.id ?? ''
      );
    } catch (err) {
      setLoadError(getApiErrorMessage(err, 'Failed to load backup status'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onProgress = (payload: unknown) => {
      const next = normalizeProgress(payload);
      if (next) setProgress(next);
    };
    socket.on('backup:progress', onProgress);
    return () => {
      socket.off('backup:progress', onProgress);
    };
  }, [socket]);

  useEffect(() => {
    if (!(busy === 'run' || info?.running || progress?.running)) return;
    const id = setInterval(() => {
      void apiClient
        .get<unknown>('/backups/progress', { timeoutMs: 5000 })
        .then((res) => {
          const next = normalizeProgress(res.data);
          if (next) setProgress(next);
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(id);
  }, [busy, info?.running, progress?.running]);

  const snapshots = useMemo(() => info?.snapshots ?? [], [info]);
  const selectedSnapshot = useMemo(
    () => snapshots.find((snapshot) => snapshot.id === selectedSnapshotId) ?? null,
    [snapshots, selectedSnapshotId]
  );

  const handleRunBackup = async () => {
    setBusy('run');
    setActionError(null);
    setActionMessage(null);
    try {
      await apiClient.post('/backups/run', undefined, { timeoutMs: 35 * 60 * 1000 });
      setActionMessage('Backup completed.');
      setProgress((prev) =>
        prev
          ? { ...prev, phase: 'done', running: false, percentDone: 1, message: 'Backup completed' }
          : prev
      );
      await load();
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'Backup failed'));
    } finally {
      setBusy(null);
    }
  };

  const handleRestore = async () => {
    if (!selectedSnapshotId) {
      setActionError('Select a snapshot to restore.');
      return;
    }
    if (!confirmRestore) {
      setConfirmRestore(true);
      setActionError(null);
      setActionMessage(null);
      return;
    }
    setBusy('restore');
    setActionError(null);
    setActionMessage(null);
    try {
      await apiClient.post('/backups/restore', { snapshotId: selectedSnapshotId }, { timeoutMs: 15 * 60 * 1000 });
      setActionMessage(`Restore requested from snapshot ${selectedSnapshotId}.`);
      setConfirmRestore(false);
      await load();
    } catch (err) {
      setActionError(getApiErrorMessage(err, 'Restore failed'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
        <div className="rounded-md bg-muted p-2">
          <Database className="size-4 text-muted-foreground" />
        </div>
        <div>
          <CardTitle className="text-base">Backups</CardTitle>
          <CardDescription>Encrypted snapshots and restore points</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-0">
        {loading && !info ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="flex items-center justify-between py-1.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-4 w-40" />
              </div>
            ))}
          </div>
        ) : loadError && !info ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <span className="min-w-0 break-words">{loadError}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs"
              onClick={() => void load()}
            >
              <RefreshCw className="size-3" />
              Retry
            </Button>
          </div>
        ) : info ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2">
                <span className="text-xs text-muted-foreground">Backups</span>
                <Badge variant={info.enabled ? 'default' : 'secondary'} className="text-xs">
                  {info.enabled ? 'Enabled' : 'Disabled'}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2">
                <span className="text-xs text-muted-foreground">Snapshots</span>
                <span className="text-sm font-medium tabular-nums">{snapshots.length}</span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2 sm:col-span-2">
                <span className="shrink-0 text-xs text-muted-foreground">Repository</span>
                <span className="min-w-0 truncate font-mono text-xs" title={info.repository ?? undefined}>
                  {info.repository ?? 'Not configured'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2 sm:col-span-2">
                <span className="shrink-0 text-xs text-muted-foreground">Last backup</span>
                <span className="text-xs font-medium">
                  {info.lastBackupAt ? formatDateTime(info.lastBackupAt) : 'Never'}
                </span>
              </div>
            </div>

            {progress && progress.phase !== 'idle' ? (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">
                    {progress.running
                      ? progress.message || 'Backup running...'
                      : progress.phase === 'done'
                        ? 'Backup completed'
                        : progress.phase === 'error'
                          ? progress.message || 'Backup failed'
                          : progress.message || 'Idle'}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {progress.phase === 'uploading' || progress.phase === 'done'
                      ? `${Math.round(progress.percentDone * 100)}%`
                      : ''}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={
                      progress.phase === 'error'
                        ? 'h-full rounded-full bg-destructive transition-all duration-300'
                        : 'h-full rounded-full bg-primary transition-all duration-300'
                    }
                    style={{
                      width: `${Math.max(
                        progress.phase === 'error' ? 100 : progress.percentDone * 100,
                        progress.running && progress.phase === 'uploading' && progress.percentDone === 0 ? 3 : 0
                      )}%`,
                    }}
                  />
                </div>
                {progress.running && progress.phase === 'uploading' ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    {progress.totalBytes > 0 ? (
                      <span className="tabular-nums">
                        {formatFileSize(progress.bytesDone)} / {formatFileSize(progress.totalBytes)}
                      </span>
                    ) : null}
                    {progress.totalFiles > 0 ? (
                      <span className="tabular-nums">
                        {progress.filesDone.toLocaleString()} / {progress.totalFiles.toLocaleString()} files
                      </span>
                    ) : null}
                    {progress.currentFiles.length > 0 ? (
                      <span className="min-w-0 truncate" title={progress.currentFiles.join(', ')}>
                        {progress.currentFiles.join(', ')}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {loadError ? (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {loadError}
              </div>
            ) : null}

            {info.lastBackupError || info.snapshotsError ? (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {info.lastBackupError ? (
                  <div className="break-words">Last backup error: {info.lastBackupError}</div>
                ) : null}
                {info.snapshotsError ? (
                  <div className="break-words">Snapshots: {info.snapshotsError}</div>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                className="gap-1.5"
                onClick={() => void handleRunBackup()}
                disabled={busy !== null || Boolean(info.running)}
              >
                {busy === 'run' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Database className="size-3.5" />
                )}
                {busy === 'run' || info.running ? 'Running backup...' : 'Run backup now'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => void load()}
                disabled={loading || busy !== null}
              >
                <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
                Refresh
              </Button>
            </div>

            {snapshots.length > 0 ? (
              <div className="space-y-3 rounded-lg border p-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="backup-snapshot" className="text-xs font-medium text-muted-foreground">
                    Snapshot
                  </label>
                  <select
                    id="backup-snapshot"
                    value={selectedSnapshotId}
                    onChange={(event) => {
                      setSelectedSnapshotId(event.target.value);
                      setConfirmRestore(false);
                      setActionError(null);
                      setActionMessage(null);
                    }}
                    disabled={busy !== null}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                  >
                    {snapshots.map((snapshot) => (
                      <option key={snapshot.id} value={snapshot.id}>
                        {snapshot.id}
                        {snapshot.time ? ` — ${snapshot.time}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={confirmRestore ? 'destructive' : 'outline'}
                    size="sm"
                    className="gap-1.5"
                    onClick={() => void handleRestore()}
                    disabled={busy !== null || !selectedSnapshot}
                  >
                    {busy === 'restore' ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : confirmRestore ? (
                      <AlertTriangle className="size-3.5" />
                    ) : (
                      <RotateCcw className="size-3.5" />
                    )}
                    {busy === 'restore'
                      ? 'Restoring...'
                      : confirmRestore
                        ? 'Confirm restore'
                        : 'Restore snapshot'}
                  </Button>
                  {confirmRestore ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmRestore(false)}
                      disabled={busy !== null}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>

                {confirmRestore ? (
                  <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      Restoring snapshot <span className="font-mono">{selectedSnapshot?.shortId ?? selectedSnapshotId}</span> may
                      replace current database data. Click "Confirm restore" to proceed.
                    </span>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No snapshots available to restore.</p>
            )}

            {actionError ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {actionError}
              </div>
            ) : null}

            {actionMessage ? (
              <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5 shrink-0" />
                {actionMessage}
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default BackupsSection;
