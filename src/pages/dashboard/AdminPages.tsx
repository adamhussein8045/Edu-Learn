import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Check,
  FileImage,
  GraduationCap,
  LayoutDashboard,
  MessageSquareWarning,
  Palette,
  RotateCcw,
  Shield,
  ShieldAlert,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { ErrorBanner, FieldError, LoadingSkeleton } from '../../components/common/States';
import { SuperAdminUsersTab } from './superadmin/SuperAdminUsersTab';
import { SuperAdminCmsTab } from './superadmin/SuperAdminCmsTab';
import { SuperAdminEducationTab, SuperAdminMediaTab } from './superadmin/SuperAdminMediaAndEduTab';

// ==========================================
// ADMIN DASHBOARD + CMS WORKFLOW
// ==========================================
export function AdminDashboardPage() {
  const { lang, notify, refreshCms } = useApp();
  const [tab, setTab] = useState<'approvals' | 'users' | 'moderation' | 'tickets' | 'cms'>('approvals');
  const [overview, setOverview] = useState<{
    users: Array<{ id: string; full_name: string; email: string; role: string; teacher_status: string; xp_total: number }>;
    pendingTeachers: Array<{ id: string; full_name: string; email: string; bio: string }>;
    courses: Array<{ id: string; title_ar: string; title_en: string; teacher_name: string; status: string }>;
    categories: Array<{ id: string; slug: string; name_ar: string; name_en: string }>;
    reports: Array<{ id: string; reporter_name: string; target_type: string; target_id: string; reason: string; status: string }>;
    tickets: Array<{ id: string; name: string; email: string; subject: string; message: string; status: string }>;
    dictionary: Array<{ id: string; term: string; language: string; severity: string }>;
    taAccounts: Array<{
      id: string;
      full_name: string;
      email: string;
      manage_lessons: number | boolean;
      grade_assignments: number | boolean;
      moderate_comments: number | boolean;
      manage_live_attendance: number | boolean;
    }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [cmsPages, setCmsPages] = useState<Array<{ slug: string; status: string; draft_content_json: string; published_content_json: string }>>([]);
  const [cmsRevisions, setCmsRevisions] = useState<Array<{ id: string; slug: string; editor_name: string; created_at: string }>>([]);
  const [draftConfig, setDraftConfig] = useState<Record<string, unknown>>({});
  const [previewMode, setPreviewMode] = useState(false);

  const [newTerm, setNewTerm] = useState('');
  const [newTermLang, setNewTermLang] = useState<'ar' | 'en'>('ar');
  const [termError, setTermError] = useState('');
  const [newCatSlug, setNewCatSlug] = useState('');
  const [newCatAr, setNewCatAr] = useState('');
  const [newCatEn, setNewCatEn] = useState('');
  const [catError, setCatError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAdmin = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    Promise.all([
      apiFetch<NonNullable<typeof overview>>('/api/admin/overview'),
      apiFetch<{ pages: typeof cmsPages; revisions: typeof cmsRevisions }>('/api/admin/cms'),
    ])
      .then(([ov, cms]) => {
        setOverview(ov);
        setCmsPages(cms.pages || []);
        setCmsRevisions(cms.revisions || []);
        const sitePage = (cms.pages || []).find((p) => p.slug === 'site_config');
        if (sitePage) {
          try {
            setDraftConfig(
              typeof sitePage.draft_content_json === 'string'
                ? JSON.parse(sitePage.draft_content_json)
                : (sitePage.draft_content_json as unknown as Record<string, unknown>)
            );
          } catch {
            setDraftConfig({});
          }
        }
      })
      .catch((err) => setLoadError(err))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);

  if (loading && !overview) return <LoadingSkeleton rows={5} />;
  if (loadError && !overview) return <ErrorBanner error={loadError} onRetry={loadAdmin} />;
  if (!overview) return <LoadingSkeleton rows={5} />;

  const decideTeacher = async (id: string, status: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/teachers/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      notify(lang === 'ar' ? `تم تحديث طلب المعلم (${status})` : `Teacher ${status}`, 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const decideCourse = async (id: string, status: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/courses/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      notify(lang === 'ar' ? `تم تحديث حالة الدورة (${status})` : `Course ${status}`, 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatSlug.trim() || !newCatAr.trim() || !newCatEn.trim()) {
      setCatError(
        lang === 'ar'
          ? 'يرجى إدخال المعرّف والاسم بالعربية والإنجليزية للتخصص.'
          : 'Please enter the slug, Arabic name, and English name for the category.'
      );
      return;
    }
    setCatError('');
    setBusy(true);
    try {
      await apiFetch('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ slug: newCatSlug.trim(), nameAr: newCatAr.trim(), nameEn: newCatEn.trim() }),
      });
      setNewCatSlug('');
      setNewCatAr('');
      setNewCatEn('');
      notify(lang === 'ar' ? 'تمت إضافة التخصص بنجاح' : 'Category added', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addModTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTerm.trim()) {
      setTermError(lang === 'ar' ? 'يرجى كتابة المصطلح المحظور أولاً.' : 'Please enter a term to block.');
      return;
    }
    setTermError('');
    setBusy(true);
    try {
      await apiFetch('/api/admin/moderation/dictionary', {
        method: 'POST',
        body: JSON.stringify({ term: newTerm.trim(), language: newTermLang, severity: 'medium' }),
      });
      setNewTerm('');
      notify(lang === 'ar' ? 'تمت إضافة المصطلح إلى القاموس' : 'Blocked term added', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveCmsDraft = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/cms/site_config/draft', {
        method: 'PUT',
        body: JSON.stringify({ content: draftConfig }),
      });
      notify(lang === 'ar' ? 'تم حفظ مسودة الموقع' : 'CMS draft saved', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const publishCms = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/cms/site_config/publish', { method: 'POST' });
      await refreshCms();
      notify(lang === 'ar' ? 'تم نشر التعديلات على الموقع' : 'CMS changes published', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const rollbackCms = async (revisionId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/cms/site_config/rollback/${revisionId}`, { method: 'POST' });
      await refreshCms();
      notify(lang === 'ar' ? 'تم استرجاع النسخة السابقة' : 'Rolled back to selected revision', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleTaPerm = async (
    ta: (typeof overview.taAccounts)[number],
    field: 'manage_lessons' | 'grade_assignments' | 'moderate_comments' | 'manage_live_attendance'
  ) => {
    const next = {
      manageLessons: field === 'manage_lessons' ? !Boolean(ta.manage_lessons) : Boolean(ta.manage_lessons),
      gradeAssignments: field === 'grade_assignments' ? !Boolean(ta.grade_assignments) : Boolean(ta.grade_assignments),
      moderateComments: field === 'moderate_comments' ? !Boolean(ta.moderate_comments) : Boolean(ta.moderate_comments),
      manageLiveAttendance:
        field === 'manage_live_attendance' ? !Boolean(ta.manage_live_attendance) : Boolean(ta.manage_live_attendance),
    };
    setBusy(true);
    try {
      await apiFetch(`/api/admin/ta/${ta.id}/permissions`, { method: 'PUT', body: JSON.stringify(next) });
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeModTerm = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/moderation/dictionary/${id}`, { method: 'DELETE' });
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateAdminReport = async (id: string, status: 'resolved' | 'dismissed') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/reports/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      notify(lang === 'ar' ? 'تم تحديث البلاغ' : 'Report updated', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const resolveAdminTicket = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/tickets/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) });
      notify(lang === 'ar' ? 'تم تحديث التذكرة' : 'Ticket updated', 'success');
      loadAdmin();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Shield className="w-6 h-6 text-[#1769FF]" />
        <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'لوحة الإدارة (Admin)' : 'Admin Control Panel'}
        </h1>
      </div>

      {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadAdmin} />}

      {/* Tab Bar */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-fit">
        {(
          [
            { id: 'approvals', label: lang === 'ar' ? 'الاعتمادات والتصنيفات' : 'Approvals & Categories' },
            { id: 'users', label: lang === 'ar' ? 'المستخدمون ومساعدو التدريس' : 'Users & TAs' },
            { id: 'moderation', label: lang === 'ar' ? 'الإشراف والبلاغات' : 'Moderation & Reports' },
            { id: 'tickets', label: lang === 'ar' ? 'تذاكر الدعم' : 'Support Tickets' },
            { id: 'cms', label: lang === 'ar' ? 'إدارة محتوى الموقع (CMS)' : 'Website CMS' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === item.id ? 'bg-[#1769FF] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'approvals' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">{lang === 'ar' ? 'طلبات اعتماد المعلمين' : 'Pending Teacher Applications'}</h2>
            {overview.pendingTeachers.length === 0 ? (
              <p className="text-xs text-slate-500">{lang === 'ar' ? 'لا توجد طلبات معلقة' : 'No pending teachers'}</p>
            ) : (
              overview.pendingTeachers.map((pt) => (
                <div key={pt.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <div className="text-sm">
                    <p className="font-semibold">{pt.full_name}</p>
                    <p className="text-xs text-slate-500">{pt.email}</p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => decideTeacher(pt.id, 'approved')} className="p-1.5 rounded-lg bg-emerald-600 text-white disabled:opacity-60" aria-label={`Approve ${pt.full_name}`}>
                      <Check className="w-4 h-4" />
                    </button>
                    <button type="button" disabled={busy} onClick={() => decideTeacher(pt.id, 'rejected')} className="p-1.5 rounded-lg bg-red-600 text-white disabled:opacity-60" aria-label={`Reject ${pt.full_name}`}>
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">{lang === 'ar' ? 'مراجعة الدورات' : 'Courses Review Queue'}</h2>
            {overview.courses.length === 0 ? (
              <p className="text-xs text-slate-500">{lang === 'ar' ? 'لا توجد دورات للمراجعة حالياً' : 'No courses in review queue'}</p>
            ) : (
              overview.courses.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0 text-sm">
                  <div>
                    <p className="font-semibold">{lang === 'ar' ? c.title_ar : c.title_en}</p>
                    <p className="text-xs text-slate-500">{c.teacher_name} · {c.status}</p>
                  </div>
                  <div className="flex gap-2">
                    {c.status !== 'approved' && (
                      <button type="button" disabled={busy} onClick={() => decideCourse(c.id, 'approved')} className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-60">
                        Approve
                      </button>
                    )}
                    {c.status !== 'rejected' && (
                      <button type="button" disabled={busy} onClick={() => decideCourse(c.id, 'rejected')} className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold disabled:opacity-60">
                        Reject
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={addCategory} noValidate className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">{lang === 'ar' ? 'إضافة تخصص جديد' : 'Add Category'}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required placeholder="slug (e.g. robotics)" value={newCatSlug} onChange={(e) => { setNewCatSlug(e.target.value); setCatError(''); }} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs" />
              <input required placeholder="الاسم بالعربية" value={newCatAr} onChange={(e) => { setNewCatAr(e.target.value); setCatError(''); }} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs" />
              <input required placeholder="Name (English)" value={newCatEn} onChange={(e) => { setNewCatEn(e.target.value); setCatError(''); }} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs" />
            </div>
            <FieldError message={catError} />
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60">Add Category</button>
          </form>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 overflow-x-auto">
            <h2 className="font-bold text-sm mb-3">{lang === 'ar' ? 'جميع المستخدمين' : 'Platform Users'}</h2>
            <table className="w-full text-xs text-start">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-start">Name</th>
                  <th className="py-2 text-start">Email</th>
                  <th className="py-2 text-start">Role</th>
                  <th className="py-2 text-end">XP</th>
                </tr>
              </thead>
              <tbody>
                {overview.users.map((u) => (
                  <tr key={u.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="py-2 font-medium">{u.full_name}</td>
                    <td className="py-2 text-slate-500">{u.email}</td>
                    <td className="py-2">{u.role}</td>
                    <td className="py-2 text-end tabular-nums">{u.xp_total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">{lang === 'ar' ? 'صلاحيات مساعدي التدريس (TA)' : 'Teaching Assistant Permissions'}</h2>
            {overview.taAccounts.length === 0 ? (
              <p className="text-xs text-slate-500">No Teaching Assistant accounts registered.</p>
            ) : (
              overview.taAccounts.map((ta) => (
                <div key={ta.id} className="py-2 border-b border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                  <p className="font-semibold">{ta.full_name} ({ta.email})</p>
                  <div className="flex flex-wrap gap-3">
                    {(
                      [
                        ['manage_lessons', 'Manage Lessons'],
                        ['grade_assignments', 'Grade Assignments'],
                        ['moderate_comments', 'Moderate Comments'],
                        ['manage_live_attendance', 'Live Attendance'],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={Boolean(ta[field])}
                          onChange={() => toggleTaPerm(ta, field)}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'moderation' && (
        <div className="space-y-6">
          <form onSubmit={addModTerm} noValidate className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <div className="flex flex-wrap gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'إضافة مصطلح محظور' : 'Add Blocked Term'}</label>
                <input required value={newTerm} onChange={(e) => { setNewTerm(e.target.value); setTermError(''); }} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs" />
              </div>
              <select value={newTermLang} onChange={(e) => setNewTermLang(e.target.value as 'ar' | 'en')} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs">
                <option value="ar">Arabic</option>
                <option value="en">English</option>
              </select>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60">Add Term</button>
            </div>
            <FieldError message={termError} />
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <h2 className="font-bold text-sm">{lang === 'ar' ? 'قاموس الفلترة التلقائية' : 'Moderation Dictionary'}</h2>
            <div className="flex flex-wrap gap-2">
              {overview.dictionary.map((d) => (
                <div key={d.id} className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-2">
                  <span>{d.term} ({d.language})</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeModTerm(d.id)}
                    className="text-red-600 disabled:opacity-50"
                    aria-label={`Remove ${d.term}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-bold text-sm">{lang === 'ar' ? 'البلاغات والشكاوى' : 'Moderation Reports'}</h2>
            {overview.reports.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <p className="font-semibold">{r.target_type} · {r.reason}</p>
                  <p className="text-slate-500">By {r.reporter_name} · Status: {r.status}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void updateAdminReport(r.id, 'resolved')} className="px-2.5 py-1 rounded bg-emerald-600 text-white disabled:opacity-60">Resolve</button>
                  <button type="button" disabled={busy} onClick={() => void updateAdminReport(r.id, 'dismissed')} className="px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-700 disabled:opacity-60">Dismiss</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'tickets' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="font-bold text-sm">{lang === 'ar' ? 'تذاكر الدعم الفني' : 'Support Tickets'}</h2>
          {overview.tickets.length === 0 ? (
            <p className="text-xs text-slate-500">{lang === 'ar' ? 'لا توجد تذاكر دعم حالياً' : 'No support tickets yet'}</p>
          ) : (
            overview.tickets.map((tk) => (
              <div key={tk.id} className="py-3 border-b border-slate-100 dark:border-slate-800 space-y-1 text-xs">
                <div className="flex justify-between">
                  <strong>{tk.subject}</strong>
                  <span>{tk.status}</span>
                </div>
                <p className="text-slate-500">{tk.name} ({tk.email})</p>
                <p>{tk.message}</p>
                <div className="flex gap-2 pt-1">
                  <button type="button" disabled={busy} onClick={() => void resolveAdminTicket(tk.id)} className="px-2.5 py-1 rounded bg-emerald-600 text-white disabled:opacity-60">Mark Resolved</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'cms' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-bold text-base">{lang === 'ar' ? 'محرر محتوى الموقع (مسودة ← معاينة ← نشر)' : 'Website CMS (Draft → Preview → Publish)'}</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => setPreviewMode((v) => !v)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                  {previewMode ? 'Edit Mode' : 'Preview Draft'}
                </button>
                <button type="button" disabled={busy} onClick={saveCmsDraft} className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold disabled:opacity-60">Save Draft</button>
                <button type="button" disabled={busy} onClick={publishCms} className="px-3 py-1.5 rounded-lg bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60">Publish Live</button>
              </div>
            </div>

            {previewMode ? (
              <div className="rounded-xl border border-dashed border-[#1769FF] p-5 space-y-2 bg-[#F5F8FF] dark:bg-slate-800/40">
                <p className="text-xs font-bold text-[#1769FF]">Draft Preview</p>
                <h3 className="text-xl font-bold">{String(lang === 'ar' ? draftConfig.heroTitleAr : draftConfig.heroTitleEn)}</h3>
                <p className="text-sm">{String(lang === 'ar' ? draftConfig.heroSubtitleAr : draftConfig.heroSubtitleEn)}</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold mb-1">Platform Name</label>
                  <input value={String(draftConfig.platformName || '')} onChange={(e) => setDraftConfig({ ...draftConfig, platformName: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Announcement Banner (AR)</label>
                  <input value={String(draftConfig.announcementBannerAr || '')} onChange={(e) => setDraftConfig({ ...draftConfig, announcementBannerAr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Hero Title (AR)</label>
                  <input value={String(draftConfig.heroTitleAr || '')} onChange={(e) => setDraftConfig({ ...draftConfig, heroTitleAr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Hero Title (EN)</label>
                  <input value={String(draftConfig.heroTitleEn || '')} onChange={(e) => setDraftConfig({ ...draftConfig, heroTitleEn: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <h3 className="font-bold text-sm">{lang === 'ar' ? 'سجل المراجعات والاسترجاع (Rollback)' : 'Revision History & Rollback'}</h3>
            {cmsRevisions.length === 0 ? (
              <p className="text-xs text-slate-500">No published revisions recorded yet.</p>
            ) : (
              cmsRevisions.map((rev) => (
                <div key={rev.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 text-xs">
                  <span>{rev.slug} · {rev.editor_name || 'Admin'} · {new Date(rev.created_at).toLocaleString()}</span>
                  <button type="button" disabled={busy} onClick={() => rollbackCms(rev.id)} className="inline-flex items-center gap-1 text-[#1769FF] font-semibold hover:underline disabled:opacity-50">
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Rollback</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// SUPER ADMIN COMPLETE PLATFORM & WEBSITE CONTROL CENTER
// ==========================================
type SuperAdminTab = 'overview' | 'users' | 'education' | 'cms' | 'media' | 'security';

const VALID_TABS: SuperAdminTab[] = ['overview', 'users', 'education', 'cms', 'media', 'security'];

export function SuperAdminDashboardPage() {
  const { lang, notify, siteSettings, refreshCms, addWsListener } = useApp();
  const txt = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get('tab') as SuperAdminTab | null;
  const activeTab: SuperAdminTab = paramTab && VALID_TABS.includes(paramTab) ? paramTab : 'overview';

  const setActiveTab = (next: SuperAdminTab) => {
    setSearchParams({ tab: next }, { replace: true });
  };

  const [analytics, setAnalytics] = useState<{
    supabaseConnected: boolean;
    metrics: {
      totalUsers: number;
      activeUsers: number;
      inactiveUsers: number;
      suspendedUsers: number;
      newRegistrations7d: number;
      totalCourses: number;
      publishedCourses: number;
      pendingCourses: number;
      totalLessons: number;
      totalEnrollments: number;
      totalReviews: number;
      openTickets: number;
      totalMediaAssets: number;
    };
    auditLogs: Array<{
      id: string;
      actor_name: string | null;
      actor_email: string | null;
      action: string;
      target_type: string;
      target_id: string | null;
      created_at: string;
    }>;
  } | null>(null);

  const [adminOverview, setAdminOverview] = useState<{
    tickets: Array<{ id: string; name: string; email: string; subject: string; message: string; status: string; created_at: string }>;
    reports: Array<{ id: string; reporter_name: string; target_type: string; target_id: string; reason: string; status: string }>;
    dictionary: Array<{ id: string; term: string; language: string; severity: string; is_active?: boolean | number }>;
    pendingTeachers: Array<{ id: string; full_name: string; email: string; bio: string }>;
    taAccounts: Array<{
      id: string;
      full_name: string;
      email: string;
      manage_lessons: number | boolean;
      grade_assignments: number | boolean;
      moderate_comments: number | boolean;
      manage_live_attendance: number | boolean;
    }>;
  } | null>(null);

  const [modSettings, setModSettings] = useState<{
    enabled: boolean;
    strictEvasion: boolean;
    activeCount: number;
    totalCount: number;
  }>({ enabled: true, strictEvasion: true, activeCount: 0, totalCount: 0 });

  const [loadError, setLoadError] = useState<unknown>(null);
  const [auditFilter, setAuditFilter] = useState('');
  const [newTerm, setNewTerm] = useState('');
  const [termInputError, setTermInputError] = useState('');
  const [newTermLang, setNewTermLang] = useState<'ar' | 'en' | 'other'>('ar');
  const [newTermSeverity, setNewTermSeverity] = useState<'low' | 'medium' | 'high'>('medium');
  const [testInput, setTestInput] = useState('');
  const [testResult, setTestResult] = useState<{ cleanedText: string; flagged: boolean; matchedCount: number } | null>(null);
  const [testingFilter, setTestingFilter] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoadError(null);
    try {
      const [ana, ov, mod] = await Promise.all([
        apiFetch<NonNullable<typeof analytics>>('/api/super-admin/analytics'),
        apiFetch<NonNullable<typeof adminOverview>>('/api/admin/overview'),
        apiFetch<typeof modSettings>('/api/admin/moderation/settings'),
      ]);
      setAnalytics(ana);
      setAdminOverview(ov);
      if (mod) setModSettings(mod);
    } catch (err) {
      setLoadError(err);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
    return addWsListener((event) => {
      if (event === 'admin:refresh') {
        loadAnalytics();
      }
    });
  }, [loadAnalytics, addWsListener]);

  const toggleSetting = async (key: 'registration_enabled' | 'maintenance_mode', nextVal: boolean) => {
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/settings/${key}`, {
        method: 'PUT',
        body: JSON.stringify({ value: nextVal }),
      });
      if (key === 'maintenance_mode') {
        await apiFetch('/api/super-admin/cms/branding', {
          method: 'PUT',
          body: JSON.stringify({ maintenanceMode: nextVal }),
        });
      }
      await refreshCms();
      notify(lang === 'ar' ? 'تم تحديث إعداد المنصة' : 'Platform setting updated', 'success');
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateTicket = async (id: string, status: 'in_progress' | 'resolved' | 'closed') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(lang === 'ar' ? 'تم تحديث حالة التذكرة' : 'Ticket updated', 'success');
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateReport = async (id: string, status: 'resolved' | 'dismissed') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(lang === 'ar' ? 'تم تحديث البلاغ' : 'Report updated', 'success');
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addBlockedTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTerm.trim()) {
      setTermInputError(lang === 'ar' ? 'يرجى كتابة الكلمة أو التعبير المراد حظره.' : 'Please enter a word or term to block.');
      return;
    }
    setTermInputError('');
    setBusy(true);
    try {
      await apiFetch('/api/admin/moderation/dictionary', {
        method: 'POST',
        body: JSON.stringify({
          term: newTerm.trim(),
          language: newTermLang,
          severity: newTermSeverity,
          isActive: true,
        }),
      });
      setNewTerm('');
      notify(lang === 'ar' ? 'تمت إضافة المصطلح إلى القاموس' : 'Blocked term added', 'success');
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleBlockedTerm = async (id: string, currentlyActive: boolean) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/moderation/dictionary/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentlyActive }),
      });
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeBlockedTerm = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/moderation/dictionary/${id}`, { method: 'DELETE' });
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateModerationSettings = async (patch: { enabled?: boolean; strictEvasion?: boolean }) => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/moderation/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      notify(lang === 'ar' ? 'تم تحديث إعدادات فلترة الألفاظ' : 'Profanity filter settings updated', 'success');
      loadAnalytics();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTestProfanity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testInput.trim()) return;
    setTestingFilter(true);
    try {
      const res = await apiFetch<{ cleanedText: string; flagged: boolean; matchedCount: number }>(
        '/api/admin/moderation/test',
        { method: 'POST', body: JSON.stringify({ text: testInput }) }
      );
      setTestResult(res);
    } catch (err) {
      notify(err, 'error');
    } finally {
      setTestingFilter(false);
    }
  };

  const tabs: Array<{ id: SuperAdminTab; icon: React.ComponentType<{ className?: string }>; label: string }> = [
    { id: 'overview', icon: LayoutDashboard, label: txt('نظرة عامة', 'Overview') },
    { id: 'users', icon: Users, label: txt('إدارة المستخدمين', 'Users & Roles') },
    { id: 'education', icon: GraduationCap, label: txt('الدورات والدروس', 'Education & Courses') },
    { id: 'cms', icon: Palette, label: txt('التحكم في الموقع (CMS)', 'Website CMS & Brand') },
    { id: 'media', icon: FileImage, label: txt('مكتبة الوسائط', 'Media Library') },
    { id: 'security', icon: ShieldAlert, label: txt('الأمان والسجلات والدعم', 'Security, Logs & Support') },
  ];

  const m = analytics?.metrics;
  const filteredLogs = (analytics?.auditLogs || []).filter((log) => {
    if (!auditFilter.trim()) return true;
    const q = auditFilter.trim().toLowerCase();
    return (
      log.action.toLowerCase().includes(q) ||
      log.target_type.toLowerCase().includes(q) ||
      (log.actor_name || '').toLowerCase().includes(q) ||
      (log.actor_email || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Control Center Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#7547E8]/10 border border-[#7547E8]/20 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-[#7547E8]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
              {txt('مركز تحكم المدير العام', 'Super Admin Control Center')}
            </h1>
            <p className="text-xs text-slate-500">
              {txt(
                'إدارة كاملة للمستخدمين، المحتوى، الهوية، الدورات، الوسائط، وسجلات الأمان من قاعدة البيانات الحية.',
                'Full real-time control over users, branding, CMS pages/sections, courses, media, and security logs.'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadAnalytics}
          className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          {txt('تحديث الإحصائيات', 'Refresh Analytics')}
        </button>
      </div>

      {/* Primary Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#7547E8] text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <>
          {loadError && !analytics ? (
            <ErrorBanner error={loadError} onRetry={loadAnalytics} />
          ) : !analytics || !m ? (
            <LoadingSkeleton rows={5} />
          ) : (
            <div className="space-y-6">
              {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadAnalytics} />}
              {/* Real Database KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: txt('إجمالي المستخدمين', 'Total Registered Users'),
                    value: m.totalUsers,
                    sub: `${m.activeUsers} ${txt('نشط', 'active')} · ${m.suspendedUsers} ${txt('معلّق', 'suspended')}`,
                    color: 'text-[#1769FF]',
                    tab: 'users' as SuperAdminTab,
                  },
                  {
                    label: txt('تسجيلات جديدة (7 أيام)', 'New Registrations (7d)'),
                    value: m.newRegistrations7d,
                    sub: `${m.inactiveUsers} ${txt('غير نشط', 'inactive')}`,
                    color: 'text-emerald-600',
                    tab: 'users' as SuperAdminTab,
                  },
                  {
                    label: txt('الدورات المنشورة', 'Published Courses'),
                    value: m.publishedCourses,
                    sub: `${m.totalCourses} ${txt('إجمالي', 'total')} · ${m.totalLessons} ${txt('درس', 'lessons')}`,
                    color: 'text-[#7547E8]',
                    tab: 'education' as SuperAdminTab,
                  },
                  {
                    label: txt('التسجيلات والتذاكر', 'Enrollments & Tickets'),
                    value: m.totalEnrollments,
                    sub: `${m.openTickets} ${txt('تذكرة مفتوحة', 'open tickets')} · ${m.totalMediaAssets} ${txt('ملف', 'media')}`,
                    color: 'text-[#00A8FF]',
                    tab: 'security' as SuperAdminTab,
                  },
                ].map((kpi) => (
                  <button
                    key={kpi.label}
                    type="button"
                    onClick={() => setActiveTab(kpi.tab)}
                    className="text-start rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-[#7547E8]/40 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-medium text-slate-500">{kpi.label}</span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                    <p className={`text-2xl font-bold font-mono-tabular ${kpi.color}`}>{kpi.value}</p>
                    <p className="text-[11px] text-slate-500 mt-1">{kpi.sub}</p>
                  </button>
                ))}
              </div>

              {/* Quick Management Shortcuts */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('cms')}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-start hover:border-[#1769FF] transition-colors space-y-2"
                >
                  <Palette className="w-5 h-5 text-[#1769FF]" />
                  <h2 className="font-bold text-sm text-[#071A3D] dark:text-white">
                    {txt('تخصيص الهوية والمحتوى', 'Branding, Colors & Website CMS')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {txt(
                      'غيّر الشعار، الألوان، القوائم، الصفحات، الأقسام، والإعلانات مباشرة.',
                      'Edit logo, dimensions, brand colors, navigation, pages, sections, and banners.'
                    )}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('education')}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-start hover:border-[#7547E8] transition-colors space-y-2"
                >
                  <BookOpen className="w-5 h-5 text-[#7547E8]" />
                  <h2 className="font-bold text-sm text-[#071A3D] dark:text-white">
                    {txt('إدارة الدورات والمناهج', 'Courses, Lessons & Paths')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {txt(
                      'أنشئ التخصصات والدورات والدروس ومسارات التعلم واعتمد التقييمات.',
                      'Create categories, courses, curriculum lessons, learning paths, and moderate reviews.'
                    )}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('media')}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-start hover:border-emerald-500 transition-colors space-y-2"
                >
                  <FileImage className="w-5 h-5 text-emerald-600" />
                  <h2 className="font-bold text-sm text-[#071A3D] dark:text-white">
                    {txt('مكتبة الوسائط السحابية', 'Media Library Storage')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {txt(
                      'ارفع صور الدورات والشعارات والبنرات والملفات واستخدم روابطها.',
                      'Upload course thumbnails, logos, banners, and documents with permanent links.'
                    )}
                  </p>
                </button>
              </div>

              {/* Recent Security Audit Logs & Open Tickets Snapshot */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-sm flex items-center gap-2">
                      <Activity className="w-4 h-4 text-[#7547E8]" />
                      <span>{txt('أحدث عمليات النظام (Audit Log)', 'Recent Audit Activity')}</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('security')}
                      className="text-xs text-[#1769FF] font-semibold hover:underline"
                    >
                      {txt('عرض الكل', 'View all')}
                    </button>
                  </div>
                  {analytics.auditLogs.length === 0 ? (
                    <p className="text-xs text-slate-500">{txt('لا توجد عمليات مسجلة بعد', 'No audit events recorded yet')}</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {analytics.auditLogs.slice(0, 8).map((log) => (
                        <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                          <div>
                            <span className="font-semibold text-[#071A3D] dark:text-white">{log.action}</span>
                            <span className="text-slate-500"> · {log.actor_name || 'System'} · {log.target_type}</span>
                          </div>
                          <span className="font-mono-tabular text-[11px] text-slate-400">
                            {new Date(log.created_at).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold text-sm flex items-center gap-2">
                      <Ticket className="w-4 h-4 text-[#00A8FF]" />
                      <span>{txt('أحدث تذاكر الدعم', 'Latest Support Tickets')}</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('security')}
                      className="text-xs text-[#1769FF] font-semibold hover:underline"
                    >
                      {txt('إدارة التذاكر', 'Manage')}
                    </button>
                  </div>
                  {!adminOverview || adminOverview.tickets.length === 0 ? (
                    <p className="text-xs text-slate-500">{txt('لا توجد تذاكر دعم حالياً', 'No support tickets yet')}</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {adminOverview.tickets.slice(0, 5).map((tk) => (
                        <div key={tk.id} className="py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold truncate">{tk.subject}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              tk.status === 'resolved'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                            }`}>
                              {tk.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">{tk.name} ({tk.email})</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: USERS */}
      {activeTab === 'users' && <SuperAdminUsersTab onMutated={loadAnalytics} />}

      {/* TAB 3: EDUCATION */}
      {activeTab === 'education' && <SuperAdminEducationTab onMutated={loadAnalytics} />}

      {/* TAB 4: WEBSITE CMS & BRANDING */}
      {activeTab === 'cms' && <SuperAdminCmsTab />}

      {/* TAB 5: MEDIA LIBRARY */}
      {activeTab === 'media' && <SuperAdminMediaTab />}

      {/* TAB 6: SECURITY, AUDIT LOGS, TICKETS & MODERATION */}
      {activeTab === 'security' && (
        <div className="space-y-6">
          {/* Quick Platform Switches */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-bold text-sm">{txt('فتح التسجيل العام', 'Public Registration')}</h2>
                <p className="text-xs text-slate-500">
                  {txt('السماح للمستخدمين الجدد بإنشاء حسابات جديدة من صفحة التسجيل.', 'Allow new visitors to register via /register.')}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => toggleSetting('registration_enabled', !Boolean(siteSettings.registration_enabled))}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors disabled:opacity-60 ${
                  Boolean(siteSettings.registration_enabled)
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {Boolean(siteSettings.registration_enabled) ? txt('مفعل', 'Enabled') : txt('معطل', 'Disabled')}
              </button>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-center justify-between gap-4">
              <div>
                <h2 className="font-bold text-sm">{txt('وضع الصيانة', 'Maintenance Mode')}</h2>
                <p className="text-xs text-slate-500">
                  {txt('يعرض تنبيه صيانة للزوار مع بقاء لوحة المدير العام متاحة.', 'Shows maintenance notice to visitors while keeping Super Admin access active.')}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => toggleSetting('maintenance_mode', !Boolean(siteSettings.maintenance_mode))}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors disabled:opacity-60 ${
                  Boolean(siteSettings.maintenance_mode)
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {Boolean(siteSettings.maintenance_mode) ? txt('مفعل', 'Active') : txt('متوقف', 'Off')}
              </button>
            </div>
          </div>

          {/* Support Tickets & Moderation Reports */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h2 className="font-bold text-sm flex items-center gap-2">
                <Ticket className="w-4 h-4 text-[#1769FF]" />
                <span>{txt('تذاكر الدعم الفني', 'Support Tickets')}</span>
              </h2>
              {!adminOverview || adminOverview.tickets.length === 0 ? (
                <p className="text-xs text-slate-500">{txt('لا توجد تذاكر دعم حالياً', 'No support tickets submitted yet')}</p>
              ) : (
                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {adminOverview.tickets.map((tk) => (
                    <div key={tk.id} className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-[#071A3D] dark:text-white">{tk.subject}</strong>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold">
                          {tk.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">{tk.name} · {tk.email}</p>
                      <p className="text-slate-600 dark:text-slate-300">{tk.message}</p>
                      <div className="flex gap-2 pt-1">
                        {tk.status !== 'resolved' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => updateTicket(tk.id, 'resolved')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-60"
                          >
                            {txt('تم الحل', 'Mark Resolved')}
                          </button>
                        )}
                        {tk.status === 'open' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => updateTicket(tk.id, 'in_progress')}
                            className="px-2.5 py-1 rounded-lg bg-[#1769FF] text-white font-semibold disabled:opacity-60"
                          >
                            {txt('قيد المعالجة', 'In Progress')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-sm flex items-center gap-2">
                  <MessageSquareWarning className="w-4 h-4 text-amber-500" />
                  <span>{txt('الفلترة التلقائية للألفاظ والبلاغات', 'Global Profanity Filter & Reports')}</span>
                </h2>
                <span className="text-[11px] font-mono-tabular text-slate-500">
                  {modSettings.activeCount}/{modSettings.totalCount} {txt('كلمة مفعّلة', 'active rules')}
                </span>
              </div>

              {/* Global Profanity Filter Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F5F8FF]/60 dark:bg-slate-800/40 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#071A3D] dark:text-white">
                      {txt('تفعيل الفلترة الشاملة', 'Global Profanity Filter')}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {txt('يستبدل الكلمات المسيئة بـ ****', 'Replaces offensive words with ****')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => updateModerationSettings({ enabled: !modSettings.enabled })}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                      modSettings.enabled
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {modSettings.enabled ? txt('مفعل', 'Active') : txt('معطل', 'Off')}
                  </button>
                </div>

                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F5F8FF]/60 dark:bg-slate-800/40 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#071A3D] dark:text-white">
                      {txt('كشف محاولات التمويه', 'Strict Evasion Detection')}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {txt('الرموز والمسافات والأرقام المتكررة', 'Spaced letters, leetspeak & symbols')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => updateModerationSettings({ strictEvasion: !modSettings.strictEvasion })}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                      modSettings.strictEvasion
                        ? 'bg-[#1769FF] text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {modSettings.strictEvasion ? txt('صارم', 'Strict') : txt('قياسي', 'Standard')}
                  </button>
                </div>
              </div>

              {/* Add Blocked Word Form */}
              <form onSubmit={addBlockedTerm} noValidate className="space-y-1.5">
                <div className="flex flex-wrap gap-2">
                  <input
                    required
                    value={newTerm}
                    onChange={(e) => {
                      setNewTerm(e.target.value);
                      setTermInputError('');
                    }}
                    placeholder={txt('أضف كلمة أو تعبيراً محظوراً...', 'Add blocked word or term...')}
                    className="flex-1 min-w-[140px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
                  />
                  <select
                    value={newTermLang}
                    onChange={(e) => setNewTermLang(e.target.value as 'ar' | 'en' | 'other')}
                    aria-label={txt('لغة المصطلح', 'Term language')}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
                  >
                    <option value="ar">AR</option>
                    <option value="en">EN</option>
                    <option value="other">{txt('أخرى', 'Other')}</option>
                  </select>
                  <select
                    value={newTermSeverity}
                    onChange={(e) => setNewTermSeverity(e.target.value as 'low' | 'medium' | 'high')}
                    aria-label={txt('درجة الخطورة', 'Term severity')}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
                  >
                    <option value="low">{txt('منخفض', 'Low')}</option>
                    <option value="medium">{txt('متوسط', 'Medium')}</option>
                    <option value="high">{txt('مرتفع', 'High')}</option>
                  </select>
                  <button type="submit" disabled={busy} className="px-3.5 py-1.5 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60">
                    {txt('إضافة', 'Add')}
                  </button>
                </div>
                <FieldError message={termInputError} />
              </form>

              {/* Dictionary Words List */}
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto p-1">
                {(adminOverview?.dictionary || []).map((d) => {
                  const isActive = d.is_active !== false && d.is_active !== 0;
                  return (
                    <span
                      key={d.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ${
                        isActive
                          ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800'
                          : 'border-dashed border-slate-300 dark:border-slate-700 opacity-50'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => toggleBlockedTerm(d.id, isActive)}
                        title={isActive ? txt('تعطيل', 'Disable') : txt('تفعيل', 'Enable')}
                        className="hover:underline disabled:opacity-50"
                      >
                        {d.term} ({d.language} · {d.severity})
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => removeBlockedTerm(d.id)}
                        className="text-red-500 hover:text-red-700 disabled:opacity-50"
                        aria-label={`Remove ${d.term}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>

              {/* Live Filter Test Sandbox */}
              <form onSubmit={handleTestProfanity} className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {txt('اختبار فلتر الألفاظ مباشرة (مع كشف التمويه)', 'Live Profanity Filter Tester')}
                </label>
                <div className="flex gap-2">
                  <input
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    placeholder={txt('اكتب نصاً لاختبار الفلتر...', 'Type sample text to test filter...')}
                    className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={testingFilter || !testInput.trim()}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {txt('اختبار', 'Test')}
                  </button>
                </div>
                {testResult && (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#071A3D] dark:text-white">
                        {txt('النتيجة:', 'Output:')} <span className="font-mono">{testResult.cleanedText}</span>
                      </span>
                      <span className={`text-[10px] font-bold ${testResult.flagged ? 'text-amber-600' : 'text-emerald-600'}`}>
                        {testResult.flagged
                          ? `${txt('تم حجب', 'Filtered')} (${testResult.matchedCount})`
                          : txt('نص سليم', 'Clean')}
                      </span>
                    </div>
                  </div>
                )}
              </form>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
                {(adminOverview?.reports || []).length === 0 ? (
                  <p className="text-xs text-slate-500">{txt('لا توجد بلاغات معلقة', 'No moderation reports')}</p>
                ) : (
                  (adminOverview?.reports || []).map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <div>
                        <p className="font-semibold">{r.target_type} · {r.reason}</p>
                        <p className="text-[11px] text-slate-500">{r.reporter_name} · {r.status}</p>
                      </div>
                      <div className="flex gap-1.5">
                        <button type="button" disabled={busy} onClick={() => updateReport(r.id, 'resolved')} className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] disabled:opacity-60">
                          Resolve
                        </button>
                        <button type="button" disabled={busy} onClick={() => updateReport(r.id, 'dismissed')} className="px-2 py-1 rounded bg-slate-200 dark:bg-slate-700 text-[11px] disabled:opacity-60">
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Complete Security Audit Logs */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-bold text-sm">{txt('سجلات التدقيق الأمني الكاملة (Audit Logs)', 'Full Security Audit Logs')}</h2>
              <input
                value={auditFilter}
                onChange={(e) => setAuditFilter(e.target.value)}
                placeholder={txt('تصفية السجل حسب الإجراء أو المستخدم...', 'Filter logs by action, actor, or target...')}
                className="w-full sm:w-72 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
              />
            </div>

            {filteredLogs.length === 0 ? (
              <p className="text-xs text-slate-500">{txt('لا توجد سجلات مطابقة', 'No matching audit logs')}</p>
            ) : (
              <table className="w-full text-xs text-start">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-start">{txt('الوقت', 'Time')}</th>
                    <th className="py-2 text-start">{txt('المنفذ', 'Actor')}</th>
                    <th className="py-2 text-start">{txt('الإجراء', 'Action')}</th>
                    <th className="py-2 text-start">{txt('الهدف', 'Target')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="border-b border-slate-100 dark:border-slate-800/60">
                      <td className="py-2 font-mono-tabular text-slate-500">{new Date(log.created_at).toLocaleString()}</td>
                      <td className="py-2">{log.actor_name || log.actor_email || 'System'}</td>
                      <td className="py-2 font-semibold text-[#7547E8]">{log.action}</td>
                      <td className="py-2 font-mono-tabular text-slate-500">
                        {log.target_type} {log.target_id ? `· ${log.target_id.slice(0, 8)}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

