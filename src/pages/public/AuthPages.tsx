import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Copy, Database, Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { useApp, type AuthUser } from '../../context/AppContext';
import { ApiError, apiFetch, getFriendlyClientError } from '../../lib/api';
import { getSupabaseClient } from '../../lib/supabaseClient';
import { ErrorBanner, FieldError } from '../../components/common/States';

function getDashboardRoute(role: AuthUser['role']): string {
  if (role === 'super_admin') return '/super-admin';
  if (role === 'admin') return '/admin';
  return `/dashboard/${role}`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { lang, t, loginSuccess, notify, supabaseConnected } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [loginError, setLoginError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // First-run Super Admin claim state (shown ONLY when no Super Admin exists yet)
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    hasSuperAdmin: boolean;
    schemaReady?: boolean;
    passcodeConfigured: boolean;
    supabaseConnected?: boolean;
  } | null>(null);
  const [checkingSchema, setCheckingSchema] = useState(false);
  const [setupSql, setSetupSql] = useState<string | null>(null);
  const [loadingSql, setLoadingSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showClaim, setShowClaim] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [bootstrapError, setBootstrapError] = useState<unknown>(null);
  const [bootstrapFieldErrors, setBootstrapFieldErrors] = useState<Record<string, string>>({});

  const fetchBootstrapStatus = React.useCallback(async () => {
    setCheckingSchema(true);
    try {
      const res = await apiFetch<{
        hasSuperAdmin: boolean;
        schemaReady?: boolean;
        passcodeConfigured: boolean;
        supabaseConnected?: boolean;
      }>('/api/bootstrap/status');
      setBootstrapStatus(res);
    } catch {
      // Ignore transient status fetch failure
    } finally {
      setCheckingSchema(false);
    }
  }, []);

  useEffect(() => {
    void fetchBootstrapStatus();
  }, [fetchBootstrapStatus]);

  const loadSetupSql = async (): Promise<string> => {
    if (setupSql) return setupSql;
    const res = await apiFetch<{ sql: string }>('/api/bootstrap/setup-sql');
    setSetupSql(res.sql);
    return res.sql;
  };

  const handleCopySetupSql = async () => {
    setLoadingSql(true);
    try {
      const sql = await loadSetupSql();
      await navigator.clipboard.writeText(sql);
      setCopiedSql(true);
      notify(
        lang === 'ar'
          ? 'تم نسخ كود SQL الكامل إلى الحافظة. الصقه في Supabase SQL Editor ثم اضغط Run.'
          : 'Setup SQL copied! Paste it into Supabase SQL Editor and click Run.',
        'success'
      );
      setTimeout(() => setCopiedSql(false), 3000);
    } catch (err) {
      notify(err, 'error');
    } finally {
      setLoadingSql(false);
    }
  };

  const handleDownloadSetupSql = async () => {
    setLoadingSql(true);
    try {
      const sql = await loadSetupSql();
      const blob = new Blob([sql], { type: 'application/sql;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'setup_all.sql';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(lang === 'ar' ? 'تم تنزيل ملف setup_all.sql' : 'Downloaded setup_all.sql', 'success');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setLoadingSql(false);
    }
  };

  useEffect(() => {
    setFieldErrors({});
    setBootstrapFieldErrors({});
  }, [lang]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const nextFieldErrors: Record<string, string> = {};

    if (!EMAIL_RE.test(email.trim())) {
      nextFieldErrors.email =
        lang === 'ar'
          ? 'يرجى إدخال عنوان بريد إلكتروني صحيح.'
          : 'Please enter a valid email address.';
    }
    if (!password) {
      nextFieldErrors.password =
        lang === 'ar' ? 'يرجى إدخال كلمة المرور.' : 'Please enter your password.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setFieldErrors({});
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; refreshToken?: string | null; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      await loginSuccess(res.token, res.user, res.refreshToken);
      notify(lang === 'ar' ? 'تم تسجيل الدخول بنجاح' : 'Signed in successfully', 'success');
      navigate(getDashboardRoute(res.user.role));
    } catch (err) {
      const resolved = getFriendlyClientError(err, lang);
      setLoginError(err);
      if (Object.keys(resolved.fieldErrors).length > 0) {
        setFieldErrors(resolved.fieldErrors);
      }
      notify(err, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleBootstrapSuperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBootstrapError(null);
    const nextErrors: Record<string, string> = {};
    if (adminName.trim().length < 2) {
      nextErrors.fullName =
        lang === 'ar' ? 'أدخل اسم المدير العام (حرفان على الأقل).' : 'Enter full name (at least 2 characters).';
    }
    if (!EMAIL_RE.test(adminEmail.trim())) {
      nextErrors.email =
        lang === 'ar' ? 'يرجى إدخال عنوان بريد إلكتروني صحيح.' : 'Please enter a valid email address.';
    }
    if (adminPassword.length < 8) {
      nextErrors.password =
        lang === 'ar'
          ? 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.'
          : 'Password must be at least 8 characters long.';
    }
    if (bootstrapStatus?.passcodeConfigured && !adminPasscode.trim()) {
      nextErrors.passcode =
        lang === 'ar' ? 'يرجى إدخال رمز تهيئة المدير العام.' : 'Please enter the Super Admin setup passcode.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setBootstrapFieldErrors(nextErrors);
      return;
    }

    setBootstrapFieldErrors({});
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; refreshToken?: string | null; user: AuthUser }>(
        '/api/bootstrap/super-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: adminName.trim(),
            email: adminEmail.trim(),
            password: adminPassword,
            passcode: adminPasscode || undefined,
          }),
        }
      );
      await loginSuccess(res.token, res.user, res.refreshToken);
      notify(
        lang === 'ar' ? 'تم إنشاء حساب المدير العام الأول بنجاح' : 'First Super Admin created successfully',
        'success'
      );
      navigate('/super-admin');
    } catch (err) {
      const resolved = getFriendlyClientError(err, lang);
      setBootstrapError(err);
      if (Object.keys(resolved.fieldErrors).length > 0) {
        setBootstrapFieldErrors(resolved.fieldErrors);
      }
      notify(err, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12 space-y-6">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.nav.login}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'ar' ? 'أدخل بيانات حسابك للوصول إلى لوحة التحكم.' : 'Sign in to access your EDU LEARN dashboard.'}
          </p>
        </div>

        <ErrorBanner error={loginError} />

        <form noValidate onSubmit={handleLogin} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium mb-1">
              {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
            </label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
            <FieldError message={fieldErrors.email} />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium mb-1">
              {lang === 'ar' ? 'كلمة المرور' : 'Password'}
            </label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: '' }));
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
            <FieldError message={fieldErrors.password} />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] disabled:opacity-60"
          >
            {loading ? t.common.loading : t.nav.login}
          </button>
        </form>

        <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
          <Link to="/reset-password" className="text-[#1769FF] hover:underline">
            {lang === 'ar' ? 'نسيت كلمة المرور؟' : 'Forgot password?'}
          </Link>
          <Link to="/register" className="text-[#1769FF] font-semibold hover:underline">
            {t.nav.register}
          </Link>
        </div>
      </div>

      {/* Supabase Schema Setup Warning when Supabase tables are uninitialized */}
      {bootstrapStatus && bootstrapStatus.schemaReady === false && (
        <div
          data-testid="supabase-setup-required-card"
          className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900 dark:text-amber-200">
            <Database className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {lang === 'ar' ? 'مطلوب تهيئة قاعدة بيانات Supabase' : 'Supabase Database Setup Required'}
            </span>
          </div>
          <p className="text-xs text-amber-900/90 dark:text-amber-100/90 leading-relaxed">
            {lang === 'ar'
              ? 'جداول المنصة (مثل profiles) غير منشأة بعد في مشروع Supabase المتصل. انسخ كود SQL أو حمّله ثم شغّله مرة واحدة في Supabase SQL Editor، وبعدها اضغط إعادة الفحص.'
              : 'Database tables (such as public.profiles) are not yet initialized in your connected Supabase project. Copy or download the SQL script below, run it once in Supabase SQL Editor, then click Re-check Database.'}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={loadingSql}
              onClick={() => void handleCopySetupSql()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                {copiedSql
                  ? lang === 'ar'
                    ? 'تم النسخ!'
                    : 'Copied!'
                  : lang === 'ar'
                  ? 'نسخ كود SQL للإعداد'
                  : 'Copy Setup SQL'}
              </span>
            </button>
            <button
              type="button"
              disabled={loadingSql}
              onClick={() => void handleDownloadSetupSql()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100/60 disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تحميل setup_all.sql' : 'Download setup_all.sql'}</span>
            </button>
            <button
              type="button"
              disabled={checkingSchema}
              onClick={() => void fetchBootstrapStatus()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingSchema ? 'animate-spin' : ''}`} />
              <span>{lang === 'ar' ? 'إعادة فحص قاعدة البيانات' : 'Re-check Database'}</span>
            </button>
          </div>
        </div>
      )}

      {/* First-run protected Super Admin setup when none exists yet */}
      {bootstrapStatus && !bootstrapStatus.hasSuperAdmin && (
        <div className="rounded-2xl border border-[#7547E8]/40 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#071A3D] dark:text-white">
              <ShieldCheck className="w-4 h-4 text-[#7547E8]" />
              <span>
                {lang === 'ar' ? 'إعداد المدير العام الأول (Super Admin)' : 'First-Run Super Admin Setup'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowClaim((v) => !v)}
              className="text-xs font-semibold text-[#7547E8] hover:underline"
            >
              {showClaim ? t.common.close : lang === 'ar' ? 'إعداد الآن' : 'Configure'}
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'ar'
              ? `لا يوجد حساب المدير العام بعد (${supabaseConnected ? 'متصل بـ Supabase' : 'قاعدة بيانات محلية'}). يُقفل هذا النموذج تلقائياً بمجرد إنشاء الحساب الأول.`
              : `No Super Admin exists yet (${supabaseConnected ? 'Supabase Cloud' : 'Local Database'}). This bootstrap form permanently locks once created.`}
          </p>

          {showClaim && (
            <form noValidate onSubmit={handleBootstrapSuperAdmin} className="space-y-3 pt-2">
              <ErrorBanner error={bootstrapError} />
              <div>
                <input
                  type="text"
                  placeholder={lang === 'ar' ? 'اسم المدير العام' : 'Super Admin Full Name'}
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                />
                <FieldError message={bootstrapFieldErrors.fullName} />
              </div>
              <div>
                <input
                  type="email"
                  placeholder={lang === 'ar' ? 'البريد الإلكتروني' : 'Admin Email'}
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                />
                <FieldError message={bootstrapFieldErrors.email} />
              </div>
              <div>
                <input
                  type="password"
                  placeholder={lang === 'ar' ? 'كلمة مرور قوية (8 أحرف فأكثر)' : 'Strong password (min 8 chars)'}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                />
                <FieldError message={bootstrapFieldErrors.password} />
              </div>
              {bootstrapStatus.passcodeConfigured && (
                <div>
                  <input
                    type="password"
                    placeholder={lang === 'ar' ? 'رمز تهيئة المدير العام' : 'ADMIN_BOOTSTRAP_PASSCODE'}
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                  />
                  <FieldError message={bootstrapFieldErrors.passcode} />
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2 rounded-xl bg-[#7547E8] text-white text-sm font-semibold"
              >
                {lang === 'ar' ? 'إنشاء المدير العام الأول' : 'Create Initial Super Admin'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

export function RegisterPage() {
  const { lang, t, loginSuccess, notify, siteSettings } = useApp();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'student' | 'teacher' | 'parent' | 'teaching_assistant'>('student');
  const [accountTypeLabel, setAccountTypeLabel] = useState<
    'child' | 'student' | 'teacher' | 'engineer' | 'other_professional'
  >('student');
  const [bio, setBio] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const registrationClosed = !siteSettings.registration_enabled;

  useEffect(() => {
    setFieldErrors({});
  }, [lang]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegisterError(null);
    const nextFieldErrors: Record<string, string> = {};

    if (fullName.trim().length < 2) {
      nextFieldErrors.fullName =
        lang === 'ar' ? 'يرجى إدخال الاسم الكامل (حرفان على الأقل).' : 'Please enter your full name (at least 2 characters).';
    }
    if (!EMAIL_RE.test(email.trim())) {
      nextFieldErrors.email =
        lang === 'ar' ? 'يرجى إدخال عنوان بريد إلكتروني صحيح.' : 'Please enter a valid email address.';
    }
    if (password.length < 8) {
      nextFieldErrors.password =
        lang === 'ar'
          ? 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.'
          : 'Password must be at least 8 characters long.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setFieldErrors({});
    setLoading(true);
    setConfirmationMessage(null);
    try {
      const res = await apiFetch<{
        token: string | null;
        refreshToken?: string | null;
        emailConfirmationRequired?: boolean;
        message?: string;
        user: AuthUser;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          role,
          accountTypeLabel,
          bio,
        }),
      });

      if (res.emailConfirmationRequired || !res.token) {
        setConfirmationMessage(
          res.message ||
            (lang === 'ar'
              ? 'تم إنشاء حسابك! يرجى تأكيد بريدك الإلكتروني عبر الرابط المرسل إليك ثم تسجيل الدخول.'
              : 'Account created! Please confirm your email via the verification link sent to you, then sign in.')
        );
        notify(lang === 'ar' ? 'تحقق من بريدك الإلكتروني لإكمال التفعيل' : 'Check your email to confirm your account', 'info');
        return;
      }

      await loginSuccess(res.token, res.user, res.refreshToken);
      notify(lang === 'ar' ? 'تم إنشاء الحساب بنجاح' : 'Account created successfully', 'success');
      navigate(getDashboardRoute(res.user.role));
    } catch (err) {
      const resolved = getFriendlyClientError(err, lang);
      setRegisterError(err);
      if (Object.keys(resolved.fieldErrors).length > 0) {
        setFieldErrors(resolved.fieldErrors);
      }
      notify(err, 'error');
    } finally {
      setLoading(false);
    }
  };

  if (registrationClosed) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
          <h1 className="text-xl font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'التسجيل الجديد مغلق مؤقتاً' : 'New Registration Temporarily Closed'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {lang === 'ar'
              ? 'قام المدير العام بتعطيل إنشاء الحسابات الجديدة حالياً.'
              : 'Account registration has been temporarily disabled by the Super Admin.'}
          </p>
          <Link to="/login" className="inline-block px-5 py-2 rounded-xl bg-[#1769FF] text-white text-sm font-semibold">
            {t.nav.login}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto px-4 py-12">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.nav.register}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'ar'
              ? 'حسابات الإدارة والمشرف العام تُنشأ عبر مسار محمي فقط ولا تظهر في التسجيل العام.'
              : 'Admin and Super Admin accounts are provisioned through a protected workflow and cannot be selected publicly.'}
          </p>
        </div>

        <ErrorBanner error={registerError} />

        {confirmationMessage ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 p-5 space-y-3">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
              <CheckCircle2 className="w-5 h-5" />
              <span>{lang === 'ar' ? 'تم التسجيل بنجاح' : 'Registration Complete'}</span>
            </div>
            <p className="text-sm text-emerald-900 dark:text-emerald-100">{confirmationMessage}</p>
            <Link
              to="/login"
              className="inline-block px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold"
            >
              {t.nav.login}
            </Link>
          </div>
        ) : (
          <form noValidate onSubmit={handleRegister} className="space-y-4">
            <div>
              <label htmlFor="reg-name" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
              </label>
              <input
                id="reg-name"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: '' }));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={fieldErrors.fullName} />
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
              </label>
              <input
                id="reg-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={fieldErrors.email} />
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'كلمة المرور (8 أحرف فأكثر)' : 'Password (min 8 characters)'}
              </label>
              <input
                id="reg-password"
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: '' }));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={fieldErrors.password} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="reg-role" className="block text-sm font-medium mb-1">
                  {lang === 'ar' ? 'الدور في المنصة' : 'Platform Role'}
                </label>
                <select
                  id="reg-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as typeof role)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                >
                  <option value="student">{t.roles.student}</option>
                  <option value="teacher">{t.roles.teacher}</option>
                  <option value="parent">{t.roles.parent}</option>
                  <option value="teaching_assistant">{t.roles.teaching_assistant}</option>
                </select>
              </div>

              <div>
                <label htmlFor="reg-account-type" className="block text-sm font-medium mb-1">
                  {lang === 'ar' ? 'تصنيف الحساب' : 'Account Classification'}
                </label>
                <select
                  id="reg-account-type"
                  value={accountTypeLabel}
                  onChange={(e) => setAccountTypeLabel(e.target.value as typeof accountTypeLabel)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                >
                  <option value="child">{t.accountTypes.child}</option>
                  <option value="student">{t.accountTypes.student}</option>
                  <option value="teacher">{t.accountTypes.teacher}</option>
                  <option value="engineer">{t.accountTypes.engineer}</option>
                  <option value="other_professional">{t.accountTypes.other_professional}</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="reg-bio" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'نبذة مختصرة (اختياري)' : 'Short Bio (optional)'}
              </label>
              <textarea
                id="reg-bio"
                rows={2}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] disabled:opacity-60"
            >
              {loading ? t.common.loading : t.nav.register}
            </button>
          </form>
        )}

        <div className="text-center text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
          {lang === 'ar' ? 'لديك حساب بالفعل؟ ' : 'Already registered? '}
          <Link to="/login" className="text-[#1769FF] font-semibold hover:underline">
            {t.nav.login}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const { lang, notify, isPasswordRecovery, clearPasswordRecovery, supabaseConnected } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [devResetInfo, setDevResetInfo] = useState<string | null>(null);
  const [step, setStep] = useState<'request' | 'confirm' | 'sent'>('request');
  const [busy, setBusy] = useState(false);
  const [resetError, setResetError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (isPasswordRecovery) setStep('confirm');
  }, [isPasswordRecovery]);

  useEffect(() => {
    setFieldErrors({});
  }, [lang]);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    if (!EMAIL_RE.test(email.trim())) {
      setFieldErrors({
        email: lang === 'ar' ? 'يرجى إدخال عنوان بريد إلكتروني صحيح.' : 'Please enter a valid email address.',
      });
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      const res = await apiFetch<{ message?: string; messageAr?: string; messageEn?: string; supabaseMode?: boolean; devResetToken?: string }>(
        '/api/auth/reset-password/request',
        {
          method: 'POST',
          body: JSON.stringify({ email: email.trim() }),
        }
      );
      if (res.devResetToken) {
        setDevResetInfo(res.devResetToken);
        setToken(res.devResetToken);
        setStep('confirm');
      } else {
        setStep('sent');
      }
      const msg = (lang === 'ar' ? res.messageAr : res.messageEn) || res.message || (lang === 'ar' ? 'تم إرسال التعليمات' : 'Instructions sent');
      notify(msg, 'info');
    } catch (err) {
      setResetError(err);
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    const nextFieldErrors: Record<string, string> = {};
    if (!isPasswordRecovery && !token.trim()) {
      nextFieldErrors.token = lang === 'ar' ? 'يرجى إدخال رمز الاستعادة.' : 'Please enter the reset token.';
    }
    if (newPassword.length < 8) {
      nextFieldErrors.newPassword =
        lang === 'ar'
          ? 'يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.'
          : 'New password must be at least 8 characters long.';
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setFieldErrors({});
    setBusy(true);
    try {
      if (isPasswordRecovery) {
        const supabase = getSupabaseClient();
        if (supabase) {
          const { error } = await supabase.auth.updateUser({ password: newPassword });
          if (error) {
            const friendly = getFriendlyClientError(error, lang, { code: 'RESET_TOKEN_INVALID' });
            throw new ApiError({
              status: 400,
              code: friendly.code,
              title: friendly.title,
              messageAr: friendly.code === 'RESET_TOKEN_INVALID' ? 'انتهت صلاحية رابط الاستعادة أو غير صالح.' : friendly.message,
              messageEn: friendly.message,
              hintAr: friendly.hint,
              hintEn: friendly.hint,
              lang,
            });
          }
          clearPasswordRecovery();
          notify(lang === 'ar' ? 'تم تحديث كلمة المرور بنجاح' : 'Password updated successfully', 'success');
          navigate('/login');
          return;
        }
      }

      await apiFetch('/api/auth/reset-password/confirm', {
        method: 'POST',
        body: JSON.stringify({ token: token.trim(), newPassword }),
      });
      notify(lang === 'ar' ? 'تم تحديث كلمة المرور بنجاح' : 'Password updated successfully', 'success');
      navigate('/login');
    } catch (err) {
      const resolved = getFriendlyClientError(err, lang);
      setResetError(err);
      if (Object.keys(resolved.fieldErrors).length > 0) {
        setFieldErrors(resolved.fieldErrors);
      }
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
        <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'إعادة تعيين كلمة المرور' : 'Reset Password'}
        </h1>

        <ErrorBanner error={resetError} />

        {step === 'sent' ? (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
            <p>
              {lang === 'ar'
                ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني عبر Supabase Auth. افتح الرابط في بريدك لإكمال التعيين.'
                : 'A password reset link has been sent to your email via Supabase Auth. Open the link to choose a new password.'}
            </p>
            <Link to="/login" className="inline-block text-[#1769FF] font-semibold hover:underline">
              {lang === 'ar' ? 'العودة لتسجيل الدخول' : 'Back to Sign In'}
            </Link>
          </div>
        ) : step === 'request' ? (
          <form noValidate onSubmit={handleRequest} className="space-y-4">
            <div>
              <label htmlFor="reset-email" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
              </label>
              <input
                id="reset-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={fieldErrors.email} />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60"
            >
              {busy
                ? lang === 'ar'
                  ? 'جاري التنفيذ...'
                  : 'Submitting...'
                : supabaseConnected
                ? lang === 'ar'
                  ? 'إرسال رابط الاستعادة عبر البريد'
                  : 'Send Password Reset Email'
                : lang === 'ar'
                ? 'إرسال رمز الاستعادة المحلي'
                : 'Generate Local Reset Token'}
            </button>
          </form>
        ) : (
          <form noValidate onSubmit={handleConfirm} className="space-y-4">
            {devResetInfo && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs">
                {lang === 'ar' ? 'رمز التطوير المحلي (بدون SMTP): ' : 'Local Dev Token (no SMTP): '}
                <strong className="font-mono-tabular">{devResetInfo}</strong>
              </div>
            )}
            {!isPasswordRecovery && (
              <div>
                <label htmlFor="reset-token" className="block text-sm font-medium mb-1">
                  {lang === 'ar' ? 'رمز الاستعادة' : 'Reset Token'}
                </label>
                <input
                  id="reset-token"
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                    if (fieldErrors.token) setFieldErrors((prev) => ({ ...prev, token: '' }));
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm font-mono-tabular"
                />
                <FieldError message={fieldErrors.token} />
              </div>
            )}
            <div>
              <label htmlFor="reset-new-pw" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'كلمة المرور الجديدة' : 'New Password'}
              </label>
              <input
                id="reset-new-pw"
                type="password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (fieldErrors.newPassword) setFieldErrors((prev) => ({ ...prev, newPassword: '' }));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={fieldErrors.newPassword} />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60"
            >
              {busy ? (lang === 'ar' ? 'جاري التحديث...' : 'Updating...') : lang === 'ar' ? 'تحديث كلمة المرور' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
