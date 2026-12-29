import { Router } from 'express';
import {
  getBackupProgress,
  getBackupState,
  listSnapshots,
  runBackup,
  restoreBackup,
} from '@/services/backup.js';
import { logger } from '@/utils/logger.js';

const router = Router();

router.get('/', async (_req, res, next) => {
  try {
    const state = getBackupState();
    let snapshots: Awaited<ReturnType<typeof listSnapshots>> = [];
    let snapshotsError: string | null = null;
    try {
      snapshots = await listSnapshots();
    } catch (err) {
      snapshotsError = err instanceof Error ? err.message : String(err);
    }
    res.json({
      data: {
        ...state,
        progress: getBackupProgress(),
        snapshots,
        snapshotsError,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/progress', (_req, res) => {
  res.json({ data: getBackupProgress() });
});

router.post('/run', async (_req, res, next) => {
  try {
    const result = await runBackup('manual');
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

router.post('/restore', async (req, res, next) => {
  try {
    const { snapshotId } = (req.body ?? {}) as { snapshotId?: string };
    if (typeof snapshotId !== 'string' || !snapshotId) {
      res.status(400).json({ error: 'snapshotId is required' });
      return;
    }
    logger.warn({ snapshotId }, 'Manual restore requested via dashboard');
    const result = await restoreBackup(snapshotId);
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
