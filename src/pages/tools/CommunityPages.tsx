import React, { useEffect, useState } from 'react';
import { Ban, Check, Flag, RefreshCw, UserPlus, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { EmptyState, LoadingSkeleton } from '../../components/common/States';
import { WhatsAppMessagesView } from '../../components/messaging/WhatsAppMessagesView';

// ==========================================
// FRIENDS & FRIENDSHIP CODES PAGE
// ==========================================
export function FriendsPage() {
  const { lang, t, notify } = useApp();
  const [myCode, setMyCode] = useState('');
  const [targetCode, setTargetCode] = useState('');
  const [data, setData] = useState<{
    friends: Array<{ id: string; full_name: string; role: string; is_online: number }>;
    incoming: Array<{ id: string; sender_id: string; full_name: string; created_at: string }>;
    outgoing: Array<{ id: string; receiver_id: string; full_name: string; created_at: string }>;
    blocked: Array<{ id: string; full_name: string }>;
  } | null>(null);

  const loadAll = () => {
    Promise.all([
      apiFetch<{ code: string }>('/api/friends/code'),
      apiFetch<NonNullable<typeof data>>('/api/friends/list'),
    ])
      .then(([codeRes, listRes]) => {
        setMyCode(codeRes.code);
        setData(listRes);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleRegenerate = async () => {
    try {
      const res = await apiFetch<{ code: string }>('/api/friends/code/regenerate', { method: 'POST' });
      setMyCode(res.code);
      notify(lang === 'ar' ? 'تم تجديد كود الصداقة وإلغاء الكود السابق' : 'Friendship code regenerated; old code invalidated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to regenerate', 'error');
    }
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ code: targetCode.trim().toUpperCase() }),
      });
      setTargetCode('');
      notify(lang === 'ar' ? 'تم إرسال طلب الصداقة' : 'Friend request sent', 'success');
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Request failed', 'error');
    }
  };

  const handleRespond = async (requestId: string, action: 'accept' | 'reject' | 'cancel') => {
    try {
      await apiFetch('/api/friends/respond', {
        method: 'POST',
        body: JSON.stringify({ requestId, action }),
      });
      loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleBlock = async (userId: string) => {
    await apiFetch('/api/friends/block', { method: 'POST', body: JSON.stringify({ targetUserId: userId }) });
    notify(lang === 'ar' ? 'تم حظر المستخدم' : 'User blocked', 'info');
    loadAll();
  };

  const handleUnblock = async (userId: string) => {
    await apiFetch(`/api/friends/block/${userId}`, { method: 'DELETE' });
    loadAll();
  };

  const handleRemoveFriend = async (userId: string) => {
    await apiFetch(`/api/friends/${userId}`, { method: 'DELETE' });
    loadAll();
  };

  const handleReportUser = async (userId: string) => {
    await apiFetch('/api/reports', {
      method: 'POST',
      body: JSON.stringify({ targetType: 'user', targetId: userId, reason: 'Reported from friends directory' }),
    });
    notify(lang === 'ar' ? 'تم إرسال البلاغ للمراجعة' : 'Report submitted for moderation review', 'success');
  };

  if (!data) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.friends}</h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Owner-Only Friendship Code */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
          <h2 className="text-sm font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'كود الصداقة الخاص بك (مرئي لك فقط)' : 'Your Friendship Code (Owner-Only)'}
          </h2>
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[#F5F8FF] dark:bg-slate-800">
            <span className="text-2xl font-bold font-mono-tabular tracking-widest text-[#1769FF]">{myCode}</span>
            <button
              type="button"
              onClick={handleRegenerate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold hover:bg-white dark:hover:bg-slate-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'توليد جديد' : 'Regenerate'}</span>
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'ar'
              ? 'مكون من 3 أحرف إنجليزية و4 أرقام. التوليد الجديد يلغي الكود القديم فوراً ولا يُستخدم لتسجيل الدخول.'
              : 'Format: 3 English letters + 4 digits. Regenerating immediately invalidates the old code. Never used for login.'}
          </p>
        </div>

        {/* Add Friend by Code */}
        <form
          onSubmit={handleSendRequest}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
        >
          <h2 className="text-sm font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'إضافة صديق باستخدام الكود' : 'Add Friend by Code'}
          </h2>
          <div className="flex gap-2">
            <input
              required
              pattern="[A-Za-z]{3}[0-9]{4}"
              placeholder="ABC1234"
              value={targetCode}
              onChange={(e) => setTargetCode(e.target.value.toUpperCase())}
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm font-mono-tabular uppercase"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold"
            >
              <UserPlus className="w-4 h-4" />
              <span>{lang === 'ar' ? 'إرسال' : 'Add'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Incoming / Outgoing Requests */}
      {(data.incoming.length > 0 || data.outgoing.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="font-bold text-sm text-[#071A3D] dark:text-white">
              {lang === 'ar' ? 'طلبات الصداقة الواردة' : 'Incoming Requests'}
            </h3>
            {data.incoming.length === 0 ? (
              <p className="text-xs text-slate-500">{t.common.empty}</p>
            ) : (
              data.incoming.map((req) => (
                <div key={req.id} className="flex items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <span className="text-sm font-medium">{req.full_name}</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleRespond(req.id, 'accept')}
                      aria-label={`Accept ${req.full_name}`}
                      className="p-1.5 rounded-lg bg-emerald-600 text-white"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespond(req.id, 'reject')}
                      aria-label={`Reject ${req.full_name}`}
                      className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="font-bold text-sm text-[#071A3D] dark:text-white">
              {lang === 'ar' ? 'طلبات الصداقة المرسلة' : 'Outgoing Requests'}
            </h3>
            {data.outgoing.length === 0 ? (
              <p className="text-xs text-slate-500">{t.common.empty}</p>
            ) : (
              data.outgoing.map((req) => (
                <div key={req.id} className="flex items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <span className="text-sm font-medium">{req.full_name}</span>
                  <button
                    type="button"
                    onClick={() => handleRespond(req.id, 'cancel')}
                    className="text-xs text-red-600 hover:underline"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Friends List */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'الأصدقاء' : 'Friends'}
        </h2>
        {data.friends.length === 0 ? (
          <EmptyState title={lang === 'ar' ? 'لا يوجد أصدقاء بعد' : 'No friends added yet'} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.friends.map((fr) => (
              <div
                key={fr.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3"
              >
                <div>
                  <p className="font-bold text-sm text-[#071A3D] dark:text-white">{fr.full_name}</p>
                  <p className="text-xs text-slate-500">
                    {t.roles[fr.role as keyof typeof t.roles]} ·{' '}
                    {fr.is_online ? (lang === 'ar' ? 'متصل' : 'Online') : lang === 'ar' ? 'غير متصل' : 'Offline'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRemoveFriend(fr.id)}
                    className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    {lang === 'ar' ? 'إزالة' : 'Remove'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBlock(fr.id)}
                    aria-label={`Block ${fr.full_name}`}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Ban className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReportUser(fr.id)}
                    aria-label={`Report ${fr.full_name}`}
                    className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                  >
                    <Flag className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {data.blocked.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-500">{lang === 'ar' ? 'الحسابات المحظورة' : 'Blocked Accounts'}</h2>
          <div className="flex flex-wrap gap-3">
            {data.blocked.map((b) => (
              <div key={b.id} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-3 text-xs">
                <span>{b.full_name}</span>
                <button type="button" onClick={() => handleUnblock(b.id)} className="text-[#1769FF] font-semibold hover:underline">
                  {lang === 'ar' ? 'إلغاء الحظر' : 'Unblock'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// ==========================================
// REAL-TIME WHATSAPP-STYLE MESSAGING PAGE
// ==========================================
export function MessagesPage() {
  return <WhatsAppMessagesView />;
}
