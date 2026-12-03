import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import type { ZodError } from 'zod';
import {
  buildSmartErrorPayload,
  classifyRawError,
  formatZodIssueToLocalized,
  type AppErrorCode,
  type ErrorMeta,
  type LocalizedFieldError,
  type UploadPolicy,
} from '../shared/errorCatalog';

const SENSITIVE_KEYS = new Set([
  'password',
  'newpassword',
  'currentpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
  'passcode',
  'bootstrappasscode',
  'apikey',
  'service_role_key',
]);

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ') || value.startsWith('eyJ')) return '[REDACTED_TOKEN]';
    return value.length > 400 ? `${value.slice(0, 400)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveData(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveData(v, depth + 1);
    }
  }
  return out;
}

export function logServerError(
  context: string,
  err: unknown,
  req?: Request,
  level: 'error' | 'warn' = 'error'
): void {
  const details: Record<string, unknown> = {
    context,
    timestamp: new Date().toISOString(),
    method: req?.method,
    path: req?.originalUrl || req?.url,
  };
  if (err instanceof Error) {
    details.name = err.name;
    details.message = err.message;
    if (level === 'error') {
      details.stack = err.stack;
    }
  } else {
    details.error = redactSensitiveData(err);
  }
  if (level === 'warn') {
    console.warn('[EduLearn Client Error]', JSON.stringify(details));
  } else {
    console.error('[EduLearn Server Error]', JSON.stringify(details));
  }
}

export function sendSmartError(
  res: Response,
  status: number,
  code: AppErrorCode,
  options?: {
    overrideAr?: string;
    overrideEn?: string;
    hintOverrideAr?: string;
    hintOverrideEn?: string;
    fieldErrors?: Record<string, LocalizedFieldError>;
    meta?: ErrorMeta;
  }
): void {
  const payload = buildSmartErrorPayload(code, options);
  res.status(status).json(payload);
}

export function sendZodValidationError(
  res: Response,
  zodError: ZodError,
  fallbackCode?: AppErrorCode
): void {
  const fieldErrors: Record<string, LocalizedFieldError> = {};
  for (const issue of zodError.issues) {
    const key = issue.path.length > 0 ? String(issue.path.join('.')) : 'form';
    if (!fieldErrors[key]) {
      fieldErrors[key] = formatZodIssueToLocalized(issue);
    }
  }

  let primaryCode: AppErrorCode = fallbackCode || 'VALIDATION_ERROR';
  if (!fallbackCode && zodError.issues.length > 0) {
    const firstField = String(zodError.issues[0].path[0] || '');
    if (firstField === 'email') primaryCode = 'INVALID_EMAIL';
    else if (firstField === 'password' || firstField === 'newPassword') primaryCode = 'INVALID_PASSWORD_LENGTH';
    else if (firstField === 'slug') primaryCode = 'INVALID_SLUG';
    else if (firstField === 'friendshipCode') primaryCode = 'INVALID_FRIENDSHIP_CODE';
  }

  const firstErr = Object.values(fieldErrors)[0];
  sendSmartError(res, 400, primaryCode, {
    overrideAr: firstErr?.ar,
    overrideEn: firstErr?.en,
    fieldErrors,
  });
}

export function handleRouteError(
  res: Response,
  context: string,
  err: unknown,
  fallbackCode: AppErrorCode = 'UNKNOWN_ERROR',
  meta?: ErrorMeta
): void {
  const classified = classifyRawError(err);
  const code = classified.code !== 'UNKNOWN_ERROR' ? classified.code : fallbackCode;
  const status =
    code === 'AUTH_REQUIRED' || code === 'SESSION_EXPIRED'
      ? 401
      : code === 'PERMISSION_DENIED' ||
        code === 'ACCOUNT_SUSPENDED' ||
        code === 'ACCOUNT_INACTIVE' ||
        code === 'TEACHER_NOT_APPROVED'
      ? 403
      : code === 'NOT_FOUND'
      ? 404
      : code === 'DUPLICATE_ENTRY' || code === 'EMAIL_ALREADY_EXISTS' || code === 'CONFLICT'
      ? 409
      : code === 'FILE_TOO_LARGE' || code === 'PAYLOAD_TOO_LARGE'
      ? 413
      : code === 'RATE_LIMITED'
      ? 429
      : code === 'SERVICE_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'TIMEOUT_ERROR' || code === 'DB_SCHEMA_NOT_READY'
      ? 503
      : code === 'VALIDATION_ERROR' ||
        code === 'INVALID_EMAIL' ||
        code === 'WEAK_PASSWORD' ||
        code === 'INVALID_JSON' ||
        code === 'UNSUPPORTED_FILE_TYPE' ||
        code === 'INVALID_CREDENTIALS'
      ? 400
      : 500;

  logServerError(context, err, undefined, status >= 500 && code !== 'DB_SCHEMA_NOT_READY' ? 'error' : 'warn');
  sendSmartError(res, status, code, { meta: classified.meta || meta });
}

export class UnsupportedUploadTypeError extends Error {
  policy: UploadPolicy;
  constructor(policy: UploadPolicy) {
    super('UNSUPPORTED_FILE_TYPE');
    this.name = 'UnsupportedUploadTypeError';
    this.policy = policy;
  }
}

export function wrapMulterUpload(middleware: RequestHandler, policy: UploadPolicy): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    middleware(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }

      logServerError(`upload:${policy.id}`, err, req);
      const meta: ErrorMeta = {
        maxSizeMb: policy.maxSizeMb,
        acceptedFormatsAr: policy.acceptedFormatsAr,
        acceptedFormatsEn: policy.acceptedFormatsEn,
        isImageOnly: policy.isImageOnly,
      };

      if (err instanceof UnsupportedUploadTypeError) {
        sendSmartError(res, 400, 'UNSUPPORTED_FILE_TYPE', { meta });
        return;
      }

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          sendSmartError(res, 413, 'FILE_TOO_LARGE', { meta });
          return;
        }
        sendSmartError(res, 400, 'UPLOAD_FAILED', { meta });
        return;
      }

      const classified = classifyRawError(err);
      if (classified.code === 'UNSUPPORTED_FILE_TYPE') {
        sendSmartError(res, 400, 'UNSUPPORTED_FILE_TYPE', { meta });
        return;
      }
      if (classified.code === 'FILE_TOO_LARGE') {
        sendSmartError(res, 413, 'FILE_TOO_LARGE', { meta });
        return;
      }

      sendSmartError(res, 400, 'UPLOAD_FAILED', { meta });
    });
  };
}

export function globalErrorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  logServerError('globalErrorMiddleware', err, req);
  if (res.headersSent) return;

  const classified = classifyRawError(err);
  const code = classified.code !== 'UNKNOWN_ERROR' ? classified.code : 'INTERNAL_ERROR';
  const status =
    code === 'INVALID_JSON' || code === 'UNSUPPORTED_FILE_TYPE' || code === 'VALIDATION_ERROR'
      ? 400
      : code === 'PAYLOAD_TOO_LARGE' || code === 'FILE_TOO_LARGE'
      ? 413
      : code === 'AUTH_REQUIRED' || code === 'SESSION_EXPIRED'
      ? 401
      : code === 'PERMISSION_DENIED'
      ? 403
      : 500;

  sendSmartError(res, status, code, { meta: classified.meta });
}
