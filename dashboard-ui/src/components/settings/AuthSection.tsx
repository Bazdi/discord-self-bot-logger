import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { useAuth, type AuthUser } from '../../auth/AuthContext';
import apiClient, { getApiErrorMessage } from '../../api/client';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unwrapPayload(raw: unknown): unknown {
  const obj = asRecord(raw);
  if (obj && 'data' in obj) return obj.data;
  return raw;
}

function normalizeAuthUsers(raw: unknown): AuthUser[] {
  let list: unknown = unwrapPayload(raw);
  if (list && typeof list === 'object' && !Array.isArray(list)) {
    const obj = list as Record<string, unknown>;
    if (Array.isArray(obj.users)) list = obj.users;
    else if (Array.isArray(obj.data)) list = obj.data;
    else list = [];
  }
  if (!Array.isArray(list)) return [];
  const users: AuthUser[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      if (item.trim()) users.push({ username: item.trim(), role: 'viewer', totpEnabled: false });
      continue;
    }
    const row = asRecord(item);
    if (!row) continue;
    const username = typeof row.username === 'string' ? row.username : '';
    if (!username) continue;
    users.push({
      username,
      role: typeof row.role === 'string' ? row.role : 'viewer',
      totpEnabled: Boolean(row.totpEnabled ?? row.totp_enabled ?? false),
    });
  }
  return users;
}

function AlertMessage({
  children,
  tone = 'error',
}: {
  children: ReactNode;
  tone?: 'error' | 'warning' | 'success';
}) {
  if (tone === 'success') {
    return (
      <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="size-3.5 shrink-0" />
        <span className="min-w-0 break-words">{children}</span>
      </div>
    );
  }
  const toneClass =
    tone === 'warning'
      ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      : 'border-destructive/30 bg-destructive/10 text-destructive';
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-xs', toneClass)}
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

export function AuthSection() {
  const { status, loading, error, refresh } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const user = status.user;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
        <div className="rounded-md bg-muted p-2">
          <ShieldAlert className="size-4 text-muted-foreground" />
        </div>
        <div className="min-w-0">
          <CardTitle className="text-base">Authentication &amp; 2FA</CardTitle>
          <CardDescription>Session login, two-factor auth, password and users</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-0">
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-9 w-full max-w-md" />
            <Skeleton className="h-9 w-32" />
          </div>
        ) : error ? (
          <div className="space-y-3">
            <AlertMessage tone="warning">
              Authentication service is unavailable: {error}
            </AlertMessage>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
              Retry
            </Button>
          </div>
        ) : !status.authEnabled ? (
          <p className="text-xs text-muted-foreground">
            Password authentication is disabled in the dashboard configuration. Enable it on the
            server to sign in with user accounts, manage 2FA, or administer users.
          </p>
        ) : !status.authenticated ? (
          <InlineLoginForm />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar className="size-9 shrink-0">
                  <AvatarFallback className="bg-primary/10 text-sm font-semibold text-primary">
                    {(user?.username ?? '?').charAt(0).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      @{user?.username ?? 'unknown'}
                    </span>
                    <Badge variant="secondary" className="text-[10px] capitalize">
                      {user?.role ?? 'viewer'}
                    </Badge>
                    {user?.totpEnabled ? (
                      <Badge variant="default" className="gap-1 text-[10px]">
                        <CheckCircle2 className="size-3" />
                        2FA on
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Signed in with an HttpOnly session cookie
                  </p>
                </div>
              </div>
              <LogoutButton />
            </div>

            <TwoFactorPanel totpEnabled={Boolean(user?.totpEnabled)} />

            <Separator />

            <PasswordPanel />

            <Separator />

            {user?.role === 'admin' ? (
              <UsersPanel currentUsername={user.username} />
            ) : (
              <p className="text-xs text-muted-foreground">
                Only administrators can manage dashboard users.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function InlineLoginForm() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password, totp.trim() || undefined);
      setPassword('');
      setTotp('');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Login failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Sign in with your dashboard account to manage account security and users.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="settings-login-username" className="text-xs font-medium text-muted-foreground">
            Username
          </label>
          <Input
            id="settings-login-username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            disabled={busy}
            placeholder="admin"
            className="h-9 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="settings-login-password" className="text-xs font-medium text-muted-foreground">
            Password
          </label>
          <Input
            id="settings-login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
            className="h-9 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="settings-login-totp" className="text-xs font-medium text-muted-foreground">
            2FA code (if enabled)
          </label>
          <Input
            id="settings-login-totp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={totp}
            onChange={(event) => setTotp(event.target.value.replace(/\D/g, '').slice(0, 6))}
            disabled={busy}
            placeholder="123456"
            className="h-9 font-mono text-sm tracking-[0.3em]"
          />
        </div>
      </div>
      {error ? <AlertMessage>{error}</AlertMessage> : null}
      <Button type="submit" size="sm" className="gap-1.5" disabled={busy}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <LogIn className="size-3.5" />}
        {busy ? 'Signing in...' : 'Sign in'}
      </Button>
    </form>
  );
}

function LogoutButton() {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogout = async () => {
    setBusy(true);
    setError(null);
    try {
      await logout();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Sign out failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        onClick={() => void handleLogout()}
        disabled={busy}
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <LogOut className="size-3.5" />}
        {busy ? 'Signing out...' : 'Sign out'}
      </Button>
      {error ? <span className="text-[11px] text-destructive">{error}</span> : null}
    </div>
  );
}

function TwoFactorPanel({ totpEnabled }: { totpEnabled: boolean }) {
  const { refresh } = useAuth();
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'setup' | 'enable' | 'disable' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setCode('');
    setError(null);
    setSetupData(null);
    // Only reset when the enabled state changes; keep success messages visible.
  }, [totpEnabled]);

  const handleSetup = async () => {
    setBusy('setup');
    setError(null);
    setMessage(null);
    try {
      const res = await apiClient.post<unknown>('/auth/2fa/setup');
      const payload = asRecord(unwrapPayload(res.data)) ?? {};
      const secret = typeof payload.secret === 'string' ? payload.secret : '';
      const otpauthUrl =
        typeof payload.otpauthUrl === 'string'
          ? payload.otpauthUrl
          : typeof payload.otpauth_url === 'string'
            ? payload.otpauth_url
            : '';
      if (!secret) {
        setError('Server did not return a 2FA secret.');
        return;
      }
      setSetupData({ secret, otpauthUrl });
      setCode('');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to start 2FA setup'));
    } finally {
      setBusy(null);
    }
  };

  const handleEnable = async () => {
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy('enable');
    setError(null);
    try {
      await apiClient.post('/auth/2fa/enable', { code: trimmed });
      await refresh();
      setSetupData(null);
      setCode('');
      setMessage('Two-factor authentication enabled.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to enable 2FA'));
    } finally {
      setBusy(null);
    }
  };

  const handleDisable = async () => {
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError('Enter a current 6-digit authenticator code to disable 2FA.');
      return;
    }
    setBusy('disable');
    setError(null);
    try {
      await apiClient.post('/auth/2fa/disable', { code: trimmed });
      await refresh();
      setCode('');
      setMessage('Two-factor authentication disabled.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to disable 2FA'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">Two-factor authentication (TOTP)</h3>
          <p className="text-xs text-muted-foreground">
            {totpEnabled
              ? '2FA is enabled for your account.'
              : 'Protect your account with a 6-digit authenticator code.'}
          </p>
        </div>
        <Badge variant={totpEnabled ? 'default' : 'secondary'} className="text-xs">
          {totpEnabled ? 'Enabled' : 'Disabled'}
        </Badge>
      </div>

      {!totpEnabled ? (
        setupData ? (
          <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                1. Add this secret to your authenticator app
              </p>
              <code className="block break-all rounded-md border bg-background px-2 py-1.5 font-mono text-xs">
                {setupData.secret}
              </code>
              {setupData.otpauthUrl ? (
                <a
                  href={setupData.otpauthUrl}
                  className="block break-all text-[11px] text-primary hover:underline"
                >
                  {setupData.otpauthUrl}
                </a>
              ) : null}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="twofa-enable-code" className="text-xs font-medium text-muted-foreground">
                  2. Enter the 6-digit code
                </label>
                <Input
                  id="twofa-enable-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={busy !== null}
                  placeholder="123456"
                  className="h-9 w-40 font-mono text-sm tracking-[0.3em]"
                />
              </div>
              <Button
                type="button"
                size="sm"
                className="h-9 gap-1.5"
                onClick={() => void handleEnable()}
                disabled={busy !== null}
              >
                {busy === 'enable' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-3.5" />
                )}
                Enable 2FA
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-9"
                onClick={() => {
                  setSetupData(null);
                  setCode('');
                  setError(null);
                }}
                disabled={busy !== null}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void handleSetup()}
            disabled={busy !== null}
          >
            {busy === 'setup' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ShieldAlert className="size-3.5" />
            )}
            {busy === 'setup' ? 'Preparing...' : 'Set up 2FA'}
          </Button>
        )
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="twofa-disable-code" className="text-xs font-medium text-muted-foreground">
              Enter a current 2FA code to disable
            </label>
            <Input
              id="twofa-disable-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              disabled={busy !== null}
              placeholder="123456"
              className="h-9 w-40 font-mono text-sm tracking-[0.3em]"
            />
          </div>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            className="h-9 gap-1.5"
            onClick={() => void handleDisable()}
            disabled={busy !== null}
          >
            {busy === 'disable' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            Disable 2FA
          </Button>
        </div>
      )}

      {error ? <AlertMessage>{error}</AlertMessage> : null}
      {message ? <AlertMessage tone="success">{message}</AlertMessage> : null}
    </div>
  );
}

function PasswordPanel() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiClient.post('/auth/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Password updated successfully.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to update password'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">Change password</h3>
        <p className="text-xs text-muted-foreground">
          Update the password for your signed-in account.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pw-current" className="text-xs font-medium text-muted-foreground">
            Current password
          </label>
          <Input
            id="pw-current"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            disabled={busy}
            className="h-9 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pw-new" className="text-xs font-medium text-muted-foreground">
            New password
          </label>
          <Input
            id="pw-new"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            disabled={busy}
            placeholder="At least 8 characters"
            className="h-9 text-sm"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pw-confirm" className="text-xs font-medium text-muted-foreground">
            Confirm new password
          </label>
          <Input
            id="pw-confirm"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            disabled={busy}
            className="h-9 text-sm"
          />
        </div>
      </div>
      {error ? <AlertMessage>{error}</AlertMessage> : null}
      {message ? <AlertMessage tone="success">{message}</AlertMessage> : null}
      <Button type="submit" variant="outline" size="sm" className="gap-1.5" disabled={busy}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
        {busy ? 'Updating...' : 'Update password'}
      </Button>
    </form>
  );
}

function UsersPanel({ currentUsername }: { currentUsername: string }) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'viewer' | 'admin'>('viewer');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createMessage, setCreateMessage] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteMessage, setDeleteMessage] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiClient.get<unknown>('/auth/users');
      setUsers(normalizeAuthUsers(res.data));
    } catch (err) {
      setLoadError(getApiErrorMessage(err, 'Failed to load users'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const username = newUsername.trim();
    if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(username)) {
      setCreateError('Username must be 2-64 characters (letters, numbers, _ . -).');
      return;
    }
    if (newPassword.length < 8) {
      setCreateError('Password must be at least 8 characters.');
      return;
    }
    setCreating(true);
    setCreateError(null);
    setCreateMessage(null);
    try {
      await apiClient.post('/auth/users', { username, password: newPassword, role: newRole });
      setNewUsername('');
      setNewPassword('');
      setNewRole('viewer');
      setCreateMessage(`User @${username} created.`);
      await loadUsers();
    } catch (err) {
      setCreateError(getApiErrorMessage(err, 'Failed to create user'));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (username: string) => {
    if (confirmDelete !== username) {
      setConfirmDelete(username);
      setDeleteError(null);
      setDeleteMessage(null);
      return;
    }
    setDeleting(username);
    setDeleteError(null);
    setDeleteMessage(null);
    try {
      await apiClient.delete(`/auth/users/${encodeURIComponent(username)}`);
      setConfirmDelete(null);
      setDeleteMessage(`User @${username} deleted.`);
      await loadUsers();
    } catch (err) {
      setDeleteError(getApiErrorMessage(err, 'Failed to delete user'));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-medium">
            <Users className="size-4 text-muted-foreground" />
            Dashboard users
          </h3>
          <p className="text-xs text-muted-foreground">
            Create, inspect, and remove accounts that can sign in to the dashboard.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => void loadUsers()}
          disabled={loading}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      {loading && users.length === 0 ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      ) : loadError && users.length === 0 ? (
        <AlertMessage tone="warning">{loadError}</AlertMessage>
      ) : users.length === 0 ? (
        <p className="text-xs text-muted-foreground">No dashboard users found.</p>
      ) : (
        <div className="divide-y rounded-lg border">
          {users.map((user) => {
            const isSelf = user.username === currentUsername;
            const isConfirming = confirmDelete === user.username;
            const isDeleting = deleting === user.username;
            return (
              <div
                key={user.username}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar className="size-7 shrink-0">
                    <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
                      {user.username.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="max-w-[14rem] truncate text-sm font-medium">
                        @{user.username}
                      </span>
                      {isSelf ? (
                        <Badge variant="outline" className="text-[10px]">
                          you
                        </Badge>
                      ) : null}
                      <Badge variant="secondary" className="text-[10px] capitalize">
                        {user.role}
                      </Badge>
                      {user.totpEnabled ? (
                        <Badge variant="outline" className="text-[10px]">
                          2FA
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant={isConfirming ? 'destructive' : 'ghost'}
                  size="sm"
                  className="h-8 gap-1.5 px-2 text-xs"
                  onClick={() => void handleDelete(user.username)}
                  disabled={isSelf || isDeleting || deleting !== null}
                  title={isSelf ? 'You cannot delete your own account here' : undefined}
                >
                  {isDeleting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="size-3.5" />
                  )}
                  {isConfirming ? 'Confirm delete' : 'Delete'}
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {loadError && users.length > 0 ? <AlertMessage tone="warning">{loadError}</AlertMessage> : null}
      {deleteError ? <AlertMessage>{deleteError}</AlertMessage> : null}
      {deleteMessage ? <AlertMessage tone="success">{deleteMessage}</AlertMessage> : null}

      <form onSubmit={handleCreate} className="space-y-3 rounded-lg border bg-muted/20 p-3">
        <div>
          <h4 className="text-sm font-medium">Add user</h4>
          <p className="text-xs text-muted-foreground">
            New accounts can sign in with the username and password you set here.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-user-username" className="text-xs font-medium text-muted-foreground">
              Username
            </label>
            <Input
              id="new-user-username"
              autoComplete="off"
              value={newUsername}
              onChange={(event) => setNewUsername(event.target.value)}
              disabled={creating}
              placeholder="username"
              className="h-9 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-user-password" className="text-xs font-medium text-muted-foreground">
              Password
            </label>
            <Input
              id="new-user-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              disabled={creating}
              placeholder="At least 8 characters"
              className="h-9 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-user-role" className="text-xs font-medium text-muted-foreground">
              Role
            </label>
            <select
              id="new-user-role"
              value={newRole}
              onChange={(event) => setNewRole(event.target.value === 'admin' ? 'admin' : 'viewer')}
              disabled={creating}
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </div>
        {createError ? <AlertMessage>{createError}</AlertMessage> : null}
        {createMessage ? <AlertMessage tone="success">{createMessage}</AlertMessage> : null}
        <Button type="submit" size="sm" className="gap-1.5" disabled={creating}>
          {creating ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
          {creating ? 'Creating...' : 'Add user'}
        </Button>
      </form>
    </div>
  );
}

export default AuthSection;
