import { query } from '../db/client';

export interface AuditInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  patientId?: string | null;
  requestId?: string;
  outcome: 'allow' | 'deny' | 'error';
  metadata?: Record<string, unknown>;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  await query(
    `INSERT INTO audit_logs (actor_id, actor_role, action, resource_type, resource_id, patient_id, request_id, outcome, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
    [
      input.actorId ?? null,
      input.actorRole,
      input.action,
      input.resourceType,
      input.resourceId ?? null,
      input.patientId ?? null,
      input.requestId ?? null,
      input.outcome,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}
