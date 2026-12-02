import { Check, CheckCheck, Clock, Info, Users, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { MessageInfoResponse } from '../../shared/messaging';

interface MessageInfoModalProps {
  open: boolean;
  loading: boolean;
  data: MessageInfoResponse | null;
  error: string | null;
  onClose: () => void;
}

export function MessageInfoModal({ open, loading, data, error, onClose }: MessageInfoModalProps) {
  const { lang } = useApp();
  const txt = (ar: string, en: string) => (lang === 'ar' ? ar : en);

  if (!open) return null;

  const formatDateTime = (iso: string | null) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label={txt('معلومات الرسالة', 'Message Information')}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#1769FF]/10 text-[#1769FF] flex items-center justify-center">
              <Info className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-bold text-sm text-[#071A3D] dark:text-white">
                {txt('معلومات الرسالة', 'Message Information')}
              </h2>
              {data && (
                <p className="text-[11px] text-slate-500">
                  {data.conversationType === 'group' ? txt('محادثة جماعية · ', 'Group · ') : ''}
                  {data.conversationTitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={txt('إغلاق معلومات الرسالة', 'Close message info')}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {txt('جاري تحميل تفاصيل الإيصال...', 'Loading receipt details...')}
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs">
              {error}
            </div>
          ) : data ? (
            <>
              {/* Message Snapshot */}
              <div className="rounded-2xl bg-[#F5F8FF] dark:bg-slate-800/70 p-4 border border-slate-200/80 dark:border-slate-700/70 space-y-2">
                <div className="flex justify-end">
                  <div className="max-w-[90%] rounded-2xl bg-[#1769FF] text-white px-4 py-2.5 text-sm shadow-xs">
                    {data.message.deletedForEveryone ? (
                      <p className="italic opacity-80">{txt('تم حذف هذه الرسالة', 'This message was deleted')}</p>
                    ) : (
                      <p className="whitespace-pre-wrap break-words">{data.message.body}</p>
                    )}
                    <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] text-white/80">
                      {data.message.isEdited && !data.message.deletedForEveryone && (
                        <span>{txt('تم التعديل', 'Edited')} ·</span>
                      )}
                      <span>{formatDateTime(data.message.createdAt)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Delivery & Read Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                  <span className="text-slate-500 block">{txt('تاريخ الإرسال', 'Sent')}</span>
                  <strong className="text-[#071A3D] dark:text-white font-mono-tabular block text-[11px]">
                    {formatDateTime(data.message.createdAt)}
                  </strong>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                  <span className="text-slate-500 flex items-center gap-1">
                    <CheckCheck className="w-3.5 h-3.5 text-slate-400" />
                    {txt('الاستلام', 'Delivered')}
                  </span>
                  <strong className="text-[#071A3D] dark:text-white font-mono-tabular block text-[11px]">
                    {data.message.receiptSummary.deliveredAt
                      ? formatDateTime(data.message.receiptSummary.deliveredAt)
                      : txt('في انتظار الاستلام', 'Pending delivery')}
                  </strong>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                  <span className="text-slate-500 flex items-center gap-1">
                    <CheckCheck className="w-3.5 h-3.5 text-[#00A8FF]" />
                    {txt('القراءة', 'Read')}
                  </span>
                  <strong className="text-[#071A3D] dark:text-white font-mono-tabular block text-[11px]">
                    {data.message.receiptSummary.readAt
                      ? formatDateTime(data.message.receiptSummary.readAt)
                      : data.message.receiptSummary.readCount > 0
                      ? `${data.message.receiptSummary.readCount} / ${data.message.receiptSummary.totalRecipients}`
                      : txt('لم تُقرأ بعد', 'Not read yet')}
                  </strong>
                </div>
              </div>

              {/* Per-Recipient Breakdown */}
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-bold text-[#071A3D] dark:text-white">
                  <span className="flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#1769FF]" />
                    {data.conversationType === 'group'
                      ? txt('حالة القراءة والاستلام لكل عضو', 'Participant Delivery & Read Status')
                      : txt('تفاصيل المستلم', 'Recipient Details')}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {data.receipts.filter((r) => Boolean(r.readAt)).length}/{data.receipts.length} {txt('قرأوا', 'read')}
                  </span>
                </div>

                {data.receipts.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">{txt('لا يوجد مستلمون مسجلون', 'No recipients recorded')}</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {data.receipts.map((rec) => {
                      const isRead = Boolean(rec.readAt);
                      const isDelivered = Boolean(rec.deliveredAt || rec.readAt);
                      return (
                        <div key={rec.userId} className="p-3 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-[#1769FF]/10 text-[#1769FF] font-bold flex items-center justify-center shrink-0">
                              {(rec.fullName || 'U').slice(0, 1).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-[#071A3D] dark:text-white truncate">{rec.fullName || 'User'}</p>
                              <p className="text-[11px] text-slate-500 capitalize">{(rec.role || 'student').replace('_', ' ')}</p>
                            </div>
                          </div>

                          <div className="space-y-1 text-[11px] sm:text-end shrink-0">
                            <div className="flex items-center sm:justify-end gap-1.5">
                              {isRead ? (
                                <>
                                  <CheckCheck className="w-3.5 h-3.5 text-[#00A8FF]" />
                                  <span className="text-[#00A8FF] font-semibold">{txt('قُرئت:', 'Read:')}</span>
                                  <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                                    {formatDateTime(rec.readAt)}
                                  </span>
                                </>
                              ) : isDelivered ? (
                                <>
                                  <CheckCheck className="w-3.5 h-3.5 text-slate-400" />
                                  <span className="text-slate-500">{txt('وُصلت:', 'Delivered:')}</span>
                                  <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                                    {formatDateTime(rec.deliveredAt)}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Check className="w-3.5 h-3.5 text-slate-400" />
                                  <Clock className="w-3 h-3 text-slate-400" />
                                  <span className="text-slate-400">{txt('تم الإرسال فقط', 'Sent only')}</span>
                                </>
                              )}
                            </div>
                            {isRead && rec.deliveredAt && (
                              <p className="text-[10px] text-slate-400 font-mono-tabular">
                                {txt('وُصلت:', 'Delivered:')} {formatDateTime(rec.deliveredAt)}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
