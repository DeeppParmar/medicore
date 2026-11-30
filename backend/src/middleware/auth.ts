import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { query } from '../db/client';
import { recordAudit } from '../services/audit';
import { AuthUser, UserRole } from '../types/express';
import { AppError } from './errorHandler';

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    next(new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Bearer token'));
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = jwt.verify(token, config.jwtAccessSecret) as AuthUser & { sub: string };
    req.user = {
      id: payload.sub || payload.id,
      email: payload.email,
      fullName: payload.fullName,
      role: payload.role,
      staffProfileId: payload.staffProfileId ?? null,
      patientId: payload.patientId ?? null,
    };
    next();
  } catch {
    next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token'));
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      await recordAudit({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'rbac.deny',
        resourceType: 'endpoint',
        resourceId: req.originalUrl,
        requestId: req.requestId,
        outcome: 'deny',
        metadata: { requiredRoles: allowedRoles },
      });
      next(new AppError(403, 'FORBIDDEN', 'Insufficient role permissions'));
      return;
    }

    next();
  };
}

/**
 * Enforces record-level authorization (IDOR protection) and optional patient consent.
 */
export async function ensurePatientAccess(
  req: Request,
  patientId: string,
  requiredConsentScope?: 'clinical_records' | 'lab_sharing' | 'fhir_exchange' | 'notifications',
): Promise<void> {
  const user = req.user;
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');

  // Patient can only access their own record
  if (user.role === 'patient') {
    if (!user.patientId || user.patientId !== patientId) {
      await recordAudit({
        actorId: user.id,
        actorRole: user.role,
        action: 'idor.blocked',
        resourceType: 'patient',
        resourceId: patientId,
        patientId,
        requestId: req.requestId,
        outcome: 'deny',
      });
      throw new AppError(403, 'FORBIDDEN', 'Access denied to another patient record');
    }
    return;
  }

  // Non-patient staff: verify consent when accessing clinical/lab/FHIR records
  if (requiredConsentScope) {
    const consentRes = await query<{ status: string; granted_to_role: string | null }>(
      `SELECT status, granted_to_role FROM consents
       WHERE patient_id = $1 AND scope = $2
         AND (granted_to_role IS NULL OR granted_to_role = $3)
       ORDER BY updated_at DESC, created_at DESC
       LIMIT 1`,
      [patientId, requiredConsentScope, user.role],
    );
    const latestStatus = consentRes.rows[0]?.status;
    if (latestStatus !== 'granted') {
      await recordAudit({
        actorId: user.id,
        actorRole: user.role,
        action: `consent.denied.${requiredConsentScope}`,
        resourceType: 'consent',
        resourceId: patientId,
        patientId,
        requestId: req.requestId,
        outcome: 'deny',
      });
      throw new AppError(403, 'CONSENT_REQUIRED', `Patient has not granted ${requiredConsentScope} consent`);
    }
  }
}
