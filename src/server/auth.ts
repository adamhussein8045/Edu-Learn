import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db';
import { getSupabaseAdmin, isSupabaseServerEnabled } from './supabase';
import { logServerError, sendSmartError } from './errorHandler';
import {
  classifySupabaseGetUserError,
  isMissingColumnPostgrestError,
  normalizeRole,
} from '../shared/authHelpers';
import type { UserRole } from '../shared/types';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export interface TokenPayload {
  sub: string;
  role: UserRole;
  exp: number;
}

export function signAuthToken(userId: string, role: UserRole, ttlSeconds = 60 * 60 * 24 * 7): string {
  const payload: TokenPayload = {
    sub: userId,
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export type LocalTokenCheckResult =
  | { status: 'ok'; payload: TokenPayload }
  | { status: 'expired' }
  | { status: 'invalid' };

export function verifyAuthTokenDetailed(token: string): LocalTokenCheckResult {
  if (!token || !token.includes('.')) return { status: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 2) return { status: 'invalid' };
  const [encoded, sig] = parts;
  if (!encoded || !sig) return { status: 'invalid' };
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { status: 'invalid' };
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.exp) return { status: 'invalid' };
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return { status: 'expired' };
    }
    return { status: 'ok', payload: parsed };
  } catch {
    return { status: 'invalid' };
  }
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const checked = verifyAuthTokenDetailed(token);
  return checked.status === 'ok' ? checked.payload : null;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  accountTypeLabel: string;
  teacherStatus: string;
  accountStatus: 'active' | 'inactive' | 'suspended';
  xpTotal: number;
  avatarUrl: string | null;
  bio: string;
  createdAt: string;
  lastSignInAt?: string | null;
}

export interface AuthedRequest extends Request {
  user?: AuthenticatedUser;
}

export function loadUserById(userId: string): AuthenticatedUser | null {
  if (isSupabaseServerEnabled()) return null;
  const row = db
    .prepare(
      'SELECT id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, avatar_url, bio, created_at, last_sign_in_at, deleted_at FROM users WHERE id = ?'
    )
    .get(userId) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        account_type_label: string;
        teacher_status: string;
        account_status?: 'active' | 'inactive' | 'suspended';
        xp_total: number;
        avatar_url: string | null;
        bio: string;
        created_at: string;
        last_sign_in_at?: string | null;
        deleted_at?: string | null;
      }
    | undefined;
  if (!row || row.deleted_at) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    accountTypeLabel: row.account_type_label,
    teacherStatus: row.teacher_status,
    accountStatus: row.account_status || 'active',
    xpTotal: row.xp_total,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    createdAt: row.created_at,
    lastSignInAt: row.last_sign_in_at || null,
  };
}

export type TokenResolutionResult =
  | { status: 'ok'; user: AuthenticatedUser }
  | { status: 'expired' }
  | { status: 'invalid' }
  | { status: 'profile_missing' }
  | { status: 'service_error'; error: unknown };

export async function resolveUserFromToken(token: string): Promise<TokenResolutionResult> {
  const admin = getSupabaseAdmin();
  if (admin) {
    let authUser: { id: string; email?: string; last_sign_in_at?: string | null } | null = null;
    try {
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data?.user) {
        const kind = classifySupabaseGetUserError(error);
        if (kind === 'service_error') {
          return { status: 'service_error', error: error || new Error('Supabase auth service unavailable') };
        }
        return { status: kind };
      }
      authUser = data.user;
    } catch (err) {
      return { status: 'service_error', error: err };
    }

    try {
      let { data: profile, error: profErr } = await admin
        .from('profiles')
        .select(
          'id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, avatar_url, bio, created_at, last_sign_in_at, deleted_at'
        )
        .eq('id', authUser.id)
        .maybeSingle();

      // Schema resilience if optional 0002 columns are absent on a legacy schema
      if (profErr && isMissingColumnPostgrestError(profErr)) {
        const fallback = await admin
          .from('profiles')
          .select('id, email, full_name, role, account_type_label, teacher_status, xp_total, avatar_url, bio, created_at')
          .eq('id', authUser.id)
          .maybeSingle();
        profile = fallback.data as typeof profile;
        profErr = fallback.error;
      }

      if (profErr) {
        return { status: 'service_error', error: profErr };
      }

      if (!profile) {
        return { status: 'profile_missing' };
      }
      if (profile.deleted_at) {
        return { status: 'invalid' };
      }

      let resolvedRole = normalizeRole(profile.role);
      if (!resolvedRole) {
        const { data: roleRows } = await admin
          .from('user_roles')
          .select('role')
          .eq('user_id', profile.id);
        const candidates = (roleRows || [])
          .map((r: { role?: unknown }) => normalizeRole(r.role))
          .filter((r): r is UserRole => Boolean(r));
        if (candidates.includes('super_admin')) resolvedRole = 'super_admin';
        else if (candidates.includes('admin')) resolvedRole = 'admin';
        else resolvedRole = candidates[0] || 'student';
      }

      return {
        status: 'ok',
        user: {
          id: profile.id,
          email: profile.email || authUser.email || '',
          fullName: profile.full_name || authUser.email || 'User',
          role: resolvedRole,
          accountTypeLabel: profile.account_type_label || 'student',
          teacherStatus: profile.teacher_status || 'none',
          accountStatus: (profile.account_status as AuthenticatedUser['accountStatus']) || 'active',
          xpTotal: profile.xp_total || 0,
          avatarUrl: profile.avatar_url || null,
          bio: profile.bio || '',
          createdAt: profile.created_at,
          lastSignInAt: profile.last_sign_in_at || authUser.last_sign_in_at || null,
        },
      };
    } catch (err) {
      return { status: 'service_error', error: err };
    }
  }

  const checked = verifyAuthTokenDetailed(token);
  if (checked.status === 'expired') return { status: 'expired' };
  if (checked.status === 'invalid') return { status: 'invalid' };

  const localUser = loadUserById(checked.payload.sub);
  if (!localUser) return { status: 'profile_missing' };
  return { status: 'ok', user: localUser };
}

export function extractTokenFromHeader(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const trimmed = auth.slice(7).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function touchUserOnlineNonBlocking(userId: string): void {
  const now = new Date().toISOString();
  const admin = getSupabaseAdmin();
  if (admin) {
    void Promise.resolve(
      admin.from('profiles').update({ is_online: true, last_seen_at: now }).eq('id', userId)
    ).catch(() => {});
    return;
  }
  try {
    db.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?').run(now, userId);
  } catch {
    // Non-critical presence update failure must not break auth
  }
}

export async function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractTokenFromHeader(req);
    if (token) {
      const resolved = await resolveUserFromToken(token);
      if (resolved.status === 'ok' && resolved.user.accountStatus === 'active') {
        req.user = resolved.user;
        touchUserOnlineNonBlocking(resolved.user.id);
      }
    }
  } catch {
    // Ignore optional auth resolution error
  }
  next();
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractTokenFromHeader(req);
    if (!token) {
      sendSmartError(res, 401, 'AUTH_REQUIRED');
      return;
    }

    const resolved = await resolveUserFromToken(token);
    if (resolved.status === 'service_error') {
      logServerError('requireAuth:service', resolved.error, req);
      sendSmartError(res, 503, 'SERVICE_UNAVAILABLE');
      return;
    }
    if (resolved.status === 'profile_missing') {
      sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
      return;
    }
    if (resolved.status === 'expired' || resolved.status === 'invalid') {
      sendSmartError(res, 401, 'SESSION_EXPIRED');
      return;
    }

    const { user } = resolved;
    if (user.accountStatus === 'suspended') {
      sendSmartError(res, 403, 'ACCOUNT_SUSPENDED');
      return;
    }
    if (user.accountStatus === 'inactive') {
      sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
      return;
    }

    req.user = user;
    touchUserOnlineNonBlocking(user.id);
    next();
  } catch (err) {
    logServerError('requireAuth', err, req);
    sendSmartError(res, 503, 'SERVICE_UNAVAILABLE');
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      sendSmartError(res, 401, 'AUTH_REQUIRED');
      return;
    }
    if (!roles.includes(req.user.role)) {
      sendSmartError(res, 403, 'PERMISSION_DENIED');
      return;
    }
    next();
  };
}

// Sliding-window rate limiter
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (timestamps.length >= maxRequests) {
    rateBuckets.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return true;
}

export function recordAuditLog(
  actorId: string | null,
  action: string,
  targetType: string,
  targetId: string | null,
  details: Record<string, unknown> = {}
): void {
  const admin = getSupabaseAdmin();
  if (admin) {
    void Promise.resolve(
      admin.from('audit_logs').insert({
        actor_id: actorId,
        action,
        target_type: targetType,
        target_id: targetId,
        details_json: details,
        created_at: new Date().toISOString(),
      })
    )
      .then(({ error }) => {
        if (error) logServerError(`audit_logs:${action}`, error, undefined, 'warn');
      })
      .catch((err) => logServerError(`audit_logs:${action}`, err, undefined, 'warn'));
    return;
  }
  db.prepare(
    'INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(),
    actorId,
    action,
    targetType,
    targetId,
    JSON.stringify(details),
    new Date().toISOString()
  );
}

/**
 * Server-authoritative idempotent XP award (prevents duplicate rewards and client tampering).
 */
export function awardXpServerSide(
  userId: string,
  actionKey: string,
  xpAmount: number,
  sourceRef: string,
  descriptionAr: string,
  descriptionEn: string
): boolean {
  if (xpAmount <= 0) return false;
  if (isSupabaseServerEnabled()) {
    const admin = getSupabaseAdmin();
    if (admin) {
      void (async () => {
        try {
          const { data: existing, error: selErr } = await admin
            .from('xp_transactions')
            .select('id')
            .eq('user_id', userId)
            .eq('action_key', actionKey)
            .eq('source_ref', sourceRef)
            .maybeSingle();
          if (selErr) {
            logServerError(`xp:check:${actionKey}`, selErr, undefined, 'warn');
            return;
          }
          if (existing) return;
          const { error: insErr } = await admin.from('xp_transactions').insert({
            user_id: userId,
            action_key: actionKey,
            xp_amount: xpAmount,
            source_ref: sourceRef,
          });
          if (insErr) {
            if (String((insErr as { code?: string }).code || '') !== '23505') {
              logServerError(`xp:insert:${actionKey}`, insErr, undefined, 'warn');
            }
            return;
          }
          const { data: prof, error: profErr } = await admin
            .from('profiles')
            .select('xp_total')
            .eq('id', userId)
            .maybeSingle();
          if (profErr) {
            logServerError(`xp:profile_read:${actionKey}`, profErr, undefined, 'warn');
            return;
          }
          const { error: updErr } = await admin
            .from('profiles')
            .update({ xp_total: (prof?.xp_total || 0) + xpAmount })
            .eq('id', userId);
          if (updErr) {
            logServerError(`xp:profile_update:${actionKey}`, updErr, undefined, 'warn');
          }
        } catch (err) {
          logServerError(`xp:award:${actionKey}`, err, undefined, 'warn');
        }
      })();
    }
    return true;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM xp_transactions WHERE user_id = ? AND action_key = ? AND source_ref = ?')
      .get(userId, actionKey, sourceRef);
    if (existing) return false;

    db.prepare(
      'INSERT INTO xp_transactions (id, user_id, action_key, xp_amount, source_ref, description_ar, description_en, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), userId, actionKey, xpAmount, sourceRef, descriptionAr, descriptionEn, now);

    db.prepare('UPDATE users SET xp_total = xp_total + ?, updated_at = ? WHERE id = ?').run(
      xpAmount,
      now,
      userId
    );
    return true;
  });
  return tx();
}

export function createNotification(
  userId: string,
  titleAr: string,
  titleEn: string,
  bodyAr: string,
  bodyEn: string
): void {
  const admin = getSupabaseAdmin();
  if (admin) {
    void Promise.resolve(
      admin.from('notifications').insert({
        user_id: userId,
        title_ar: titleAr,
        title_en: titleEn,
        body_ar: bodyAr,
        body_en: bodyEn,
        is_read: false,
        created_at: new Date().toISOString(),
      })
    )
      .then(({ error }) => {
        if (error) logServerError('notification:insert', error, undefined, 'warn');
      })
      .catch((err) => logServerError('notification:insert', err, undefined, 'warn'));
    return;
  }
  db.prepare(
    'INSERT INTO notifications (id, user_id, title_ar, title_en, body_ar, body_en, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
  ).run(crypto.randomUUID(), userId, titleAr, titleEn, bodyAr, bodyEn, new Date().toISOString());
}
