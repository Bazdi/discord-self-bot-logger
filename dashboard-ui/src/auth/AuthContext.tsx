import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import apiClient, { getApiErrorMessage } from '../api/client';
import { socket } from '../socket/client';

export interface AuthUser {
  username: string;
  role: string;
  totpEnabled: boolean;
}

export interface AuthStatus {
  authEnabled: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

interface AuthContextValue {
  status: AuthStatus;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<AuthStatus>;
  login: (username: string, password: string, totp?: string) => Promise<void>;
  logout: () => Promise<void>;
}

const DEFAULT_STATUS: AuthStatus = {
  authEnabled: false,
  authenticated: false,
  user: null,
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function normalizeAuthStatus(raw: unknown): AuthStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const payload =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : obj;

  const hasRelevantKey =
    'authEnabled' in payload ||
    'authenticated' in payload ||
    'user' in payload ||
    'authRequired' in payload;
  if (!hasRelevantKey) return null;

  const authEnabled = Boolean(payload.authEnabled ?? payload.authRequired ?? false);
  const authenticated = Boolean(payload.authenticated ?? false);
  const rawUser = payload.user;
  let user: AuthUser | null = null;
  if (rawUser && typeof rawUser === 'object') {
    const u = rawUser as Record<string, unknown>;
    user = {
      username: String(u.username ?? ''),
      role: String(u.role ?? 'viewer'),
      totpEnabled: Boolean(u.totpEnabled ?? u.totp_enabled ?? false),
    };
  }

  return { authEnabled, authenticated, user };
}

function reconnectSocket(): void {
  try {
    socket.disconnect();
    socket.connect();
  } catch {
    // socket may not be initialized in some environments
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(DEFAULT_STATUS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<AuthStatus> => {
    try {
      const res = await apiClient.get<unknown>('/auth/status');
      const normalized = normalizeAuthStatus(res.data);
      if (normalized) {
        setStatus(normalized);
        setError(null);
        setLoading(false);
        return normalized;
      }
      const fallback: AuthStatus = { authEnabled: false, authenticated: false, user: null };
      setStatus(fallback);
      setError('Unexpected authentication status response');
      setLoading(false);
      return fallback;
    } catch (err) {
      const statusCode = (err as { status?: number } | null)?.status;
      const fallback: AuthStatus =
        statusCode === 401
          ? { authEnabled: true, authenticated: false, user: null }
          : { authEnabled: false, authenticated: false, user: null };
      setStatus(fallback);
      setError(getApiErrorMessage(err, 'Authentication status unavailable'));
      setLoading(false);
      return fallback;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(
    async (username: string, password: string, totp?: string): Promise<void> => {
      const payload: Record<string, unknown> = { username, password };
      const code = totp?.trim();
      if (code) payload.totp = code;
      await apiClient.post('/auth/login', payload);
      await refresh();
      reconnectSocket();
    },
    [refresh]
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiClient.post('/auth/logout');
    } finally {
      try {
        localStorage.removeItem('dsbl_auth_token');
      } catch {
        // ignore storage errors
      }
      await refresh();
      reconnectSocket();
    }
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, loading, error, refresh, login, logout }),
    [status, loading, error, refresh, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
