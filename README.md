# MediCore — Hospital, Appointment & Patient Care Management Platform

> **Synthetic Data Only**: All accounts, patients, clinical notes, lab results, and invoices are synthetic. Do not use real patient or financial data.

## Prerequisites
- **Node.js** 22+ and **npm** 10+
- **Python** 3.13+
- Optional: **Docker** & **Docker Compose** (for containerized Postgres/Redis stack)

## Quick Start (Windows `.bat` Scripts)
1. **Setup** (installs dependencies, runs DB migrations & synthetic seed):
   ```bat
   setup.bat
   ```
2. **Start all services** (Backend `:4000`, Python Analytics `:8000`, Frontend `:3000`):
   ```bat
   start.bat
   ```
   - Frontend UI: http://localhost:3000
   - Backend Swagger/OpenAPI Docs: http://localhost:4000/api/docs
   - Python FastAPI Docs: http://localhost:8000/docs
3. **Run all automated tests**:
   ```bat
   test.bat
   ```
4. **Stop local services**:
   ```bat
   stop.bat
   ```

## Synthetic Demo Accounts (Password: `MediCorePass123!`)
| Role | Email |
|------|-------|
| Patient | `patient@medicore.local` |
| Receptionist | `receptionist@medicore.local` |
| Doctor | `doctor@medicore.local` |
| Nurse | `nurse@medicore.local` |
| Laboratory Technician | `lab@medicore.local` |
| Billing Officer | `billing@medicore.local` |
| Hospital Administrator | `admin@medicore.local` |

## Documentation & Deliverables
- [Architecture, Service Boundaries & ER Diagram](docs/architecture.md)
- [Deployment, Security & Backup/Restore](docs/deployment-and-security.md)
- [Incident Simulations & Root Cause Runbooks](docs/incident-simulations.md)
- [Postman Collection](docs/medicore.postman_collection.json)
- OpenAPI Spec: `GET http://localhost:4000/api/openapi.json`

## Known Limitations / Mocked Integrations
- Local `.bat` execution uses embedded PostgreSQL (`@electric-sql/pglite`) and an in-memory notification queue fallback when `DATABASE_URL` / `REDIS_URL` are unset; `docker-compose.yml` uses `postgres:16-alpine` and `redis:7-alpine`.
- FHIR exchange defaults to the built-in local FHIR R4 mock (`/api/v1/fhir/mock`); email/SMS notifications use a sandbox delivery log in `notification_jobs`.
