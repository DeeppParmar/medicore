import { NextFunction, Request, Response } from 'express';
import { recordAudit } from '../services/audit';
import { UserRole } from '../types/express';
import { AppError } from './errorHandler';

export type Permission =
  | 'patient:read_own'
  | 'patient:read_all'
  | 'patient:create'
  | 'patient:update'
  | 'provider:manage_schedule'
  | 'appointment:read_own'
  | 'appointment:read_all'
  | 'appointment:create'
  | 'appointment:update_status'
  | 'appointment:cancel_own'
  | 'encounter:read_own'
  | 'encounter:read_all'
  | 'encounter:create'
  | 'encounter:update'
  | 'diagnosis:create'
  | 'prescription:read_own'
  | 'prescription:read_all'
  | 'prescription:create'
  | 'prescription:update_status'
  | 'lab_order:read_own'
  | 'lab_order:read_all'
  | 'lab_order:create'
  | 'lab_order:update_status'
  | 'lab_result:record'
  | 'invoice:read_own'
  | 'invoice:read_all'
  | 'invoice:create'
  | 'invoice:update_status'
  | 'consent:read_own'
  | 'consent:read_all'
  | 'consent:manage'
  | 'audit:read'
  | 'fhir:export'
  | 'notification:manage';

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  patient: [
    'patient:read_own',
    'patient:update',
    'appointment:read_own',
    'appointment:create',
    'appointment:cancel_own',
    'encounter:read_own',
    'prescription:read_own',
    'lab_order:read_own',
    'invoice:read_own',
    'consent:read_own',
    'consent:manage',
  ],
  receptionist: [
    'patient:read_all',
    'patient:create',
    'patient:update',
    'provider:manage_schedule',
    'appointment:read_all',
    'appointment:create',
    'appointment:update_status',
    'invoice:read_all',
    'consent:read_all',
    'consent:manage',
    'notification:manage',
  ],
  doctor: [
    'patient:read_all',
    'patient:create',
    'provider:manage_schedule',
    'appointment:read_all',
    'appointment:create',
    'appointment:update_status',
    'encounter:read_all',
    'encounter:create',
    'encounter:update',
    'diagnosis:create',
    'prescription:read_all',
    'prescription:create',
    'prescription:update_status',
    'lab_order:read_all',
    'lab_order:create',
    'lab_order:update_status',
    'consent:read_all',
    'fhir:export',
  ],
  nurse: [
    'patient:read_all',
    'patient:create',
    'appointment:read_all',
    'appointment:create',
    'appointment:update_status',
    'encounter:read_all',
    'encounter:create',
    'encounter:update',
    'prescription:read_all',
    'prescription:update_status',
    'lab_order:read_all',
    'lab_order:create',
    'lab_order:update_status',
    'consent:read_all',
    'fhir:export',
  ],
  laboratory_technician: [
    'lab_order:read_all',
    'lab_order:update_status',
    'lab_result:record',
  ],
  billing_officer: [
    'patient:read_all',
    'invoice:read_all',
    'invoice:create',
    'invoice:update_status',
  ],
  hospital_administrator: [
    'patient:read_all',
    'patient:create',
    'patient:update',
    'provider:manage_schedule',
    'appointment:read_all',
    'appointment:create',
    'appointment:update_status',
    'encounter:read_all',
    'encounter:create',
    'prescription:read_all',
    'lab_order:read_all',
    'invoice:read_all',
    'invoice:create',
    'invoice:update_status',
    'consent:read_all',
    'consent:manage',
    'audit:read',
    'fhir:export',
    'notification:manage',
  ],
};

export function getPermissionsForRole(role: UserRole): Permission[] {
  return [...(ROLE_PERMISSIONS[role] || [])];
}

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[role] || []).includes(permission);
}

export function requirePermission(...anyOf: Permission[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }

    const allowed = anyOf.some((perm) => hasPermission(req.user!.role, perm));
    if (!allowed) {
      await recordAudit({
        actorId: req.user.id,
        actorRole: req.user.role,
        action: 'permission.deny',
        resourceType: 'endpoint',
        resourceId: req.originalUrl,
        requestId: req.requestId,
        outcome: 'deny',
        metadata: { requiredPermissions: anyOf },
      });
      next(new AppError(403, 'FORBIDDEN', `Missing required permission: ${anyOf.join(' or ')}`));
      return;
    }

    next();
  };
}
