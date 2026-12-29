import { useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Settings, Zap } from 'lucide-react';
import apiClient, { getApiErrorMessage } from '../../api/client';
import { formatFileSize } from '../../lib/attachments';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

type MaintenanceAction = 'optimize' | 'checkpoint' | 'retry';

function describeResult(raw: unknown, action: MaintenanceAction): string {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const inner =
      obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, unknown>)
        : obj;
    if (typeof inner.message === 'string' && inner.message.trim()) {
      return inner.message.trim();
    }
    if (action === 'retry' && typeof inner.attempted === 'number') {
      return `Retried ${inner.attempted} attachments: ${inner.stored ?? 0} stored, ${inner.failed ?? 0} failed, ${inner.remaining ?? 0} remaining.`;
    }
    const before = typeof inner.beforeBytes === 'number' ? inner.beforeBytes : null;
    const after = typeof inner.afterBytes === 'number' ? inner.afterBytes : null;
    const duration = typeof inner.durationMs === 'number' ? inner.durationMs : null;
    if (before != null && after != null) {
      const label = action === 'optimize' ? 'Database optimized' : 'WAL checkpoint completed';
      const durationLabel =
        duration != null ? ` in ${(duration / 1000).toFixed(2)}s` : '';
      return `${label}${durationLabel} (${formatFileSize(before)} -> ${formatFileSize(after)}).`;
    }
  }
  if (action === 'retry') return 'Attachment retry completed.';
  return action === 'optimize'
    ? 'Database optimized successfully.'
    : 'WAL checkpoint completed successfully.';
}

export function MaintenanceSection() {
  const [busy, setBusy] = useState<MaintenanceAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAction = async (action: MaintenanceAction) => {
    setBusy(action);
    setMessage(null);
    setError(null);
    try {
      const url =
        action === 'optimize'
          ? '/maintenance/optimize'
          : action === 'checkpoint'
            ? '/maintenance/checkpoint'
            : '/maintenance/retry-attachments';
      const body = action === 'retry' ? { limit: 50 } : undefined;
      const res = await apiClient.post<unknown>(url, body, { timeoutMs: 5 * 60 * 1000 });
      setMessage(describeResult(res.data, action));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Maintenance action failed'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
        <div className="rounded-md bg-muted p-2">
          <Settings className="size-4 text-muted-foreground" />
        </div>
        <div>
          <CardTitle className="text-base">Maintenance</CardTitle>
          <CardDescription>Database housekeeping operations</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-0">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-2 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Optimize database</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Rebuild indexes and reclaim unused space in the SQLite database.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit gap-1.5"
              onClick={() => void runAction('optimize')}
              disabled={busy !== null}
            >
              {busy === 'optimize' ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Zap className="size-3.5" />
              )}
              {busy === 'optimize' ? 'Optimizing...' : 'Optimize'}
            </Button>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Checkpoint WAL</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Flush write-ahead log pages into the main database file.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit gap-1.5"
              onClick={() => void runAction('checkpoint')}
              disabled={busy !== null}
            >
              {busy === 'checkpoint' ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="size-3.5" />
              )}
              {busy === 'checkpoint' ? 'Checkpointing...' : 'Checkpoint'}
            </Button>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Retry missing attachments</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Re-download up to 50 media files that failed previously.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit gap-1.5"
              onClick={() => void runAction('retry')}
              disabled={busy !== null}
            >
              {busy === 'retry' ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              {busy === 'retry' ? 'Retrying...' : 'Retry attachments'}
            </Button>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        ) : null}

        {message ? (
          <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-3.5 shrink-0" />
            {message}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default MaintenanceSection;
