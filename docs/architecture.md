# MediCore Architecture & Data Model

## 1. Service Boundaries & Data Ownership

| Service | Port | Responsibility | Owned Data |
|---------|------|----------------|------------|
| **Next.js Frontend** (`frontend/`) | 3000 | Role-based UI, client-side Zod validation, TanStack Query | Session state only |
| **Express Backend API** (`backend/`) | 4000 | Auth (JWT + refresh revocation), RBAC, IDOR/consent enforcement, workflow state machine, FHIR R4 exchange, notifications, OpenAPI | PostgreSQL system of record (all 17 tables) |
| **Python FastAPI Service** (`python-service/`) | 8000 | Synthetic dataset validation, unit checks, operational analytics (no clinical diagnoses/treatment advice) | Stateless compute |
| **PostgreSQL / PGlite** | 5432 / in-process | Relational clinical & operational data, transactions, row locks | Persistent storage |
| **Redis / In-Memory Fallback** | 6379 / in-process | Notification job queue & caching | Ephemeral / queue state |

## 2. System & Data-Flow Diagram

```mermaid
flowchart LR
  U["Role-Based User (7 Roles)"] -->|"HTTPS / Next.js"| FE["Next.js App Router (3000)"]
  FE -->|"REST + Bearer JWT"| API["Express API v1 (4000)"]
  FE -->|"Operational Analytics"| PY["FastAPI Analytics (8000)"]
  API -->|"Transactions + Row Locks"| DB[("PostgreSQL")]
  API -->|"Idempotent Jobs"| Q[("Redis / Queue")]
  API -->|"FHIR R4 Bundle"| FHIR["FHIR Endpoint / Mock"]
```

## 3. Database Entity-Relationship Diagram

```mermaid
erDiagram
  USERS ||--o| STAFF_PROFILES : "has"
  USERS ||--o| PATIENTS : "linked_to"
  USERS ||--o{ REFRESH_TOKENS : "owns"
  DEPARTMENTS ||--o{ STAFF_PROFILES : "contains"
  STAFF_PROFILES ||--o{ PROVIDER_SCHEDULES : "defines"
  PATIENTS ||--o{ CONSENTS : "grants"
  PATIENTS ||--o{ APPOINTMENTS : "books"
  STAFF_PROFILES ||--o{ APPOINTMENTS : "serves"
  APPOINTMENTS ||--o| ENCOUNTERS : "initiates"
  ENCOUNTERS ||--o{ DIAGNOSES : "records"
  ENCOUNTERS ||--o{ PRESCRIPTIONS : "orders"
  ENCOUNTERS ||--o{ LAB_ORDERS : "orders"
  LAB_ORDERS ||--o| LAB_RESULTS : "produces"
  PATIENTS ||--o{ INVOICES : "billed"
  USERS ||--o{ AUDIT_LOGS : "audited"
```

## 4. Key Engineering Trade-offs
- **Raw parameterized SQL (`pg` / `PGlite`) vs ORM**: Chosen for explicit transaction boundaries (`SELECT ... FOR UPDATE` on provider rows to prevent overlapping doctor appointments) and zero ORM abstraction overhead.
- **Local PGlite & in-memory queue fallback**: Allows zero-dependency local execution on Windows via `.bat` scripts while `docker-compose.yml` runs full `postgres:16-alpine` and `redis:7-alpine`.
