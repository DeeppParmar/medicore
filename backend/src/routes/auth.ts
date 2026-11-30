import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config';
import { query } from '../db/client';
import { authenticate } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { getPermissionsForRole, requirePermission, ROLE_PERMISSIONS } from '../middleware/permissions';
import { recordAudit } from '../services/audit';
import { UserRole } from '../types/express';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function issueTokens(user: {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  staff_profile_id: string | null;
  patient_id: string | null;
}) {
  const accessToken = jwt.sign(
    {
      sub: user.id,
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      staffProfileId: user.staff_profile_id,
      patientId: user.patient_id,
    },
    config.jwtAccessSecret,
    { expiresIn: config.jwtAccessTtl as jwt.SignOptions['expiresIn'] },
  );

  const rawRefresh = crypto.randomBytes(40).toString('hex');
  const tokenHash = hashToken(rawRefresh);
  const expiresAt = new Date(Date.now() + config.jwtRefreshTtlDays * 86400 * 1000).toISOString();

  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [user.id, tokenHash, expiresAt],
  );

  return { accessToken, refreshToken: rawRefresh };
}

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const userRes = await query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role: UserRole;
      is_active: boolean;
      staff_profile_id: string | null;
      patient_id: string | null;
    }>(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.role, u.is_active,
              sp.id AS staff_profile_id, p.id AS patient_id
       FROM users u
       LEFT JOIN staff_profiles sp ON sp.user_id = u.id
       LEFT JOIN patients p ON p.user_id = u.id
       WHERE LOWER(u.email) = LOWER($1)`,
      [body.email],
    );

    const user = userRes.rows[0];
    if (!user || !user.is_active || !(await bcrypt.compare(body.password, user.password_hash))) {
      await recordAudit({
        actorRole: 'anonymous',
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: body.email,
        requestId: req.requestId,
        outcome: 'deny',
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const tokens = await issueTokens(user);
    await recordAudit({
      actorId: user.id,
      actorRole: user.role,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      patientId: user.patient_id,
      requestId: req.requestId,
      outcome: 'allow',
    });

    res.json({
      ...tokens,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        staffProfileId: user.staff_profile_id,
        patientId: user.patient_id,
        permissions: getPermissionsForRole(user.role),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const body = refreshSchema.parse(req.body);
    const tokenHash = hashToken(body.refreshToken);

    const rtRes = await query<{
      id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash],
    );

    const record = rtRes.rows[0];
    if (!record || record.revoked_at || new Date(record.expires_at).getTime() <= Date.now()) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid, expired, or revoked');
    }

    await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [record.id]);

    const userRes = await query<{
      id: string;
      email: string;
      full_name: string;
      role: UserRole;
      staff_profile_id: string | null;
      patient_id: string | null;
    }>(
      `SELECT u.id, u.email, u.full_name, u.role, sp.id AS staff_profile_id, p.id AS patient_id
       FROM users u
       LEFT JOIN staff_profiles sp ON sp.user_id = u.id
       LEFT JOIN patients p ON p.user_id = u.id
       WHERE u.id = $1 AND u.is_active = TRUE`,
      [record.user_id],
    );
    const user = userRes.rows[0];
    if (!user) throw new AppError(401, 'UNAUTHORIZED', 'User not active');

    const tokens = await issueTokens(user);
    res.json(tokens);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    const body = refreshSchema.parse(req.body);
    await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1`, [
      hashToken(body.refreshToken),
    ]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, (req, res) => {
  res.json({
    user: {
      ...req.user,
      permissions: getPermissionsForRole(req.user!.role),
    },
  });
});

router.get('/permissions', authenticate, requirePermission('audit:read'), (_req, res) => {
  res.json({ data: ROLE_PERMISSIONS });
});

export default router;
