import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { useApp, type AuthUser } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { getSupabaseClient } from '../../lib/supabaseClient';

function getDashboardRoute(role: AuthUser['role']): string {
  if (role === 'super_admin') return '/super-admin';
  if (role === 'admin') return '/admin';
  return `/dashboard/${role}`;
}

export function LoginPage() {
  const { lang, t, loginSuccess, notify, supabaseConnected } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  // First-run Super Admin claim state (shown ONLY when no Super Admin exists yet)
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    hasSuperAdmin: boolean;
    passcodeConfigured: boolean;
  } | null>(null);
  const [showClaim, setShowClaim] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');

  useEffect(() => {
    apiFetch<{ hasSuperAdmin: boolean; passcodeConfigured: boolean }>('/api/bootstrap/status')
      .then(setBootstrapStatus)
      .catch(() => {});
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; refreshToken?: string | null; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      loginSuccess(res.token, res.user, res.refreshToken);
      notify(lang === 'ar' ? 'تم تسجيل الدخول بنجاح' : 'Signed in successfully', 'success');
      navigate(getDashboardRoute(res.user.role));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Login failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleBootstrapSuperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; refreshToken?: string | null; user: AuthUser }>(
        '/api/bootstrap/super-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: adminName,
            email: adminEmail,
            password: adminPassword,
            passcode: adminPasscode || undefined,
          }),
        }
      );
      loginSuccess(res.token, res.user, res.refreshToken);
      notify(
        lang === 'ar' ? 'تم إنشاء حساب المدير العام الأول بنجاح' : 'First Super Admin created successfully',
        'success'
      );
      navigate('/super-admin');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Bootstrap failed', 'error');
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

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium mb-1">
              {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium mb-1">
              {lang === 'ar' ? 'كلمة المرور' : 'Password'}
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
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
            <form onSubmit={handleBootstrapSuperAdmin} className="space-y-3 pt-2">
              <input
                type="text"
                required
                placeholder={lang === 'ar' ? 'اسم المدير العام' : 'Super Admin Full Name'}
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <input
                type="email"
                required
                placeholder={lang === 'ar' ? 'البريد الإلكتروني' : 'Admin Email'}
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder={lang === 'ar' ? 'كلمة مرور قوية (8 أحرف فأكثر)' : 'Strong password (min 8 chars)'}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              {bootstrapStatus.passcodeConfigured && (
                <input
                  type="password"
                  required
                  placeholder="ADMIN_BOOTSTRAP_PASSCODE"
                  value={adminPasscode}
                  onChange={(e) => setAdminPasscode(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                />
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

  const registrationClosed = !siteSettings.registration_enabled;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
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
        body: JSON.stringify({ fullName, email, password, role, accountTypeLabel, bio }),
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

      loginSuccess(res.token, res.user, res.refreshToken);
      notify(lang === 'ar' ? 'تم إنشاء الحساب بنجاح' : 'Account created successfully', 'success');
      navigate(getDashboardRoute(res.user.role));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Registration failed', 'error');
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
          <form onSubmit={handleRegister} className="space-y-4">
            <div>
              <label htmlFor="reg-name" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
              </label>
              <input
                id="reg-name"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
              </label>
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'كلمة المرور (8 أحرف فأكثر)' : 'Password (min 8 characters)'}
              </label>
              <input
                id="reg-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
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

  useEffect(() => {
    if (isPasswordRecovery) setStep('confirm');
  }, [isPasswordRecovery]);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string; supabaseMode?: boolean; devResetToken?: string }>(
        '/api/auth/reset-password/request',
        {
          method: 'POST',
          body: JSON.stringify({ email }),
        }
      );
      if (res.devResetToken) {
        setDevResetInfo(res.devResetToken);
        setToken(res.devResetToken);
        setStep('confirm');
      } else {
        setStep('sent');
      }
      notify(res.message, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Request failed', 'error');
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (isPasswordRecovery) {
        const supabase = getSupabaseClient();
        if (supabase) {
          const { error } = await supabase.auth.updateUser({ password: newPassword });
          if (error) throw new Error(error.message);
          clearPasswordRecovery();
          notify(lang === 'ar' ? 'تم تحديث كلمة المرور بنجاح' : 'Password updated successfully', 'success');
          navigate('/login');
          return;
        }
      }

      await apiFetch('/api/auth/reset-password/confirm', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      notify(lang === 'ar' ? 'تم تحديث كلمة المرور بنجاح' : 'Password updated successfully', 'success');
      navigate('/login');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reset failed', 'error');
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
        <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'إعادة تعيين كلمة المرور' : 'Reset Password'}
        </h1>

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
          <form onSubmit={handleRequest} className="space-y-4">
            <div>
              <label htmlFor="reset-email" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
            </div>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold">
              {supabaseConnected
                ? lang === 'ar'
                  ? 'إرسال رابط الاستعادة عبر البريد'
                  : 'Send Password Reset Email'
                : lang === 'ar'
                ? 'إرسال رمز الاستعادة المحلي'
                : 'Generate Local Reset Token'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirm} className="space-y-4">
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
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm font-mono-tabular"
                />
              </div>
            )}
            <div>
              <label htmlFor="reset-new-pw" className="block text-sm font-medium mb-1">
                {lang === 'ar' ? 'كلمة المرور الجديدة' : 'New Password'}
              </label>
              <input
                id="reset-new-pw"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
            </div>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold">
              {lang === 'ar' ? 'تحديث كلمة المرور' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
