import bcrypt from 'bcryptjs';
import { query, closeDb } from './client';
import { runMigrations } from './migrate';

export async function seedDatabase(): Promise<void> {
  await runMigrations();

  const existing = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  if (Number(existing.rows[0]?.count ?? 0) > 0) {
    return;
  }

  const passwordHash = await bcrypt.hash('MediCorePass123!', 10);

  // 1. Departments
  const deptCardio = (
    await query<{ id: string }>(
      `INSERT INTO departments (name, code) VALUES ('Cardiology', 'CARD') RETURNING id`,
    )
  ).rows[0].id;
  const deptGen = (
    await query<{ id: string }>(
      `INSERT INTO departments (name, code) VALUES ('General Medicine', 'GENM') RETURNING id`,
    )
  ).rows[0].id;

  // 2. Users (all 7 required roles with synthetic accounts)
  const insertUser = async (email: string, fullName: string, role: string) => {
    const res = await query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [email, passwordHash, fullName, role],
    );
    return res.rows[0].id;
  };

  const adminId = await insertUser('admin@medicore.local', 'Avery Admin', 'hospital_administrator');
  const doctor1UserId = await insertUser('doctor@medicore.local', 'Dr. Elena Rostova', 'doctor');
  const doctor2UserId = await insertUser('doctor2@medicore.local', 'Dr. Marcus Vance', 'doctor');
  const nurseUserId = await insertUser('nurse@medicore.local', 'Nina Patel RN', 'nurse');
  const receptUserId = await insertUser('receptionist@medicore.local', 'Ray Chen', 'receptionist');
  const labUserId = await insertUser('lab@medicore.local', 'Liam Brooks', 'laboratory_technician');
  const billingUserId = await insertUser('billing@medicore.local', 'Bella Ortiz', 'billing_officer');
  const patient1UserId = await insertUser('patient@medicore.local', 'Samira Al-Mansoor', 'patient');
  const patient2UserId = await insertUser('patient2@medicore.local', 'Jordan Taylor', 'patient');

  // 3. Staff profiles
  const doctor1Id = (
    await query<{ id: string }>(
      `INSERT INTO staff_profiles (user_id, department_id, specialty, license_number, timezone)
       VALUES ($1, $2, 'Cardiology', 'MD-SYN-1001', 'UTC') RETURNING id`,
      [doctor1UserId, deptCardio],
    )
  ).rows[0].id;

  const doctor2Id = (
    await query<{ id: string }>(
      `INSERT INTO staff_profiles (user_id, department_id, specialty, license_number, timezone)
       VALUES ($1, $2, 'Internal Medicine', 'MD-SYN-1002', 'America/New_York') RETURNING id`,
      [doctor2UserId, deptGen],
    )
  ).rows[0].id;

  await query(
    `INSERT INTO staff_profiles (user_id, department_id, specialty, license_number, timezone)
     VALUES ($1, $2, 'Triage Nursing', 'RN-SYN-2001', 'UTC')`,
    [nurseUserId, deptGen],
  );

  // 4. Provider schedules (Mon-Fri 09:00-17:00)
  for (let day = 1; day <= 5; day++) {
    await query(
      `INSERT INTO provider_schedules (provider_id, day_of_week, start_time, end_time, slot_minutes, timezone)
       VALUES ($1, $2, '09:00', '17:00', 30, 'UTC')`,
      [doctor1Id, day],
    );
    await query(
      `INSERT INTO provider_schedules (provider_id, day_of_week, start_time, end_time, slot_minutes, timezone)
       VALUES ($1, $2, '09:00', '17:00', 30, 'America/New_York')`,
      [doctor2Id, day],
    );
  }

  // 5. Patients (synthetic)
  const patient1Id = (
    await query<{ id: string }>(
      `INSERT INTO patients (user_id, mrn, first_name, last_name, date_of_birth, sex, phone, email, address, emergency_contact)
       VALUES ($1, 'MRN-10001', 'Samira', 'Al-Mansoor', '1988-04-12', 'F', '+1-555-0101', 'patient@medicore.local', '100 Synthetic Ave', 'Tariq Al-Mansoor +1-555-0199')
       RETURNING id`,
      [patient1UserId],
    )
  ).rows[0].id;

  const patient2Id = (
    await query<{ id: string }>(
      `INSERT INTO patients (user_id, mrn, first_name, last_name, date_of_birth, sex, phone, email, address, emergency_contact)
       VALUES ($1, 'MRN-10002', 'Jordan', 'Taylor', '1992-09-23', 'O', '+1-555-0102', 'patient2@medicore.local', '200 Demo Blvd', 'Casey Taylor +1-555-0198')
       RETURNING id`,
      [patient2UserId],
    )
  ).rows[0].id;

  // 6. Consents
  for (const scope of ['clinical_records', 'lab_sharing', 'fhir_exchange', 'notifications']) {
    await query(
      `INSERT INTO consents (patient_id, scope, status, granted_by, reason)
       VALUES ($1, $2, 'granted', $3, 'Initial synthetic onboarding consent')`,
      [patient1Id, scope, patient1UserId],
    );
  }
  await query(
    `INSERT INTO consents (patient_id, scope, status, granted_by, reason)
     VALUES ($1, 'clinical_records', 'granted', $2, 'Initial synthetic onboarding consent')`,
    [patient2Id, patient2UserId],
  );

  // 7. Appointments
  const appt1Id = (
    await query<{ id: string }>(
      `INSERT INTO appointments (patient_id, provider_id, department_id, scheduled_start, scheduled_end, timezone, status, reason, created_by)
       VALUES ($1, $2, $3, '2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z', 'UTC', 'completed', 'Annual cardiac checkup', $4)
       RETURNING id`,
      [patient1Id, doctor1Id, deptCardio, receptUserId],
    )
  ).rows[0].id;

  await query(
    `INSERT INTO appointments (patient_id, provider_id, department_id, scheduled_start, scheduled_end, timezone, status, reason, created_by)
     VALUES ($1, $2, $3, '2026-12-02T14:00:00Z', '2026-12-02T14:30:00Z', 'America/New_York', 'scheduled', 'Follow-up consultation', $4)`,
    [patient2Id, doctor2Id, deptGen, receptUserId],
  );

  // 8. Encounter, Diagnosis, Prescription, Lab Order/Result, Invoice
  const enc1Id = (
    await query<{ id: string }>(
      `INSERT INTO encounters (appointment_id, patient_id, provider_id, status, chief_complaint, vitals_json, clinical_notes, started_at, ended_at)
       VALUES ($1, $2, $3, 'completed', 'Routine checkup', '{"bp":"120/78","hr":72,"temp_c":36.7}'::jsonb, 'Synthetic normal exam', '2026-12-01T10:02:00Z', '2026-12-01T10:28:00Z')
       RETURNING id`,
      [appt1Id, patient1Id, doctor1Id],
    )
  ).rows[0].id;

  await query(
    `INSERT INTO diagnoses (encounter_id, patient_id, icd10_code, description, severity, recorded_by)
     VALUES ($1, $2, 'Z00.00', 'Encounter for general adult medical examination without abnormal findings', 'mild', $3)`,
    [enc1Id, patient1Id, doctor1UserId],
  );

  await query(
    `INSERT INTO prescriptions (encounter_id, patient_id, prescriber_id, medication_name, dosage, frequency, duration_days, status, notes)
     VALUES ($1, $2, $3, 'Vitamin D3 (Synthetic)', '1000 IU', 'Once daily', 30, 'ordered', 'Synthetic wellness supplement')`,
    [enc1Id, patient1Id, doctor1Id],
  );

  const labOrderId = (
    await query<{ id: string }>(
      `INSERT INTO lab_orders (encounter_id, patient_id, ordered_by, test_code, test_name, priority, status)
       VALUES ($1, $2, $3, 'CBC', 'Complete Blood Count', 'routine', 'completed')
       RETURNING id`,
      [enc1Id, patient1Id, doctor1Id],
    )
  ).rows[0].id;

  await query(
    `INSERT INTO lab_results (lab_order_id, patient_id, recorded_by, value, unit, reference_range, abnormal_flag, notes)
     VALUES ($1, $2, $3, '13.8', 'g/dL', '12.0 - 15.5', 'normal', 'Synthetic hemoglobin result')`,
    [labOrderId, patient1Id, labUserId],
  );

  await query(
    `INSERT INTO invoices (patient_id, encounter_id, invoice_number, amount_cents, currency, status, line_items, issued_at, created_by)
     VALUES ($1, $2, 'INV-2026-0001', 15000, 'USD', 'issued', '[{"description":"Cardiology Consultation","amount_cents":12000},{"description":"CBC Lab Panel","amount_cents":3000}]'::jsonb, NOW(), $3)`,
    [patient1Id, enc1Id, billingUserId],
  );

  await query(
    `INSERT INTO audit_logs (actor_id, actor_role, action, resource_type, resource_id, patient_id, request_id, outcome, metadata)
     VALUES ($1, 'hospital_administrator', 'seed.initialized', 'system', 'seed', NULL, 'seed-init', 'allow', '{"synthetic":true}'::jsonb)`,
    [adminId],
  );
}

if (require.main === module) {
  seedDatabase()
    .then(async () => {
      console.log('Seed completed (synthetic data)');
      await closeDb();
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await closeDb();
      process.exit(1);
    });
}
