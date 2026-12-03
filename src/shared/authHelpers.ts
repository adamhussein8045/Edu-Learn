import type { UserRole } from './types';

export type TokenValidationStatus =
  | 'ok'
  | 'missing'
  | 'expired'
  | 'invalid'
  | 'profile_missing'
  | 'service_error';

export type AuthFailureReason = 'expired' | 'invalid' | 'network' | 'service_error';

export function decodeJwtPayload(token: string): { sub?: string; exp?: number; role?: string } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
    const jsonStr =
      typeof Buffer !== 'undefined'
        ? Buffer.from(base64 + pad, 'base64').toString('utf8')
        : atob(base64 + pad);
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    return {
      sub: typeof parsed.sub === 'string' ? parsed.sub : undefined,
      exp: typeof parsed.exp === 'number' ? parsed.exp : undefined,
      role: typeof parsed.role === 'string' ? parsed.role : undefined,
    };
  } catch {
    return null;
  }
}

export function isJwtExpiringSoon(
  token: string | null | undefined,
  bufferSeconds = 30,
  nowMs = Date.now()
): boolean {
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number') {
    return false;
  }
  const expiresAtMs = payload.exp * 1000;
  return expiresAtMs - bufferSeconds * 1000 <= nowMs;
}

export function classifySupabaseGetUserError(err: unknown): 'expired' | 'invalid' | 'service_error' {
  if (!err || typeof err !== 'object') return 'invalid';
  const obj = err as Record<string, unknown>;
  const status = typeof obj.status === 'number' ? obj.status : undefined;
  const msg = String(obj.message || obj.error_description || obj.error || '').toLowerCase();
  const code = String(obj.code || '').toLowerCase();

  if (
    status === 0 ||
    (status !== undefined && status >= 500) ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('timeout') ||
    msg.includes('upstream') ||
    msg.includes('service unavailable')
  ) {
    return 'service_error';
  }

  if (
    code === 'jwt_expired' ||
    msg.includes('jwt expired') ||
    msg.includes('token is expired') ||
    msg.includes('expired')
  ) {
    return 'expired';
  }

  if (
    status === 401 ||
    status === 403 ||
    msg.includes('invalid jwt') ||
    msg.includes('invalid token') ||
    msg.includes('bad_jwt') ||
    msg.includes('session_not_found') ||
    msg.includes('user from sub claim in jwt does not exist') ||
    msg.includes('unable to parse')
  ) {
    return 'invalid';
  }

  return 'invalid';
}

export function isMissingColumnPostgrestError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as Record<string, unknown>;
  const code = String(obj.code || '');
  const msg = String(obj.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || (msg.includes('column') && msg.includes('does not exist'));
}

export function isMissingTablePostgrestError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as Record<string, unknown>;
  const code = String(obj.code || '').toUpperCase();
  const msg = String(obj.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

export function normalizeRole(role: unknown): UserRole | null {
  const valid: ReadonlySet<string> = new Set([
    'student',
    'teacher',
    'parent',
    'teaching_assistant',
    'admin',
    'super_admin',
  ]);
  if (typeof role === 'string' && valid.has(role)) {
    return role as UserRole;
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

