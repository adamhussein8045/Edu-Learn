import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { apiFetch, getFriendlyClientError } from '../../lib/api';
import { EmptyState, ErrorBanner, FieldError, LoadingSkeleton } from '../../components/common/States';
import { SuperAdminEditShortcut } from '../../components/common/ConfirmDialog';

interface TeacherRow {
  id: string;
  full_name: string;
  bio: string;
  approved_courses_count: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function TeachersPage() {
  const { lang, t } = useApp();
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const loadTeachers = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    apiFetch<{ teachers: TeacherRow[] }>('/api/teachers')
      .then((res) => setTeachers(res.teachers))
      .catch((err) => setLoadError(err))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadTeachers();
  }, [loadTeachers]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">{t.nav.teachers}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{t.home.popularTeachersSubtitle}</p>
        </div>
        <SuperAdminEditShortcut tab="users" labelAr="إدارة المعلمين" labelEn="Manage Teachers" />
      </div>

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : loadError ? (
        <ErrorBanner error={loadError} onRetry={loadTeachers} />
      ) : teachers.length === 0 ? (
        <EmptyState
          title={t.common.empty}
          description={
            lang === 'ar'
              ? 'لم يتم اعتماد أي معلمين بعد.'
              : 'No approved teachers available yet.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {teachers.map((teacher) => (
            <div
              key={teacher.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">{teacher.full_name}</h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {teacher.approved_courses_count} {lang === 'ar' ? 'دورات معتمدة' : 'approved courses'}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{teacher.bio}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AboutPage() {
  const { lang, t, siteSettings, getContent } = useApp();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-3 max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-bold text-[#071A3D] dark:text-white">{t.nav.about}</h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {lang === 'ar'
              ? siteSettings.site_description_ar || t.home.platformIntroDesc
              : siteSettings.site_description_en || t.home.platformIntroDesc}
          </p>
        </div>
        <SuperAdminEditShortcut tab="cms" labelAr="تعديل المعلومات" labelEn="Edit About" />
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-xl font-bold text-[#071A3D] dark:text-white">
          {getContent('about.principles.title', 'مبادئ التصميم والتشغيل', 'Core Platform Principles')}
        </h2>
        <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300 list-disc list-inside">
          <li>{getContent('common.no_subscription_note', t.common.noSubscriptionNote, t.common.noSubscriptionNote)}</li>
          <li>
            {lang === 'ar'
              ? 'الأولوية القصوى لحماية خصوصية الطلاب والأطفال عبر إعدادات افتراضية آمنة وصلاحيات صارمة على مستوى الخادم وقاعدة البيانات.'
              : 'Privacy-first defaults for students and minors enforced on the server and database layers.'}
          </li>
          <li>
            {lang === 'ar'
              ? 'الشفافية الكاملة: جميع الإحصائيات والدورات والحسابات مرتبطة بقاعدة البيانات الحقيقية بدون محتوى وهمي.'
              : 'Honest transparency: all metrics, courses, and accounts reflect real database records with zero fabricated content.'}
          </li>
        </ul>
      </div>
    </div>
  );
}

export function ContactPage() {
  const { lang, t, notify } = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const nextErrors: Record<string, string> = {};
    if (name.trim().length < 2) {
      nextErrors.name =
        lang === 'ar' ? 'يرجى إدخال اسمك الكامل (حرفان على الأقل).' : 'Please enter your full name (at least 2 characters).';
    }
    if (!EMAIL_RE.test(email.trim())) {
      nextErrors.email =
        lang === 'ar' ? 'يرجى إدخال عنوان بريد إلكتروني صحيح.' : 'Please enter a valid email address.';
    }
    if (subject.trim().length < 3) {
      nextErrors.subject =
        lang === 'ar' ? 'يرجى كتابة موضوع التذكرة (3 أحرف على الأقل).' : 'Please enter a subject (at least 3 characters).';
    }
    if (message.trim().length < 10) {
      nextErrors.message =
        lang === 'ar' ? 'يرجى توضيح رسالتك (10 أحرف على الأقل).' : 'Please write a message (at least 10 characters).';
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await apiFetch<{ ticketId: string }>('/api/contact', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          subject: subject.trim(),
          message: message.trim(),
        }),
      });
      setTicketId(res.ticketId);
      setName('');
      setEmail('');
      setSubject('');
      setMessage('');
      notify(lang === 'ar' ? 'تم إرسال رسالتك إلى فريق الإدارة' : 'Support ticket submitted successfully', 'success');
    } catch (err) {
      const resolved = getFriendlyClientError(err, lang);
      setSubmitError(err);
      if (Object.keys(resolved.fieldErrors).length > 0) {
        setFieldErrors(resolved.fieldErrors);
      }
      notify(err, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">{t.nav.contact}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {lang === 'ar'
            ? 'يتم حفظ التذاكر مباشرة في قاعدة البيانات ويمكن للإدارة متابعتها من لوحة التحكم.'
            : 'Messages are saved directly to the database for administrator review.'}
        </p>
      </div>

      {ticketId && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 p-4 text-sm text-emerald-900 dark:text-emerald-100">
          {lang === 'ar' ? `تم فتح التذكرة بنجاح. المعرّف: ${ticketId}` : `Support ticket created. ID: ${ticketId}`}
        </div>
      )}

      <ErrorBanner error={submitError} />

      <form
        noValidate
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
      >
        <div>
          <label htmlFor="contact-name" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
          </label>
          <input
            id="contact-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: '' }));
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
          <FieldError message={fieldErrors.name} />
        </div>
        <div>
          <label htmlFor="contact-email" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
          </label>
          <input
            id="contact-email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: '' }));
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
          <FieldError message={fieldErrors.email} />
        </div>
        <div>
          <label htmlFor="contact-subject" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'الموضوع' : 'Subject'}
          </label>
          <input
            id="contact-subject"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              if (fieldErrors.subject) setFieldErrors((p) => ({ ...p, subject: '' }));
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
          <FieldError message={fieldErrors.subject} />
        </div>
        <div>
          <label htmlFor="contact-message" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'الرسالة' : 'Message'}
          </label>
          <textarea
            id="contact-message"
            rows={4}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              if (fieldErrors.message) setFieldErrors((p) => ({ ...p, message: '' }));
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
          <FieldError message={fieldErrors.message} />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="px-6 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] disabled:opacity-60"
        >
          {submitting ? t.common.loading : t.common.submit}
        </button>
      </form>
    </div>
  );
}

export function FaqPage() {
  const { lang, t, faqItems } = useApp();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">{t.home.faqTitle}</h1>
        <SuperAdminEditShortcut tab="cms" labelAr="تحرير الأسئلة" labelEn="Edit FAQ" />
      </div>
      <div className="space-y-4">
        {faqItems.map((item) => (
          <div
            key={item.id}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-2"
          >
            <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
              {lang === 'ar' ? item.qAr : item.qEn}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {lang === 'ar' ? item.aAr : item.aEn}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TermsPage() {
  const { lang, siteSettings } = useApp();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-4">
      <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">
        {lang === 'ar' ? 'الشروط والأحكام' : 'Terms & Conditions'}
      </h1>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        <p>
          {lang === 'ar'
            ? `تم تصميم منصة ${siteSettings.site_name} للاستخدام التعليمي المسؤول. يُمنع نشر أي محتوى مسيء أو محاولة تجاوز صلاحيات الحسابات أو التلاعب بنقاط الخبرة XP.`
            : `${siteSettings.site_name} is built for responsible educational use. Abusive content, unauthorized access attempts, and XP manipulation are strictly prohibited.`}
        </p>
        <p>
          {lang === 'ar'
            ? 'لا توجد اشتراكات شهرية إجبارية أو رسوم خفية، وتُدار جميع الدورات والصلاحيات بشكل شفاف.'
            : 'No mandatory monthly subscriptions or hidden fees apply; courses and access permissions are transparently managed.'}
        </p>
      </div>
    </div>
  );
}

export function PrivacyPolicyPage() {
  const { lang } = useApp();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-4">
      <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">
        {lang === 'ar' ? 'سياسة الخصوصية وحماية الطلاب' : 'Privacy Policy & Student Safety'}
      </h1>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        <p>
          {lang === 'ar'
            ? 'تجمع المنصة الحد الأدنى من البيانات اللازمة لتشغيل الحسابات التعليمية. تُطبّق إعدادات الخصوصية على مستوى الخادم وقواعد البيانات، ويمكن للمستخدمين تعديل ظهورهم في أي وقت من صفحة إعدادات الخصوصية.'
            : 'We minimize personal data collection and enforce visibility controls on the backend. Users can customize profile discoverability and visibility at any time from Privacy Settings.'}
        </p>
        <p>
          <Link to="/settings/privacy" className="text-[#1769FF] font-semibold hover:underline">
            {lang === 'ar' ? 'الانتقال إلى إعدادات الخصوصية' : 'Open Privacy Settings'}
          </Link>
        </p>
      </div>
    </div>
  );
}
