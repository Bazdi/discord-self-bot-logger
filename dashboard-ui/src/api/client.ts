type QueryParamValue = string | number | boolean | null | undefined;

interface RequestConfig extends RequestInit {
  params?: Record<string, QueryParamValue>;
  /** Override the default request timeout (ms) for long-running requests. */
  timeoutMs?: number;
}

interface ApiResponse<T> {
  data: T;
}

export interface ApiError extends Error {
  response?: Response;
  status?: number;
  data?: unknown;
}

const ABSOLUTE_URL_PATTERN = /^https?:\/\//i;
const AUTH_STATUS_PATH = '/api/v1/auth/status';
let authRedirectInFlight = false;
let unauthorizedTask: Promise<void> | null = null;
let authEnabledCache: { value: boolean; at: number } | null = null;
let pendingAuthCheck: Promise<boolean> | null = null;

async function isCookieAuthEnabled(): Promise<boolean> {
  const now = Date.now();
  if (authEnabledCache && now - authEnabledCache.at < 5000) {
    return authEnabledCache.value;
  }
  if (pendingAuthCheck) return pendingAuthCheck;

  pendingAuthCheck = (async () => {
    try {
      const response = await fetch(AUTH_STATUS_PATH, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        authEnabledCache = { value: false, at: Date.now() };
        return false;
      }
      const json = (await response.json()) as unknown;
      const obj = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
      const payload =
        obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
          ? (obj.data as Record<string, unknown>)
          : obj;
      const enabled = Boolean(payload.authEnabled);
      authEnabledCache = { value: enabled, at: Date.now() };
      return enabled;
    } catch {
      authEnabledCache = { value: false, at: Date.now() };
      return false;
    } finally {
      pendingAuthCheck = null;
    }
  })();

  return pendingAuthCheck;
}

async function handleUnauthorized(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (window.location.pathname === '/login') return;
  if (authRedirectInFlight) return;

  const authEnabled = await isCookieAuthEnabled();
  if (authEnabled) {
    authRedirectInFlight = true;
    const redirect = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/login?redirect=${encodeURIComponent(redirect)}`);
    return;
  }

  // Legacy bearer-token fallback when cookie auth is not enabled.
  const entered = window.prompt('Dashboard auth token required:');
  if (entered) {
    try {
      localStorage.setItem('dsbl_auth_token', entered);
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  }
}

function handleUnauthorizedOnce(): Promise<void> {
  if (!unauthorizedTask) {
    unauthorizedTask = handleUnauthorized().finally(() => {
      setTimeout(() => {
        unauthorizedTask = null;
      }, 1500);
    });
  }
  return unauthorizedTask;
}

async function parseErrorBody(response: Response): Promise<unknown> {
  try {
    const text = await response.clone().text();
    if (!text) return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      const trimmed = text.trim();
      // Avoid surfacing raw HTML error pages (proxy/server fallbacks) as messages.
      if (trimmed.startsWith('<')) return undefined;
      return { error: trimmed.slice(0, 500) };
    }
  } catch {
    return undefined;
  }
}

function messageFromValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim();
    return trimmed.startsWith('<') ? null : trimmed;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const message = messageFromValue(item);
      if (message) return message;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return (
      messageFromValue(obj.message) ??
      messageFromValue(obj.error) ??
      messageFromValue(obj.details)
    );
  }
  return null;
}

/** Extract a human-readable message from an API error (fetch client or unknown error). */
export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.trim() || fallback;
  const e = err as Partial<ApiError> & { message?: string };
  const fromData = messageFromValue(e.data);
  if (fromData) return fromData;
  if (typeof e.message === 'string' && e.message.trim() && !/^HTTP \d+/.test(e.message)) {
    return e.message;
  }
  if (typeof e.status === 'number' && e.status === 403) return 'Access denied';
  if (typeof e.status === 'number' && e.status >= 500) return 'Server error. Please try again later.';
  return fallback;
}

class FetchClient {
  private baseURL: string;
  private defaultHeaders: Record<string, string>;
  private timeout: number;

  constructor(config: { baseURL: string; headers: Record<string, string>; timeout: number }) {
    this.baseURL = config.baseURL;
    this.defaultHeaders = config.headers;
    this.timeout = config.timeout;
  }

  private async request<T = unknown>(url: string, config: RequestConfig = {}): Promise<ApiResponse<T>> {
    const absoluteBaseURL = new URL(this.baseURL, window.location.origin);
    const baseURLString = absoluteBaseURL.toString();
    const normalizedBaseURL = baseURLString.endsWith('/') ? baseURLString : `${baseURLString}/`;
    const fullURL = ABSOLUTE_URL_PATTERN.test(url)
      ? new URL(url)
      : new URL(url.replace(/^\/+/, ''), normalizedBaseURL);
    if (config.params) {
      Object.entries(config.params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          fullURL.searchParams.set(key, String(value));
        }
      });
    }

    const headers: Record<string, string> = {
      ...this.defaultHeaders,
      ...((config.headers as Record<string, string> | undefined) ?? {}),
    };

    try {
      const authToken = localStorage.getItem('dsbl_auth_token');
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }
    } catch {
      // ignore storage errors
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), config.timeoutMs ?? this.timeout);
    const { params: _params, timeoutMs: _timeoutMs, ...fetchConfig } = config;

    try {
      const response = await fetch(fullURL.toString(), {
        ...fetchConfig,
        credentials: config.credentials ?? 'include',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await parseErrorBody(response);
        const error = new Error(`HTTP ${response.status}: ${response.statusText}`) as ApiError;
        error.response = response;
        error.status = response.status;
        error.data = errorData;

        if (response.status === 401) {
          const isAuthEndpoint = fullURL.pathname.startsWith('/api/v1/auth/');
          if (!isAuthEndpoint) {
            await handleUnauthorizedOnce();
          }
        } else if (response.status === 403) {
          console.error('Access denied.');
        } else if (response.status >= 500) {
          console.error('Server error. Please try again later.');
        }

        throw error;
      }

      if (response.status === 204) {
        return { data: undefined as T };
      }

      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        return { data: (await response.json()) as T };
      }
      return { data: response as unknown as T };
    } catch (err) {
      clearTimeout(timeoutId);
      throw err;
    }
  }

  get<T = unknown>(url: string, config?: RequestConfig): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...config, method: 'GET' });
  }

  post<T = unknown>(url: string, data?: unknown, config?: RequestConfig): Promise<ApiResponse<T>> {
    return this.request<T>(url, {
      ...config,
      method: 'POST',
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });
  }

  put<T = unknown>(url: string, data?: unknown, config?: RequestConfig): Promise<ApiResponse<T>> {
    return this.request<T>(url, {
      ...config,
      method: 'PUT',
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });
  }

  patch<T = unknown>(url: string, data?: unknown, config?: RequestConfig): Promise<ApiResponse<T>> {
    return this.request<T>(url, {
      ...config,
      method: 'PATCH',
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });
  }

  delete<T = unknown>(url: string, config?: RequestConfig): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...config, method: 'DELETE' });
  }
}

export const apiClient = new FetchClient({
  baseURL: '/api/v1',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

export default apiClient;
