import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';

const router = Router();
router.use(authenticate);

const scheduleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  slotMinutes: z.number().int().min(10).max(120).default(30),
  timezone: z.string().min(1).default('UTC'),
});

router.get('/departments', async (_req, res, next) => {
  try {
    const result = await query(`SELECT id, name, code FROM departments ORDER BY name`);
    res.json({ data: result.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/providers', async (_req, res, next) => {
  try {
    const providers = await query(
      `SELECT sp.id, u.full_name, u.email, u.role, d.id AS department_id, d.name AS department_name,
              sp.specialty, sp.license_number, sp.timezone
       FROM staff_profiles sp
       JOIN users u ON u.id = sp.user_id
       JOIN departments d ON d.id = sp.department_id
       WHERE u.role IN ('doctor', 'nurse') AND u.is_active = TRUE
       ORDER BY u.full_name`,
    );

    const schedules = await query(
      `SELECT id, provider_id, day_of_week, start_time, end_time, slot_minutes, timezone
       FROM provider_schedules WHERE is_active = TRUE ORDER BY day_of_week, start_time`,
    );

    const byProvider = new Map<string, unknown[]>();
    for (const s of schedules.rows) {
      const list = byProvider.get(s.provider_id as string) || [];
      list.push(s);
      byProvider.set(s.provider_id as string, list);
    }

    res.json({
      data: providers.rows.map((p) => ({
        ...p,
        schedules: byProvider.get(p.id as string) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/providers/:id/schedules',
  requirePermission('provider:manage_schedule'),
  async (req, res, next) => {
    try {
      const body = scheduleSchema.parse(req.body);
      const created = await query(
        `INSERT INTO provider_schedules (provider_id, day_of_week, start_time, end_time, slot_minutes, timezone)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [req.params.id, body.dayOfWeek, body.startTime, body.endTime, body.slotMinutes, body.timezone],
      );
      res.status(201).json({ data: created.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
