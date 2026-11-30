import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const createPrescriptionSchema = z.object({
  encounterId: z.string().uuid(),
  patientId: z.string().uuid(),
  medicationName: z.string().min(2).max(200),
  dosage: z.string().min(1).max(100),
  frequency: z.string().min(2).max(100),
  durationDays: z.number().int().min(1).max(365),
  notes: z.string().max(1000).optional(),
});

const statusSchema = z.object({
  status: z.enum(['draft', 'ordered', 'dispensed', 'cancelled']),
});

const RX_TRANSITIONS: Record<string, string[]> = {
  draft: ['ordered', 'cancelled'],
  ordered: ['dispensed', 'cancelled'],
  dispensed: [],
  cancelled: [],
};

router.get('/', requirePermission('prescription:read_own', 'prescription:read_all'), async (req, res, next) => {
  try {
    if (req.user!.role === 'patient') {
      if (!req.user!.patientId) {
        res.json({ data: [] });
        return;
      }
      const own = await query(
        `SELECT * FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC`,
        [req.user!.patientId],
      );
      res.json({ data: own.rows });
      return;
    }

    if (!['doctor', 'nurse', 'hospital_administrator'].includes(req.user!.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Role cannot access prescriptions');
    }

    const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : null;
    if (patientId) {
      await ensurePatientAccess(req, patientId, 'clinical_records');
      const rows = await query(`SELECT * FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC`, [patientId]);
      res.json({ data: rows.rows });
      return;
    }

    const rows = await query(
      `SELECT rx.*, p.first_name || ' ' || p.last_name AS patient_name
       FROM prescriptions rx
       JOIN patients p ON p.id = rx.patient_id
       ORDER BY rx.created_at DESC LIMIT 50`,
    );
    res.json({ data: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('prescription:create'), async (req, res, next) => {
  try {
    const body = createPrescriptionSchema.parse(req.body);
    await ensurePatientAccess(req, body.patientId, 'clinical_records');

    if (!req.user!.staffProfileId) {
      throw new AppError(400, 'MISSING_STAFF_PROFILE', 'Prescriber must have a staff profile');
    }

    const created = await query(
      `INSERT INTO prescriptions (encounter_id, patient_id, prescriber_id, medication_name, dosage, frequency, duration_days, status, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ordered', $8)
       RETURNING *`,
      [
        body.encounterId,
        body.patientId,
        req.user!.staffProfileId,
        body.medicationName,
        body.dosage,
        body.frequency,
        body.durationDays,
        body.notes ?? null,
      ],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'prescription.create',
      resourceType: 'prescription',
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

router.patch('/:id/status', requirePermission('prescription:update_status'), async (req, res, next) => {
  try {
    const body = statusSchema.parse(req.body);
    const existing = await query<{ id: string; patient_id: string; status: string }>(
      `SELECT id, patient_id, status FROM prescriptions WHERE id = $1`,
      [req.params.id],
    );
    const rx = existing.rows[0];
    if (!rx) throw new AppError(404, 'NOT_FOUND', 'Prescription not found');

    await ensurePatientAccess(req, rx.patient_id, 'clinical_records');

    const allowed = RX_TRANSITIONS[rx.status] || [];
    if (!allowed.includes(body.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition prescription from ${rx.status} to ${body.status}`);
    }

    const updated = await query(
      `UPDATE prescriptions SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [body.status, rx.id],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'prescription.status_change',
      resourceType: 'prescription',
      resourceId: rx.id,
      patientId: rx.patient_id,
      requestId: req.requestId,
      outcome: 'allow',
      metadata: { from: rx.status, to: body.status },
    });

    res.json({ data: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
