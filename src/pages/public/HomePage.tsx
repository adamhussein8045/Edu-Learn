import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  Compass,
  FolderKanban,
  Layers,
  Megaphone,
  PenTool,
  Star,
  TrendingUp,
  Video,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { BrandLogo } from '../../components/common/BrandLogo';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/common/States';
import { SuperAdminEditShortcut } from '../../components/common/ConfirmDialog';
import type { SiteSection } from '../../shared/types';

interface PublicCourseRow {
  id: string;
  title_ar: string;
  title_en: string;
  description_ar: string;
  description_en: string;
  thumbnail_url?: string | null;
  teacher_name: string;
  category_name_ar: string;
  category_name_en: string;
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  price_egp: number;
  lessons_count: number;
  avg_rating?: number | null;
}

interface PublicTeacherRow {
  id: string;
  full_name: string;
  bio: string;
  avatar_url?: string | null;
  approved_courses_count: number;
}

const DEFAULT_HOME_SECTION_ORDER = [
  'hero',
  'featured_courses',
  'teachers',
  'ai_coming_soon',
  'ecosystem',
  'how_it_works',
  'faq',
];

export function HomePage() {
  const {
    lang,
    t,
    user,
    siteSettings,
    siteSections,
    announcements,
    getContent,
    faqItems,
    realPlatformCounts,
    openAiComingSoon,
  } = useApp();
  const [courses, setCourses] = useState<PublicCourseRow[]>([]);
  const [teachers, setTeachers] = useState<PublicTeacherRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(faqItems[0]?.id || 'faq-1');

  const loadHomeData = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    Promise.all([
      apiFetch<{ courses: PublicCourseRow[] }>('/api/courses'),
      apiFetch<{ teachers: PublicTeacherRow[] }>('/api/teachers'),
    ])
      .then(([cRes, tRes]) => {
        setCourses(cRes.courses.slice(0, 6));
        setTeachers(tRes.teachers.slice(0, 4));
      })
      .catch((err) => {
        setLoadError(err);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadHomeData();
  }, [loadHomeData]);

  const ArrowIcon = lang === 'ar' ? ArrowLeft : ArrowRight;
  const dashboardPath = user
    ? user.role === 'super_admin'
      ? '/super-admin'
      : user.role === 'admin'
      ? '/admin'
      : `/dashboard/${user.role}`
    : '/register';

  const activeAnnouncements = announcements.filter((a) => Boolean(a.is_active));

  const cmsHomeSections = siteSections
    .filter((s) => s.page_slug === 'home')
    .sort((a, b) => a.sort_order - b.sort_order);

  const orderedSections: Array<SiteSection | { id: string; section_key: string; section_type: string; is_visible: number }> =
    cmsHomeSections.length > 0
      ? cmsHomeSections.filter((s) => Boolean(s.is_visible))
      : DEFAULT_HOME_SECTION_ORDER.map((k, idx) => ({
          id: `default-${k}-${idx}`,
          section_key: k,
          section_type: k,
          is_visible: 1,
        }));

  const findSection = (key: string) => cmsHomeSections.find((s) => s.section_key === key);

  const renderSection = (sec: (typeof orderedSections)[number]) => {
    const cmsSec = 'title_ar' in sec ? (sec as SiteSection) : findSection(sec.section_key);

    switch (sec.section_key) {
      case 'hero': {
        const heroTitle =
          (lang === 'ar' ? cmsSec?.title_ar : cmsSec?.title_en) ||
          getContent('home.hero.title', t.home.platformIntroTitle, t.home.platformIntroTitle);
        const heroSubtitle =
          (lang === 'ar' ? cmsSec?.subtitle_ar : cmsSec?.subtitle_en) ||
          getContent('home.hero.subtitle', t.home.platformIntroDesc, t.home.platformIntroDesc);
        const primaryCta =
          (lang === 'ar' ? cmsSec?.cta_label_ar : cmsSec?.cta_label_en) ||
          getContent('home.hero.cta_courses', t.home.heroCtaCourses, t.home.heroCtaCourses);
        const primaryHref = cmsSec?.cta_href || '/courses';
        const registryTitle = getContent('home.registry.title', 'السجل الفعلي للمنصة', 'Live Platform Registry');
        const registryDesc = getContent(
          'home.registry.desc',
          'إحصائيات حقيقية مباشرة من قاعدة البيانات (صفر أرقام مصطنعة).',
          'Real counts queried directly from the database (zero fabricated metrics).'
        );

        return (
          <section key={sec.id} className="pt-8 sm:pt-14 pb-6 px-4 sm:px-6 max-w-7xl mx-auto">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35 }}
                className="lg:col-span-7 flex flex-col justify-center space-y-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <BrandLogo size="lg" />
                    <div>
                      <p className="text-sm font-bold text-[#1769FF] dark:text-[#00A8FF]">
                        {siteSettings.site_name || 'EDU LEARN'}
                      </p>
                      <p className="text-sm text-slate-600 dark:text-slate-300">
                        {lang === 'ar' ? siteSettings.slogan_ar || t.slogan : siteSettings.slogan_en || t.slogan}
                      </p>
                    </div>
                  </div>
                  <SuperAdminEditShortcut tab="cms" labelAr="تعديل الهوية والقسم" labelEn="Edit Hero & Brand" />
                </div>

                <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#071A3D] dark:text-white leading-tight">
                  {heroTitle}
                </h1>

                <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                  {heroSubtitle}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    to={primaryHref}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#1769FF] text-white font-semibold hover:bg-[#1254D4] transition-colors whitespace-nowrap"
                  >
                    <span>{primaryCta}</span>
                    <ArrowIcon className="w-4 h-4" />
                  </Link>

                  <Link
                    to={dashboardPath}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#071A3D] dark:text-white font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <span>
                      {user
                        ? t.home.heroCtaDashboard
                        : getContent('home.hero.cta_register', t.home.heroCtaRegister, t.home.heroCtaRegister)}
                    </span>
                  </Link>
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {getContent('common.no_subscription_note', t.common.noSubscriptionNote, t.common.noSubscriptionNote)}
                </p>
              </motion.div>

              {/* Real live DB overview panel */}
              <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-6">
                {cmsSec?.image_url && (
                  <img
                    src={cmsSec.image_url}
                    alt={heroTitle}
                    className="w-full h-36 object-cover rounded-xl border border-slate-100 dark:border-slate-800"
                  />
                )}
                <div className="space-y-2">
                  <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">{registryTitle}</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">{registryDesc}</p>
                </div>

                <div className="grid grid-cols-3 gap-4 border-y border-slate-100 dark:border-slate-800 py-5">
                  <div>
                    <p className="text-2xl font-bold tabular-nums text-[#071A3D] dark:text-white">
                      {realPlatformCounts.approvedCoursesCount}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {lang === 'ar' ? 'دورات معتمدة' : 'Approved Courses'}
                    </p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold tabular-nums text-[#071A3D] dark:text-white">
                      {realPlatformCounts.approvedTeachersCount}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {lang === 'ar' ? 'معلمون معتمدون' : 'Approved Teachers'}
                    </p>
                  </div>
                  <div>
                    <p className="text-2xl font-bold tabular-nums text-[#071A3D] dark:text-white">
                      {realPlatformCounts.registeredUsersCount}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {lang === 'ar' ? 'حسابات مسجلة' : 'Registered Users'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-sm">
                  <Link
                    to="/whiteboard"
                    className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1769FF] transition-colors"
                  >
                    <PenTool className="w-4 h-4 text-[#1769FF] shrink-0" />
                    <span className="font-medium text-[#071A3D] dark:text-slate-100 truncate">
                      {t.sidebar.whiteboard}
                    </span>
                  </Link>
                  <Link
                    to="/roadmap"
                    className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1769FF] transition-colors"
                  >
                    <Compass className="w-4 h-4 text-[#7547E8] shrink-0" />
                    <span className="font-medium text-[#071A3D] dark:text-slate-100 truncate">
                      {t.sidebar.roadmap}
                    </span>
                  </Link>
                  <Link
                    to="/flashcards"
                    className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1769FF] transition-colors"
                  >
                    <Layers className="w-4 h-4 text-[#00A8FF] shrink-0" />
                    <span className="font-medium text-[#071A3D] dark:text-slate-100 truncate">
                      {t.sidebar.flashcards}
                    </span>
                  </Link>
                  <Link
                    to="/projects"
                    className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#1769FF] transition-colors"
                  >
                    <FolderKanban className="w-4 h-4 text-[#1769FF] shrink-0" />
                    <span className="font-medium text-[#071A3D] dark:text-slate-100 truncate">
                      {t.sidebar.projects}
                    </span>
                  </Link>
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'featured_courses': {
        const title =
          (lang === 'ar' ? cmsSec?.title_ar : cmsSec?.title_en) || t.home.featuredCoursesTitle;
        const subtitle =
          (lang === 'ar' ? cmsSec?.subtitle_ar : cmsSec?.subtitle_en) || t.home.featuredCoursesSubtitle;

        return (
          <section key={sec.id} className="px-4 sm:px-6 max-w-7xl mx-auto space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{title}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">{subtitle}</p>
              </div>
              <div className="flex items-center gap-3">
                <SuperAdminEditShortcut tab="education" labelAr="إدارة الدورات" labelEn="Manage Courses" />
                <Link to="/courses" className="text-sm font-semibold text-[#1769FF] hover:underline whitespace-nowrap">
                  {t.home.heroCtaCourses}
                </Link>
              </div>
            </div>

            {loading ? (
              <LoadingSkeleton rows={3} />
            ) : loadError ? (
              <ErrorBanner error={loadError} onRetry={loadHomeData} />
            ) : courses.length === 0 ? (
              <EmptyState
                title={t.common.empty}
                description={
                  lang === 'ar'
                    ? 'لم يتم نشر دورات معتمدة بعد. يمكن للمدير العام أو المعلم إنشاء دورة جديدة ونشرها فوراً.'
                    : 'No published courses yet. Super Admin or approved teachers can publish new courses directly.'
                }
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {courses.map((course) => (
                  <Link
                    key={course.id}
                    to={`/courses/${course.id}`}
                    className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between hover:border-[#1769FF] transition-colors"
                  >
                    {course.thumbnail_url && (
                      <img
                        src={course.thumbnail_url}
                        alt={lang === 'ar' ? course.title_ar : course.title_en}
                        className="w-full h-40 object-cover border-b border-slate-100 dark:border-slate-800"
                      />
                    )}
                    <div className="p-6 flex-1 flex flex-col justify-between space-y-4">
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{lang === 'ar' ? course.category_name_ar : course.category_name_en}</span>
                          <span aria-hidden="true">·</span>
                          <span>{t.difficulties[course.difficulty]}</span>
                          {course.avg_rating ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold">
                                <Star className="w-3 h-3 fill-current" />
                                {course.avg_rating}
                              </span>
                            </>
                          ) : null}
                        </div>

                        <h3 className="text-lg font-bold text-[#071A3D] dark:text-white group-hover:text-[#1769FF] transition-colors">
                          {lang === 'ar' ? course.title_ar : course.title_en}
                        </h3>

                        <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2">
                          {lang === 'ar' ? course.description_ar : course.description_en}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span className="truncate max-w-[60%]">{course.teacher_name}</span>
                        <span className="font-semibold text-[#071A3D] dark:text-white tabular-nums">
                          {course.price_egp === 0 ? t.common.free : `${course.price_egp} ${t.common.egp}`}
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        );
      }

      case 'teachers': {
        const title =
          (lang === 'ar' ? cmsSec?.title_ar : cmsSec?.title_en) || t.home.popularTeachersTitle;
        const subtitle =
          (lang === 'ar' ? cmsSec?.subtitle_ar : cmsSec?.subtitle_en) || t.home.popularTeachersSubtitle;

        return (
          <section key={sec.id} className="px-4 sm:px-6 max-w-7xl mx-auto space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{title}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">{subtitle}</p>
              </div>
              <div className="flex items-center gap-3">
                <SuperAdminEditShortcut tab="users" labelAr="إدارة المعلمين" labelEn="Manage Teachers" />
                <Link to="/teachers" className="text-sm font-semibold text-[#1769FF] hover:underline whitespace-nowrap">
                  {t.nav.teachers}
                </Link>
              </div>
            </div>

            {loading ? (
              <LoadingSkeleton rows={2} />
            ) : loadError ? (
              <ErrorBanner error={loadError} onRetry={loadHomeData} />
            ) : teachers.length === 0 ? (
              <EmptyState
                title={t.common.empty}
                description={
                  lang === 'ar'
                    ? 'سيظهر هنا المعلمون المعتمدون بمجرد تسجيلهم واعتماد حساباتهم.'
                    : 'Approved instructors will appear here once registered and approved.'
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {teachers.map((teacher) => (
                  <div
                    key={teacher.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2"
                  >
                    <p className="text-base font-bold text-[#071A3D] dark:text-white">{teacher.full_name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {teacher.approved_courses_count} {lang === 'ar' ? 'دورات معتمدة' : 'approved courses'}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2">{teacher.bio}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      }

      case 'ai_coming_soon': {
        const title = (lang === 'ar' ? cmsSec?.title_ar : cmsSec?.title_en) || t.home.aiShowcaseTitle;
        const subtitle = (lang === 'ar' ? cmsSec?.subtitle_ar : cmsSec?.subtitle_en) || t.home.aiShowcaseDesc;

        return (
          <section key={sec.id} className="px-4 sm:px-6 max-w-7xl mx-auto">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-10 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2 max-w-2xl">
                  <p className="text-xs font-semibold text-[#7547E8]">{t.common.comingSoon}</p>
                  <h2 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{title}</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{subtitle}</p>
                </div>
                <SuperAdminEditShortcut tab="cms" labelAr="تعديل القسم" labelEn="Edit Section" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <h3 className="text-base font-bold text-[#071A3D] dark:text-white">
                    {lang === 'ar' ? 'للطلاب (قريباً)' : 'For Students (Coming Soon)'}
                  </h3>
                  <div className="space-y-2">
                    {t.ai.studentFeatures.map((feat) => (
                      <button
                        key={feat}
                        type="button"
                        onClick={() => openAiComingSoon(feat)}
                        className="w-full text-start px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#7547E8] flex items-center justify-between gap-3 transition-colors"
                      >
                        <span className="text-sm font-medium text-[#071A3D] dark:text-slate-100">{feat}</span>
                        <span className="text-xs font-semibold text-[#7547E8] shrink-0">{t.common.comingSoon}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-base font-bold text-[#071A3D] dark:text-white">
                    {lang === 'ar' ? 'للمعلمين (قريباً)' : 'For Teachers (Coming Soon)'}
                  </h3>
                  <div className="space-y-2">
                    {t.ai.teacherFeatures.map((feat) => (
                      <button
                        key={feat}
                        type="button"
                        onClick={() => openAiComingSoon(feat)}
                        className="w-full text-start px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#7547E8] flex items-center justify-between gap-3 transition-colors"
                      >
                        <span className="text-sm font-medium text-[#071A3D] dark:text-slate-100">{feat}</span>
                        <span className="text-xs font-semibold text-[#7547E8] shrink-0">{t.common.comingSoon}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'ecosystem':
        return (
          <section key={sec.id} className="px-4 sm:px-6 max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <Video className="w-6 h-6 text-[#1769FF]" />
              <h3 className="text-xl font-bold text-[#071A3D] dark:text-white">{t.home.liveIntroTitle}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.home.liveIntroDesc}</p>
              <div className="pt-2 flex gap-4 text-sm font-semibold">
                <Link to="/live" className="text-[#1769FF] hover:underline">{t.sidebar.live}</Link>
                <Link to="/whiteboard" className="text-[#1769FF] hover:underline">{t.sidebar.whiteboard}</Link>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <FolderKanban className="w-6 h-6 text-[#00A8FF]" />
              <h3 className="text-xl font-bold text-[#071A3D] dark:text-white">{t.home.projectsIntroTitle}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.home.projectsIntroDesc}</p>
              <div className="pt-2 text-sm font-semibold">
                <Link to="/projects" className="text-[#1769FF] hover:underline">{t.sidebar.projects}</Link>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <TrendingUp className="w-6 h-6 text-[#1769FF]" />
              <h3 className="text-xl font-bold text-[#071A3D] dark:text-white">{t.home.progressIntroTitle}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.home.progressIntroDesc}</p>
              <div className="pt-2 text-sm font-semibold">
                <Link to="/progress" className="text-[#1769FF] hover:underline">{t.sidebar.progress}</Link>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <BookOpen className="w-6 h-6 text-[#7547E8]" />
              <h3 className="text-xl font-bold text-[#071A3D] dark:text-white">{t.home.roadmapIntroTitle}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.home.roadmapIntroDesc}</p>
              <div className="pt-2 text-sm font-semibold">
                <Link to="/roadmap" className="text-[#1769FF] hover:underline">{t.sidebar.roadmap}</Link>
              </div>
            </div>
          </section>
        );

      case 'how_it_works': {
        const title = (lang === 'ar' ? cmsSec?.title_ar : cmsSec?.title_en) || t.home.howItWorksTitle;
        return (
          <section key={sec.id} className="px-4 sm:px-6 max-w-7xl mx-auto space-y-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{title}</h2>
              <SuperAdminEditShortcut tab="cms" labelAr="تعديل" labelEn="Edit" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {t.home.steps.map((step) => (
                <div
                  key={step.title}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-2"
                >
                  <h3 className="text-lg font-bold text-[#071A3D] dark:text-white">{step.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{step.desc}</p>
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'faq': {
        const title = (lang === 'ar' ? cmsSec?.title_ar : cmsSec?.title_en) || t.home.faqTitle;
        return (
          <section key={sec.id} className="px-4 sm:px-6 max-w-4xl mx-auto space-y-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-2xl sm:text-3xl font-bold text-[#071A3D] dark:text-white">{title}</h2>
              <SuperAdminEditShortcut tab="cms" labelAr="تحرير الأسئلة" labelEn="Edit FAQ" />
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              {faqItems.map((item) => {
                const isOpen = openFaqId === item.id;
                return (
                  <div key={item.id} className="p-5">
                    <button
                      type="button"
                      onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                      aria-expanded={isOpen}
                      className="w-full flex items-center justify-between gap-4 text-start font-semibold text-[#071A3D] dark:text-white"
                    >
                      <span>{lang === 'ar' ? item.qAr : item.qEn}</span>
                      <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isOpen && (
                      <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {lang === 'ar' ? item.aAr : item.aEn}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      }

      default: {
        if (!cmsSec) return null;
        const bgClass =
          cmsSec.background_style === 'navy'
            ? 'bg-[#071A3D] text-white border-[#071A3D]'
            : cmsSec.background_style === 'tinted'
            ? 'bg-[#1769FF]/5 dark:bg-[#1769FF]/10 border-[#1769FF]/20'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800';
        const title = lang === 'ar' ? cmsSec.title_ar : cmsSec.title_en;
        const subtitle = lang === 'ar' ? cmsSec.subtitle_ar : cmsSec.subtitle_en;
        const body = lang === 'ar' ? cmsSec.body_ar : cmsSec.body_en;
        const ctaLabel = lang === 'ar' ? cmsSec.cta_label_ar : cmsSec.cta_label_en;

        return (
          <section key={cmsSec.id} className="px-4 sm:px-6 max-w-7xl mx-auto">
            <div className={`rounded-2xl border p-6 sm:p-10 ${bgClass}`}>
              <div
                className={
                  cmsSec.image_url && cmsSec.layout_variant === 'split'
                    ? 'grid grid-cols-1 lg:grid-cols-12 gap-8 items-center'
                    : cmsSec.layout_variant === 'centered'
                    ? 'max-w-3xl mx-auto text-center space-y-4'
                    : 'space-y-4'
                }
              >
                <div className={cmsSec.image_url && cmsSec.layout_variant === 'split' ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
                  <div className="flex items-center justify-between gap-2">
                    {title && <h2 className="text-2xl sm:text-3xl font-bold">{title}</h2>}
                    <SuperAdminEditShortcut tab="cms" labelAr="تعديل" labelEn="Edit" />
                  </div>
                  {subtitle && <p className="text-base opacity-90">{subtitle}</p>}
                  {body && <p className="text-sm opacity-80 leading-relaxed whitespace-pre-line">{body}</p>}
                  {ctaLabel && cmsSec.cta_href && (
                    <div className="pt-2">
                      <Link
                        to={cmsSec.cta_href}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4]"
                      >
                        <span>{ctaLabel}</span>
                        <ArrowIcon className="w-4 h-4" />
                      </Link>
                    </div>
                  )}
                </div>
                {cmsSec.image_url && (
                  <div className={cmsSec.layout_variant === 'split' ? 'lg:col-span-5' : ''}>
                    <img
                      src={cmsSec.image_url}
                      alt={title || cmsSec.section_key}
                      className="w-full rounded-xl object-cover max-h-72"
                    />
                  </div>
                )}
              </div>
            </div>
          </section>
        );
      }
    }
  };

  return (
    <div className="space-y-14 pb-16">
      {/* Live CMS Announcement Banners */}
      {activeAnnouncements.length > 0 && (
        <div className="space-y-1">
          {activeAnnouncements.map((ann) => {
            const bg =
              ann.variant === 'warning'
                ? 'bg-amber-600 text-white'
                : ann.variant === 'info'
                ? 'bg-[#1769FF] text-white'
                : 'bg-[#071A3D] text-white';
            const title = lang === 'ar' ? ann.title_ar : ann.title_en;
            const body = lang === 'ar' ? ann.body_ar : ann.body_en;
            const linkLabel = lang === 'ar' ? ann.link_label_ar : ann.link_label_en;
            return (
              <div key={ann.id} className={`${bg} text-sm py-2.5 px-4`}>
                <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-2.5 text-center">
                  <Megaphone className="w-4 h-4 shrink-0 opacity-90" />
                  <span className="font-semibold">{title}</span>
                  {body && <span className="opacity-90">— {body}</span>}
                  {ann.link_url && (
                    <Link to={ann.link_url} className="underline font-bold ms-1">
                      {linkLabel || (lang === 'ar' ? 'التفاصيل' : 'Learn more')}
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {orderedSections.map(renderSection)}
    </div>
  );
}
