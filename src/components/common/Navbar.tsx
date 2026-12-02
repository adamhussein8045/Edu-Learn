import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Globe, Menu, Moon, ShieldCheck, Sun, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { BrandLogo } from './BrandLogo';

export function Navbar() {
  const { lang, setLang, theme, toggleTheme, t, user, siteSettings, navigationItems } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  const brandTitle = siteSettings.site_name || t.brand;

  const dashboardPath = user
    ? user.role === 'super_admin'
      ? '/super-admin'
      : user.role === 'admin'
      ? '/admin'
      : `/dashboard/${user.role}`
    : '/login';

  const headerNavItems = navigationItems.filter((item) => item.location === 'header');
  const navLinks =
    headerNavItems.length > 0
      ? headerNavItems.map((item) => ({
          id: item.id,
          to: item.href,
          label: lang === 'ar' ? item.label_ar : item.label_en,
          newTab: Boolean(item.open_in_new_tab),
        }))
      : [
          { id: 'c', to: '/courses', label: t.nav.courses, newTab: false },
          { id: 't', to: '/teachers', label: t.nav.teachers, newTab: false },
          { id: 'p', to: '/projects', label: t.nav.projects, newTab: false },
          { id: 'a', to: '/about', label: t.nav.about, newTab: false },
          { id: 'f', to: '/faq', label: t.nav.faq, newTab: false },
        ];

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#080F20]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand mark & title */}
        <Link
          to="/"
          className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#071A3D] dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#1769FF] rounded-lg"
        >
          <BrandLogo size="sm" />
          <span>{brandTitle}</span>
        </Link>

        {/* Zone 2: Dynamic CMS navigation links */}
        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300 overflow-x-auto">
          {navLinks.map((item) => {
            const active = location.pathname === item.to;
            const isExternal = item.to.startsWith('http');
            if (isExternal || item.newTab) {
              return (
                <a
                  key={item.id}
                  href={item.to}
                  target={item.newTab ? '_blank' : undefined}
                  rel={item.newTab ? 'noreferrer' : undefined}
                  className="whitespace-nowrap shrink-0 transition-colors hover:text-[#1769FF] dark:hover:text-[#00A8FF] py-1 border-b-2 border-transparent"
                >
                  {item.label}
                </a>
              );
            }
            return (
              <Link
                key={item.id}
                to={item.to}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#1769FF] dark:hover:text-[#00A8FF] py-1 border-b-2 ${
                  active
                    ? 'border-[#1769FF] text-[#071A3D] dark:text-white font-semibold'
                    : 'border-transparent'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Language/theme utility & primary action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
            aria-label={lang === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
          >
            <Globe className="w-4 h-4" />
            <span>{lang === 'ar' ? 'EN' : 'AR'}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {user?.role === 'super_admin' && (
            <Link
              to="/super-admin"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#1769FF]/30 bg-[#1769FF]/10 text-[#1769FF] dark:text-[#00A8FF] hover:bg-[#1769FF]/20 whitespace-nowrap shrink-0 transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{lang === 'ar' ? 'مركز التحكم' : 'Control Center'}</span>
            </Link>
          )}

          <Link
            to={user ? dashboardPath : '/login'}
            className="hidden sm:inline-flex items-center px-4 py-2 text-sm font-semibold rounded-lg bg-[#1769FF] text-white hover:bg-[#1254D4] whitespace-nowrap shrink-0 transition-colors"
          >
            {user ? t.nav.dashboard : t.nav.login}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#080F20] px-4 py-4 space-y-2">
          {navLinks.map((item) => (
            <Link
              key={item.id}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {item.label}
            </Link>
          ))}
          <Link
            to={user ? dashboardPath : '/login'}
            onClick={() => setMobileOpen(false)}
            className="block px-3 py-2.5 rounded-lg text-sm font-semibold bg-[#1769FF] text-white text-center"
          >
            {user ? t.nav.dashboard : t.nav.login}
          </Link>
          {!user && (
            <Link
              to="/register"
              onClick={() => setMobileOpen(false)}
              className="block px-3 py-2.5 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-center"
            >
              {t.nav.register}
            </Link>
          )}
        </div>
      )}
    </header>
  );
}
