import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Eye,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { apiFetch, getApiFieldError } from '../../../lib/api';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog';
import { ErrorBanner, FieldError, LoadingSkeleton } from '../../../components/common/States';

interface ManagedUserRow {
  id: string;
  email: string;
  full_name: string;
  role: string;
  account_type_label: string;
  teacher_status: string;
  account_status: 'active' | 'inactive' | 'suspended';
  email_verified: number | boolean;
  xp_total: number;
  is_online: number | boolean;
  last_seen_at: string | null;
  last_sign_in_at: string | null;
  created_at: string;
}

interface PendingTeacherRow {
  id: string;
  email: string;
  full_name: string;
  bio: string;
  created_at: string;
}

export function SuperAdminUsersTab({
  onMutated,
}: {
  onMutated?: () => void;
}) {
  const { lang, t, user: currentUser, notify, addWsListener } = useApp();
  const [users, setUsers] = useState<ManagedUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [stats, setStats] = useState({
    totalUsers: 0,
    activeUsers: 0,
    suspendedUsers: 0,
    newRegistrations7d: 0,
  });
  const [pendingTeachers, setPendingTeachers] = useState<PendingTeacherRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortField, setSortField] = useState('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'student' | 'teacher' | 'parent' | 'teaching_assistant' | 'admin' | 'super_admin'>('student');
  const [newStatus, setNewStatus] = useState<'active' | 'inactive' | 'suspended'>('active');
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [createFormError, setCreateFormError] = useState<unknown>(null);

  const [detailData, setDetailData] = useState<{
    user: ManagedUserRow & { bio?: string };
    enrollmentsCount: number;
    coursesCreatedCount: number;
    auditLogs: Array<{ id: string; action: string; target_type: string; created_at: string }>;
  } | null>(null);

  const [editingUser, setEditingUser] = useState<ManagedUserRow | null>(null);
  const [editForm, setEditForm] = useState({
    fullName: '',
    role: 'student',
    accountTypeLabel: 'student',
    accountStatus: 'active' as 'active' | 'inactive' | 'suspended',
    teacherStatus: 'none',
    bio: '',
  });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editFormError, setEditFormError] = useState<unknown>(null);

  const [deleteTarget, setDeleteTarget] = useState<ManagedUserRow | null>(null);
  const [busy, setBusy] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sort: sortField,
        dir: sortDir,
      });
      if (q.trim()) qs.set('q', q.trim());
      if (roleFilter !== 'all') qs.set('role', roleFilter);
      if (statusFilter !== 'all') qs.set('status', statusFilter);

      const [res, eduRes] = await Promise.all([
        apiFetch<{
          users: ManagedUserRow[];
          total: number;
          stats: typeof stats;
        }>(`/api/super-admin/users?${qs.toString()}`),
        apiFetch<{ pendingTeachers: PendingTeacherRow[] }>('/api/super-admin/education/overview'),
      ]);
      setUsers(res.users);
      setTotal(res.total);
      setStats(res.stats);
      setPendingTeachers(eduRes.pendingTeachers || []);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [page, sortField, sortDir, q, roleFilter, statusFilter]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    const unsub = addWsListener((event) => {
      if (event === 'admin:refresh') {
        void loadUsers();
      }
    });
    return unsub;
  }, [addWsListener, loadUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateFormError(null);
    const nextErrors: Record<string, string> = {};
    if (newFullName.trim().length < 2) {
      nextErrors.fullName = lang === 'ar' ? 'الاسم الكامل يجب أن يكون حرفين على الأقل.' : 'Full name must be at least 2 characters.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) {
      nextErrors.email = lang === 'ar' ? 'يرجى إدخال بريد إلكتروني صحيح.' : 'Please enter a valid email address.';
    }
    if (newPassword.length < 8) {
      nextErrors.password = lang === 'ar' ? 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.' : 'Password must be at least 8 characters.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setCreateErrors(nextErrors);
      return;
    }
    setCreateErrors({});

    setBusy(true);
    try {
      await apiFetch('/api/super-admin/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newFullName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          role: newRole,
          accountStatus: newStatus,
        }),
      });
      setCreateOpen(false);
      setNewFullName('');
      setNewEmail('');
      setNewPassword('');
      notify(lang === 'ar' ? 'تم إنشاء الحساب بنجاح' : 'User account created', 'success');
      await loadUsers();
      onMutated?.();
    } catch (err) {
      setCreateFormError(err);
      const serverErrs: Record<string, string> = {};
      for (const k of ['fullName', 'email', 'password']) {
        const msg = getApiFieldError(err, k, lang);
        if (msg) serverErrs[k] = msg;
      }
      if (Object.keys(serverErrs).length > 0) setCreateErrors(serverErrs);
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openDetails = async (userId: string) => {
    try {
      const res = await apiFetch<NonNullable<typeof detailData>>(`/api/super-admin/users/${userId}`);
      setDetailData(res);
    } catch (err) {
      notify(err, 'error');
    }
  };

  const openEdit = async (u: ManagedUserRow) => {
    try {
      const res = await apiFetch<{ user: ManagedUserRow & { bio?: string } }>(`/api/super-admin/users/${u.id}`);
      setEditErrors({});
      setEditFormError(null);
      setEditingUser(u);
      setEditForm({
        fullName: res.user.full_name,
        role: res.user.role,
        accountTypeLabel: res.user.account_type_label || 'student',
        accountStatus: res.user.account_status || 'active',
        teacherStatus: res.user.teacher_status || 'none',
        bio: res.user.bio || '',
      });
    } catch (err) {
      notify(err, 'error');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditFormError(null);
    if (editForm.fullName.trim().length < 2) {
      setEditErrors({
        fullName: lang === 'ar' ? 'الاسم الكامل يجب أن يكون حرفين على الأقل.' : 'Full name must be at least 2 characters.',
      });
      return;
    }
    setEditErrors({});
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...editForm, fullName: editForm.fullName.trim() }),
      });
      setEditingUser(null);
      notify(lang === 'ar' ? 'تم تحديث بيانات المستخدم' : 'User updated successfully', 'success');
      await loadUsers();
      onMutated?.();
    } catch (err) {
      setEditFormError(err);
      const nameErr = getApiFieldError(err, 'fullName', lang);
      if (nameErr) setEditErrors({ fullName: nameErr });
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickStatus = async (u: ManagedUserRow, accountStatus: 'active' | 'inactive' | 'suspended') => {
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ accountStatus }),
      });
      notify(
        lang === 'ar' ? `تم تحديث حالة الحساب إلى ${accountStatus}` : `Account status updated to ${accountStatus}`,
        'success'
      );
      await loadUsers();
      onMutated?.();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/users/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      notify(lang === 'ar' ? 'تم حذف الحساب نهائياً' : 'User permanently deleted', 'success');
      await loadUsers();
      onMutated?.();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const decideTeacher = async (teacherId: string, status: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await apiFetch(`/api/admin/teachers/${teacherId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      notify(
        lang === 'ar' ? `تم تحديث طلب المعلم (${status})` : `Teacher ${status}`,
        'success'
      );
      await loadUsers();
      onMutated?.();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">{lang === 'ar' ? 'إجمالي المسجلين' : 'Total Registered Users'}</p>
          <p className="text-2xl font-bold text-[#071A3D] dark:text-white tabular-nums mt-1">{stats.totalUsers}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">{lang === 'ar' ? 'الحسابات النشطة' : 'Active Accounts'}</p>
          <p className="text-2xl font-bold text-emerald-600 tabular-nums mt-1">{stats.activeUsers}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">{lang === 'ar' ? 'حسابات موقوفة' : 'Suspended Users'}</p>
          <p className="text-2xl font-bold text-red-600 tabular-nums mt-1">{stats.suspendedUsers}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">{lang === 'ar' ? 'تسجيلات آخر 7 أيام' : 'New Registrations (7d)'}</p>
          <p className="text-2xl font-bold text-[#1769FF] tabular-nums mt-1">{stats.newRegistrations7d}</p>
        </div>
      </div>

      {/* Pending Teacher Approvals */}
      {pendingTeachers.length > 0 && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900 dark:text-amber-200">
            <ShieldCheck className="w-4 h-4" />
            <span>{lang === 'ar' ? 'طلبات اعتماد المعلمين المعلقة' : 'Pending Teacher Approval Requests'}</span>
          </div>
          <div className="space-y-2">
            {pendingTeachers.map((pt) => (
              <div
                key={pt.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 text-xs"
              >
                <div>
                  <p className="font-bold text-[#071A3D] dark:text-white">{pt.full_name}</p>
                  <p className="text-slate-500">{pt.email}</p>
                  {pt.bio && <p className="text-slate-600 dark:text-slate-300 mt-1">{pt.bio}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decideTeacher(pt.id, 'approved')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'اعتماد' : 'Approve'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decideTeacher(pt.id, 'rejected')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold disabled:opacity-60"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'رفض' : 'Reject'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search, Filters & Create Button */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[220px] relative">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setPage(1);
                setQ(e.target.value);
              }}
              placeholder={lang === 'ar' ? 'ابحث بالاسم أو البريد الإلكتروني أو المعرّف...' : 'Search by name, email, or user ID...'}
              className="w-full ps-9 pe-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => {
                setPage(1);
                setRoleFilter(e.target.value);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
            >
              <option value="all">{lang === 'ar' ? 'كل الأدوار' : 'All Roles'}</option>
              <option value="student">{t.roles.student}</option>
              <option value="teacher">{t.roles.teacher}</option>
              <option value="parent">{t.roles.parent}</option>
              <option value="teaching_assistant">{t.roles.teaching_assistant}</option>
              <option value="admin">{t.roles.admin}</option>
              <option value="super_admin">{t.roles.super_admin}</option>
            </select>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
            >
              <option value="all">{lang === 'ar' ? 'كل الحالات' : 'All Statuses'}</option>
              <option value="active">{lang === 'ar' ? 'نشط' : 'Active'}</option>
              <option value="inactive">{lang === 'ar' ? 'غير نشط' : 'Inactive'}</option>
              <option value="suspended">{lang === 'ar' ? 'موقوف' : 'Suspended'}</option>
            </select>

            <select
              aria-label="Sort field"
              value={`${sortField}:${sortDir}`}
              onChange={(e) => {
                const [f, d] = e.target.value.split(':') as [string, 'asc' | 'desc'];
                setSortField(f);
                setSortDir(d);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-xs"
            >
              <option value="created_at:desc">{lang === 'ar' ? 'الأحدث تسجيلاً' : 'Newest First'}</option>
              <option value="created_at:asc">{lang === 'ar' ? 'الأقدم تسجيلاً' : 'Oldest First'}</option>
              <option value="full_name:asc">{lang === 'ar' ? 'الاسم (أ-ي)' : 'Name (A-Z)'}</option>
              <option value="xp_total:desc">{lang === 'ar' ? 'الأعلى XP' : 'Highest XP'}</option>
              <option value="last_sign_in_at:desc">{lang === 'ar' ? 'آخر تسجيل دخول' : 'Last Sign-In'}</option>
            </select>

            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold hover:bg-[#1254D4]"
            >
              <Plus className="w-4 h-4" />
              <span>{lang === 'ar' ? 'إنشاء مستخدم' : 'Create User'}</span>
            </button>
          </div>
        </div>

        {/* Users Table */}
        {loading ? (
          <LoadingSkeleton rows={4} />
        ) : loadError ? (
          <ErrorBanner error={loadError} onRetry={loadUsers} />
        ) : users.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            {lang === 'ar' ? 'لا يوجد مستخدمون مطابقون للبحث.' : 'No users match the current filter.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2.5 pe-3 text-start">{lang === 'ar' ? 'المستخدم' : 'User'}</th>
                  <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}</th>
                  <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الدور' : 'Role'}</th>
                  <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'تاريخ التسجيل' : 'Registered'}</th>
                  <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'آخر دخول' : 'Last Sign-In'}</th>
                  <th className="py-2.5 ps-3 text-end">{lang === 'ar' ? 'الإجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = currentUser?.id === u.id;
                  const statusBadge =
                    u.account_status === 'active'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : u.account_status === 'suspended'
                      ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
                  return (
                    <tr key={u.id} className="border-b border-slate-100 dark:border-slate-800/70">
                      <td className="py-3 pe-3">
                        <p className="font-bold text-[#071A3D] dark:text-white">{u.full_name}</p>
                        <p className="text-[11px] font-mono-tabular text-slate-400" title={u.id}>
                          ID: {u.id.slice(0, 8)}...
                        </p>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{u.email}</td>
                      <td className="py-3 px-3 font-semibold text-[#1769FF] dark:text-[#00A8FF]">
                        {t.roles[u.role as keyof typeof t.roles] || u.role}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded-md font-semibold ${statusBadge}`}>
                          {u.account_status}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-500">
                        {new Date(u.created_at).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-500">
                        {u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleString() : '—'}
                      </td>
                      <td className="py-3 ps-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetails(u.id)}
                            aria-label={`View ${u.full_name}`}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(u)}
                            aria-label={`Edit ${u.full_name}`}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#1769FF]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {!isSelf && (
                            <>
                              {u.account_status === 'active' ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleQuickStatus(u, 'suspended')}
                                  aria-label={`Suspend ${u.full_name}`}
                                  title={lang === 'ar' ? 'إيقاف الحساب' : 'Suspend Account'}
                                  className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleQuickStatus(u, 'active')}
                                  aria-label={`Activate ${u.full_name}`}
                                  title={lang === 'ar' ? 'تفعيل الحساب' : 'Activate Account'}
                                  className="p-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(u)}
                                aria-label={`Delete ${u.full_name}`}
                                className="p-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
          <span>
            {lang === 'ar' ? `صفحة ${page} من ${totalPages} (${total} مستخدم)` : `Page ${page} of ${totalPages} (${total} users)`}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              {lang === 'ar' ? 'السابق' : 'Previous'}
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              {lang === 'ar' ? 'التالي' : 'Next'}
            </button>
          </div>
        </div>
      </div>

      {/* Create User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleCreateUser}
            noValidate
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-[#071A3D] dark:text-white">
                {lang === 'ar' ? 'إنشاء حساب جديد (بصلاحية المدير العام)' : 'Provision New User Account'}
              </h3>
              <button type="button" onClick={() => setCreateOpen(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            {Boolean(createFormError) && <ErrorBanner error={createFormError} />}
            <div>
              <input
                required
                minLength={2}
                placeholder={lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
                value={newFullName}
                onChange={(e) => {
                  setNewFullName(e.target.value);
                  setCreateErrors((prev) => ({ ...prev, fullName: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={createErrors.fullName} />
            </div>
            <div>
              <input
                required
                type="email"
                placeholder={lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
                value={newEmail}
                onChange={(e) => {
                  setNewEmail(e.target.value);
                  setCreateErrors((prev) => ({ ...prev, email: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={createErrors.email} />
            </div>
            <div>
              <input
                required
                type="password"
                minLength={8}
                placeholder={lang === 'ar' ? 'كلمة المرور (8+ أحرف)' : 'Password (min 8 chars)'}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setCreateErrors((prev) => ({ ...prev, password: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={createErrors.password} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as typeof newRole)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="student">{t.roles.student}</option>
                <option value="teacher">{t.roles.teacher}</option>
                <option value="parent">{t.roles.parent}</option>
                <option value="teaching_assistant">{t.roles.teaching_assistant}</option>
                <option value="admin">{t.roles.admin}</option>
                <option value="super_admin">{t.roles.super_admin}</option>
              </select>
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as typeof newStatus)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="active">active</option>
                <option value="inactive">inactive</option>
                <option value="suspended">suspended</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-xl border text-xs font-semibold">
                {t.common.cancel}
              </button>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold">
                {t.common.create}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* User Details Modal */}
      {detailData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-[#071A3D] dark:text-white">{detailData.user.full_name}</h3>
              <button type="button" onClick={() => setDetailData(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs bg-[#F5F8FF] dark:bg-slate-800/60 p-4 rounded-xl">
              <div><span className="text-slate-500">ID:</span> <span className="font-mono-tabular break-all">{detailData.user.id}</span></div>
              <div><span className="text-slate-500">Email:</span> {detailData.user.email}</div>
              <div><span className="text-slate-500">Role:</span> {detailData.user.role}</div>
              <div><span className="text-slate-500">Status:</span> {detailData.user.account_status}</div>
              <div><span className="text-slate-500">Enrollments:</span> {detailData.enrollmentsCount}</div>
              <div><span className="text-slate-500">Courses Created:</span> {detailData.coursesCreatedCount}</div>
              <div><span className="text-slate-500">Registered:</span> {new Date(detailData.user.created_at).toLocaleString()}</div>
              <div><span className="text-slate-500">Last Sign-In:</span> {detailData.user.last_sign_in_at ? new Date(detailData.user.last_sign_in_at).toLocaleString() : '—'}</div>
            </div>
            {detailData.user.bio && <p className="text-xs text-slate-600 dark:text-slate-300">{detailData.user.bio}</p>}
            <div className="space-y-1.5">
              <p className="text-xs font-bold">{lang === 'ar' ? 'آخر السجلات المرتبطة' : 'Recent Activity Logs'}</p>
              {detailData.auditLogs.length === 0 ? (
                <p className="text-xs text-slate-500">—</p>
              ) : (
                detailData.auditLogs.slice(0, 8).map((l) => (
                  <div key={l.id} className="text-[11px] flex justify-between border-b border-slate-100 dark:border-slate-800 py-1">
                    <span className="font-semibold">{l.action}</span>
                    <span className="text-slate-400 font-mono-tabular">{new Date(l.created_at).toLocaleString()}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={handleSaveEdit}
            noValidate
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-[#071A3D] dark:text-white">
                {lang === 'ar' ? 'تعديل حساب المستخدم' : 'Edit User Account'}
              </h3>
              <button type="button" onClick={() => setEditingUser(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            {Boolean(editFormError) && <ErrorBanner error={editFormError} />}
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">{lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}</label>
                <input
                  required
                  value={editForm.fullName}
                  onChange={(e) => {
                    setEditForm({ ...editForm, fullName: e.target.value });
                    setEditErrors((prev) => ({ ...prev, fullName: '' }));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                />
                <FieldError message={editErrors.fullName} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{lang === 'ar' ? 'الدور' : 'Role'}</label>
                  <select
                    value={editForm.role}
                    onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  >
                    <option value="student">{t.roles.student}</option>
                    <option value="teacher">{t.roles.teacher}</option>
                    <option value="parent">{t.roles.parent}</option>
                    <option value="teaching_assistant">{t.roles.teaching_assistant}</option>
                    <option value="admin">{t.roles.admin}</option>
                    <option value="super_admin">{t.roles.super_admin}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{lang === 'ar' ? 'حالة الحساب' : 'Account Status'}</label>
                  <select
                    value={editForm.accountStatus}
                    onChange={(e) => setEditForm({ ...editForm, accountStatus: e.target.value as 'active' | 'inactive' | 'suspended' })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  >
                    <option value="active">active</option>
                    <option value="inactive">inactive</option>
                    <option value="suspended">suspended</option>
                  </select>
                </div>
              </div>
              {editForm.role === 'teacher' && (
                <div>
                  <label className="block font-semibold mb-1">{lang === 'ar' ? 'حالة المعلم' : 'Teacher Status'}</label>
                  <select
                    value={editForm.teacherStatus}
                    onChange={(e) => setEditForm({ ...editForm, teacherStatus: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  >
                    <option value="none">none</option>
                    <option value="pending">pending</option>
                    <option value="approved">approved</option>
                    <option value="rejected">rejected</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">{lang === 'ar' ? 'النبذة' : 'Bio'}</label>
                <textarea
                  rows={2}
                  value={editForm.bio}
                  onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingUser(null)} className="px-4 py-2 rounded-xl border text-xs font-semibold">
                {t.common.cancel}
              </button>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold">
                {t.common.save}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        loading={busy}
        title={lang === 'ar' ? 'تأكيد حذف الحساب' : 'Confirm User Deletion'}
        description={
          deleteTarget
            ? lang === 'ar'
              ? `هل أنت متأكد من حذف حساب "${deleteTarget.full_name}" (${deleteTarget.email}) نهائياً؟`
              : `Permanently delete user "${deleteTarget.full_name}" (${deleteTarget.email})? This removes their Auth & profile record.`
            : ''
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteUser}
      />
    </div>
  );
}
