import { AlertTriangle, Pencil, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger = true,
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { lang } = useApp();
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                danger
                  ? 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400'
                  : 'bg-[#1769FF]/10 text-[#1769FF]'
              }`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-[#071A3D] dark:text-white">{title}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {cancelLabel || (lang === 'ar' ? 'إلغاء' : 'Cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2 text-sm font-semibold rounded-lg text-white disabled:opacity-60 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#1769FF] hover:bg-[#1254D4]'
            }`}
          >
            {loading
              ? lang === 'ar'
                ? 'جاري التنفيذ...'
                : 'Processing...'
              : confirmLabel || (lang === 'ar' ? 'تأكيد الحذف' : 'Confirm Delete')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Universal contextual Super Admin edit shortcut.
 * Invisible to ordinary users (student, teacher, parent, TA, regular admin).
 */
export function SuperAdminEditShortcut({
  tab,
  labelAr,
  labelEn,
}: {
  tab: string;
  labelAr?: string;
  labelEn?: string;
}) {
  const { user, lang } = useApp();
  if (!user || user.role !== 'super_admin') return null;

  return (
    <Link
      to={`/super-admin?tab=${encodeURIComponent(tab)}`}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-[#1769FF]/30 bg-[#1769FF]/10 text-[#1769FF] dark:text-[#00A8FF] hover:bg-[#1769FF]/20 transition-colors"
    >
      <Pencil className="w-3.5 h-3.5" />
      <span>{lang === 'ar' ? labelAr || 'تحرير' : labelEn || 'Edit'}</span>
    </Link>
  );
}
