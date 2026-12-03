import React, { useEffect, useState } from 'react';
import { Check, MessageSquarePlus, Users, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch, getFriendlyClientError } from '../../lib/api';
import { ErrorBanner, FieldError } from '../common/States';

interface ContactItem {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  role: string;
  isOnline: boolean;
}

interface NewConversationModalProps {
  open: boolean;
  mode: 'direct' | 'group';
  onClose: () => void;
  onCreated: (conversationId: string) => void;
}

export function NewConversationModal({ open, mode, onClose, onCreated }: NewConversationModalProps) {
  const { lang, notify } = useApp();
  const txt = (ar: string, en: string) => (lang === 'ar' ? ar : en);

  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const loadContacts = React.useCallback(() => {
    setLoading(true);
    setLoadError(null);
    apiFetch<{ contacts: ContactItem[] }>('/api/messages/contacts')
      .then((res) => setContacts(res.contacts || []))
      .catch((err) => {
        setContacts([]);
        setLoadError(err);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!open) return;
    setGroupTitle('');
    setSelectedIds([]);
    setSearch('');
    setFormError(null);
    loadContacts();
  }, [open, loadContacts]);

  if (!open) return null;

  const filteredContacts = contacts.filter((c) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return c.fullName.toLowerCase().includes(q) || c.role.toLowerCase().includes(q);
  });

  const toggleMember = (id: string) => {
    setFormError(null);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleStartDirect = async (peerId: string) => {
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversationId: string }>('/api/messages/conversations/direct', {
        method: 'POST',
        body: JSON.stringify({ peerId }),
      });
      onCreated(res.conversationId);
      onClose();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (groupTitle.trim().length < 2) {
      setFormError(txt('يرجى إدخال اسم للمجموعة (حرفان على الأقل).', 'Please enter a group name (at least 2 characters).'));
      return;
    }
    if (selectedIds.length === 0) {
      setFormError(txt('يرجى اختيار عضو واحد على الأقل للمجموعة.', 'Please select at least one member for the group.'));
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversationId: string }>('/api/messages/conversations/group', {
        method: 'POST',
        body: JSON.stringify({ title: groupTitle.trim(), memberIds: selectedIds }),
      });
      onCreated(res.conversationId);
      onClose();
    } catch (err) {
      const friendly = getFriendlyClientError(err, lang);
      setFormError(friendly.fieldErrors.title || friendly.fieldErrors.memberIds || friendly.message);
      notify(err, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'group' ? txt('إنشاء مجموعة جديدة', 'Create New Group') : txt('محادثة جديدة', 'New Direct Chat')}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#1769FF]/10 text-[#1769FF] flex items-center justify-center">
              {mode === 'group' ? <Users className="w-4 h-4" /> : <MessageSquarePlus className="w-4 h-4" />}
            </div>
            <h2 className="font-bold text-sm text-[#071A3D] dark:text-white">
              {mode === 'group' ? txt('إنشاء مجموعة محادثة', 'Create Group Chat') : txt('بدء محادثة جديدة', 'Start Direct Chat')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={txt('إغلاق', 'Close')}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form noValidate onSubmit={handleCreateGroup} className="p-5 space-y-4">
          {mode === 'group' && (
            <div>
              <label className="block text-xs font-semibold text-[#071A3D] dark:text-slate-200 mb-1">
                {txt('اسم المجموعة', 'Group Name')}
              </label>
              <input
                maxLength={100}
                value={groupTitle}
                onChange={(e) => {
                  setGroupTitle(e.target.value);
                  setFormError(null);
                }}
                placeholder={txt('مثال: فريق مشروع العلوم', 'e.g. Science Study Group')}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
            </div>
          )}

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={txt('ابحث في جهات الاتصال...', 'Search contacts...')}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
          />

          {Boolean(loadError) ? (
            <ErrorBanner error={loadError} onRetry={loadContacts} />
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {loading ? (
                <p className="p-4 text-center text-xs text-slate-500">{txt('جاري التحميل...', 'Loading contacts...')}</p>
              ) : filteredContacts.length === 0 ? (
                <p className="p-4 text-center text-xs text-slate-500">
                  {txt('لا توجد جهات اتصال متاحة. أضف أصدقاء عبر أكواد الصداقة أولاً.', 'No contacts available yet. Add friends via friendship codes first.')}
                </p>
              ) : (
                filteredContacts.map((c) => {
                  const selected = selectedIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => (mode === 'direct' ? handleStartDirect(c.id) : toggleMember(c.id))}
                      className={`w-full text-start px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                        selected ? 'bg-[#1769FF]/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative w-8 h-8 rounded-full bg-[#1769FF]/15 text-[#1769FF] font-bold text-xs flex items-center justify-center shrink-0">
                          {c.fullName.slice(0, 1).toUpperCase()}
                          {c.isOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#071A3D] dark:text-white truncate">{c.fullName}</p>
                          <p className="text-[10px] text-slate-500 capitalize">{c.role.replace('_', ' ')}</p>
                        </div>
                      </div>
                      {mode === 'group' && (
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                            selected
                              ? 'bg-[#1769FF] border-[#1769FF] text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {selected && <Check className="w-3.5 h-3.5" />}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}

          <FieldError message={formError} />

          {mode === 'group' && (
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-slate-500">
                {selectedIds.length} {txt('أعضاء محددون', 'selected')}
              </span>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-50"
              >
                {submitting ? txt('جاري الإنشاء...', 'Creating...') : txt('إنشاء المجموعة', 'Create Group')}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
