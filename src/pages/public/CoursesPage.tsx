import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Star } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/common/States';
import { SuperAdminEditShortcut } from '../../components/common/ConfirmDialog';

interface CategoryRow {
  id: string;
  slug: string;
  name_ar: string;
  name_en: string;
}

interface CourseRow {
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

export function CoursesPage() {
  const { lang, t } = useApp();
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  useEffect(() => {
    apiFetch<{ categories: CategoryRow[] }>('/api/categories')
      .then((res) => setCategories(res.categories))
      .catch(() => {});
  }, []);

  const loadCourses = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (category) params.set('category', category);
    if (difficulty) params.set('difficulty', difficulty);

    apiFetch<{ courses: CourseRow[] }>(`/api/courses?${params.toString()}`)
      .then((res) => setCourses(res.courses))
      .catch((err) => {
        setCourses([]);
        setLoadError(err);
      })
      .finally(() => setLoading(false));
  }, [q, category, difficulty]);

  useEffect(() => {
    loadCourses();
  }, [loadCourses]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">{t.nav.courses}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{t.home.featuredCoursesSubtitle}</p>
        </div>
        <SuperAdminEditShortcut tab="education" labelAr="إدارة الدورات" labelEn="Manage Courses" />
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
        <div className="md:col-span-5 relative">
          <label htmlFor="course-search" className="sr-only">{t.common.search}</label>
          <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
          <input
            id="course-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t.common.search}
            className="w-full ps-9 pe-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm text-[#071A3D] dark:text-white"
          />
        </div>

        <div className="md:col-span-4">
          <label htmlFor="category-filter" className="sr-only">Category</label>
          <select
            id="category-filter"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm text-[#071A3D] dark:text-white"
          >
            <option value="">{lang === 'ar' ? 'كل التخصصات' : 'All Categories'}</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.slug}>
                {lang === 'ar' ? cat.name_ar : cat.name_en}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label htmlFor="difficulty-filter" className="sr-only">Difficulty</label>
          <select
            id="difficulty-filter"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm text-[#071A3D] dark:text-white"
          >
            <option value="">{lang === 'ar' ? 'كل المستويات' : 'All Levels'}</option>
            <option value="beginner">{t.difficulties.beginner}</option>
            <option value="intermediate">{t.difficulties.intermediate}</option>
            <option value="advanced">{t.difficulties.advanced}</option>
          </select>
        </div>
      </div>

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : loadError ? (
        <ErrorBanner error={loadError} onRetry={loadCourses} />
      ) : courses.length === 0 ? (
        <EmptyState
          title={t.common.empty}
          description={lang === 'ar' ? 'لا توجد دورات مطابقة حالياً.' : 'No matching courses found.'}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((course) => (
            <Link
              key={course.id}
              to={`/courses/${course.id}`}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between hover:border-[#1769FF] transition-colors"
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
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{course.lessons_count} {lang === 'ar' ? 'دروس' : 'lessons'}</span>
                    {course.avg_rating ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold">
                          <Star className="w-3 h-3 fill-current" />
                          {course.avg_rating}
                        </span>
                      </>
                    ) : null}
                  </div>
                  <h2 className="text-lg font-bold text-[#071A3D] dark:text-white">
                    {lang === 'ar' ? course.title_ar : course.title_en}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-3">
                    {lang === 'ar' ? course.description_ar : course.description_en}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="truncate max-w-[60%]">{course.teacher_name}</span>
                  <span className="font-semibold text-[#1769FF] tabular-nums">
                    {course.price_egp === 0 ? t.common.free : `${course.price_egp} ${t.common.egp}`}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
