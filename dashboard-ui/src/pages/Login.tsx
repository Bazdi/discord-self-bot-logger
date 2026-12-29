import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, LogIn, Server, ShieldAlert } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { getApiErrorMessage } from '../api/client';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ThemeToggle } from '@/components/ThemeToggle';

function getSafeRedirect(value: string | null): string {
  if (!value) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  if (value.startsWith('/login')) return '/';
  return value;
}

export default function Login() {
  const { status, loading, login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = getSafeRedirect(searchParams.get('redirect'));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Checking session...
        </div>
      </div>
    );
  }

  if (status.authEnabled && status.authenticated) {
    return <Navigate to={redirect} replace />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await login(username.trim(), password, totp.trim() || undefined);
      navigate(redirect, { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Login failed. Check your credentials and try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-sm">
        <CardHeader className="items-center gap-2 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Server className="size-5" />
          </div>
          <CardTitle className="text-xl">Discord Logger</CardTitle>
          <CardDescription>
            {status.authEnabled
              ? 'Sign in to access the dashboard.'
              : 'Dashboard authentication'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!status.authEnabled ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>
                  Password authentication is not enabled on this server. You can continue to the
                  dashboard without signing in.
                </span>
              </div>
              <Button type="button" className="w-full gap-2" onClick={() => navigate(redirect, { replace: true })}>
                Continue to dashboard
              </Button>
            </div>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-username" className="text-xs font-medium text-muted-foreground">
                  Username
                </label>
                <Input
                  id="login-username"
                  name="username"
                  autoComplete="username"
                  autoFocus
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={submitting}
                  placeholder="admin"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-password" className="text-xs font-medium text-muted-foreground">
                  Password
                </label>
                <Input
                  id="login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={submitting}
                  placeholder="Password"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-totp" className="text-xs font-medium text-muted-foreground">
                  2FA code <span className="font-normal">(if enabled)</span>
                </label>
                <Input
                  id="login-totp"
                  name="totp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={totp}
                  onChange={(event) => setTotp(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={submitting}
                  placeholder="123456"
                  className="font-mono tracking-[0.3em]"
                />
              </div>

              {error ? (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              ) : null}

              <Button type="submit" className="w-full gap-2" disabled={submitting}>
                {submitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <LogIn className="size-4" />
                )}
                {submitting ? 'Signing in...' : 'Sign in'}
              </Button>

              <p className="text-center text-[11px] text-muted-foreground">
                Sessions are stored in an HttpOnly cookie.
              </p>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
