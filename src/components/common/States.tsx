import React from 'react';
import { CheckCircle2, AlertCircle, Info, X, Clock, RotateCcw } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getCurrentLanguage, getFriendlyClientError } from '../../lib/api';

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-16 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse"
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/50 p-8 text-center space-y-3">
      <p className="text-base font-semibold text-[#071A3D] dark:text-white">{title}</p>
      {description && <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function FieldError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 whitespace-normal break-words"
    >
      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
      <span>{message}</span>
    </p>
  );
}

export function ErrorBanner({
  error,
  onRetry,
  title,
  className = '',
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
}) {
  const { lang } = useApp();
  if (!error) return null;
  const resolved = getFriendlyClientError(error, lang);

  return (
    <div
      role="alert"
      className={`rounded-2xl border border-red-200 dark:border-red-900/80 bg-red-50/95 dark:bg-red-950/60 p-4 sm:p-5 text-red-950 dark:text-red-100 ${className}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-red-100 dark:bg-red-900/60 text-red-600 dark:text-red-300 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5" />
          </span>
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm font-bold">{title || resolved.title}</h3>
            <p className="text-sm text-red-900/90 dark:text-red-100/90 whitespace-normal break-words">
              {resolved.message}
            </p>
            {resolved.hint && (
              <p className="text-xs text-red-700/90 dark:text-red-300/90 whitespace-normal break-words">
                {resolved.hint}
              </p>
            )}
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-900/40 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'إعادة المحاولة' : 'Try Again'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ToastContainer() {
  const { toasts, dismissToast, lang } = useApp();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 end-4 z-50 flex flex-col gap-2 max-w-md w-full px-4 sm:px-0">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
          className={`flex items-start justify-between gap-3 px-4 py-3.5 rounded-xl border shadow-lg text-sm ${
            toast.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/95 border-red-200 dark:border-red-800 text-red-950 dark:text-red-100'
              : toast.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/95 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-[#071A3D] dark:text-slate-100'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            ) : toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#1769FF]" />
            )}
            <div className="min-w-0 space-y-0.5">
              {toast.title && toast.type === 'error' && (
                <p className="text-xs font-bold leading-snug">{toast.title}</p>
              )}
              <p className="font-medium leading-snug whitespace-normal break-words">{toast.message}</p>
              {toast.hint && (
                <p className="text-xs opacity-85 leading-snug whitespace-normal break-words">{toast.hint}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label={lang === 'ar' ? 'إغلاق الإشعار' : 'Dismiss notification'}
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function AiComingSoonModal() {
  const { aiNoticeOpen, aiNoticeFeature, closeAiComingSoon, t, lang } = useApp();
  if (!aiNoticeOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-coming-soon-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#7547E8]/10 text-[#7547E8] flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-[#7547E8]">{t.common.comingSoon}</p>
              <h3 id="ai-coming-soon-title" className="text-lg font-bold text-[#071A3D] dark:text-white">
                {aiNoticeFeature || t.ai.noticeTitle}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAiComingSoon}
            aria-label={t.common.close}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.ai.noticeBody}</p>

        <div className="pt-2 flex justify-end">
          <button
            type="button"
            onClick={closeAiComingSoon}
            className="px-4 py-2 text-sm font-semibold rounded-lg bg-[#1769FF] text-white hover:bg-[#1254D4]"
          >
            {lang === 'ar' ? 'حسناً، فهمت' : 'Got it'}
          </button>
        </div>
      </div>
    </div>
  );
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error('[EduLearn UI ErrorBoundary]', error.message);
  }

  render() {
    if (this.state.hasError) {
      const lang = getCurrentLanguage();
      const isAr = lang === 'ar';
      return (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="min-h-screen flex items-center justify-center p-6 bg-[#F5F8FF] dark:bg-[#080F20]"
        >
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-center shadow-lg">
            <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
              {isAr ? 'حدث خطأ غير متوقع في عرض الصفحة' : 'An unexpected display error occurred'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {isAr
                ? 'تعذر عرض هذا الجزء من الصفحة بشكل سليم. يمكنك تحديث الصفحة أو العودة إلى الرئيسية.'
                : 'We could not display this view properly. Reloading the page or returning home usually resolves this.'}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-sm font-semibold rounded-xl bg-[#1769FF] text-white hover:bg-[#1254D4]"
              >
                {isAr ? 'تحديث الصفحة' : 'Reload Page'}
              </button>
              <button
                type="button"
                onClick={() => {
                  window.location.href = '/';
                }}
                className="px-4 py-2 text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-[#071A3D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {isAr ? 'العودة للرئيسية' : 'Go Home'}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
