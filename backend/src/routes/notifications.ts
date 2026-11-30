import { Router } from 'express';
import { query } from '../db/client';
import { authenticate, requireRole } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { processNotificationJob } from '../services/notifications';

const router = Router();
router.use(authenticate, requireRole('hospital_administrator', 'receptionist'));

router.get('/', async (_req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM notification_jobs ORDER BY created_at DESC LIMIT 50`);
    res.json({ data: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/retry', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await query(`SELECT id FROM notification_jobs WHERE id = $1`, [id]);
    if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Notification job not found');

    await processNotificationJob(id, false);
    const updated = await query(`SELECT * FROM notification_jobs WHERE id = $1`, [id]);
    res.json({ data: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
