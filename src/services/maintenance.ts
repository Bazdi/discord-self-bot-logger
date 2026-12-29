import { config } from '@/config/loader.js';
import { optimizeDatabase } from '@/database/index.js';
import { getMetaNumber, setMeta } from '@/services/meta.js';
import { logger } from '@/utils/logger.js';

let timer: NodeJS.Timeout | undefined;
const WEEK_MS = 7 * 24 * 3600 * 1000;

export interface MaintenanceResult {
  beforeBytes: number;
  afterBytes: number;
  durationMs: number;
  vacuumed: boolean;
}

export function runMaintenance(options: { vacuum?: boolean; scheduled?: boolean } = {}): MaintenanceResult {
  const lastVacuum = getMetaNumber('lastVacuumAt');
  const vacuumDue = !lastVacuum || Date.now() - lastVacuum >= WEEK_MS;
  // Full VACUUM blocks the Node event loop for 30-60s on large databases.
  // Scheduled runs only vacuum when explicitly enabled via maintenance.autoVacuum;
  // manual runs from the dashboard keep the previous weekly-due behavior.
  const shouldVacuum =
    options.vacuum !== undefined
      ? options.vacuum
      : options.scheduled
        ? config.maintenance.autoVacuum && vacuumDue
        : vacuumDue;
  const result = optimizeDatabase({ vacuum: shouldVacuum });
  setMeta('lastOptimizeAt', String(Date.now()));
  if (shouldVacuum) setMeta('lastVacuumAt', String(Date.now()));
  logger.info({ ...result, scheduled: Boolean(options.scheduled) }, 'Database maintenance completed');
  return result;
}

export function startMaintenanceScheduler(): () => void {
  if (timer) clearInterval(timer);
  const intervalHours = config.maintenance.optimizeIntervalHours;
  const intervalMs = Math.max(1, intervalHours) * 3600 * 1000;
  logger.info({ intervalHours }, 'Starting automatic database maintenance scheduler');

  const check = async () => {
    const last = getMetaNumber('lastOptimizeAt');
    if (last && Date.now() - last < intervalMs) return;
    try {
      runMaintenance({ scheduled: true });
    } catch (err) {
      logger.error({ err }, 'Scheduled database maintenance failed');
    }
  };

  const initial = setTimeout(() => void check(), 30 * 1000);
  initial.unref?.();
  timer = setInterval(() => void check(), Math.min(intervalMs, 60 * 60 * 1000));
  timer.unref?.();
  return () => {
    clearTimeout(initial);
    if (timer) clearInterval(timer);
    timer = undefined;
  };
}
