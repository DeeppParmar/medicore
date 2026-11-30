import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const createEncounterSchema = z.object({
  appointmentId: z.string().uuid().optional(),
  patientId: z.string().uuid(),
  providerId: z.string().uuid(),
  chiefComplaint: z.string().min(2).max(500),
  vitals: z.record(z.unknown()).optional(),
  clinicalNotes: z.string().max(4000).optional(),
});

const updateEncounterSchema = z.object({
  status: z.enum(['planned', 'in_progress', 'completed', 'cancelled']).optional(),
  vitals: z.record(z.unknown()).optional(),
  clinicalNotes: z.string().max(4000).optional(),
});

const diagnosisSchema = z.object({
  icd10Code: z.string().min(2).max(20),
  description: z.string().min(2).max(500),
  severity: z.enum(['mild', 'moderate', 'severe']).default('moderate'),
});

const ENCOUNTER_TRANSITIONS: Record<string, string[]> = {
  planned: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

router.get('/', requirePermission('encounter:read_own', 'encounter:read_all'), async (req, res, next) => {
  try {
    const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : null;
    if (req.user!.role === 'patient') {
      if (!req.user!.patientId) {
        res.json({ data: [] });
        return;
      }
      const own = await query(
        `SELECT e.*, u.full_name AS provider_name
         FROM encounters e
         JOIN staff_profiles sp ON sp.id = e.provider_id
         JOIN users u ON u.id = sp.user_id
         WHERE e.patient_id = $1
         ORDER BY e.created_at DESC`,
        [req.user!.patientId],
      );
      res.json({ data: own.rows });
      return;
    }

    if (patientId) {
      await ensurePatientAccess(req, patientId, 'clinical_records');
      const rows = await query(
        `SELECT e.*, u.full_name AS provider_name
         FROM encounters e
         JOIN staff_profiles sp ON sp.id = e.provider_id
         JOIN users u ON u.id = sp.user_id
         WHERE e.patient_id = $1
         ORDER BY e.created_at DESC`,
        [patientId],
      );
      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'encounter.list',
        resourceType: 'encounter',
        patientId,
        requestId: req.requestId,
        outcome: 'allow',
      });
      res.json({ data: rows.rows });
      return;
    }

    if (!['doctor', 'nurse', 'hospital_administrator'].includes(req.user!.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Role cannot list all clinical encounters');
    }

    const all = await query(
      `SELECT e.*, p.first_name || ' ' || p.last_name AS patient_name, u.full_name AS provider_name
       FROM encounters e
       JOIN patients p ON p.id = e.patient_id
       JOIN staff_profiles sp ON sp.id = e.provider_id
       JOIN users u ON u.id = sp.user_id
       ORDER BY e.created_at DESC
       LIMIT 50`,
    );
    res.json({ data: all.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('encounter:create'), async (req, res, next) => {
  try {
    const body = createEncounterSchema.parse(req.body);
    await ensurePatientAccess(req, body.patientId, 'clinical_records');

    const created = await query(
      `INSERT INTO encounters (appointment_id, patient_id, provider_id, status, chief_complaint, vitals_json, clinical_notes, started_at)
       VALUES ($1, $2, $3, 'in_progress', $4, $5::jsonb, $6, NOW())
       RETURNING *`,
      [
        body.appointmentId ?? null,
        body.patientId,
        body.providerId,
        body.chiefComplaint,
        JSON.stringify(body.vitals ?? {}),
        body.clinicalNotes ?? null,
      ],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'encounter.create',
      resourceType: 'encounter',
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

router.patch('/:id', requirePermission('encounter:update'), async (req, res, next) => {
  try {
    const body = updateEncounterSchema.parse(req.body);
    const existing = await query<{ id: string; patient_id: string; status: string; vitals_json: unknown; clinical_notes: string | null }>(
      `SELECT id, patient_id, status, vitals_json, clinical_notes FROM encounters WHERE id = $1`,
      [req.params.id],
    );
    const enc = existing.rows[0];
    if (!enc) throw new AppError(404, 'NOT_FOUND', 'Encounter not found');

    await ensurePatientAccess(req, enc.patient_id, 'clinical_records');

    if (body.status && body.status !== enc.status) {
      const allowed = ENCOUNTER_TRANSITIONS[enc.status] || [];
      if (!allowed.includes(body.status)) {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition encounter from ${enc.status} to ${body.status}`);
      }
    }

    const nextStatus = body.status ?? enc.status;
    const endedAt = nextStatus === 'completed' ? new Date().toISOString() : null;

    const updated = await query(
      `UPDATE encounters
       SET status = $1,
           vitals_json = $2::jsonb,
           clinical_notes = $3,
           ended_at = COALESCE($4, ended_at),
           updated_at = NOW()
       WHERE id = $5
       RETURNING *`,
      [
        nextStatus,
        JSON.stringify(body.vitals ?? enc.vitals_json ?? {}),
        body.clinicalNotes ?? enc.clinical_notes,
        endedAt,
        enc.id,
      ],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'encounter.update',
      resourceType: 'encounter',
      resourceId: enc.id,
      patientId: enc.patient_id,
      requestId: req.requestId,
      outcome: 'allow',
    });

    res.json({ data: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/diagnoses', requirePermission('diagnosis:create'), async (req, res, next) => {
  try {
    const body = diagnosisSchema.parse(req.body);
    const encRes = await query<{ id: string; patient_id: string }>(
      `SELECT id, patient_id FROM encounters WHERE id = $1`,
      [req.params.id],
    );
    const enc = encRes.rows[0];
    if (!enc) throw new AppError(404, 'NOT_FOUND', 'Encounter not found');

    await ensurePatientAccess(req, enc.patient_id, 'clinical_records');

    const created = await query(
      `INSERT INTO diagnoses (encounter_id, patient_id, icd10_code, description, severity, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [enc.id, enc.patient_id, body.icd10Code, body.description, body.severity, req.user!.id],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'diagnosis.create',
      resourceType: 'diagnosis',
      resourceId: created.rows[0].id as string,
      patientId: enc.patient_id,
      requestId: req.requestId,
      outcome: 'allow',
    });

    res.status(201).json({ data: created.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
