import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const createInvoiceSchema = z.object({
  patientId: z.string().uuid(),
  encounterId: z.string().uuid().optional(),
  lineItems: z
    .array(
      z.object({
        description: z.string().min(1).max(200),
        amountCents: z.number().int().min(0),
      }),
    )
    .min(1),
  currency: z.string().length(3).default('USD'),
});

const statusSchema = z.object({
  status: z.enum(['draft', 'issued', 'paid', 'void']),
});

const INVOICE_TRANSITIONS: Record<string, string[]> = {
  draft: ['issued', 'void'],
  issued: ['paid', 'void'],
  paid: [],
  void: [],
};

router.get('/', requirePermission('invoice:read_own', 'invoice:read_all'), async (req, res, next) => {
  try {
    if (req.user!.role === 'patient') {
      if (!req.user!.patientId) {
        res.json({ data: [] });
        return;
      }
      const own = await query(`SELECT * FROM invoices WHERE patient_id = $1 ORDER BY created_at DESC`, [
        req.user!.patientId,
      ]);
      res.json({ data: own.rows });
      return;
    }

    if (!['billing_officer', 'hospital_administrator', 'receptionist'].includes(req.user!.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Role cannot access billing invoices');
    }

    const rows = await query(
      `SELECT inv.*, p.first_name || ' ' || p.last_name AS patient_name, p.mrn
       FROM invoices inv
       JOIN patients p ON p.id = inv.patient_id
       ORDER BY inv.created_at DESC LIMIT 50`,
    );
    res.json({ data: rows.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('invoice:create'), async (req, res, next) => {
  try {
    const body = createInvoiceSchema.parse(req.body);
    const amountCents = body.lineItems.reduce((sum, item) => sum + item.amountCents, 0);
    const invoiceNumber = `INV-${Date.now().toString().slice(-8)}`;

    const created = await query(
      `INSERT INTO invoices (patient_id, encounter_id, invoice_number, amount_cents, currency, status, line_items, issued_at, created_by)
       VALUES ($1, $2, $3, $4, $5, 'issued', $6::jsonb, NOW(), $7)
       RETURNING *`,
      [
        body.patientId,
        body.encounterId ?? null,
        invoiceNumber,
        amountCents,
        body.currency,
        JSON.stringify(body.lineItems),
        req.user!.id,
      ],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'invoice.create',
      resourceType: 'invoice',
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

router.patch('/:id/status', requirePermission('invoice:update_status'), async (req, res, next) => {
  try {
    const body = statusSchema.parse(req.body);
    const existing = await query<{ id: string; patient_id: string; status: string }>(
      `SELECT id, patient_id, status FROM invoices WHERE id = $1`,
      [req.params.id],
    );
    const inv = existing.rows[0];
    if (!inv) throw new AppError(404, 'NOT_FOUND', 'Invoice not found');

    await ensurePatientAccess(req, inv.patient_id);

    const allowed = INVOICE_TRANSITIONS[inv.status] || [];
    if (!allowed.includes(body.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition invoice from ${inv.status} to ${body.status}`);
    }

    const paidAt = body.status === 'paid' ? new Date().toISOString() : null;
    const updated = await query(
      `UPDATE invoices SET status = $1, paid_at = COALESCE($2, paid_at), updated_at = NOW() WHERE id = $3 RETURNING *`,
      [body.status, paidAt, inv.id],
    );

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'invoice.status_change',
      resourceType: 'invoice',
      resourceId: inv.id,
      patientId: inv.patient_id,
      requestId: req.requestId,
      outcome: 'allow',
      metadata: { from: inv.status, to: body.status },
    });

    res.json({ data: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
