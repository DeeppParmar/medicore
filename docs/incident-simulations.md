# MediCore Healthcare Incident Simulations (Assessment 15)

| # | Incident Scenario | Root Cause & Detection | Mitigation & Regression Control |
|---|-------------------|------------------------|---------------------------------|
| 1 | **Unauthorized record access (IDOR / revoked consent)** | Patient A requests `/api/v1/patients/:patientB` or clinician reads encounter after `clinical_records` consent revoked. | `ensurePatientAccess` returns `403` and logs `idor.blocked` / `consent.denied.*` in `audit_logs`. Covered in `backend/src/tests/api.test.ts`. |
| 2 | **Overlapping doctor appointment conflict** | Two concurrent booking requests target the same provider & time window. | `POST /api/v1/appointments` locks `staff_profiles` row with `SELECT ... FOR UPDATE` inside a transaction and returns `409 APPOINTMENT_CONFLICT` (or `waitlisted` if `waitlistOnConflict: true`). Covered in `api.test.ts`. |
| 3 | **Delayed / failed notifications** | Sandbox notification gateway times out. | `enqueueNotification` uses `idempotency_key`, retries up to 3 attempts, records `failed` + `last_error` in `notification_jobs`, and exposes `POST /api/v1/notifications/:id/retry` for recovery. |
| 4 | **Database outage** | PostgreSQL becomes unreachable. | `GET /ready` returns `503 { status: "not_ready", db: false }` so load balancers stop routing traffic; `errorHandler` returns safe `500 INTERNAL_ERROR` with `requestId` and no stack trace. |
| 5 | **Incorrect lab result association** | Lab tech submits result with a `patientId` that does not match the `lab_orders.patient_id`. | `POST /api/v1/labs/orders/:id/result` verifies `order.patient_id === body.patientId` inside a transaction and rejects with `409 PATIENT_MISMATCH`. Covered in `api.test.ts`. |
