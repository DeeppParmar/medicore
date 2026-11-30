import { Router } from 'express';
import { query } from '../db/client';
import { authenticate } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';

const router = Router();
router.use(authenticate, requirePermission('audit:read'));

router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;
    const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : null;
    const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : null;

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (outcome) {
      params.push(outcome);
      conditions.push(`outcome = $${params.length}`);
    }
    if (patientId) {
      params.push(patientId);
      conditions.push(`patient_id = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM audit_logs ${where}`, params);
    const dataRes = await query(
      `SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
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

export default router;
