import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  BookOpen,
  Compass,
  FolderKanban,
  LayoutDashboard,
  Layers,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  PenTool,
  Shield,
  ShieldAlert,
  User,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { ErrorBanner, LoadingSkeleton } from '../../components/common/States';
import { buildSmartErrorPayload } from '../../shared/errorCatalog';

interface NotificationRow {
  id: string;
  title_ar: string;
  title_en: string;
  body_ar: string;
  body_en: string;
  is_read: number;
  created_at: string;
}

function getRoleDashboardPath(role: string): string {
  if (role === 'super_admin') return '/super-admin';
  if (role === 'admin') return '/admin';
  return `/dashboard/${role}`;
}

export function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: string[];
}) {
  const { user, authReady, lang } = useApp();

  if (!authReady) {
    return (
      <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-10">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    const fallback = getRoleDashboardPath(user.role);
    return (
      <div className="max-w-2xl w-full mx-auto px-4 sm:px-6 py-12 space-y-4">
        <ErrorBanner error={buildSmartErrorPayload('PERMISSION_DENIED')} />
        <div>
          <Link
            to={fallback}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] transition-colors"
          >
            {lang === 'ar' ? 'الانتقال إلى لوحة التحكم الخاصة بي' : 'Go to My Dashboard'}
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, authReady, lang, t, logout, addWsListener, notify } = useApp();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const loadNotifications = () => {
    if (!authReady || !user) return;
    apiFetch<{ notifications: NotificationRow[] }>('/api/notifications')
      .then((res) => setNotifications(res.notifications))
      .catch(() => {});
  };

  useEffect(() => {
    if (!authReady || !user) return;
    loadNotifications();
    const unsub = addWsListener((event) => {
      if (event === 'notification:new') loadNotifications();
    });
    return unsub;
  }, [authReady, user?.id]);

  if (!authReady) {
    return (
      <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-10">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  const overviewPath = getRoleDashboardPath(user.role);

  const links: Array<{ to: string; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { to: overviewPath, label: t.sidebar.overview, icon: LayoutDashboard },
    { to: '/courses', label: t.sidebar.courses, icon: BookOpen },
    { to: '/flashcards', label: t.sidebar.flashcards, icon: Layers },
    { to: '/progress', label: t.sidebar.progress, icon: BarChart3 },
    { to: '/roadmap', label: t.sidebar.roadmap, icon: Compass },
    { to: '/projects', label: t.sidebar.projects, icon: FolderKanban },
    { to: '/whiteboard', label: t.sidebar.whiteboard, icon: PenTool },
    { to: '/live', label: t.sidebar.live, icon: Video },
    { to: '/friends', label: t.sidebar.friends, icon: Users },
    { to: '/messages', label: t.sidebar.messages, icon: MessageSquare },
    { to: '/settings/profile', label: t.sidebar.profile, icon: User },
    { to: '/settings/privacy', label: t.sidebar.privacy, icon: Lock },
  ];

  if (user.role === 'admin' || user.role === 'super_admin') {
    links.push({ to: '/admin', label: t.sidebar.adminPanel, icon: Shield });
  }
  if (user.role === 'super_admin') {
    links.push({ to: '/super-admin', label: t.sidebar.superAdminPanel, icon: ShieldAlert });
  }

  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const markAllRead = async () => {
    try {
      await apiFetch('/api/notifications/mark-read', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    } catch (err) {
      notify(err, 'error');
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full p-4 space-y-4">
      <div className="px-2 py-2 border-b border-slate-200 dark:border-slate-800">
        <p className="text-sm font-bold text-[#071A3D] dark:text-white truncate">{user.fullName}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t.roles[user.role]} · <span className="tabular-nums">{user.xpTotal} XP</span>
        </p>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto">
        {links.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.to;
          return (
            <Link
              key={item.to + item.label}
              to={item.to}
              onClick={() => setSidebarOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#1769FF] text-white'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={logout}
        className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
      >
        <LogOut className="w-4 h-4 shrink-0" />
        <span>{t.nav.logout}</span>
      </button>
    </div>
  );

  return (
    <div className="min-h-[calc(100vh-4rem)] flex bg-[#F5F8FF] dark:bg-[#080F20]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-white dark:bg-slate-900 h-full border-e border-slate-200 dark:border-slate-800 shadow-xl">
            <div className="flex justify-end p-2">
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close sidebar"
                className="p-2 rounded-lg text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Close overlay"
            className="flex-1 bg-black/40"
            onClick={() => setSidebarOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open workspace menu"
            className="lg:hidden inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
          >
            <Menu className="w-4 h-4" />
            <span>{t.nav.dashboard}</span>
          </button>
          <span className="hidden lg:inline text-sm font-semibold text-slate-600 dark:text-slate-300">
            {t.roles[user.role]}
          </span>

          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Notifications"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Bell className="w-4 h-4" />
              <span className="tabular-nums text-xs font-semibold">{unreadCount}</span>
            </button>

            {notifOpen && (
              <div className="absolute end-0 mt-2 w-80 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-4 z-50 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#071A3D] dark:text-white">
                    {lang === 'ar' ? 'الإشعارات' : 'Notifications'}
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-xs text-[#1769FF] hover:underline"
                    >
                      {lang === 'ar' ? 'تحديد الكل كمقروء' : 'Mark all read'}
                    </button>
                  )}
                </div>
                <div className="max-h-64 overflow-y-auto space-y-2">
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-500">{t.common.empty}</p>
                  ) : (
                    notifications.slice(0, 8).map((n) => (
                      <div
                        key={n.id}
                        className={`p-2.5 rounded-xl text-xs border ${
                          n.is_read
                            ? 'border-slate-100 dark:border-slate-800 text-slate-500'
                            : 'border-[#1769FF]/30 bg-[#1769FF]/5 text-[#071A3D] dark:text-white'
                        }`}
                      >
                        <p className="font-semibold">{lang === 'ar' ? n.title_ar : n.title_en}</p>
                        <p>{lang === 'ar' ? n.body_ar : n.body_en}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
