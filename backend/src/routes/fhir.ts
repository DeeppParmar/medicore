import { Router } from 'express';
import { config } from '../config';
import { query } from '../db/client';
import { authenticate, ensurePatientAccess } from '../middleware/auth';
import { requirePermission } from '../middleware/permissions';
import { AppError } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit';

const router = Router();

// Local FHIR R4 Mock endpoints (synthetic data only)
router.get('/mock/Patient/:id', async (req, res, next) => {
  try {
    const pRes = await query(`SELECT * FROM patients WHERE id = $1`, [req.params.id]);
    const p = pRes.rows[0];
    if (!p) throw new AppError(404, 'NOT_FOUND', 'FHIR Patient not found');

    res.json({
      resourceType: 'Patient',
      id: p.id,
      identifier: [{ system: 'urn:medicore:mrn', value: p.mrn }],
      name: [{ family: p.last_name, given: [p.first_name] }],
      gender: p.sex === 'M' ? 'male' : p.sex === 'F' ? 'female' : 'other',
      birthDate: p.date_of_birth,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/mock/Bundle', (req, res) => {
  const bundle = req.body;
  if (!bundle || bundle.resourceType !== 'Bundle') {
    res.status(400).json({ resourceType: 'OperationOutcome', issue: [{ severity: 'error', diagnostics: 'Expected FHIR Bundle' }] });
    return;
  }
  res.status(200).json({
    resourceType: 'Bundle',
    type: 'transaction-response',
    id: `fhir-rx-${Date.now()}`,
    entryCount: Array.isArray(bundle.entry) ? bundle.entry.length : 0,
  });
});

// Authenticated FHIR export with consent check, timeout & retry
router.post(
  '/export/patient/:patientId',
  authenticate,
  requirePermission('fhir:export'),
  async (req, res, next) => {
    try {
      const patientId = String(req.params.patientId);
      await ensurePatientAccess(req, patientId, 'fhir_exchange');

      const pRes = await query(`SELECT * FROM patients WHERE id = $1`, [patientId]);
      const patient = pRes.rows[0];
      if (!patient) throw new AppError(404, 'NOT_FOUND', 'Patient not found');

      const appts = await query(`SELECT * FROM appointments WHERE patient_id = $1`, [patientId]);
      const encounters = await query(`SELECT * FROM encounters WHERE patient_id = $1`, [patientId]);
      const labs = await query(
        `SELECT lr.*, lo.test_code, lo.test_name FROM lab_results lr
         JOIN lab_orders lo ON lo.id = lr.lab_order_id WHERE lr.patient_id = $1`,
        [patientId],
      );

      const bundle = {
        resourceType: 'Bundle',
        type: 'collection',
        timestamp: new Date().toISOString(),
        entry: [
          {
            resource: {
              resourceType: 'Patient',
              id: patient.id,
              identifier: [{ system: 'urn:medicore:mrn', value: patient.mrn }],
              name: [{ family: patient.last_name, given: [patient.first_name] }],
              birthDate: patient.date_of_birth,
            },
          },
          ...appts.rows.map((a) => ({
            resource: {
              resourceType: 'Appointment',
              id: a.id,
              status: a.status,
              start: a.scheduled_start,
              end: a.scheduled_end,
              description: a.reason,
            },
          })),
          ...encounters.rows.map((e) => ({
            resource: {
              resourceType: 'Encounter',
              id: e.id,
              status: e.status,
              period: { start: e.started_at, end: e.ended_at },
            },
          })),
          ...labs.rows.map((l) => ({
            resource: {
              resourceType: 'Observation',
              id: l.id,
              status: 'final',
              code: { text: l.test_name, coding: [{ code: l.test_code }] },
              valueString: `${l.value} ${l.unit}`,
            },
          })),
        ],
      };

      // Send to external/mock FHIR endpoint with timeout + 2 retries if URL is external
      let syncResponse: unknown = { localBundleBuilt: true };
      const targetUrl = `${config.fhirBaseUrl}/Bundle`;
      if (!targetUrl.includes('localhost:4000') || process.env.FHIR_FORCE_HTTP === 'true') {
        for (let attempt = 1; attempt <= 2; attempt++) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3000);
          try {
            const resp = await fetch(targetUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/fhir+json' },
              body: JSON.stringify(bundle),
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (resp.ok) {
              syncResponse = await resp.json();
              break;
            }
          } catch {
            clearTimeout(timer);
            if (attempt === 2) syncResponse = { fallback: true, reason: 'FHIR endpoint unreachable' };
          }
        }
      }

      await query(
        `INSERT INTO fhir_mappings (resource_type, local_id, fhir_id, bundle_json)
         VALUES ('Patient', $1, $2, $3::jsonb)
         ON CONFLICT (resource_type, local_id) DO UPDATE SET bundle_json = EXCLUDED.bundle_json, synced_at = NOW()`,
        [patientId, `Patient/${patientId}`, JSON.stringify(bundle)],
      );

      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'fhir.export',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
        requestId: req.requestId,
        outcome: 'allow',
      });

      res.json({ data: { bundle, syncResponse } });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
