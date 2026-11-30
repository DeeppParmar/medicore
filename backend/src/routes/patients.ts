import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const createPatientSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sex: z.enum(['M', 'F', 'O', 'U']),
  phone: z.string().min(5).max(30),
  email: z.string().email().optional(),
  address: z.string().max(300).optional(),
  emergencyContact: z.string().max(200).optional(),
});

const updatePatientSchema = createPatientSchema.partial();

router.get('/', requirePermission('patient:read_own', 'patient:read_all'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    if (req.user!.role === 'patient') {
      const own = await query(
        `SELECT id, mrn, first_name, last_name, date_of_birth, sex, phone, email, created_at
         FROM patients WHERE user_id = $1`,
        [req.user!.id],
      );
      res.json({ data: own.rows, pagination: { page: 1, limit, total: own.rows.length } });
      return;
    }

    const params: unknown[] = [];
    let where = '';
    if (search) {
      params.push(`%${search}%`);
      where = `WHERE (first_name ILIKE $1 OR last_name ILIKE $1 OR mrn ILIKE $1)`;
    }

    const countRes = await query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM patients ${where}`, params);
    const dataRes = await query(
      `SELECT id, mrn, first_name, last_name, date_of_birth, sex, phone, email, created_at
       FROM patients ${where}
       ORDER BY created_at DESC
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
  requirePermission('patient:create'),
  async (req, res, next) => {
    try {
      const body = createPatientSchema.parse(req.body);
      const mrn = `MRN-${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;

      const created = await query<{ id: string }>(
        `INSERT INTO patients (mrn, first_name, last_name, date_of_birth, sex, phone, email, address, emergency_contact)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          mrn,
          body.firstName,
          body.lastName,
          body.dateOfBirth,
          body.sex,
          body.phone,
          body.email ?? null,
          body.address ?? null,
          body.emergencyContact ?? null,
        ],
      );

      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'patient.create',
        resourceType: 'patient',
        resourceId: created.rows[0].id,
        patientId: created.rows[0].id,
        requestId: req.requestId,
        outcome: 'allow',
      });

      res.status(201).json({ data: created.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

router.get('/:id', async (req, res, next) => {
  try {
    const patientId = String(req.params.id);
    await ensurePatientAccess(req, patientId);

    const result = await query(`SELECT * FROM patients WHERE id = $1`, [patientId]);
    if (!result.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Patient not found');

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'patient.read',
      resourceType: 'patient',
      resourceId: patientId,
      patientId,
      requestId: req.requestId,
      outcome: 'allow',
    });

    res.json({ data: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/:id',
  requirePermission('patient:update'),
  async (req, res, next) => {
    try {
      const patientId = String(req.params.id);
      await ensurePatientAccess(req, patientId);
      const body = updatePatientSchema.parse(req.body);

      const existing = await query(`SELECT * FROM patients WHERE id = $1`, [patientId]);
      if (!existing.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Patient not found');
      const cur = existing.rows[0];

      const updated = await query(
        `UPDATE patients
         SET first_name = $1, last_name = $2, date_of_birth = $3, sex = $4,
             phone = $5, email = $6, address = $7, emergency_contact = $8, updated_at = NOW()
         WHERE id = $9
         RETURNING *`,
        [
          body.firstName ?? cur.first_name,
          body.lastName ?? cur.last_name,
          body.dateOfBirth ?? cur.date_of_birth,
          body.sex ?? cur.sex,
          body.phone ?? cur.phone,
          body.email ?? cur.email,
          body.address ?? cur.address,
          body.emergencyContact ?? cur.emergency_contact,
          patientId,
        ],
      );

      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'patient.update',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
        requestId: req.requestId,
        outcome: 'allow',
      });

      res.json({ data: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
