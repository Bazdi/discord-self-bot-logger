import { emitStatusUpdate } from '@/dashboard/socket/broadcaster.js';

export type BotState =
  | 'disabled'
  | 'starting'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export interface BotStatus {
  state: BotState;
  mode: string;
  connectedAt: number | null;
  connectionDurationMs: number | null;
  lastMessageAt: number | null;
  lastError: string | null;
  attempt: number;
  nextRetryAt: number | null;
  startedAt: number;
  reconnectCount: number;
  updatedAt: number;
}

const state: BotStatus = {
  state: 'starting',
  mode: 'selfbot',
  connectedAt: null,
  connectionDurationMs: null,
  lastMessageAt: null,
  lastError: null,
  attempt: 0,
  nextRetryAt: null,
  startedAt: Date.now(),
  reconnectCount: 0,
  updatedAt: Date.now(),
};

export function getStatus(): BotStatus {
  return {
    ...state,
    connectionDurationMs: state.connectedAt ? Math.max(0, Date.now() - state.connectedAt) : null,
  };
}

export function updateStatus(patch: Partial<BotStatus>, broadcast = true): BotStatus {
  const previousState = state.state;
  Object.assign(state, patch, { updatedAt: Date.now() });
  if (previousState === 'connected' && patch.state && patch.state !== 'connected') {
    state.connectedAt = patch.connectedAt === undefined ? null : patch.connectedAt;
  }
  if (
    (previousState === 'disconnected' ||
      previousState === 'reconnecting' ||
      previousState === 'error' ||
      previousState === 'connecting') &&
    patch.state === 'connected'
  ) {
    state.reconnectCount = state.reconnectCount + 1;
  }
  const snapshot = getStatus();
  if (broadcast) emitStatusUpdate(snapshot);
  return snapshot;
}

let lastMessageBroadcastAt = 0;
let pendingStatusBroadcast: NodeJS.Timeout | undefined;

export function recordMessageReceived(timestampMs?: number): void {
  state.lastMessageAt = timestampMs ?? Date.now();
  state.updatedAt = Date.now();
  const now = Date.now();
  if (now - lastMessageBroadcastAt >= 2000) {
    lastMessageBroadcastAt = now;
    emitStatusUpdate(getStatus());
  } else if (!pendingStatusBroadcast) {
    pendingStatusBroadcast = setTimeout(() => {
      pendingStatusBroadcast = undefined;
      lastMessageBroadcastAt = Date.now();
      emitStatusUpdate(getStatus());
    }, 2000);
    pendingStatusBroadcast.unref?.();
  }
}
