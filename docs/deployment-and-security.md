# MediCore Deployment, Security & Operations (Assessment 14)

## 1. HTTPS & Network Isolation
- Public ingress terminates TLS at `infra/Caddyfile` (or cloud load balancer) and forwards only to `frontend:3000`, `backend:4000`, and `python-analytics:8000`.
- `postgres` and `redis` reside strictly on the Docker `internal: true` network with no host port exposure in production.
- All containers run as non-root `medicore` users.

## 2. Secret Management
- Never commit `.env`. Only `.env.example` with placeholders is tracked.
- `docker-compose.yml` requires `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` from environment/secret manager.

## 3. Backups, Restore Validation & Audit Retention
- Run `infra/backup-restore.ps1` (local) or `pg_dump` (PostgreSQL) on a daily schedule.
- Restore validation is verified by extracting/restoring into an isolated target before marking a backup valid.
- `audit_logs` records are append-only in normal operation and retained per institutional policy (minimum 365 days in production).

## 4. Monitoring & Health Endpoints
- Backend: `GET /health`, `GET /ready` (verifies DB connectivity), `GET /metrics` (request & error counts).
- Python Analytics: `GET /health`, `GET /ready`, `GET /metrics`.
- Structured JSON logs include `requestId` (`X-Request-Id` header) without logging credentials or sensitive clinical payloads.

## 5. Documented Incident Contacts (Synthetic)
- **Primary On-Call Engineering**: `oncall-eng@medicore.local`
- **Security & Privacy Officer**: `security@medicore.local`
- **Database / Infrastructure Lead**: `infra@medicore.local`
