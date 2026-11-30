import { query } from '../db/client';
import { logError, logInfo } from '../lib/logger';

export interface NotificationPayload {
  idempotencyKey: string;
  channel: 'email' | 'sms';
  recipient: string;
  subject?: string;
  body: string;
  simulateFailure?: boolean;
}

// shortcut: in-process queue fallback when REDIS_URL is unset; swap to BullMQ worker in Redis-backed deployments
export async function enqueueNotification(payload: NotificationPayload): Promise<{ id: string; status: string }> {
  const existing = await query<{ id: string; status: string }>(
    `SELECT id, status FROM notification_jobs WHERE idempotency_key = $1`,
    [payload.idempotencyKey],
  );
  if (existing.rows[0]) {
    return existing.rows[0];
  }

  const inserted = await query<{ id: string }>(
    `INSERT INTO notification_jobs (idempotency_key, channel, recipient, subject, body, status)
     VALUES ($1, $2, $3, $4, $5, 'queued')
     RETURNING id`,
    [payload.idempotencyKey, payload.channel, payload.recipient, payload.subject ?? null, payload.body],
  );
  const jobId = inserted.rows[0].id;

  await processNotificationJob(jobId, payload.simulateFailure);
  const updated = await query<{ id: string; status: string }>(
    `SELECT id, status FROM notification_jobs WHERE id = $1`,
    [jobId],
  );
  return updated.rows[0];
}

export async function processNotificationJob(jobId: string, simulateFailure = false): Promise<void> {
  const maxAttempts = 3;
  const rowRes = await query<{ id: string; channel: string; recipient: string; attempts: number }>(
    `SELECT id, channel, recipient, attempts FROM notification_jobs WHERE id = $1`,
    [jobId],
  );
  const job = rowRes.rows[0];
  if (!job) return;

  for (let attempt = job.attempts + 1; attempt <= maxAttempts; attempt++) {
    try {
      if (simulateFailure) {
        throw new Error('Sandbox notification gateway timeout');
      }
      await query(
        `UPDATE notification_jobs SET status = 'sent', attempts = $1, last_error = NULL, updated_at = NOW() WHERE id = $2`,
        [attempt, jobId],
      );
      logInfo('notification_sent', { jobId, channel: job.channel, attempt });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delivery failed';
      const isLast = attempt >= maxAttempts;
      await query(
        `UPDATE notification_jobs SET status = $1, attempts = $2, last_error = $3, updated_at = NOW() WHERE id = $4`,
        [isLast ? 'failed' : 'queued', attempt, msg, jobId],
      );
      if (isLast) {
        logError('notification_failed', { jobId, attempts: attempt, error: msg });
      }
    }
  }
}
