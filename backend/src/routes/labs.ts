import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const createLabOrderSchema = z.object({
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  testCode: z.string().min(2).max(40),
  testName: z.string().min(2).max(200),
  priority: z.enum(['routine', 'urgent', 'stat']).default('routine'),
});

const orderStatusSchema = z.object({
  status: z.enum(['ordered', 'collected', 'in_progress', 'completed', 'cancelled']),
});

const createLabResultSchema = z.object({
  patientId: z.string().uuid(),
  value: z.string().min(1).max(100),
  unit: z.string().min(1).max(50),
  referenceRange: z.string().min(1).max(100),
  abnormalFlag: z.enum(['normal', 'low', 'high', 'critical']).default('normal'),
  notes: z.string().max(1000).optional(),
});

const LAB_TRANSITIONS: Record<string, string[]> = {
  ordered: ['collected', 'cancelled'],
  collected: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

router.get('/orders', requirePermission('lab_order:read_own', 'lab_order:read_all'), async (req, res, next) => {
  try {
    if (req.user!.role === 'patient') {
      if (!req.user!.patientId) {
        res.json({ data: [] });
        return;
      }
      const own = await query(
        `SELECT lo.*, lr.value, lr.unit, lr.reference_range, lr.abnormal_flag, lr.verified_at
         FROM lab_orders lo
         LEFT JOIN lab_results lr ON lr.lab_order_id = lo.id
         WHERE lo.patient_id = $1
         ORDER BY lo.created_at DESC`,
        [req.user!.patientId],
      );
      res.json({ data: own.rows });
      return;
    }

    if (!['doctor', 'nurse', 'laboratory_technician', 'hospital_administrator'].includes(req.user!.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Role cannot access lab orders');
    }

    const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : null;
    if (patientId) {
      await ensurePatientAccess(req, patientId, 'lab_sharing');
      const rows = await query(
        `SELECT lo.*, lr.value, lr.unit, lr.reference_range, lr.abnormal_flag, lr.verified_at
         FROM lab_orders lo
         LEFT JOIN lab_results lr ON lr.lab_order_id = lo.id
         WHERE lo.patient_id = $1
         ORDER BY lo.created_at DESC`,
        [patientId],
      );
      res.json({ data: rows.rows });
      return;
    }

    const rows = await query(
      `SELECT lo.*, p.first_name || ' ' || p.last_name AS patient_name,
              lr.value, lr.unit, lr.reference_range, lr.abnormal_flag, lr.verified_at
       FROM lab_orders lo
       JOIN patients p ON p.id = lo.patient_id
       LEFT JOIN lab_results lr ON lr.lab_order_id = lo.id
       ORDER BY lo.created_at DESC LIMIT 50`,
    );
    res.json({ data: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/orders', requirePermission('lab_order:create'), async (req, res, next) => {
  try {
    const body = createLabOrderSchema.parse(req.body);
    await ensurePatientAccess(req, body.patientId, 'lab_sharing');

    if (!req.user!.staffProfileId) {
      throw new AppError(400, 'MISSING_STAFF_PROFILE', 'Ordering clinician must have a staff profile');
    }

    const created = await query(
      `INSERT INTO lab_orders (encounter_id, patient_id, ordered_by, test_code, test_name, priority, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'ordered')
       RETURNING *`,
      [body.encounterId, body.patientId, req.user!.staffProfileId, body.testCode, body.testName, body.priority],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'lab_order.create',
      resourceType: 'lab_order',
      resourceId: created.rows[0].id as string,
      patientId: body.patientId,
      requestId: req.requestId,
      outcome: 'allow',
    });

    res.status(201).json({ data: created.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.patch('/orders/:id/status', requirePermission('lab_order:update_status'), async (req, res, next) => {
  try {
    const body = orderStatusSchema.parse(req.body);
    const existing = await query<{ id: string; patient_id: string; status: string }>(
      `SELECT id, patient_id, status FROM lab_orders WHERE id = $1`,
      [req.params.id],
    );
    const order = existing.rows[0];
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Lab order not found');

    await ensurePatientAccess(req, order.patient_id, 'lab_sharing');

    const allowed = LAB_TRANSITIONS[order.status] || [];
    if (!allowed.includes(body.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition lab order from ${order.status} to ${body.status}`);
    }

    const updated = await query(
      `UPDATE lab_orders SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [body.status, order.id],
    );
    res.json({ data: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/result', requirePermission('lab_result:record'), async (req, res, next) => {
  try {
    const body = createLabResultSchema.parse(req.body);
    const result = await withTransaction(async (tx) => {
      const orderRes = await tx.query<{ id: string; patient_id: string; status: string }>(
        `SELECT id, patient_id, status FROM lab_orders WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      const order = orderRes.rows[0];
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Lab order not found');

      // Prevent incorrect lab result association across patients
      if (order.patient_id !== body.patientId) {
        throw new AppError(409, 'PATIENT_MISMATCH', 'Lab result patientId does not match lab order patientId');
      }
      if (order.status === 'cancelled') {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Cannot record result for cancelled lab order');
      }

      const ins = await tx.query(
        `INSERT INTO lab_results (lab_order_id, patient_id, recorded_by, value, unit, reference_range, abnormal_flag, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [order.id, order.patient_id, req.user!.id, body.value, body.unit, body.referenceRange, body.abnormalFlag, body.notes ?? null],
      );

      await tx.query(`UPDATE lab_orders SET status = 'completed', updated_at = NOW() WHERE id = $1`, [order.id]);
      return ins.rows[0];
    });

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'lab_result.create',
      resourceType: 'lab_result',
      resourceId: result.id as string,
      patientId: body.patientId,
      requestId: req.requestId,
      outcome: 'allow',
    });

    res.status(201).json({ data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
