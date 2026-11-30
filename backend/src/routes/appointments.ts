import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';
import { enqueueNotification } from '../services/notifications';

const router = Router();
router.use(authenticate);

const createApptSchema = z.object({
  patientId: z.string().uuid(),
  providerId: z.string().uuid(),
  departmentId: z.string().uuid().optional(),
  scheduledStart: z.string().datetime(),
  scheduledEnd: z.string().datetime(),
  timezone: z.string().min(1).default('UTC'),
  reason: z.string().min(2).max(300),
  waitlistOnConflict: z.boolean().optional().default(false),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const statusSchema = z.object({
  status: z.enum(['scheduled', 'checked_in', 'in_progress', 'completed', 'cancelled', 'waitlisted']),
});

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  waitlisted: ['scheduled', 'cancelled'],
  scheduled: ['checked_in', 'cancelled'],
  checked_in: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

router.get('/', requirePermission('appointment:read_own', 'appointment:read_all'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const providerId = typeof req.query.providerId === 'string' ? req.query.providerId : null;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (req.user!.role === 'patient') {
      if (!req.user!.patientId) {
        res.json({ data: [], pagination: { page, limit, total: 0 } });
        return;
      }
      params.push(req.user!.patientId);
      conditions.push(`a.patient_id = $${params.length}`);
    } else if (typeof req.query.patientId === 'string') {
      params.push(req.query.patientId);
      conditions.push(`a.patient_id = $${params.length}`);
    }

    if (status) {
      params.push(status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (providerId) {
      params.push(providerId);
      conditions.push(`a.provider_id = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM appointments a ${where}`, params);
    const dataRes = await query(
      `SELECT a.*, p.first_name || ' ' || p.last_name AS patient_name, p.mrn,
              u.full_name AS provider_name, d.name AS department_name
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN staff_profiles sp ON sp.id = a.provider_id
       JOIN users u ON u.id = sp.user_id
       JOIN departments d ON d.id = a.department_id
       ${where}
       ORDER BY a.scheduled_start DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    res.json({
      data: dataRes.rows,
      pagination: { page, limit, total: Number(countRes.rows[0]?.total ?? 0) },
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  requirePermission('appointment:create'),
  async (req, res, next) => {
    try {
      const body = createApptSchema.parse(req.body);
      await ensurePatientAccess(req, body.patientId);

      const startMs = new Date(body.scheduledStart).getTime();
      const endMs = new Date(body.scheduledEnd).getTime();
      if (endMs <= startMs) {
        throw new AppError(400, 'INVALID_TIME_RANGE', 'scheduledEnd must be after scheduledStart');
      }

      if (body.idempotencyKey) {
        const existing = await query(`SELECT * FROM appointments WHERE idempotency_key = $1`, [
          body.idempotencyKey,
        ]);
        if (existing.rows[0]) {
          res.status(200).json({ data: existing.rows[0], idempotentReplay: true });
          return;
        }
      }

      const created = await withTransaction(async (tx) => {
        // Lock provider row to prevent concurrent overlapping appointment bookings
        const provRes = await tx.query<{ id: string; department_id: string }>(
          `SELECT id, department_id FROM staff_profiles WHERE id = $1 FOR UPDATE`,
          [body.providerId],
        );
        const provider = provRes.rows[0];
        if (!provider) throw new AppError(404, 'NOT_FOUND', 'Provider not found');

        const overlapRes = await tx.query<{ id: string }>(
          `SELECT id FROM appointments
           WHERE provider_id = $1
             AND status NOT IN ('cancelled', 'waitlisted')
             AND scheduled_start < $3
             AND scheduled_end > $2
           LIMIT 1`,
          [body.providerId, body.scheduledStart, body.scheduledEnd],
        );

        const hasConflict = overlapRes.rows.length > 0;
        if (hasConflict && !body.waitlistOnConflict) {
          throw new AppError(409, 'APPOINTMENT_CONFLICT', 'Provider already has an overlapping appointment');
        }

        const status = hasConflict ? 'waitlisted' : 'scheduled';
        const deptId = body.departmentId || provider.department_id;

        const ins = await tx.query(
          `INSERT INTO appointments
             (patient_id, provider_id, department_id, scheduled_start, scheduled_end, timezone, status, reason, idempotency_key, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING *`,
          [
            body.patientId,
            body.providerId,
            deptId,
            body.scheduledStart,
            body.scheduledEnd,
            body.timezone,
            status,
            body.reason,
            body.idempotencyKey ?? null,
            req.user!.id,
          ],
        );
        return ins.rows[0];
      });

      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'appointment.create',
        resourceType: 'appointment',
        resourceId: created.id as string,
        patientId: body.patientId,
        requestId: req.requestId,
        outcome: 'allow',
        metadata: { status: created.status },
      });

      const patientRes = await query<{ email: string | null; phone: string }>(
        `SELECT email, phone FROM patients WHERE id = $1`,
        [body.patientId],
      );
      if (patientRes.rows[0]) {
        await enqueueNotification({
          idempotencyKey: `appt-${created.id}-${created.status}`,
          channel: patientRes.rows[0].email ? 'email' : 'sms',
          recipient: patientRes.rows[0].email || patientRes.rows[0].phone,
          subject: `MediCore Appointment ${created.status}`,
          body: `Your appointment is ${created.status} for ${body.scheduledStart} (${body.timezone}).`,
        });
      }

      res.status(201).json({ data: created });
    } catch (err) {
      next(err);
    }
  },
);

router.patch('/:id/status', requirePermission('appointment:update_status', 'appointment:cancel_own'), async (req, res, next) => {
  try {
    const body = statusSchema.parse(req.body);
    const apptRes = await query<{ id: string; patient_id: string; status: string }>(
      `SELECT id, patient_id, status FROM appointments WHERE id = $1`,
      [req.params.id],
    );
    const appt = apptRes.rows[0];
    if (!appt) throw new AppError(404, 'NOT_FOUND', 'Appointment not found');

    await ensurePatientAccess(req, appt.patient_id);
    if (req.user!.role === 'patient' && body.status !== 'cancelled') {
      throw new AppError(403, 'FORBIDDEN', 'Patients may only cancel appointments');
    }

    const allowed = ALLOWED_TRANSITIONS[appt.status] || [];
    if (!allowed.includes(body.status)) {
      throw new AppError(
        409,
        'INVALID_STATE_TRANSITION',
        `Cannot transition appointment from ${appt.status} to ${body.status}`,
      );
    }

    const updated = await query(
      `UPDATE appointments SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [body.status, appt.id],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'appointment.status_change',
      resourceType: 'appointment',
      resourceId: appt.id,
      patientId: appt.patient_id,
      requestId: req.requestId,
      outcome: 'allow',
      metadata: { from: appt.status, to: body.status },
    });

    res.json({ data: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
