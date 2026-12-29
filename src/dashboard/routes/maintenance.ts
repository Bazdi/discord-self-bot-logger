import { Router } from 'express';
import { runMaintenance } from '@/services/maintenance.js';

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

export default router;
