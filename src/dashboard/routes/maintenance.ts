import { Router } from 'express';
import { runMaintenance } from '@/services/maintenance.js';
import { retryMissingAttachments } from '@/services/attachmentDownloader.js';

const router = Router();

router.post('/optimize', (req, res, next) => {
  try {
    const vacuum = typeof (req.body as { vacuum?: unknown })?.vacuum === 'boolean'
      ? Boolean((req.body as { vacuum: boolean }).vacuum)
      : undefined;
    const result = runMaintenance(vacuum === undefined ? {} : { vacuum });
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

router.post('/checkpoint', (_req, res, next) => {
  try {
    const result = runMaintenance({ vacuum: false });
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

router.post('/retry-attachments', async (req, res, next) => {
  try {
    const rawLimit = (req.body as { limit?: unknown } | undefined)?.limit;
    const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? rawLimit : 50;
    const result = await retryMissingAttachments(limit);
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
