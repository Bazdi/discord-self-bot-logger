import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Download,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import apiClient, { getApiErrorMessage } from '../api/client';
import { AuthSection } from '../components/settings/AuthSection';
import { BackupsSection } from '../components/settings/BackupsSection';
import { MaintenanceSection } from '../components/settings/MaintenanceSection';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';

interface ConfigData {
  logging?: {
    guilds?: string[];
    logDirectMessages?: boolean;
    events?: Record<string, boolean>;
    retentionDays?: number;
  };
  dashboard?: {
    host?: string;
    port?: number;
  };
  database?: {
    path?: string;
    wal?: boolean;
  };
}

export default function Settings() {
  const [config, setConfig] = useState<ConfigData | null>(null);
  const [loading, setLoading] = useState(true);
  const [purgeConfirm, setPurgeConfirm] = useState(false);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeMessage, setPurgeMessage] = useState<string | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<'jsonl' | 'csv' | 'html'>('jsonl');
  const [exportJobId, setExportJobId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Editable settings state
  const [dmEnabled, setDmEnabled] = useState(false);
  const [dmSaving, setDmSaving] = useState(false);
  const [dmSaved, setDmSaved] = useState(false);
  const [dmError, setDmError] = useState<string | null>(null);

  const [retentionDays, setRetentionDays] = useState(365);
  const [retentionSaving, setRetentionSaving] = useState(false);
  const [retentionSaved, setRetentionSaved] = useState(false);
  const [retentionError, setRetentionError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchConfig() {
      try {
        const res = await apiClient.get<ConfigData>('/config');
        const data = res.data;
        setConfig(data);
        setDmEnabled(data?.logging?.logDirectMessages ?? false);
        setRetentionDays(
          data?.logging?.retentionDays !== undefined ? data.logging.retentionDays : 365
        );
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    void fetchConfig();
  }, []);

  const handleRetentionSave = async () => {
    if (!Number.isInteger(retentionDays) || retentionDays < 0) {
      setRetentionError('Retention days must be a whole number of 0 or more.');
      setRetentionSaved(false);
      return;
    }
    setRetentionSaving(true);
    setRetentionSaved(false);
    setRetentionError(null);
    try {
      await apiClient.post('/config/logging/retention', { days: retentionDays });
      setRetentionSaved(true);
      setTimeout(() => setRetentionSaved(false), 2000);
    } catch (err) {
      setRetentionError(getApiErrorMessage(err, 'Failed to save retention setting'));
    } finally {
      setRetentionSaving(false);
    }
  };

  const handleExport = async () => {
    setExportError(null);
    try {
      const res = await apiClient.post<unknown>(`/export/messages?format=${exportFormat}`);
      const raw = res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : {};
      const nested =
        raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
          ? (raw.data as Record<string, unknown>)
          : {};
      const jobId =
        typeof raw.jobId === 'string'
          ? raw.jobId
          : typeof nested.jobId === 'string'
            ? nested.jobId
            : typeof raw.id === 'string'
              ? raw.id
              : null;
      setExportJobId(jobId ?? 'started');
    } catch (err) {
      setExportError(getApiErrorMessage(err, 'Failed to start export'));
    }
  };

  const handlePurge = async () => {
    if (!purgeConfirm) {
      setPurgeConfirm(true);
      setPurgeError(null);
      setPurgeMessage(null);
      return;
    }
    setPurgeBusy(true);
    setPurgeError(null);
    setPurgeMessage(null);
    try {
      await apiClient.delete('/purge');
      setPurgeConfirm(false);
      setPurgeMessage('Purge completed.');
    } catch (err) {
      setPurgeError(getApiErrorMessage(err, 'Purge failed'));
    } finally {
      setPurgeBusy(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        {/* Page header */}
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your logger configuration, backups, security, maintenance, and retention policies.
          </p>
        </div>

        {/* Configuration */}
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
            <div className="rounded-md bg-muted p-2">
              <Database className="size-4 text-muted-foreground" />
            </div>
            <div>
              <CardTitle className="text-base">Configuration</CardTitle>
              <CardDescription>Current runtime settings</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            {loading ? (
              <div className="space-y-1">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex items-center justify-between py-2.5">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-4 w-24" />
                  </div>
                ))}
              </div>
            ) : (
              <div>
                <ConfigRow label="Dashboard Host" value={config?.dashboard?.host ?? '127.0.0.1'} />
                <Separator />
                <ConfigRow label="Dashboard Port" value={String(config?.dashboard?.port ?? 3333)} />
                <Separator />
                <ConfigRow
                  label="Database Path"
                  value={config?.database?.path ?? './storage/logs.db'}
                  mono
                />
                <Separator />
                <ConfigRow
                  label="WAL Mode"
                  value={config?.database?.wal ? 'Enabled' : 'Disabled'}
                  badge={{ variant: config?.database?.wal ? 'default' : 'secondary' }}
                />
                <Separator />
                <ConfigRow
                  label="Logged Guilds"
                  value={String(config?.logging?.guilds?.length ?? 0)}
                />
                <Separator />
                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <label htmlFor="dm-logging" className="cursor-pointer text-sm text-muted-foreground">
                    DM Logging
                  </label>
                  <div className="flex items-center gap-3">
                    <Switch
                      id="dm-logging"
                      checked={dmEnabled}
                      disabled={dmSaving}
                      onChange={async (e) => {
                        const checked = e.target.checked;
                        setDmEnabled(checked);
                        setDmSaved(false);
                        setDmError(null);
                        setDmSaving(true);
                        try {
                          await apiClient.post('/config/logging/dm', { enabled: checked });
                          setDmSaved(true);
                          setTimeout(() => setDmSaved(false), 2000);
                        } catch (err) {
                          setDmError(getApiErrorMessage(err, 'Failed to save DM logging setting'));
                          setDmEnabled(!checked);
                        } finally {
                          setDmSaving(false);
                        }
                      }}
                    />
                    {dmSaving ? (
                      <span className="text-xs text-muted-foreground">Saving...</span>
                    ) : null}
                    {dmSaved ? (
                      <span className="text-xs text-emerald-600 dark:text-emerald-400">Saved!</span>
                    ) : null}
                  </div>
                </div>
                {dmError ? <div className="pb-1 text-xs text-destructive">{dmError}</div> : null}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Retention */}
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
            <div className="rounded-md bg-muted p-2">
              <Clock className="size-4 text-muted-foreground" />
            </div>
            <div>
              <CardTitle className="text-base">Retention</CardTitle>
              <CardDescription>Message storage and cleanup policy</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 pt-0">
            {loading ? (
              <Skeleton className="h-4 w-32" />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="text-sm text-muted-foreground">Retention Days</span>
                  <div className="flex items-center gap-3">
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      value={retentionDays}
                      onChange={(e) => {
                        const next = e.target.value === '' ? 0 : Number(e.target.value);
                        setRetentionDays(next);
                        setRetentionSaved(false);
                      }}
                      className="h-8 w-24 text-sm"
                    />
                    <Button
                      onClick={handleRetentionSave}
                      disabled={retentionSaving}
                      size="sm"
                      className="gap-1.5"
                    >
                      <Save className="size-3.5" />
                      {retentionSaving ? 'Saving...' : retentionSaved ? 'Saved!' : 'Save'}
                    </Button>
                  </div>
                </div>
                {retentionSaved ? (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="size-3 shrink-0" />
                    Retention days saved successfully.
                  </div>
                ) : null}
                {retentionError ? (
                  <div className="text-xs text-destructive">{retentionError}</div>
                ) : null}
                <p className="pt-1 text-xs text-muted-foreground">
                  Messages older than the retention period are automatically purged during the daily
                  cleanup cycle. Set to 0 to keep messages indefinitely and disable automatic
                  purging.
                </p>
              </>
            )}
          </CardContent>
        </Card>

        {/* Backups */}
        <BackupsSection />

        {/* Authentication & 2FA */}
        <AuthSection />

        {/* Maintenance */}
        <MaintenanceSection />

        {/* Export */}
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
            <div className="rounded-md bg-muted p-2">
              <Download className="size-4 text-muted-foreground" />
            </div>
            <div>
              <CardTitle className="text-base">Export</CardTitle>
              <CardDescription>Download your logged message data</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as 'jsonl' | 'csv' | 'html')}
                className="flex h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="jsonl">JSONL</option>
                <option value="csv">CSV</option>
                <option value="html">HTML</option>
              </select>
              <Button onClick={handleExport} size="sm" className="gap-2">
                <Download className="size-4" />
                Start Export
              </Button>
            </div>
            {exportError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {exportError}
              </div>
            ) : null}
            {exportJobId ? (
              <div className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-3 py-2">
                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                  Export job started:{' '}
                  <code className="rounded bg-emerald-500/10 px-1 py-0.5 font-mono">{exportJobId}</code>
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Danger Zone */}
        <Card className="border-destructive/30">
          <CardHeader className="flex flex-row items-center gap-3 space-y-0 pb-4">
            <div className="rounded-md bg-destructive/10 p-2">
              <AlertTriangle className="size-4 text-destructive" />
            </div>
            <div>
              <CardTitle className="text-base text-destructive">Danger Zone</CardTitle>
              <CardDescription>Irreversible actions — proceed with caution</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Purge Old Data</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Permanently delete messages older than the retention threshold.
                </p>
              </div>
              <Button
                onClick={handlePurge}
                variant={purgeConfirm ? 'destructive' : 'outline'}
                size="sm"
                className="shrink-0 gap-2"
                disabled={purgeBusy}
              >
                <Trash2 className="size-4" />
                {purgeBusy ? 'Purging...' : purgeConfirm ? 'Confirm Purge' : 'Purge'}
              </Button>
            </div>
            {purgeConfirm ? (
              <div className="flex items-center gap-1.5 text-xs text-destructive">
                <RotateCcw className="size-3 shrink-0" />
                Click again to confirm. This action cannot be undone.
              </div>
            ) : null}
            {purgeError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {purgeError}
              </div>
            ) : null}
            {purgeMessage ? (
              <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5 shrink-0" />
                {purgeMessage}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function ConfigRow({
  label,
  value,
  mono,
  badge,
}: {
  label: string;
  value: string;
  mono?: boolean;
  badge?: { variant: 'default' | 'secondary' | 'destructive' | 'outline' };
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      {badge ? (
        <Badge variant={badge.variant} className="text-xs">
          {value}
        </Badge>
      ) : (
        <span className={`min-w-0 truncate text-right text-sm font-medium ${mono ? 'font-mono text-xs' : ''}`}>
          {value}
        </span>
      )}
    </div>
  );
}
