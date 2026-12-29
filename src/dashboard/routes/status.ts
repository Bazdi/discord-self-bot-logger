import { Router } from 'express';
import { getStatus } from '@/services/status.js';
import { config } from '@/config/loader.js';

const router = Router();

router.get('/', (_req, res) => {
  res.json({
    data: {
      ...getStatus(),
      mode: config.bot.mode,
    },
  });
});

export default router;
