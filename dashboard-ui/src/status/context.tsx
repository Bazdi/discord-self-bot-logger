import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import apiClient from '../api/client';
import { useSocketContext, type ConnectionStatus } from '../socket/context';
import { parseTimestampMs, type TimestampValue } from '../utils/datetime';

export interface BotStatus {
  state: string;
  mode: string | null;
  connectedAt: number | null;
  lastMessageAt: number | null;
  connectionDurationMs: number | null;
  attempt: number | null;
  nextRetryAt: number | null;
  lastError: string | null;
}

type BotStatusPatch = Partial<BotStatus>;

interface StatusContextValue {
  remote: BotStatusPatch | null;
  receivedAt: number;
  error: boolean;
  socketStatus: ConnectionStatus;
  socketConnectedAt: number | null;
  lastSocketMessageAt: number | null;
}

const StatusContext = createContext<StatusContextValue | undefined>(undefined);

function pickNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeBotStatus(raw: unknown): BotStatusPatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : obj;

  const patch: BotStatusPatch = {};
  let found = false;

  if ('state' in inner && typeof inner.state === 'string') {
    patch.state = inner.state;
    found = true;
  }
  if ('mode' in inner) {
    patch.mode = typeof inner.mode === 'string' ? inner.mode : null;
    found = true;
  }
  if ('connectedAt' in inner) {
    patch.connectedAt = parseTimestampMs(inner.connectedAt as TimestampValue);
    found = true;
  }
  if ('lastMessageAt' in inner) {
    patch.lastMessageAt = parseTimestampMs(inner.lastMessageAt as TimestampValue);
    found = true;
  }
  if ('connectionDurationMs' in inner) {
    patch.connectionDurationMs = pickNumberOrNull(inner.connectionDurationMs);
    found = true;
  }
  if ('attempt' in inner) {
    patch.attempt = pickNumberOrNull(inner.attempt);
    found = true;
  }
  if ('nextRetryAt' in inner) {
    patch.nextRetryAt = parseTimestampMs(inner.nextRetryAt as TimestampValue);
    found = true;
  }
  if ('lastError' in inner) {
    patch.lastError = typeof inner.lastError === 'string' && inner.lastError ? inner.lastError : null;
    found = true;
  }

  return found ? patch : null;
}

export function StatusProvider({ children }: { children: ReactNode }) {
  const { socket, status: socketStatus } = useSocketContext();
  const [remote, setRemote] = useState<BotStatusPatch | null>(null);
  const [receivedAt, setReceivedAt] = useState<number>(() => Date.now());
  const [error, setError] = useState(false);
  const [socketConnectedAt, setSocketConnectedAt] = useState<number | null>(null);
  const [lastSocketMessageAt, setLastSocketMessageAt] = useState<number | null>(null);

  const fetchStatus = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const res = await apiClient.get<unknown>('/status');
      const patch = normalizeBotStatus(res.data);
      if (isCancelled?.()) return;
      if (patch) {
        setRemote((prev) => ({ ...(prev ?? {}), ...patch }));
        setReceivedAt(Date.now());
        setError(false);
      }
    } catch {
      if (!isCancelled?.()) setError(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchStatus(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [fetchStatus]);

  // Refresh the HTTP snapshot whenever the realtime socket reconnects.
  const previousSocketStatusRef = useRef<ConnectionStatus>(socketStatus);
  useEffect(() => {
    const previous = previousSocketStatusRef.current;
    previousSocketStatusRef.current = socketStatus;
    if (socketStatus === 'connected' && previous !== 'connected') {
      void fetchStatus();
    }
  }, [socketStatus, fetchStatus]);

  useEffect(() => {
    const onStatusUpdate = (payload: unknown) => {
      const patch = normalizeBotStatus(payload);
      if (!patch) return;
      setRemote((prev) => ({ ...(prev ?? {}), ...patch }));
      setReceivedAt(Date.now());
      setError(false);
    };

    const onConnect = () => setSocketConnectedAt(Date.now());
    const onDisconnect = () => setSocketConnectedAt(null);
    const onMessage = (message: { createdAt?: unknown } | undefined) => {
      const ts = parseTimestampMs(message?.createdAt as TimestampValue) ?? Date.now();
      setLastSocketMessageAt((prev) => (prev != null && prev > ts ? prev : ts));
    };

    socket.on('status:update', onStatusUpdate);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('message:new', onMessage);

    if (socket.connected) setSocketConnectedAt(Date.now());

    return () => {
      socket.off('status:update', onStatusUpdate);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('message:new', onMessage);
    };
  }, [socket]);

  const value = useMemo<StatusContextValue>(
    () => ({
      remote,
      receivedAt,
      error,
      socketStatus,
      socketConnectedAt,
      lastSocketMessageAt,
    }),
    [remote, receivedAt, error, socketStatus, socketConnectedAt, lastSocketMessageAt]
  );

  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>;
}

const CONNECTED_STATES = new Set(['connected', 'ready', 'online', 'resumed']);
const PENDING_STATES = new Set(['starting', 'connecting', 'reconnecting', 'idle', 'resuming']);

export function isConnectedBotState(state: string | null | undefined): boolean {
  return CONNECTED_STATES.has((state ?? '').toLowerCase());
}

export function isPendingBotState(state: string | null | undefined): boolean {
  return PENDING_STATES.has((state ?? '').toLowerCase());
}

export interface EffectiveBotStatus {
  state: string;
  mode: string | null;
  connectedAt: number | null;
  lastMessageAt: number | null;
  liveDurationMs: number | null;
  attempt: number | null;
  nextRetryAt: number | null;
  lastError: string | null;
  isConnected: boolean;
  isPending: boolean;
  isFallback: boolean;
  error: boolean;
  socketStatus: ConnectionStatus;
}

function computeStatus(ctx: StatusContextValue, now: number): EffectiveBotStatus {
  const remote = ctx.remote;
  const fallbackState = ctx.socketStatus;
  const state = remote?.state ?? fallbackState;
  const isConnected = isConnectedBotState(state) || (!remote && ctx.socketStatus === 'connected');
  const isPending = isPendingBotState(state) || (!remote && ctx.socketStatus === 'connecting');

  const remoteConnectedAt = remote?.connectedAt ?? null;
  const fallbackConnectedAt = ctx.socketStatus === 'connected' ? ctx.socketConnectedAt : null;
  const connectedAt = remoteConnectedAt ?? (isConnected ? fallbackConnectedAt : null);

  let liveDurationMs: number | null = null;
  if (isConnected) {
    if (connectedAt != null) {
      liveDurationMs = Math.max(0, now - connectedAt);
    } else if (remote?.connectionDurationMs != null) {
      liveDurationMs = Math.max(0, remote.connectionDurationMs + Math.max(0, now - ctx.receivedAt));
    } else if (fallbackConnectedAt != null) {
      liveDurationMs = Math.max(0, now - fallbackConnectedAt);
    }
  }

  const remoteLastMessage = remote?.lastMessageAt ?? null;
  const lastMessageAt =
    remoteLastMessage != null && ctx.lastSocketMessageAt != null
      ? Math.max(remoteLastMessage, ctx.lastSocketMessageAt)
      : remoteLastMessage ?? ctx.lastSocketMessageAt;

  return {
    state,
    mode: remote?.mode ?? null,
    connectedAt,
    lastMessageAt,
    liveDurationMs,
    attempt: remote?.attempt ?? null,
    nextRetryAt: remote?.nextRetryAt ?? null,
    lastError: remote?.lastError ?? null,
    isConnected,
    isPending,
    isFallback: !remote,
    error: ctx.error,
    socketStatus: ctx.socketStatus,
  };
}

/** Effective bot status with a 1-second clock tick for live durations/countdowns. */
export function useBotStatus(): EffectiveBotStatus {
  const ctx = useContext(StatusContext);
  if (!ctx) throw new Error('useBotStatus must be used within StatusProvider');
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return useMemo(() => computeStatus(ctx, now), [ctx, now]);
}
