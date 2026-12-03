import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, CheckCircle2, FileText, Heart, Lock, PlayCircle, Star } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { ErrorBanner, LoadingSkeleton } from '../../components/common/States';
import { SuperAdminEditShortcut } from '../../components/common/ConfirmDialog';

interface LessonItem {
  id: string;
  titleAr: string;
  titleEn: string;
  contentAr: string;
  contentEn: string;
  videoProvider: string;
  videoUrl?: string;
  resourceUrl?: string | null;
  videoDurationMinutes: number;
  isFreePreview: boolean;
  unlocked: boolean;
  completed: boolean;
}

interface SectionItem {
  id: string;
  title_ar: string;
  title_en: string;
  lessons: LessonItem[];
}

interface QuizItem {
  id: string;
  title_ar: string;
  title_en: string;
  passing_score: number;
  questions: Array<{
    id: string;
    questionAr: string;
    questionEn: string;
    options: string[];
  }>;
}

interface ReviewItem {
  id: string;
  student_name: string;
  rating: number;
  review_text: string;
  created_at: string;
}

interface ResourceItem {
  id: string;
  title_ar: string;
  title_en: string;
  file_url: string;
  resource_type: string;
}

export function CourseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { lang, t, user, notify, refreshUser } = useApp();
  const [data, setData] = useState<{
    course: Record<string, unknown>;
    isEnrolled: boolean;
    isFavorite: boolean;
    sections: SectionItem[];
    quizzes: QuizItem[];
    assignments: Array<{ id: string; title_ar: string; title_en: string; instructions_ar: string; instructions_en: string }>;
    certificate: { certificate_code: string; issued_at: string } | null;
    reviews?: ReviewItem[];
    resources?: ResourceItem[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [activeLesson, setActiveLesson] = useState<LessonItem | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [assignmentText, setAssignmentText] = useState('');
  const [paymentNote, setPaymentNote] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const loadCourse = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<NonNullable<typeof data>>(`/api/courses/${id}`);
      setData(res);
      const firstLesson = res.sections[0]?.lessons[0] || null;
      setActiveLesson((prev) => prev || firstLesson);
    } catch (err) {
      setLoadError(err);
      notify(err, 'error');
    } finally {
      setLoading(false);
    }
  }, [id, notify]);

  useEffect(() => {
    loadCourse();
  }, [loadCourse]);

  const handleEnroll = async () => {
    if (!id) return;
    setBusyAction(true);
    try {
      const res = await apiFetch<{
        enrolled?: boolean;
        paymentRequiredFuture?: boolean;
        messageAr?: string;
        messageEn?: string;
      }>(`/api/courses/${id}/enroll`, { method: 'POST' });

      if (res.paymentRequiredFuture) {
        setPaymentNote(lang === 'ar' ? res.messageAr || '' : res.messageEn || '');
        return;
      }
      notify(lang === 'ar' ? 'تم التسجيل في الدورة بنجاح!' : 'Enrolled successfully!', 'success');
      await loadCourse();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleFavorite = async () => {
    if (!id) return;
    setBusyAction(true);
    try {
      await apiFetch(`/api/courses/${id}/favorite`, { method: 'POST' });
      await loadCourse();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCompleteLesson = async (lessonId: string) => {
    setBusyAction(true);
    try {
      const res = await apiFetch<{ xpAwarded: number; certificateIssued: boolean }>(
        `/api/lessons/${lessonId}/complete`,
        { method: 'POST' }
      );
      notify(
        lang === 'ar'
          ? `تم إكمال الدرس${res.xpAwarded ? ` (+${res.xpAwarded} XP)` : ''}`
          : `Lesson completed${res.xpAwarded ? ` (+${res.xpAwarded} XP)` : ''}`,
        'success'
      );
      if (res.certificateIssued) {
        notify(
          lang === 'ar' ? 'تهانينا! تم إصدار شهادة إتمام الدورة.' : 'Congratulations! Course certificate issued.',
          'success'
        );
      }
      await refreshUser();
      await loadCourse();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitQuiz = async (quiz: QuizItem) => {
    const unanswered = quiz.questions.some((q) => quizAnswers[q.id] === undefined);
    if (quiz.questions.length > 0 && unanswered) {
      notify(
        lang === 'ar' ? 'يرجى الإجابة على جميع أسئلة الاختبار قبل الإرسال.' : 'Please answer all quiz questions before submitting.',
        'error'
      );
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiFetch<{ scorePercent: number; passed: boolean; xpAwarded: number }>(
        `/api/quizzes/${quiz.id}/attempt`,
        {
          method: 'POST',
          body: JSON.stringify({ answers: quizAnswers }),
        }
      );
      notify(
        lang === 'ar'
          ? `النتيجة: ${res.scorePercent}% (${res.passed ? 'ناجح' : 'حاول مرة أخرى'})`
          : `Score: ${res.scorePercent}% (${res.passed ? 'Passed' : 'Try again'})`,
        res.passed ? 'success' : 'info'
      );
      await refreshUser();
      await loadCourse();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitAssignment = async (assignmentId: string) => {
    if (assignmentText.trim().length < 2) {
      notify(
        lang === 'ar' ? 'يرجى كتابة إجابتك على الواجب قبل الإرسال.' : 'Please write your assignment response before submitting.',
        'error'
      );
      return;
    }
    setBusyAction(true);
    try {
      await apiFetch(`/api/assignments/${assignmentId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ submissionText: assignmentText.trim() }),
      });
      setAssignmentText('');
      notify(lang === 'ar' ? 'تم إرسال الواجب بنجاح' : 'Assignment submitted', 'success');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setBusyAction(true);
    try {
      await apiFetch(`/api/courses/${id}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating: reviewRating, reviewText: reviewText.trim() }),
      });
      setReviewText('');
      notify(lang === 'ar' ? 'تم حفظ تقييمك للدورة' : 'Course review saved', 'success');
      await loadCourse();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 space-y-4">
        <ErrorBanner error={loadError} onRetry={loadCourse} />
        <Link to="/courses" className="inline-block text-sm font-semibold text-[#1769FF] hover:underline">
          {t.common.back}
        </Link>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center space-y-3">
        <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'الدورة غير متاحة' : 'Course unavailable'}
        </h1>
        <Link to="/courses" className="text-sm font-semibold text-[#1769FF] hover:underline">
          {t.common.back}
        </Link>
      </div>
    );
  }

  const c = data.course;
  const priceEgp = Number(c.price_egp || 0);
  const thumbUrl = typeof c.thumbnail_url === 'string' && c.thumbnail_url ? c.thumbnail_url : null;
  const reviews = data.reviews || [];
  const resources = data.resources || [];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 flex flex-col lg:flex-row justify-between gap-6">
        <div className="space-y-3 max-w-3xl">
          {thumbUrl && (
            <img
              src={thumbUrl}
              alt={String(lang === 'ar' ? c.title_ar : c.title_en)}
              className="w-full max-w-md h-44 object-cover rounded-xl border border-slate-100 dark:border-slate-800 mb-3"
            />
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{String(lang === 'ar' ? c.category_name_ar : c.category_name_en)}</span>
            <span aria-hidden="true">·</span>
            <span>{t.difficulties[c.difficulty as 'beginner' | 'intermediate' | 'advanced']}</span>
            <span aria-hidden="true">·</span>
            <span>{String(c.teacher_name)}</span>
            <SuperAdminEditShortcut tab="education" labelAr="تعديل الدورة" labelEn="Edit Course" />
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold text-[#071A3D] dark:text-white">
            {String(lang === 'ar' ? c.title_ar : c.title_en)}
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {String(lang === 'ar' ? c.description_ar : c.description_en)}
          </p>
        </div>

        <div className="flex flex-col justify-between gap-4 min-w-[240px] border-t lg:border-t-0 lg:border-s border-slate-100 dark:border-slate-800 pt-4 lg:pt-0 lg:ps-6">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'ar' ? 'نموذج الوصول الفردي للدورة' : 'Individual Course Access'}
            </p>
            <p className="text-2xl font-bold text-[#071A3D] dark:text-white tabular-nums">
              {priceEgp === 0 ? t.common.free : `${priceEgp} ${t.common.egp}`}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {!user ? (
              <Link
                to="/login"
                className="flex-1 text-center px-4 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4]"
              >
                {t.nav.login}
              </Link>
            ) : data.isEnrolled ? (
              <span className="flex-1 text-center px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold">
                {lang === 'ar' ? 'مسجل في الدورة' : 'Enrolled'}
              </span>
            ) : (
              <button
                type="button"
                disabled={busyAction}
                onClick={handleEnroll}
                className="flex-1 px-4 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] disabled:opacity-60"
              >
                {priceEgp === 0
                  ? lang === 'ar'
                    ? 'التحاق مجاني'
                    : 'Enroll Free'
                  : lang === 'ar'
                  ? 'طلب الالتحاق بالدورة'
                  : 'Request Paid Enrollment'}
              </button>
            )}

            {user && (
              <button
                type="button"
                disabled={busyAction}
                onClick={handleToggleFavorite}
                aria-label="Toggle favorite"
                className={`p-2.5 rounded-xl border disabled:opacity-60 ${
                  data.isFavorite
                    ? 'border-red-300 bg-red-50 text-red-600 dark:bg-red-950/50 dark:border-red-800'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Heart className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {paymentNote && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-100">
          {paymentNote}
        </div>
      )}

      {data.certificate && (
        <div className="rounded-2xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Award className="w-7 h-7 text-emerald-600 shrink-0" />
            <div>
              <p className="font-bold text-emerald-900 dark:text-emerald-100">
                {lang === 'ar' ? 'شهادة إتمام صادرة' : 'Certificate of Completion Issued'}
              </p>
              <p className="text-xs font-mono-tabular text-emerald-700 dark:text-emerald-300">
                {data.certificate.certificate_code}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Curriculum + Lesson Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'محتوى الدورة' : 'Course Curriculum'}
          </h2>
          {data.sections.map((sec) => (
            <div
              key={sec.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2"
            >
              <h3 className="text-sm font-bold text-[#071A3D] dark:text-white">
                {lang === 'ar' ? sec.title_ar : sec.title_en}
              </h3>
              <div className="space-y-1">
                {sec.lessons.map((les) => (
                  <button
                    key={les.id}
                    type="button"
                    onClick={() => setActiveLesson(les)}
                    className={`w-full text-start px-3 py-2 rounded-xl text-sm flex items-center justify-between gap-2 transition-colors ${
                      activeLesson?.id === les.id
                        ? 'bg-[#1769FF]/10 text-[#1769FF] font-semibold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {les.completed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : les.unlocked ? (
                        <PlayCircle className="w-4 h-4 shrink-0" />
                      ) : (
                        <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">{lang === 'ar' ? les.titleAr : les.titleEn}</span>
                    </span>
                    <span className="text-xs text-slate-400 tabular-nums shrink-0">{les.videoDurationMinutes}m</span>
                  </button>
                ))}
              </div>
            </div>
          ))}

          {resources.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
              <h3 className="text-sm font-bold text-[#071A3D] dark:text-white">
                {lang === 'ar' ? 'الموارد والمرفقات التعليمية' : 'Learning Resources'}
              </h3>
              <div className="space-y-1.5">
                {resources.map((res) => (
                  <a
                    key={res.id}
                    href={res.file_url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 text-xs text-[#1769FF] hover:underline py-1"
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <span className="truncate">{lang === 'ar' ? res.title_ar : res.title_en}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-8 space-y-6">
          {activeLesson ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-bold text-[#071A3D] dark:text-white">
                  {lang === 'ar' ? activeLesson.titleAr : activeLesson.titleEn}
                </h2>
                {data.isEnrolled && activeLesson.unlocked && !activeLesson.completed && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleCompleteLesson(activeLesson.id)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {lang === 'ar' ? 'تحديد الدرس كمكتمل (+25 XP)' : 'Mark Lesson Complete (+25 XP)'}
                  </button>
                )}
              </div>

              {activeLesson.unlocked ? (
                <>
                  {activeLesson.videoUrl ? (
                    <div className="rounded-xl bg-[#071A3D] text-white p-4 space-y-2">
                      <p className="text-xs text-[#00A8FF] font-semibold">
                        {lang === 'ar' ? 'رابط فيديو الدرس' : 'Lesson Video Stream'}
                      </p>
                      <a
                        href={activeLesson.videoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-2 text-sm text-white underline"
                      >
                        <PlayCircle className="w-4 h-4" />
                        <span>{activeLesson.videoUrl}</span>
                      </a>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[#071A3D] text-white p-6 space-y-2">
                      <p className="text-xs text-[#00A8FF] font-semibold">
                        {lang === 'ar' ? 'مشغل الفيديو المجرد' : 'Video Provider Layer'}
                      </p>
                      <p className="text-sm text-slate-200">
                        {lang === 'ar'
                          ? 'محتوى هذا الدرس جاهز للعرض القرائي أو ربط رابط فيديو خارجي من لوحة التحكم.'
                          : 'This lesson is ready for reading or attaching an external stream URL from the control center.'}
                      </p>
                    </div>
                  )}
                  <p className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                    {lang === 'ar' ? activeLesson.contentAr : activeLesson.contentEn}
                  </p>
                  {activeLesson.resourceUrl && (
                    <a
                      href={activeLesson.resourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 text-xs font-semibold text-[#1769FF] hover:underline"
                    >
                      <FileText className="w-4 h-4" />
                      <span>{lang === 'ar' ? 'فتح مرفق الدرس' : 'Open Lesson Attachment'}</span>
                    </a>
                  )}
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
                  <Lock className="w-6 h-6 text-slate-400 mx-auto" />
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {lang === 'ar'
                      ? 'سجّل في الدورة لفتح محتوى هذا الدرس.'
                      : 'Enroll in this course to unlock this lesson.'}
                  </p>
                </div>
              )}
            </div>
          ) : null}

          {/* Quizzes */}
          {data.quizzes.map((quiz) => (
            <div
              key={quiz.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
            >
              <h3 className="text-lg font-bold text-[#071A3D] dark:text-white">
                {lang === 'ar' ? quiz.title_ar : quiz.title_en}
              </h3>
              <div className="space-y-4">
                {quiz.questions.map((q) => (
                  <div key={q.id} className="space-y-2">
                    <p className="text-sm font-semibold text-[#071A3D] dark:text-slate-100">
                      {lang === 'ar' ? q.questionAr : q.questionEn}
                    </p>
                    <div className="space-y-1.5">
                      {q.options.map((opt, idx) => (
                        <label
                          key={idx}
                          className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm"
                        >
                          <input
                            type="radio"
                            name={`q-${q.id}`}
                            checked={quizAnswers[q.id] === idx}
                            onChange={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: idx }))}
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => handleSubmitQuiz(quiz)}
                className="px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] disabled:opacity-60"
              >
                {lang === 'ar' ? 'إرسال إجابات الاختبار' : 'Submit Quiz'}
              </button>
            </div>
          ))}

          {/* Assignments */}
          {data.assignments.map((assign) => (
            <div
              key={assign.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3"
            >
              <h3 className="text-lg font-bold text-[#071A3D] dark:text-white">
                {lang === 'ar' ? assign.title_ar : assign.title_en}
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {lang === 'ar' ? assign.instructions_ar : assign.instructions_en}
              </p>
              <textarea
                rows={3}
                value={assignmentText}
                onChange={(e) => setAssignmentText(e.target.value)}
                placeholder={lang === 'ar' ? 'اكتب إجابتك هنا...' : 'Write your assignment response...'}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              />
              <button
                type="button"
                disabled={busyAction}
                onClick={() => handleSubmitAssignment(assign.id)}
                className="px-5 py-2 rounded-xl bg-[#071A3D] dark:bg-[#1769FF] text-white text-sm font-semibold disabled:opacity-60"
              >
                {t.common.submit}
              </button>
            </div>
          ))}

          {/* Course Reviews */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h3 className="text-lg font-bold text-[#071A3D] dark:text-white">
              {lang === 'ar' ? 'تقييمات ومراجعات الطلاب' : 'Student Reviews & Ratings'}
            </h3>

            {data.isEnrolled && (
              <form onSubmit={handleSubmitReview} className="space-y-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold">{lang === 'ar' ? 'التقييم:' : 'Rating:'}</span>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setReviewRating(star)}
                      aria-label={`Rate ${star} stars`}
                      className={star <= reviewRating ? 'text-amber-500' : 'text-slate-300 dark:text-slate-600'}
                    >
                      <Star className="w-5 h-5 fill-current" />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={reviewText}
                  onChange={(e) => setReviewText(e.target.value)}
                  placeholder={lang === 'ar' ? 'شارك تجربتك مع هذه الدورة...' : 'Share your experience with this course...'}
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
                />
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-4 py-2 rounded-xl bg-[#1769FF] text-white text-xs font-semibold hover:bg-[#1254D4] disabled:opacity-60"
                >
                  {lang === 'ar' ? 'نشر التقييم' : 'Submit Review'}
                </button>
              </form>
            )}

            {reviews.length === 0 ? (
              <p className="text-sm text-slate-500">
                {lang === 'ar' ? 'لا توجد مراجعات معتمدة لهذه الدورة بعد.' : 'No verified reviews yet for this course.'}
              </p>
            ) : (
              <div className="space-y-3">
                {reviews.map((rev) => (
                  <div key={rev.id} className="p-3 rounded-xl bg-[#F5F8FF] dark:bg-slate-800/70 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <strong className="text-[#071A3D] dark:text-white">{rev.student_name}</strong>
                      <span className="inline-flex items-center gap-1 text-amber-500 font-semibold">
                        <Star className="w-3.5 h-3.5 fill-current" />
                        {rev.rating}/5
                      </span>
                    </div>
                    {rev.review_text && <p className="text-sm text-slate-600 dark:text-slate-300">{rev.review_text}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
