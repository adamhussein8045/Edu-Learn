import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db';
import { getSupabaseAdmin, isSupabaseServerEnabled } from './supabase';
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

export function verifyAuthToken(token: string): TokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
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

async function resolveUserFromToken(token: string): Promise<AuthenticatedUser | null> {
  const admin = getSupabaseAdmin();
  if (admin) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return null;
    const { data: profile } = await admin
      .from('profiles')
      .select('id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, avatar_url, bio, created_at, last_sign_in_at, deleted_at')
      .eq('id', data.user.id)
      .maybeSingle();

    if (!profile || profile.deleted_at) return null;
    return {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role as UserRole,
      accountTypeLabel: profile.account_type_label,
      teacherStatus: profile.teacher_status,
      accountStatus: (profile.account_status as AuthenticatedUser['accountStatus']) || 'active',
      xpTotal: profile.xp_total || 0,
      avatarUrl: profile.avatar_url || null,
      bio: profile.bio || '',
      createdAt: profile.created_at,
      lastSignInAt: profile.last_sign_in_at || data.user.last_sign_in_at || null,
    };
  }

  const payload = verifyAuthToken(token);
  if (!payload) return null;
  return loadUserById(payload.sub);
}

export function extractTokenFromHeader(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim();
}

export async function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractTokenFromHeader(req);
    if (token) {
      const user = await resolveUserFromToken(token);
      if (user && user.accountStatus === 'active') {
        req.user = user;
        const admin = getSupabaseAdmin();
        if (admin) {
          await admin.from('profiles').update({ is_online: true, last_seen_at: new Date().toISOString() }).eq('id', user.id);
        } else {
          db.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);
        }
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
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const user = await resolveUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session token' });
      return;
    }
    if (user.accountStatus === 'suspended' || user.accountStatus === 'inactive') {
      res.status(403).json({
        error: user.accountStatus === 'suspended' ? 'This account has been suspended' : 'This account is inactive',
      });
      return;
    }
    req.user = user;
    const admin = getSupabaseAdmin();
    if (admin) {
      await admin.from('profiles').update({ is_online: true, last_seen_at: new Date().toISOString() }).eq('id', user.id);
    } else {
      db.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);
    }
    next();
  } catch {
    res.status(401).json({ error: 'Authentication check failed' });
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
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
    void admin.from('audit_logs').insert({
      actor_id: actorId,
      action,
      target_type: targetType,
      target_id: targetId,
      details_json: details,
      created_at: new Date().toISOString(),
    });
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
        const { data: existing } = await admin
          .from('xp_transactions')
          .select('id')
          .eq('user_id', userId)
          .eq('action_key', actionKey)
          .eq('source_ref', sourceRef)
          .maybeSingle();
        if (existing) return;
        await admin.from('xp_transactions').insert({
          user_id: userId,
          action_key: actionKey,
          xp_amount: xpAmount,
          source_ref: sourceRef,
        });
        const { data: prof } = await admin.from('profiles').select('xp_total').eq('id', userId).maybeSingle();
        await admin.from('profiles').update({ xp_total: (prof?.xp_total || 0) + xpAmount }).eq('id', userId);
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
    void admin.from('notifications').insert({
      user_id: userId,
      title_ar: titleAr,
      title_en: titleEn,
      body_ar: bodyAr,
      body_en: bodyEn,
      is_read: false,
      created_at: new Date().toISOString(),
    });
    return;
  }
  db.prepare(
    'INSERT INTO notifications (id, user_id, title_ar, title_en, body_ar, body_en, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
  ).run(crypto.randomUUID(), userId, titleAr, titleEn, bodyAr, bodyEn, new Date().toISOString());
}
