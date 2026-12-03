import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, BookOpen, PlusCircle, Send, Video } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch, getApiFieldError } from '../../lib/api';
import { getLevelFromXp } from '../../shared/xpAndProgress';
import { EmptyState, ErrorBanner, FieldError, LoadingSkeleton } from '../../components/common/States';

// ==========================================
// STUDENT DASHBOARD
// ==========================================
export function StudentDashboard() {
  const { user, lang, t, openAiComingSoon } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [overview, setOverview] = useState<{
    enrolledCourses: Array<{
      id: string;
      title_ar: string;
      title_en: string;
      teacher_name: string;
      total_lessons: number;
      completed_lessons: number;
    }>;
    certificates: Array<{ id: string; certificate_code: string; title_ar: string; title_en: string }>;
  }>({ enrolledCourses: [], certificates: [] });
  const [xpData, setXpData] = useState<{
    xpTotal: number;
    achievements: Array<{ id: string; title_ar: string; title_en: string; unlocked_at: string | null }>;
  } | null>(null);
  const [meetings, setMeetings] = useState<Array<{ id: string; title: string; scheduled_for: string }>>([]);

  const loadStudentData = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    Promise.all([
      apiFetch<typeof overview>('/api/student/learning-overview'),
      apiFetch<NonNullable<typeof xpData>>('/api/xp/overview'),
      apiFetch<{ meetings: typeof meetings }>('/api/live/meetings'),
    ])
      .then(([ov, xp, mt]) => {
        setOverview(ov);
        setXpData(xp);
        setMeetings(mt.meetings.slice(0, 3));
      })
      .catch((err) => {
        setLoadError(err);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadStudentData();
  }, [loadStudentData]);

  if (loading) return <LoadingSkeleton rows={4} />;
  if (loadError && !xpData) return <ErrorBanner error={loadError} onRetry={loadStudentData} />;

  const levelInfo = getLevelFromXp(xpData?.xpTotal ?? user?.xpTotal ?? 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? `مرحباً، ${user?.fullName}` : `Welcome, ${user?.fullName}`}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t.common.noSubscriptionNote}</p>
        </div>
        <Link
          to="/courses"
          className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4]"
        >
          {t.sidebar.courses}
        </Link>
      </div>

      {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadStudentData} />}

      {/* XP & Level Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <p className="text-xs text-slate-500 dark:text-slate-400">{lang === 'ar' ? 'المستوى ونقاط الخبرة' : 'Level & XP'}</p>
          <p className="text-2xl font-bold text-[#071A3D] dark:text-white tabular-nums">
            {lang === 'ar' ? `المستوى ${levelInfo.level}` : `Level ${levelInfo.level}`} · {xpData?.xpTotal ?? 0} XP
          </p>
          <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div className="h-full bg-[#1769FF]" style={{ width: `${levelInfo.progressPercent}%` }} />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">{lang === 'ar' ? 'الدورات المسجلة' : 'Enrolled Courses'}</p>
          <p className="text-2xl font-bold text-[#071A3D] dark:text-white tabular-nums">{overview.enrolledCourses.length}</p>
          <Link to="/progress" className="text-xs font-semibold text-[#1769FF] hover:underline">
            {t.sidebar.progress}
          </Link>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">{lang === 'ar' ? 'الشهادات الصادرة' : 'Certificates Earned'}</p>
          <p className="text-2xl font-bold text-[#071A3D] dark:text-white tabular-nums">{overview.certificates.length}</p>
          <Link to="/flashcards" className="text-xs font-semibold text-[#1769FF] hover:underline">
            {t.sidebar.flashcards}
          </Link>
        </div>
      </div>

      {/* Enrolled Courses */}
      <section className="space-y-4">
        <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'استكمال التعلم' : 'Continue Learning'}
        </h2>
        {overview.enrolledCourses.length === 0 ? (
          <EmptyState
            title={lang === 'ar' ? 'لم تسجل في أي دورة بعد' : 'No enrolled courses yet'}
            action={
              <Link to="/courses" className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-sm font-semibold">
                {t.home.heroCtaCourses}
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {overview.enrolledCourses.map((c) => {
              const pct = c.total_lessons > 0 ? Math.round((c.completed_lessons / c.total_lessons) * 100) : 0;
              return (
                <Link
                  key={c.id}
                  to={`/courses/${c.id}`}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 hover:border-[#1769FF]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-bold text-[#071A3D] dark:text-white">
                      {lang === 'ar' ? c.title_ar : c.title_en}
                    </h3>
                    <span className="text-xs font-semibold text-[#1769FF] tabular-nums">{pct}%</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {c.teacher_name} · {c.completed_lessons}/{c.total_lessons} {lang === 'ar' ? 'دروس' : 'lessons'}
                  </p>
                  <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-[#1769FF]" style={{ width: `${pct}%` }} />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Achievements & Live Classes & AI Coming Soon */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-[#071A3D] dark:text-white">
            <Award className="w-5 h-5 text-[#1769FF]" />
            <span>{lang === 'ar' ? 'الإنجازات' : 'Achievements'}</span>
          </div>
          <div className="space-y-2">
            {xpData?.achievements.map((a) => (
              <div key={a.id} className="text-xs flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <span className={a.unlocked_at ? 'font-semibold text-[#071A3D] dark:text-white' : 'text-slate-400'}>
                  {lang === 'ar' ? a.title_ar : a.title_en}
                </span>
                <span className={a.unlocked_at ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                  {a.unlocked_at ? (lang === 'ar' ? 'مكتمل' : 'Unlocked') : (lang === 'ar' ? 'مقفل' : 'Locked')}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-[#071A3D] dark:text-white">
            <Video className="w-5 h-5 text-[#00A8FF]" />
            <span>{t.sidebar.live}</span>
          </div>
          {meetings.length === 0 ? (
            <p className="text-xs text-slate-500">{t.common.empty}</p>
          ) : (
            <div className="space-y-2">
              {meetings.map((m) => (
                <Link
                  key={m.id}
                  to={`/live/${m.id}`}
                  className="block p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1769FF] text-xs"
                >
                  <p className="font-semibold text-[#071A3D] dark:text-white">{m.title}</p>
                  <p className="text-slate-500">{new Date(m.scheduled_for).toLocaleString()}</p>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#7547E8]/30 bg-white dark:bg-slate-900 p-5 space-y-3">
          <p className="text-xs font-semibold text-[#7547E8]">{t.common.comingSoon}</p>
          <h3 className="font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'مساعد الدراسة بالذكاء الاصطناعي' : 'AI Study Assistant'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.home.aiShowcaseDesc}</p>
          <button
            type="button"
            onClick={() => openAiComingSoon(t.ai.studentFeatures[0])}
            className="w-full py-2 rounded-xl border border-[#7547E8] text-[#7547E8] text-xs font-semibold hover:bg-[#7547E8]/10"
          >
            {lang === 'ar' ? 'عرض خطة الميزة القادمة' : 'View Planned Feature'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// TEACHER DASHBOARD
// ==========================================
export function TeacherDashboard() {
  const { user, lang, t, notify, openAiComingSoon } = useApp();
  const [courses, setCourses] = useState<Array<Record<string, unknown>>>([]);
  const [categories, setCategories] = useState<Array<{ id: string; name_ar: string; name_en: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [titleAr, setTitleAr] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [descriptionAr, setDescriptionAr] = useState('');
  const [descriptionEn, setDescriptionEn] = useState('');
  const [categoryId, setCategoryId] = useState('cat-prog');
  const [difficulty, setDifficulty] = useState<'beginner' | 'intermediate' | 'advanced'>('beginner');
  const [priceEgp, setPriceEgp] = useState(0);
  const [lessonTitleAr, setLessonTitleAr] = useState('');
  const [lessonTitleEn, setLessonTitleEn] = useState('');
  const [courseFormError, setCourseFormError] = useState<unknown>(null);
  const [courseErrors, setCourseErrors] = useState<Record<string, string>>({});
  const [savingCourse, setSavingCourse] = useState(false);
  const [submittingReviewId, setSubmittingReviewId] = useState<string | null>(null);

  const [liveTitle, setLiveTitle] = useState('');
  const [liveTitleError, setLiveTitleError] = useState('');
  const [savingLive, setSavingLive] = useState(false);

  const loadTeacherData = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    Promise.all([
      apiFetch<{ courses: Array<Record<string, unknown>> }>('/api/teacher/overview'),
      apiFetch<{ categories: typeof categories }>('/api/categories'),
    ])
      .then(([ov, cats]) => {
        setCourses(ov.courses);
        setCategories(cats.categories);
        if (cats.categories[0]) setCategoryId(cats.categories[0].id);
      })
      .catch((err) => {
        setLoadError(err);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadTeacherData();
  }, [loadTeacherData]);

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setCourseFormError(null);
    const nextErrors: Record<string, string> = {};
    if (titleAr.trim().length < 3) {
      nextErrors.titleAr = lang === 'ar' ? 'عنوان الدورة بالعربية يجب أن يكون 3 أحرف على الأقل.' : 'Arabic title must be at least 3 characters.';
    }
    if (titleEn.trim().length < 3) {
      nextErrors.titleEn = lang === 'ar' ? 'عنوان الدورة بالإنجليزية يجب أن يكون 3 أحرف على الأقل.' : 'English title must be at least 3 characters.';
    }
    if (descriptionAr.trim().length < 10) {
      nextErrors.descriptionAr = lang === 'ar' ? 'الوصف بالعربية يجب أن يكون 10 أحرف على الأقل.' : 'Arabic description must be at least 10 characters.';
    }
    if (descriptionEn.trim().length < 10) {
      nextErrors.descriptionEn = lang === 'ar' ? 'الوصف بالإنجليزية يجب أن يكون 10 أحرف على الأقل.' : 'English description must be at least 10 characters.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setCourseErrors(nextErrors);
      return;
    }
    setCourseErrors({});
    setSavingCourse(true);

    try {
      await apiFetch('/api/courses', {
        method: 'POST',
        body: JSON.stringify({
          categoryId,
          titleAr: titleAr.trim(),
          titleEn: titleEn.trim(),
          descriptionAr: descriptionAr.trim(),
          descriptionEn: descriptionEn.trim(),
          difficulty,
          priceEgp: Number(priceEgp),
          initialLessonTitleAr: lessonTitleAr.trim() || undefined,
          initialLessonTitleEn: lessonTitleEn.trim() || undefined,
        }),
      });
      setTitleAr('');
      setTitleEn('');
      setDescriptionAr('');
      setDescriptionEn('');
      setLessonTitleAr('');
      setLessonTitleEn('');
      notify(lang === 'ar' ? 'تم حفظ الدورة كمسودة' : 'Course saved as draft', 'success');
      loadTeacherData();
    } catch (err) {
      setCourseFormError(err);
      const serverErrs: Record<string, string> = {};
      for (const k of ['titleAr', 'titleEn', 'descriptionAr', 'descriptionEn', 'priceEgp']) {
        const msg = getApiFieldError(err, k, lang);
        if (msg) serverErrs[k] = msg;
      }
      if (Object.keys(serverErrs).length > 0) setCourseErrors(serverErrs);
      notify(err, 'error');
    } finally {
      setSavingCourse(false);
    }
  };

  const handleSubmitReview = async (courseId: string) => {
    setSubmittingReviewId(courseId);
    try {
      await apiFetch(`/api/courses/${courseId}/submit-review`, { method: 'POST' });
      notify(lang === 'ar' ? 'تم إرسال الدورة لمراجعة الإدارة' : 'Submitted for admin review', 'success');
      loadTeacherData();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setSubmittingReviewId(null);
    }
  };

  const handleScheduleLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (liveTitle.trim().length < 3) {
      setLiveTitleError(
        lang === 'ar'
          ? 'يرجى إدخال عنوان للجلسة المباشرة (3 أحرف على الأقل).'
          : 'Please enter a session title (at least 3 characters).'
      );
      return;
    }
    setLiveTitleError('');
    setSavingLive(true);
    try {
      await apiFetch('/api/live/meetings', {
        method: 'POST',
        body: JSON.stringify({ title: liveTitle.trim() }),
      });
      setLiveTitle('');
      notify(lang === 'ar' ? 'تم إنشاء غرفة الفصل المباشر' : 'Live classroom created', 'success');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setSavingLive(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;
  if (loadError && courses.length === 0 && categories.length === 0) {
    return <ErrorBanner error={loadError} onRetry={loadTeacherData} />;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'لوحة تحكم المعلم' : 'Teacher Dashboard'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'ar' ? 'حالة اعتماد المعلم:' : 'Teacher Approval Status:'}{' '}
            <strong>{user?.teacherStatus}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={() => openAiComingSoon(t.ai.teacherFeatures[0])}
          className="px-4 py-2 rounded-xl border border-[#7547E8] text-[#7547E8] text-xs font-semibold"
        >
          AI Teaching Copilot ({t.common.comingSoon})
        </button>
      </div>

      {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadTeacherData} />}

      {user?.teacherStatus !== 'approved' && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-100">
          {lang === 'ar'
            ? 'حساب المعلم قيد المراجعة. يجب اعتماد حسابك من الإدارة قبل إنشاء ونشر الدورات.'
            : 'Your teacher account is pending admin approval before you can create and publish courses.'}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleCreateCourse}
          noValidate
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div className="flex items-center gap-2 font-bold text-[#071A3D] dark:text-white">
            <PlusCircle className="w-5 h-5 text-[#1769FF]" />
            <span>{lang === 'ar' ? 'إنشاء دورة جديدة (مسودة)' : 'Create New Course (Draft)'}</span>
          </div>

          {Boolean(courseFormError) && <ErrorBanner error={courseFormError} />}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <input
                required
                minLength={3}
                placeholder={lang === 'ar' ? 'عنوان الدورة بالعربية' : 'Title (Arabic)'}
                value={titleAr}
                onChange={(e) => {
                  setTitleAr(e.target.value);
                  setCourseErrors((prev) => ({ ...prev, titleAr: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={courseErrors.titleAr} />
            </div>
            <div>
              <input
                required
                minLength={3}
                placeholder={lang === 'ar' ? 'عنوان الدورة بالإنجليزية' : 'Title (English)'}
                value={titleEn}
                onChange={(e) => {
                  setTitleEn(e.target.value);
                  setCourseErrors((prev) => ({ ...prev, titleEn: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={courseErrors.titleEn} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <textarea
                required
                minLength={10}
                rows={2}
                placeholder={lang === 'ar' ? 'الوصف بالعربية' : 'Description (Arabic)'}
                value={descriptionAr}
                onChange={(e) => {
                  setDescriptionAr(e.target.value);
                  setCourseErrors((prev) => ({ ...prev, descriptionAr: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={courseErrors.descriptionAr} />
            </div>
            <div>
              <textarea
                required
                minLength={10}
                rows={2}
                placeholder={lang === 'ar' ? 'الوصف بالإنجليزية' : 'Description (English)'}
                value={descriptionEn}
                onChange={(e) => {
                  setDescriptionEn(e.target.value);
                  setCourseErrors((prev) => ({ ...prev, descriptionEn: '' }));
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={courseErrors.descriptionEn} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {lang === 'ar' ? cat.name_ar : cat.name_en}
                </option>
              ))}
            </select>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            >
              <option value="beginner">{t.difficulties.beginner}</option>
              <option value="intermediate">{t.difficulties.intermediate}</option>
              <option value="advanced">{t.difficulties.advanced}</option>
            </select>
            <input
              type="number"
              min={0}
              value={priceEgp}
              onChange={(e) => setPriceEgp(Number(e.target.value))}
              placeholder="Price EGP"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm tabular-nums"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              placeholder={lang === 'ar' ? 'عنوان الدرس الأول (اختياري)' : 'Initial Lesson Title (Arabic)'}
              value={lessonTitleAr}
              onChange={(e) => setLessonTitleAr(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
            <input
              placeholder={lang === 'ar' ? 'Initial Lesson Title (English)' : 'Initial Lesson Title (English)'}
              value={lessonTitleEn}
              onChange={(e) => setLessonTitleEn(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={user?.teacherStatus !== 'approved' || savingCourse}
            className="px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-50"
          >
            {savingCourse ? t.common.loading : lang === 'ar' ? 'حفظ المسودة' : 'Save Course Draft'}
          </button>
        </form>

        <div className="lg:col-span-5 space-y-6">
          <form
            onSubmit={handleScheduleLive}
            noValidate
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
          >
            <h2 className="font-bold text-[#071A3D] dark:text-white">
              {lang === 'ar' ? 'جدولة فصل مباشر (Edu Learn Live)' : 'Create Live Classroom'}
            </h2>
            <div>
              <input
                required
                minLength={3}
                placeholder={lang === 'ar' ? 'عنوان الجلسة المباشرة' : 'Live Session Title'}
                value={liveTitle}
                onChange={(e) => {
                  setLiveTitle(e.target.value);
                  setLiveTitleError('');
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <FieldError message={liveTitleError} />
            </div>
            <button
              type="submit"
              disabled={savingLive}
              className="px-4 py-2 rounded-xl bg-[#071A3D] dark:bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60"
            >
              {savingLive ? t.common.loading : t.common.create}
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-2">
            <h2 className="font-bold text-[#071A3D] dark:text-white">
              {lang === 'ar' ? 'الأرباح وطلبات السحب (جاهز للمستقبل)' : 'Earnings & Payouts (Future-Ready)'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'ar'
                ? 'نظام الدفوعات غير مفعّل في المرحلة المحلية المجانية. سيتم عرض العمولات وسجل الأرباح هنا عند ربط بوابة الدفع مستقبلاً.'
                : 'Real payment processing is inactive in this local build. Teacher commissions and EGP payout requests will appear here once a payment adapter is enabled.'}
            </p>
          </div>
        </div>
      </div>

      {/* Teacher Courses List */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'دوراتي' : 'My Courses'}
        </h2>
        {courses.length === 0 ? (
          <EmptyState title={t.common.empty} />
        ) : (
          <div className="space-y-3">
            {courses.map((c) => (
              <div
                key={String(c.id)}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <Link to={`/courses/${c.id}`} className="font-bold text-[#071A3D] dark:text-white hover:text-[#1769FF]">
                    {String(lang === 'ar' ? c.title_ar : c.title_en)}
                  </Link>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {String(c.status)} · {Number(c.students_count)} {lang === 'ar' ? 'طلاب' : 'students'} · {Number(c.views_count)} {lang === 'ar' ? 'مشاهدة' : 'views'}
                  </p>
                </div>
                {c.status === 'draft' && (
                  <button
                    type="button"
                    disabled={submittingReviewId === String(c.id)}
                    onClick={() => handleSubmitReview(String(c.id))}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'إرسال للمراجعة' : 'Submit for Review'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ==========================================
// PARENT DASHBOARD
// ==========================================
export function ParentDashboard() {
  const { lang, notify } = useApp();
  const [children, setChildren] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [childEmail, setChildEmail] = useState('');
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [childEmailError, setChildEmailError] = useState('');
  const [consentError, setConsentError] = useState('');
  const [linkError, setLinkError] = useState<unknown>(null);
  const [linking, setLinking] = useState(false);

  const loadChildren = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    apiFetch<{ children: Array<Record<string, unknown>> }>('/api/parent/children')
      .then((res) => setChildren(res.children))
      .catch((err) => setLoadError(err))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadChildren();
  }, [loadChildren]);

  const handleLinkChild = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    let hasErr = false;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(childEmail.trim())) {
      setChildEmailError(
        lang === 'ar' ? 'يرجى إدخال بريد إلكتروني صحيح لحساب الطالب.' : 'Please enter a valid student email address.'
      );
      hasErr = true;
    } else {
      setChildEmailError('');
    }
    if (!consentConfirmed) {
      setConsentError(
        lang === 'ar'
          ? 'يجب تأكيد موافقة ولي الأمر قبل ربط حساب الطالب.'
          : 'You must confirm guardian consent before linking a student account.'
      );
      hasErr = true;
    } else {
      setConsentError('');
    }
    if (hasErr) return;

    setLinking(true);
    try {
      await apiFetch('/api/parent/link-child', {
        method: 'POST',
        body: JSON.stringify({ childEmail: childEmail.trim(), consentConfirmed }),
      });
      setChildEmail('');
      setConsentConfirmed(false);
      notify(lang === 'ar' ? 'تم ربط حساب الابن بنجاح' : 'Child account linked', 'success');
      loadChildren();
    } catch (err) {
      setLinkError(err);
      const emailErr = getApiFieldError(err, 'childEmail', lang);
      if (emailErr) setChildEmailError(emailErr);
      notify(err, 'error');
    } finally {
      setLinking(false);
    }
  };

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
        {lang === 'ar' ? 'لوحة متابعة ولي الأمر' : 'Parent Dashboard'}
      </h1>

      <form
        onSubmit={handleLinkChild}
        noValidate
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-w-xl"
      >
        <h2 className="font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'ربط حساب طالب بموافقة ولي الأمر' : 'Link Student Account (Guardian Consent)'}
        </h2>
        {Boolean(linkError) && <ErrorBanner error={linkError} />}
        <div>
          <input
            type="email"
            required
            placeholder={lang === 'ar' ? 'البريد الإلكتروني لحساب الطالب' : 'Student Account Email'}
            value={childEmail}
            onChange={(e) => {
              setChildEmail(e.target.value);
              setChildEmailError('');
            }}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
          <FieldError message={childEmailError} />
        </div>
        <div>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => {
                setConsentConfirmed(e.target.checked);
                setConsentError('');
              }}
              required
            />
            <span>
              {lang === 'ar'
                ? 'أقر بصفتي ولي الأمر القانوني بالموافقة على متابعة التقدم التعليمي لهذا الحساب.'
                : 'I confirm guardian consent to oversee this student account’s learning progress.'}
            </span>
          </label>
          <FieldError message={consentError} />
        </div>
        <button
          type="submit"
          disabled={linking}
          className="px-5 py-2 rounded-xl bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60"
        >
          {linking ? (lang === 'ar' ? 'جاري الربط...' : 'Linking...') : lang === 'ar' ? 'ربط الحساب' : 'Link Account'}
        </button>
      </form>

      <div className="space-y-4">
        <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'الأبناء المرتبطون' : 'Linked Children'}
        </h2>
        {Boolean(loadError) && <ErrorBanner error={loadError} onRetry={loadChildren} />}
        {loading ? (
          <LoadingSkeleton rows={2} />
        ) : children.length === 0 && !loadError ? (
          <EmptyState
            title={lang === 'ar' ? 'لا يوجد أبناء مرتبطون بعد' : 'No linked student accounts yet'}
            description={
              lang === 'ar'
                ? 'يمكن لأولياء الأمور الاطلاع فقط على بيانات الأبناء المرتبطين بحساباتهم.'
                : 'Parents can only access progress data for student accounts explicitly linked to them.'
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {children.map((ch) => (
              <div
                key={String(ch.id)}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2"
              >
                <p className="font-bold text-[#071A3D] dark:text-white">{String(ch.full_name)}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {Number(ch.xp_total)} XP · {Number(ch.enrolled_count)} {lang === 'ar' ? 'دورات' : 'courses'} ·{' '}
                  {Number(ch.completed_lessons_count)} {lang === 'ar' ? 'دروس مكتملة' : 'lessons completed'}
                </p>
                <Link
                  to={`/progress?userId=${ch.id}`}
                  className="inline-block pt-1 text-xs font-semibold text-[#1769FF] hover:underline"
                >
                  {lang === 'ar' ? 'عرض تقرير التقدم الذكي' : 'View Smart Progress Report'}
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ==========================================
// TEACHING ASSISTANT DASHBOARD
// ==========================================
export function TeachingAssistantDashboard() {
  const { lang } = useApp();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [perms, setPerms] = useState<{
    manage_lessons: number;
    grade_assignments: number;
    moderate_comments: number;
    manage_live_attendance: number;
  } | null>(null);

  const loadPerms = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    apiFetch<{ permissions: typeof perms }>('/api/ta/my-permissions')
      .then((res) => setPerms(res.permissions))
      .catch((err) => setLoadError(err))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadPerms();
  }, [loadPerms]);

  if (loading) return <LoadingSkeleton rows={3} />;
  if (loadError || !perms) return <ErrorBanner error={loadError} onRetry={loadPerms} />;

  const granted = [
    { key: 'manage_lessons', enabled: perms.manage_lessons === 1, labelAr: 'إدارة الدروس والمواد', labelEn: 'Manage Course Lessons', to: '/courses' },
    { key: 'grade_assignments', enabled: perms.grade_assignments === 1, labelAr: 'تقييم الواجبات والمشاريع', labelEn: 'Grade Assignments & Feedback', to: '/projects' },
    { key: 'moderate_comments', enabled: perms.moderate_comments === 1, labelAr: 'الإشراف على التعليقات', labelEn: 'Moderate Project Comments', to: '/projects' },
    { key: 'manage_live_attendance', enabled: perms.manage_live_attendance === 1, labelAr: 'إدارة حضور الفصول المباشرة', labelEn: 'Manage Live Attendance', to: '/live' },
  ];

  const anyGranted = granted.some((g) => g.enabled);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
        {lang === 'ar' ? 'لوحة مساعد التدريس' : 'Teaching Assistant Dashboard'}
      </h1>

      {!anyGranted ? (
        <EmptyState
          title={lang === 'ar' ? 'لا توجد صلاحيات معيّنة حالياً' : 'No Assigned Permissions Yet'}
          description={
            lang === 'ar'
              ? 'تعرض هذه اللوحة فقط الصلاحيات الممنوحة صراحةً من المعلم أو الإدارة.'
              : 'This workspace only displays actions explicitly granted to your account by an administrator or teacher.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {granted
            .filter((g) => g.enabled)
            .map((g) => (
              <Link
                key={g.key}
                to={g.to}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 hover:border-[#1769FF] flex items-center gap-3"
              >
                <BookOpen className="w-5 h-5 text-[#1769FF]" />
                <span className="font-semibold text-[#071A3D] dark:text-white">
                  {lang === 'ar' ? g.labelAr : g.labelEn}
                </span>
              </Link>
            ))}
        </div>
      )}
    </div>
  );
}

