import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../app';
import { closeDb, query, resetPgliteForTests } from '../db/client';
import { seedDatabase } from '../db/seed';

const app = createApp();

async function loginAs(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'MediCorePass123!' });
  expect(res.status).toBe(200);
  return res.body as {
    accessToken: string;
    refreshToken: string;
    user: { id: string; role: string; patientId?: string; staffProfileId?: string };
  };
}

describe('MediCore Backend API & Security Tests', () => {
  beforeAll(async () => {
    const mem = new PGlite('memory://');
    await mem.waitReady;
    resetPgliteForTests(mem);
    await seedDatabase();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('returns health, ready, metrics, and OpenAPI JSON', async () => {
    const h = await request(app).get('/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');

    const r = await request(app).get('/ready');
    expect(r.status).toBe(200);
    expect(r.body.db).toBe(true);

    const spec = await request(app).get('/api/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.0.3');
  });

  it('supports JWT login, refresh token rotation, and revocation on logout', async () => {
    const auth = await loginAs('doctor@medicore.local');
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: auth.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.accessToken).toBeTruthy();

    // Old refresh token is revoked after rotation
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: auth.refreshToken });
    expect(replay.status).toBe(401);

    // Logout revokes new refresh token
    await request(app).post('/api/v1/auth/logout').send({ refreshToken: refreshed.body.refreshToken });
    const afterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshed.body.refreshToken });
    expect(afterLogout.status).toBe(401);
  });

  it('blocks cross-patient IDOR access and logs audit denial', async () => {
    const p1 = await loginAs('patient@medicore.local');
    const p2 = await loginAs('patient2@medicore.local');

    const res = await request(app)
      .get(`/api/v1/patients/${p2.user.patientId}`)
      .set('Authorization', `Bearer ${p1.accessToken}`);
    expect(res.status).toBe(403);

    const admin = await loginAs('admin@medicore.local');
    const audits = await request(app)
      .get('/api/v1/audit-logs?outcome=deny')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(audits.status).toBe(200);
    expect(audits.body.data.some((a: { action: string }) => a.action === 'idor.blocked')).toBe(true);
  });

  it('enforces RBAC boundaries across roles', async () => {
    const recept = await loginAs('receptionist@medicore.local');
    const p1 = await loginAs('patient@medicore.local');

    // Receptionist cannot read audit logs
    const auditAttempt = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${recept.accessToken}`);
    expect(auditAttempt.status).toBe(403);

    // Receptionist cannot create prescriptions
    const rxAttempt = await request(app)
      .post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${recept.accessToken}`)
      .send({
        encounterId: '00000000-0000-0000-0000-000000000001',
        patientId: p1.user.patientId,
        medicationName: 'Test',
        dosage: '10mg',
        frequency: 'Daily',
        durationDays: 7,
      });
    expect(rxAttempt.status).toBe(403);
  });

  it('prevents overlapping doctor appointments and supports idempotency + waitlist', async () => {
    const recept = await loginAs('receptionist@medicore.local');
    const doctor = await loginAs('doctor@medicore.local');
    const p1 = await loginAs('patient@medicore.local');

    const slotStart = '2026-12-10T10:00:00Z';
    const slotEnd = '2026-12-10T10:30:00Z';

    const first = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${recept.accessToken}`)
      .send({
        patientId: p1.user.patientId,
        providerId: doctor.user.staffProfileId,
        scheduledStart: slotStart,
        scheduledEnd: slotEnd,
        timezone: 'UTC',
        reason: 'Primary check',
        idempotencyKey: 'idem-appt-1',
      });
    expect(first.status).toBe(201);

    // Idempotent replay returns same appointment
    const replay = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${recept.accessToken}`)
      .send({
        patientId: p1.user.patientId,
        providerId: doctor.user.staffProfileId,
        scheduledStart: slotStart,
        scheduledEnd: slotEnd,
        timezone: 'UTC',
        reason: 'Primary check',
        idempotencyKey: 'idem-appt-1',
      });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);

    // Overlapping slot is rejected with 409
    const conflict = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${recept.accessToken}`)
      .send({
        patientId: p1.user.patientId,
        providerId: doctor.user.staffProfileId,
        scheduledStart: '2026-12-10T10:15:00Z',
        scheduledEnd: '2026-12-10T10:45:00Z',
        timezone: 'UTC',
        reason: 'Overlapping slot',
      });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('APPOINTMENT_CONFLICT');

    // Waitlist option succeeds with waitlisted status
    const waitlisted = await request(app)
      .post('/api/v1/appointments')
      .set('Authorization', `Bearer ${recept.accessToken}`)
      .send({
        patientId: p1.user.patientId,
        providerId: doctor.user.staffProfileId,
        scheduledStart: '2026-12-10T10:15:00Z',
        scheduledEnd: '2026-12-10T10:45:00Z',
        timezone: 'UTC',
        reason: 'Waitlist slot',
        waitlistOnConflict: true,
      });
    expect(waitlisted.status).toBe(201);
    expect(waitlisted.body.data.status).toBe('waitlisted');
  });

  it('enforces consent revocation and blocks encounter read until re-granted', async () => {
    const p1 = await loginAs('patient@medicore.local');
    const doctor = await loginAs('doctor@medicore.local');

    // Revoke clinical_records consent
    const revoke = await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${p1.accessToken}`)
      .send({ patientId: p1.user.patientId, scope: 'clinical_records', status: 'revoked', reason: 'Test revoke' });
    expect(revoke.status).toBe(201);

    const denied = await request(app)
      .get(`/api/v1/encounters?patientId=${p1.user.patientId}`)
      .set('Authorization', `Bearer ${doctor.accessToken}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('CONSENT_REQUIRED');

    // Re-grant consent
    await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${p1.accessToken}`)
      .send({ patientId: p1.user.patientId, scope: 'clinical_records', status: 'granted', reason: 'Restore' });

    const allowed = await request(app)
      .get(`/api/v1/encounters?patientId=${p1.user.patientId}`)
      .set('Authorization', `Bearer ${doctor.accessToken}`);
    expect(allowed.status).toBe(200);
  });

  it('rejects invalid prescription duration and mismatched lab result patient', async () => {
    const doctor = await loginAs('doctor@medicore.local');
    const labTech = await loginAs('lab@medicore.local');
    const p1 = await loginAs('patient@medicore.local');
    const p2 = await loginAs('patient2@medicore.local');

    const encRes = await query<{ id: string }>(`SELECT id FROM encounters WHERE patient_id = $1 LIMIT 1`, [
      p1.user.patientId,
    ]);
    const encId = encRes.rows[0].id;

    // Invalid prescription durationDays = 0
    const badRx = await request(app)
      .post('/api/v1/prescriptions')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({
        encounterId: encId,
        patientId: p1.user.patientId,
        medicationName: 'Amoxicillin',
        dosage: '500mg',
        frequency: 'TID',
        durationDays: 0,
      });
    expect(badRx.status).toBe(400);

    // Create lab order for p1, then try recording result for p2
    const order = await request(app)
      .post('/api/v1/labs/orders')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({
        encounterId: encId,
        patientId: p1.user.patientId,
        testCode: 'GLU',
        testName: 'Fasting Glucose',
        priority: 'routine',
      });
    expect(order.status).toBe(201);

    const mismatch = await request(app)
      .post(`/api/v1/labs/orders/${order.body.data.id}/result`)
      .set('Authorization', `Bearer ${labTech.accessToken}`)
      .send({
        patientId: p2.user.patientId,
        value: '95',
        unit: 'mg/dL',
        referenceRange: '70-99',
        abnormalFlag: 'normal',
      });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('PATIENT_MISMATCH');
  });

  it('exports FHIR R4 bundle when fhir_exchange consent is granted', async () => {
    const doctor = await loginAs('doctor@medicore.local');
    const p1 = await loginAs('patient@medicore.local');

    const exported = await request(app)
      .post(`/api/v1/fhir/export/patient/${p1.user.patientId}`)
      .set('Authorization', `Bearer ${doctor.accessToken}`);
    expect(exported.status).toBe(200);
    expect(exported.body.data.bundle.resourceType).toBe('Bundle');
    expect(exported.body.data.bundle.entry.length).toBeGreaterThan(0);
  });

  it('returns role-scoped permissions and enforces grantedToRole consent', async () => {
    const admin = await loginAs('admin@medicore.local');
    const nurse = await loginAs('nurse@medicore.local');
    const p1 = await loginAs('patient@medicore.local');

    // Admin can view full permission matrix; nurse cannot
    const matrixOk = await request(app)
      .get('/api/v1/auth/permissions')
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(matrixOk.status).toBe(200);
    expect(matrixOk.body.data.doctor).toContain('diagnosis:create');

    const matrixDenied = await request(app)
      .get('/api/v1/auth/permissions')
      .set('Authorization', `Bearer ${nurse.accessToken}`);
    expect(matrixDenied.status).toBe(403);

    // Patient revokes clinical_records specifically for nurse
    const revokeNurse = await request(app)
      .post('/api/v1/consents')
      .set('Authorization', `Bearer ${p1.accessToken}`)
      .send({
        patientId: p1.user.patientId,
        scope: 'clinical_records',
        grantedToRole: 'nurse',
        status: 'revoked',
        reason: 'Limit nurse access',
      });
    expect(revokeNurse.status).toBe(201);

    const nurseRead = await request(app)
      .get(`/api/v1/encounters?patientId=${p1.user.patientId}`)
      .set('Authorization', `Bearer ${nurse.accessToken}`);
    expect(nurseRead.status).toBe(403);
    expect(nurseRead.body.error.code).toBe('CONSENT_REQUIRED');
  });
});
