import {
  buildSmartErrorPayload,
  classifyRawError,
  isSmartErrorPayload,
  isSensitiveOrTechnicalText,
  resolveSmartError,
  type AppErrorCode,
  type ErrorMeta,
  type LocalizedFieldError,
  type ResolvedSmartError,
  type SmartErrorPayload,
  type UploadPolicy,
} from '../shared/errorCatalog';
import type { Language } from '../shared/types';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function getCurrentLanguage(): Language {
  if (typeof document !== 'undefined') {
    return document.documentElement.lang === 'en' ? 'en' : 'ar';
  }
  return 'ar';
}

export class ApiError extends Error {
  status: number;
  code: AppErrorCode;
  title: string;
  messageAr: string;
  messageEn: string;
  hintAr?: string;
  hintEn?: string;
  fieldErrors?: Record<string, LocalizedFieldError>;
  meta?: ErrorMeta;

  constructor(options: {
    status: number;
    code: AppErrorCode;
    title: string;
    messageAr: string;
    messageEn: string;
    hintAr?: string;
    hintEn?: string;
    fieldErrors?: Record<string, LocalizedFieldError>;
    meta?: ErrorMeta;
    lang?: Language;
  }) {
    const activeLang = options.lang ?? getCurrentLanguage();
    super(activeLang === 'ar' ? options.messageAr : options.messageEn);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.title = options.title;
    this.messageAr = options.messageAr;
    this.messageEn = options.messageEn;
    this.hintAr = options.hintAr;
    this.hintEn = options.hintEn;
    this.fieldErrors = options.fieldErrors;
    this.meta = options.meta;
  }

  getLocalized(lang: Language = getCurrentLanguage()): ResolvedSmartError {
    return resolveSmartError(
      {
        code: this.code,
        error: this.messageEn,
        messageAr: this.messageAr,
        messageEn: this.messageEn,
        hintAr: this.hintAr,
        hintEn: this.hintEn,
        fieldErrors: this.fieldErrors,
        meta: this.meta,
      },
      lang
    );
  }
}

export function getFriendlyClientError(
  err: unknown,
  lang: Language = getCurrentLanguage(),
  fallback?: { code?: AppErrorCode; status?: number; meta?: ErrorMeta }
): ResolvedSmartError {
  if (err instanceof ApiError) {
    return err.getLocalized(lang);
  }

  // Friendly handling for browser MediaDevices / WebRTC DOMExceptions
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return resolveSmartError(
        buildSmartErrorPayload('PERMISSION_DENIED', {
          overrideAr: 'تم رفض إذن الوصول إلى الكاميرا أو الميكروفون.',
          overrideEn: 'Camera or microphone access was denied.',
          hintOverrideAr: 'اسمح للمتصفح بالوصول إلى الكاميرا والميكروفون من إعدادات الموقع ثم أعد المحاولة.',
          hintOverrideEn: 'Allow camera and microphone access in your browser site settings and try again.',
        }),
        lang
      );
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return resolveSmartError(
        buildSmartErrorPayload('NOT_FOUND', {
          overrideAr: 'لم يتم العثور على كاميرا أو ميكروفون متصل بالجهاز.',
          overrideEn: 'No camera or microphone was detected on your device.',
          hintOverrideAr: 'تأكد من توصيل الميكروفون أو الكاميرا ثم أعد المحاولة.',
          hintOverrideEn: 'Connect a working microphone or camera and try again.',
        }),
        lang
      );
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return resolveSmartError(
        buildSmartErrorPayload('CONFLICT', {
          overrideAr: 'الكاميرا أو الميكروفون قيد الاستخدام حالياً من قبل تطبيق آخر.',
          overrideEn: 'Your camera or microphone is currently in use by another application.',
          hintOverrideAr: 'أغلق التطبيقات الأخرى التي تستخدم الكاميرا أو الميكروفون ثم أعد المحاولة.',
          hintOverrideEn: 'Close other apps using the camera or microphone and try again.',
        }),
        lang
      );
    }
  }

  if (typeof err === 'string') {
    const trimmed = err.trim();
    if (!trimmed) {
      return resolveSmartError(null, lang, fallback);
    }
    const classified = classifyRawError(trimmed, fallback?.status);
    if (classified.code !== 'UNKNOWN_ERROR' || isSensitiveOrTechnicalText(trimmed)) {
      return resolveSmartError(trimmed, lang, fallback);
    }
    return {
      code: fallback?.code || 'VALIDATION_ERROR',
      title: lang === 'ar' ? 'تنبيه' : 'Notice',
      message: trimmed,
      hint: '',
      fullText: trimmed,
      fieldErrors: {},
    };
  }

  return resolveSmartError(err, lang, fallback);
}

export function getApiFieldError(
  err: unknown,
  field: string,
  lang: Language = getCurrentLanguage()
): string | null {
  const friendly = getFriendlyClientError(err, lang);
  return friendly.fieldErrors[field] || null;
}

const MIME_TO_EXTENSIONS: Record<string, string[]> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
  'image/svg+xml': ['.svg'],
  'image/x-icon': ['.ico'],
  'image/vnd.microsoft.icon': ['.ico'],
  'application/pdf': ['.pdf'],
};

function matchesAcceptedMimeOrExt(file: File, acceptedMimeTypes: readonly string[]): boolean {
  const normalizedMime = (file.type || '').toLowerCase().trim();
  if (normalizedMime) {
    return acceptedMimeTypes.includes(normalizedMime);
  }
  const lowerName = (file.name || '').toLowerCase();
  for (const mime of acceptedMimeTypes) {
    const exts = MIME_TO_EXTENSIONS[mime] || [];
    if (exts.some((ext) => lowerName.endsWith(ext))) {
      return true;
    }
  }
  return false;
}

export function validateUploadFile(
  file: File | null | undefined,
  policy: UploadPolicy,
  lang: Language = getCurrentLanguage()
): { valid: boolean; error?: string; hint?: string } {
  const meta: ErrorMeta = {
    maxSizeMb: policy.maxSizeMb,
    acceptedFormatsAr: policy.acceptedFormatsAr,
    acceptedFormatsEn: policy.acceptedFormatsEn,
    isImageOnly: policy.isImageOnly,
  };

  if (!file) {
    const resolved = resolveSmartError(buildSmartErrorPayload('NO_FILE_SELECTED', { meta }), lang);
    return { valid: false, error: resolved.message, hint: resolved.hint };
  }

  if (!matchesAcceptedMimeOrExt(file, policy.acceptedMimeTypes)) {
    const resolved = resolveSmartError(buildSmartErrorPayload('UNSUPPORTED_FILE_TYPE', { meta }), lang);
    return { valid: false, error: resolved.message, hint: resolved.hint };
  }

  if (file.size > policy.maxBytes) {
    const resolved = resolveSmartError(buildSmartErrorPayload('FILE_TOO_LARGE', { meta }), lang);
    return { valid: false, error: resolved.message, hint: resolved.hint };
  }

  return { valid: true };
}

export interface ApiAuthHandlers {
  ensureValidToken?: () => Promise<string | null>;
  refreshAccessToken?: () => Promise<{
    token: string | null;
    reason?: 'expired' | 'network' | 'service_error';
  }>;
  onSessionExpired?: () => void;
}

let authHandlers: ApiAuthHandlers = {};

export function configureApiAuthHandlers(handlers: ApiAuthHandlers): void {
  authHandlers = handlers;
}

function isPublicAuthEndpoint(url: string): boolean {
  return (
    url.startsWith('/api/auth/login') ||
    url.startsWith('/api/auth/register') ||
    url.startsWith('/api/auth/refresh') ||
    url.startsWith('/api/auth/reset-password') ||
    url.startsWith('/api/bootstrap/')
  );
}

function buildApiErrorFromPayload(
  payload: SmartErrorPayload,
  status: number,
  lang: Language = getCurrentLanguage()
): ApiError {
  const resolved = resolveSmartError(payload, lang);
  return new ApiError({
    status,
    code: payload.code,
    title: resolved.title,
    messageAr: payload.messageAr,
    messageEn: payload.messageEn,
    hintAr: payload.hintAr,
    hintEn: payload.hintEn,
    fieldErrors: payload.fieldErrors,
    meta: payload.meta,
    lang,
  });
}

async function performRawFetch(
  url: string,
  options: RequestInit,
  headers: Headers,
  lang: Language
): Promise<{ res: Response; data: unknown }> {
  const controller = new AbortController();
  let timedOut = false;
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 25_000);

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (networkErr) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);

    if (timedOut) {
      throw buildApiErrorFromPayload(buildSmartErrorPayload('TIMEOUT_ERROR'), 408, lang);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw buildApiErrorFromPayload(buildSmartErrorPayload('OFFLINE_ERROR'), 0, lang);
    }
    const classified = classifyRawError(networkErr);
    const code: AppErrorCode = classified.code !== 'UNKNOWN_ERROR' ? classified.code : 'NETWORK_ERROR';
    throw buildApiErrorFromPayload(buildSmartErrorPayload(code, { meta: classified.meta }), 0, lang);
  }

  clearTimeout(timer);
  if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);

  const contentType = res.headers.get('content-type') || '';
  let data: unknown = null;
  try {
    if (contentType.includes('application/json')) {
      data = await res.json();
    } else {
      data = await res.text();
    }
  } catch {
    data = null;
  }

  return { res, data };
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const lang = getCurrentLanguage();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw buildApiErrorFromPayload(buildSmartErrorPayload('OFFLINE_ERROR'), 0, lang);
  }

  const publicAuth = isPublicAuthEndpoint(url);
  const headers = new Headers(options.headers || {});
  let usedToken: string | null = null;

  if (!headers.has('Authorization') && !publicAuth) {
    if (authHandlers.ensureValidToken) {
      usedToken = await authHandlers.ensureValidToken();
    } else {
      usedToken = memoryToken;
    }
    if (usedToken) {
      headers.set('Authorization', `Bearer ${usedToken}`);
    }
  }

  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let { res, data } = await performRawFetch(url, options, headers, lang);

  // Automatic single-flight refresh & single retry when access token expired
  if (
    res.status === 401 &&
    !publicAuth &&
    usedToken &&
    authHandlers.refreshAccessToken &&
    (!isSmartErrorPayload(data) || data.code === 'SESSION_EXPIRED')
  ) {
    const refreshed = await authHandlers.refreshAccessToken();
    if (refreshed.token) {
      const retryHeaders = new Headers(headers);
      retryHeaders.set('Authorization', `Bearer ${refreshed.token}`);
      const retryResult = await performRawFetch(url, options, retryHeaders, lang);
      res = retryResult.res;
      data = retryResult.data;
      if (res.status === 401 && (!isSmartErrorPayload(data) || data.code === 'SESSION_EXPIRED')) {
        authHandlers.onSessionExpired?.();
      }
    } else if (refreshed.reason === 'expired') {
      authHandlers.onSessionExpired?.();
    } else if (refreshed.reason === 'service_error' || refreshed.reason === 'network') {
      throw buildApiErrorFromPayload(
        buildSmartErrorPayload(refreshed.reason === 'network' ? 'NETWORK_ERROR' : 'SERVICE_UNAVAILABLE'),
        503,
        lang
      );
    }
  }

  if (!res.ok) {
    if (isSmartErrorPayload(data)) {
      throw buildApiErrorFromPayload(data, res.status, lang);
    }
    const classified = classifyRawError(data, res.status);
    const code: AppErrorCode =
      classified.code !== 'UNKNOWN_ERROR'
        ? classified.code
        : res.status >= 500
        ? 'SERVICE_UNAVAILABLE'
        : 'UNKNOWN_ERROR';
    throw buildApiErrorFromPayload(buildSmartErrorPayload(code, { meta: classified.meta }), res.status, lang);
  }

  return data as T;
}
