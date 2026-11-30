import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authenticate, ensurePatientAccess, requireRole } from '../middleware/auth';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const consentSchema = z.object({
  patientId: z.string().uuid(),
  scope: z.enum(['clinical_records', 'lab_sharing', 'fhir_exchange', 'notifications']),
  status: z.enum(['granted', 'revoked']),
  reason: z.string().max(300).optional(),
});

router.get('/:patientId', async (req, res, next) => {
  try {
    const patientId = String(req.params.patientId);
    await ensurePatientAccess(req, patientId);

    const rows = await query(
      `SELECT * FROM consents WHERE patient_id = $1 ORDER BY updated_at DESC, created_at DESC`,
      [patientId],
    );
    res.json({ data: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  requireRole('patient', 'receptionist', 'hospital_administrator'),
  async (req, res, next) => {
    try {
      const body = consentSchema.parse(req.body);
      await ensurePatientAccess(req, body.patientId);

      const created = await query(
        `INSERT INTO consents (patient_id, scope, status, granted_by, reason)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [body.patientId, body.scope, body.status, req.user!.id, body.reason ?? null],
      );

      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: `consent.${body.status}`,
        resourceType: 'consent',
        resourceId: created.rows[0].id as string,
        patientId: body.patientId,
        requestId: req.requestId,
        outcome: 'allow',
        metadata: { scope: body.scope },
      });

      res.status(201).json({ data: created.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
