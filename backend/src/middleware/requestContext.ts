import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { logInfo, metrics } from '../lib/logger';

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && incoming.trim().length > 0 ? incoming.trim() : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const start = Date.now();
  res.on('finish', () => {
    metrics.requestsTotal += 1;
    metrics.byStatus.set(res.statusCode, (metrics.byStatus.get(res.statusCode) || 0) + 1);
    if (res.statusCode >= 500) metrics.errorsTotal += 1;

    logInfo('http_request', {
      requestId,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs: Date.now() - start,
      actorId: req.user?.id ?? null,
    });
  });

  next();
}
