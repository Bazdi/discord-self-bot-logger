import { useEffect, useRef, useState } from 'react';
import { Clock, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useBotStatus } from '../status/context';
import {
  formatDateTime,
  formatDuration,
  formatRelativeTime,
} from '../utils/datetime';

function formatStateLabel(state: string): string {
  if (!state) return 'Unknown';
  const spaced = state.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function BotStatusIndicator() {
  const status = useBotStatus();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const label = formatStateLabel(status.state);
  const dotClass = status.isConnected
    ? 'bg-emerald-500'
    : status.isPending
      ? 'bg-amber-500 animate-pulse'
      : 'bg-destructive';
  const now = Date.now();

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`Bot connection: ${label}${status.isFallback ? ' (realtime fallback)' : ''}`}
        className="inline-flex h-9 max-w-[10.5rem] items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-none sm:px-2.5"
      >
        <span className={cn('size-2 shrink-0 rounded-full', dotClass)} aria-hidden="true" />
        <span className="truncate">{label}</span>
        {status.isConnected && status.liveDurationMs != null ? (
          <span className="hidden shrink-0 text-muted-foreground tabular-nums lg:inline">
            · {formatDuration(status.liveDurationMs)}
          </span>
        ) : null}
        {status.lastMessageAt != null ? (
          <span className="hidden shrink-0 text-muted-foreground tabular-nums xl:inline">
            · last msg {formatRelativeTime(status.lastMessageAt, now)}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Bot connection status"
          className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Bot connection
              </p>
              <div className="mt-1 flex items-center gap-2">
                <span className={cn('size-2 rounded-full', dotClass)} aria-hidden="true" />
                <span className="text-sm font-semibold">{label}</span>
              </div>
            </div>
            {status.mode ? (
              <span className="rounded-full border bg-muted/50 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {status.mode}
              </span>
            ) : null}
          </div>

          <div className="mt-3 space-y-2 border-t pt-3 text-xs">
            <StatusRow
              label="Connection duration"
              value={status.isConnected ? formatDuration(status.liveDurationMs) : '-'}
              mono
            />
            <StatusRow
              label="Connected since"
              value={status.connectedAt ? formatDateTime(status.connectedAt) : '-'}
            />
            <StatusRow
              label="Last message"
              value={
                status.lastMessageAt != null
                  ? `${formatRelativeTime(status.lastMessageAt, now)} (${formatDateTime(status.lastMessageAt)})`
                  : 'No messages yet'
              }
            />
            {status.attempt != null && (!status.isConnected || status.attempt > 0) ? (
              <StatusRow label="Reconnect attempt" value={String(status.attempt)} mono />
            ) : null}
            {status.nextRetryAt != null && !status.isConnected ? (
              <StatusRow
                label="Next retry"
                value={formatRelativeTime(status.nextRetryAt, now)}
              />
            ) : null}
          </div>

          {status.lastError ? (
            <div className="mt-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
              <WifiOff className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{status.lastError}</span>
            </div>
          ) : null}

          {status.isFallback ? (
            <p className="mt-3 flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <Clock className="size-3" />
              Showing realtime socket status (status endpoint unavailable).
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StatusRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={cn('min-w-0 text-right font-medium', mono && 'tabular-nums')}>
        {value}
      </span>
    </div>
  );
}

export default BotStatusIndicator;
