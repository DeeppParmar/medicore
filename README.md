# MediCore — Hospital, Appointment & Patient Care Management Platform

> **Synthetic Data Only**: All accounts, patients, clinical notes, lab results, and invoices are synthetic. Do not use real patient or financial data.

## Prerequisites
- **Node.js** 22+ and **npm** 10+
- **Python** 3.13+
- Optional: **Docker** & **Docker Compose** (for containerized Postgres/Redis stack)

## Quick Start (Windows `.bat` Scripts)
1. **One-click run** (auto-uses Docker Compose if Docker is running, otherwise runs locally with PGlite + Python Uvicorn + Node/Next):
   ```bat
   run.bat
   ```
2. **Or step-by-step**:
   - `setup.bat` — installs dependencies, builds, runs DB migrations & synthetic seed
   - `start.bat` — starts Backend (`:4000`), Python Uvicorn (`:8000`), Frontend (`:3000`)
   - `test.bat` — runs all automated tests (Backend, Python, Frontend)
   - `stop.bat` — stops local service windows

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
