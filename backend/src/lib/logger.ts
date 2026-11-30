export const metrics = {
  requestsTotal: 0,
  errorsTotal: 0,
  byStatus: new Map<number, number>(),
  startedAt: new Date().toISOString(),
};

export function logInfo(event: string, data: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({ level: 'info', ts: new Date().toISOString(), event, ...data }));
}

export function logError(event: string, data: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === 'test') return;
  console.error(JSON.stringify({ level: 'error', ts: new Date().toISOString(), event, ...data }));
}
