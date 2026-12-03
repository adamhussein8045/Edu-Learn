import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  FileText,
  FolderOpen,
  Pencil,
  Plus,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { apiFetch, validateUploadFile } from '../../../lib/api';
import { UPLOAD_POLICIES } from '../../../shared/errorCatalog';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog';
import { ErrorBanner, FieldError, LoadingSkeleton } from '../../../components/common/States';
import type { MediaAsset } from '../../../shared/types';

// ==========================================
// MEDIA LIBRARY TAB (Supabase Storage + Local Fallback)
// ==========================================
export function SuperAdminMediaTab() {
  const { lang, t, notify } = useApp();
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [folder, setFolder] = useState('all');
  const [uploadFolder, setUploadFolder] = useState('general');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [uploadError, setUploadError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<MediaAsset | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = folder !== 'all' ? `?folder=${encodeURIComponent(folder)}` : '';
      const res = await apiFetch<{ assets: MediaAsset[] }>(`/api/super-admin/media${qs}`);
      setAssets(res.assets || []);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [folder]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets]);

  const handleUpload = async (file: File) => {
    setUploadError('');
    const check = validateUploadFile(file, UPLOAD_POLICIES.ADMIN_MEDIA, lang);
    if (!check.valid) {
      const msg = check.hint ? `${check.error} ${check.hint}` : check.error || '';
      setUploadError(msg);
      notify(check.error || msg, 'error', check.hint);
      return;
    }

    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('folder', uploadFolder);
    try {
      await apiFetch('/api/super-admin/media/upload', { method: 'POST', body: fd });
      notify(lang === 'ar' ? 'تم رفع الملف وحفظه بنجاح' : 'File uploaded successfully', 'success');
      await loadAssets();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/media/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      notify(lang === 'ar' ? 'تم حذف الملف' : 'Media asset deleted', 'success');
      await loadAssets();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyUrl = (url: string) => {
    void navigator.clipboard?.writeText(url);
    notify(lang === 'ar' ? 'تم نسخ الرابط' : 'URL copied to clipboard', 'info');
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <FolderOpen className="w-5 h-5 text-[#1769FF]" />
          <select
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 font-semibold"
          >
            <option value="all">{lang === 'ar' ? 'كل المجلدات' : 'All Folders'}</option>
            <option value="branding">branding</option>
            <option value="courses">courses</option>
            <option value="banners">banners</option>
            <option value="resources">resources</option>
            <option value="general">general</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={uploadFolder}
            onChange={(e) => setUploadFolder(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
          >
            <option value="general">general</option>
            <option value="branding">branding</option>
            <option value="courses">courses</option>
            <option value="banners">banners</option>
            <option value="resources">resources</option>
          </select>
          <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold cursor-pointer hover:bg-[#1254D4]">
            <Upload className="w-4 h-4" />
            <span>{busy ? t.common.loading : lang === 'ar' ? 'رفع صورة / ملف' : 'Upload Media'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleUpload(f);
              }}
            />
          </label>
        </div>
      </div>

      <FieldError message={uploadError} />

      {loading ? (
        <LoadingSkeleton rows={3} />
      ) : loadError ? (
        <ErrorBanner error={loadError} onRetry={loadAssets} />
      ) : assets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500">
          {lang === 'ar' ? 'مكتبة الوسائط فارغة حالياً.' : 'No uploaded media files yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {assets.map((asset) => (
            <div key={asset.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between">
              {asset.mime_type.startsWith('image/') ? (
                <img src={asset.file_url} alt={asset.file_name} className="w-full h-36 object-cover bg-slate-100 dark:bg-slate-800" />
              ) : (
                <div className="w-full h-36 flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-500">
                  <FileText className="w-8 h-8" />
                </div>
              )}
              <div className="p-3 space-y-2 text-xs">
                <p className="font-bold truncate text-[#071A3D] dark:text-white">{asset.file_name}</p>
                <p className="text-[11px] text-slate-400">
                  {asset.folder} · {Math.round(asset.size_bytes / 1024)} KB
                </p>
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => copyUrl(asset.file_url)}
                    className="inline-flex items-center gap-1 text-[#1769FF] font-semibold hover:underline"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'نسخ الرابط' : 'Copy URL'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(asset)}
                    aria-label={`Delete ${asset.file_name}`}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        loading={busy}
        title={lang === 'ar' ? 'حذف الملف' : 'Delete Media Asset'}
        description={deleteTarget?.file_name || ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}

// ==========================================
// EDUCATION MANAGEMENT TAB (Categories, Courses, Lessons, Resources, Paths, Reviews)
// ==========================================
export function SuperAdminEducationTab({ onMutated }: { onMutated?: () => void }) {
  const { lang, t, notify, refreshCms } = useApp();
  const [subTab, setSubTab] = useState<'courses' | 'categories' | 'paths' | 'reviews'>('courses');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [thumbUploadError, setThumbUploadError] = useState('');
  const [busy, setBusy] = useState(false);

  const [categories, setCategories] = useState<Array<{ id: string; slug: string; name_ar: string; name_en: string; icon_name: string; sort_order: number; is_active: number | boolean; deleted_at?: string | null }>>([]);
  const [courses, setCourses] = useState<Array<{ id: string; category_id: string; title_ar: string; title_en: string; description_ar: string; description_en: string; thumbnail_url?: string | null; teacher_name: string; category_name_ar: string; category_name_en: string; difficulty: 'beginner' | 'intermediate' | 'advanced'; language: 'ar' | 'en' | 'bilingual'; price_egp: number; status: 'draft' | 'pending_review' | 'approved' | 'rejected'; lessons_count?: number; deleted_at?: string | null }>>([]);
  const [paths, setPaths] = useState<Array<{ id: string; slug: string; title_ar: string; title_en: string; description_ar: string; description_en: string; is_published: number | boolean; deleted_at?: string | null }>>([]);
  const [reviews, setReviews] = useState<Array<{ id: string; student_name: string; course_title_ar: string; course_title_en: string; rating: number; review_text: string; is_approved: number | boolean }>>([]);

  // Category Form
  const [catForm, setCatForm] = useState({ id: '', slug: '', nameAr: '', nameEn: '', sortOrder: 1 });
  // Course Form
  const [courseForm, setCourseForm] = useState({
    id: '',
    categoryId: '',
    titleAr: '',
    titleEn: '',
    descriptionAr: '',
    descriptionEn: '',
    thumbnailUrl: '',
    difficulty: 'beginner' as 'beginner' | 'intermediate' | 'advanced',
    language: 'bilingual' as 'ar' | 'en' | 'bilingual',
    priceEgp: 0,
    status: 'approved' as 'draft' | 'pending_review' | 'approved' | 'rejected',
  });

  // Curriculum Drawer
  const [curriculumCourse, setCurriculumCourse] = useState<{ id: string; title: string } | null>(null);
  const [curriculum, setCurriculum] = useState<{
    sections: Array<{ id: string; title_ar: string; title_en: string; sort_order: number }>;
    lessons: Array<{ id: string; section_id: string; title_ar: string; title_en: string; content_ar: string; content_en: string; video_url?: string; resource_url?: string; video_duration_minutes: number; is_free_preview: number | boolean; sort_order: number; deleted_at?: string | null }>;
    resources: Array<{ id: string; title_ar: string; title_en: string; file_url: string; resource_type: string }>;
  }>({ sections: [], lessons: [], resources: [] });
  const [newLesson, setNewLesson] = useState({
    sectionId: '',
    titleAr: '',
    titleEn: '',
    contentAr: '',
    contentEn: '',
    videoUrl: '',
    resourceUrl: '',
    durationMinutes: 10,
    isFreePreview: true,
    sortOrder: 1,
  });
  const [newResource, setNewResource] = useState({ titleAr: '', titleEn: '', fileUrl: '', resourceType: 'document' });

  // Learning Path Form
  const [pathForm, setPathForm] = useState({ slug: '', titleAr: '', titleEn: '', descriptionAr: '', descriptionEn: '', interestTagsText: 'coding, web' });

  const [confirmState, setConfirmState] = useState<{ title: string; description: string; action: () => Promise<void> } | null>(null);

  const loadEdu = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<{
        categories: typeof categories;
        courses: typeof courses;
        learningPaths: typeof paths;
        reviews: typeof reviews;
      }>('/api/super-admin/education/overview');
      setCategories(res.categories || []);
      setCourses(res.courses || []);
      setPaths(res.learningPaths || []);
      setReviews(res.reviews || []);
      setCourseForm((prev) =>
        !prev.categoryId && res.categories?.[0]
          ? { ...prev, categoryId: res.categories[0].id }
          : prev
      );
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEdu();
  }, [loadEdu]);

  const loadCurriculum = async (courseId: string, title: string) => {
    try {
      const res = await apiFetch<typeof curriculum>(`/api/super-admin/courses/${courseId}/curriculum`);
      setCurriculumCourse({ id: courseId, title });
      setCurriculum(res);
      setNewLesson((prev) => ({ ...prev, sectionId: res.sections[0]?.id || '', sortOrder: (res.lessons?.length || 0) + 1 }));
    } catch (err) {
      notify(err, 'error');
    }
  };

  const runEduAction = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (catForm.id) {
        await apiFetch(`/api/super-admin/categories/${catForm.id}`, {
          method: 'PUT',
          body: JSON.stringify({ nameAr: catForm.nameAr, nameEn: catForm.nameEn, sortOrder: catForm.sortOrder, isActive: true }),
        });
      } else {
        await apiFetch('/api/super-admin/categories', {
          method: 'POST',
          body: JSON.stringify({ slug: catForm.slug, nameAr: catForm.nameAr, nameEn: catForm.nameEn, sortOrder: catForm.sortOrder }),
        });
      }
      setCatForm({ id: '', slug: '', nameAr: '', nameEn: '', sortOrder: 1 });
      notify(lang === 'ar' ? 'تم حفظ التخصص' : 'Category saved', 'success');
      await loadEdu();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        categoryId: courseForm.categoryId || categories[0]?.id || 'cat-prog',
        titleAr: courseForm.titleAr,
        titleEn: courseForm.titleEn,
        descriptionAr: courseForm.descriptionAr,
        descriptionEn: courseForm.descriptionEn,
        thumbnailUrl: courseForm.thumbnailUrl || null,
        difficulty: courseForm.difficulty,
        language: courseForm.language,
        priceEgp: Number(courseForm.priceEgp) || 0,
        status: courseForm.status,
      };
      if (courseForm.id) {
        await apiFetch(`/api/super-admin/courses/${courseForm.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiFetch('/api/super-admin/courses', { method: 'POST', body: JSON.stringify(payload) });
      }
      setCourseForm({
        id: '',
        categoryId: categories[0]?.id || '',
        titleAr: '',
        titleEn: '',
        descriptionAr: '',
        descriptionEn: '',
        thumbnailUrl: '',
        difficulty: 'beginner',
        language: 'bilingual',
        priceEgp: 0,
        status: 'approved',
      });
      await refreshCms();
      onMutated?.();
      notify(lang === 'ar' ? 'تم حفظ الدورة التعليمية' : 'Course saved successfully', 'success');
      await loadEdu();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadCourseThumb = async (file: File) => {
    setThumbUploadError('');
    const check = validateUploadFile(file, UPLOAD_POLICIES.ADMIN_THUMBNAIL, lang);
    if (!check.valid) {
      const msg = check.hint ? `${check.error} ${check.hint}` : check.error || '';
      setThumbUploadError(msg);
      notify(check.error || msg, 'error', check.hint);
      return;
    }

    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('folder', 'courses');
    try {
      const res = await apiFetch<{ asset: { file_url: string } }>('/api/super-admin/media/upload', { method: 'POST', body: fd });
      setCourseForm((prev) => ({ ...prev, thumbnailUrl: res.asset.file_url }));
      notify(lang === 'ar' ? 'تم رفع صورة الدورة' : 'Course thumbnail uploaded', 'success');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!curriculumCourse) return;
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/courses/${curriculumCourse.id}/lessons`, {
        method: 'POST',
        body: JSON.stringify(newLesson),
      });
      setNewLesson({
        sectionId: curriculum.sections[0]?.id || '',
        titleAr: '',
        titleEn: '',
        contentAr: '',
        contentEn: '',
        videoUrl: '',
        resourceUrl: '',
        durationMinutes: 10,
        isFreePreview: true,
        sortOrder: curriculum.lessons.length + 2,
      });
      notify(lang === 'ar' ? 'تم إضافة الدرس بنجاح' : 'Lesson added', 'success');
      await loadCurriculum(curriculumCourse.id, curriculumCourse.title);
      await loadEdu();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!curriculumCourse) return;
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/courses/${curriculumCourse.id}/resources`, {
        method: 'POST',
        body: JSON.stringify(newResource),
      });
      setNewResource({ titleAr: '', titleEn: '', fileUrl: '', resourceType: 'document' });
      notify(lang === 'ar' ? 'تمت إضافة المورد التعليمي' : 'Resource added', 'success');
      await loadCurriculum(curriculumCourse.id, curriculumCourse.title);
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePath = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/super-admin/learning-paths', {
        method: 'POST',
        body: JSON.stringify({
          slug: pathForm.slug,
          titleAr: pathForm.titleAr,
          titleEn: pathForm.titleEn,
          descriptionAr: pathForm.descriptionAr,
          descriptionEn: pathForm.descriptionEn,
          interestTags: pathForm.interestTagsText.split(',').map((s) => s.trim()).filter(Boolean),
          milestones: [
            { id: 'm1', titleAr: 'المرحلة التأسيسية', titleEn: 'Foundation Milestone' },
            { id: 'm2', titleAr: 'المشروع التطبيقي', titleEn: 'Capstone Milestone' },
          ],
          isPublished: true,
        }),
      });
      setPathForm({ slug: '', titleAr: '', titleEn: '', descriptionAr: '', descriptionEn: '', interestTagsText: 'coding, web' });
      notify(lang === 'ar' ? 'تم إضافة المسار التعليمي' : 'Learning path created', 'success');
      await loadEdu();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;
  if (loadError) return <ErrorBanner error={loadError} onRetry={loadEdu} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-fit">
        {(
          [
            { id: 'courses', label: lang === 'ar' ? 'الدورات والدروس' : 'Courses & Lessons' },
            { id: 'categories', label: lang === 'ar' ? 'التخصصات' : 'Categories' },
            { id: 'paths', label: lang === 'ar' ? 'المسارات التعليمية' : 'Learning Paths' },
            { id: 'reviews', label: lang === 'ar' ? 'التقييمات والمراجعات' : 'Course Reviews' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold ${
              subTab === item.id ? 'bg-[#1769FF] text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* COURSES + CURRICULUM */}
      {subTab === 'courses' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveCourse} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
            <h3 className="font-bold text-sm">
              {courseForm.id ? (lang === 'ar' ? 'تعديل الدورة' : 'Edit Course') : (lang === 'ar' ? 'إنشاء ونشر دورة تعليمية جديدة' : 'Create & Publish New Course')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required minLength={3} placeholder="عنوان الدورة (AR)" value={courseForm.titleAr} onChange={(e) => setCourseForm({ ...courseForm, titleAr: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input required minLength={3} placeholder="Course Title (EN)" value={courseForm.titleEn} onChange={(e) => setCourseForm({ ...courseForm, titleEn: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <select value={courseForm.categoryId} onChange={(e) => setCourseForm({ ...courseForm, categoryId: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800">
                {categories.filter((c) => !c.deleted_at).map((c) => (
                  <option key={c.id} value={c.id}>{lang === 'ar' ? c.name_ar : c.name_en}</option>
                ))}
              </select>
              <select value={courseForm.difficulty} onChange={(e) => setCourseForm({ ...courseForm, difficulty: e.target.value as typeof courseForm.difficulty })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800">
                <option value="beginner">{t.difficulties.beginner}</option>
                <option value="intermediate">{t.difficulties.intermediate}</option>
                <option value="advanced">{t.difficulties.advanced}</option>
              </select>
              <input type="number" min={0} placeholder="Price (EGP)" value={courseForm.priceEgp} onChange={(e) => setCourseForm({ ...courseForm, priceEgp: Number(e.target.value) })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <select value={courseForm.status} onChange={(e) => setCourseForm({ ...courseForm, status: e.target.value as typeof courseForm.status })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800">
                <option value="approved">Published (approved)</option>
                <option value="draft">Draft</option>
                <option value="pending_review">Pending Review</option>
                <option value="rejected">Unpublished (rejected)</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <textarea required minLength={5} rows={2} placeholder="وصف الدورة (AR)" value={courseForm.descriptionAr} onChange={(e) => setCourseForm({ ...courseForm, descriptionAr: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <textarea required minLength={5} rows={2} placeholder="Course Description (EN)" value={courseForm.descriptionEn} onChange={(e) => setCourseForm({ ...courseForm, descriptionEn: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input placeholder="Thumbnail URL (optional)" value={courseForm.thumbnailUrl} onChange={(e) => setCourseForm({ ...courseForm, thumbnailUrl: e.target.value })} className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <label className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border font-semibold ${busy ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}>
                <Upload className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'رفع صورة غلاف' : 'Upload Thumbnail'}</span>
                <input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void handleUploadCourseThumb(f);
                }} />
              </label>
              <button type="submit" disabled={busy} className="px-5 py-2 rounded-xl bg-[#1769FF] text-white font-semibold disabled:opacity-60">
                {courseForm.id ? t.common.save : t.common.create}
              </button>
              {courseForm.id && (
                <button
                  type="button"
                  onClick={() => setCourseForm({ id: '', categoryId: categories[0]?.id || '', titleAr: '', titleEn: '', descriptionAr: '', descriptionEn: '', thumbnailUrl: '', difficulty: 'beginner', language: 'bilingual', priceEgp: 0, status: 'approved' })}
                  className="px-4 py-2 rounded-xl border font-semibold"
                >
                  {t.common.cancel}
                </button>
              )}
            </div>
            <FieldError message={thumbUploadError} />
          </form>

          {/* Courses Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">{lang === 'ar' ? 'جميع الدورات في قاعدة البيانات' : 'All Courses'}</h3>
            {courses.length === 0 ? (
              <p className="text-slate-500">{t.common.empty}</p>
            ) : (
              courses.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <div>
                    <p className="font-bold text-[#071A3D] dark:text-white">
                      {lang === 'ar' ? c.title_ar : c.title_en}{' '}
                      {c.deleted_at && <span className="text-red-500">[Deleted]</span>}
                    </p>
                    <p className="text-slate-500">
                      {c.teacher_name} · {c.status} · {c.price_egp === 0 ? t.common.free : `${c.price_egp} EGP`} · {c.lessons_count ?? 0} lessons
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!c.deleted_at ? (
                      <>
                        <button
                          type="button"
                          onClick={() => loadCurriculum(c.id, lang === 'ar' ? c.title_ar : c.title_en)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#1769FF]/30 text-[#1769FF] font-semibold"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'الدروس والمرفقات' : 'Lessons & Files'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCourseForm({
                              id: c.id,
                              categoryId: c.category_id,
                              titleAr: c.title_ar,
                              titleEn: c.title_en,
                              descriptionAr: c.description_ar,
                              descriptionEn: c.description_en,
                              thumbnailUrl: c.thumbnail_url || '',
                              difficulty: c.difficulty,
                              language: c.language,
                              priceEgp: c.price_egp,
                              status: c.status,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border font-semibold"
                        >
                          {t.common.edit}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: lang === 'ar' ? 'حذف الدورة' : 'Delete Course',
                              description: lang === 'ar' ? c.title_ar : c.title_en,
                              action: async () => {
                                await apiFetch(`/api/super-admin/courses/${c.id}`, { method: 'DELETE' });
                                await refreshCms();
                                await loadEdu();
                                onMutated?.();
                              },
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 font-semibold"
                        >
                          {t.common.delete}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void runEduAction(async () => {
                            await apiFetch(`/api/super-admin/courses/${c.id}/restore`, { method: 'POST' });
                            await refreshCms();
                            await loadEdu();
                            onMutated?.();
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                      >
                        {lang === 'ar' ? 'استعادة' : 'Restore'}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Inline Curriculum Manager Modal/Panel */}
          {curriculumCourse && (
            <div className="rounded-2xl border-2 border-[#1769FF]/40 bg-white dark:bg-slate-900 p-6 space-y-5 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-[#071A3D] dark:text-white">
                  {lang === 'ar' ? `منهج الدورة: ${curriculumCourse.title}` : `Curriculum & Resources: ${curriculumCourse.title}`}
                </h3>
                <button type="button" onClick={() => setCurriculumCourse(null)} aria-label="Close curriculum manager">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleAddLesson} className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#F5F8FF] dark:bg-slate-800/50 p-4 rounded-xl">
                <input required placeholder="عنوان الدرس (AR)" value={newLesson.titleAr} onChange={(e) => setNewLesson({ ...newLesson, titleAr: e.target.value })} className="px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <input required placeholder="Lesson Title (EN)" value={newLesson.titleEn} onChange={(e) => setNewLesson({ ...newLesson, titleEn: e.target.value })} className="px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <input type="number" min={1} placeholder="Duration (min)" value={newLesson.durationMinutes} onChange={(e) => setNewLesson({ ...newLesson, durationMinutes: Number(e.target.value) })} className="px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <input placeholder="Video URL (optional)" value={newLesson.videoUrl} onChange={(e) => setNewLesson({ ...newLesson, videoUrl: e.target.value })} className="px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <input placeholder="Attachment URL (optional)" value={newLesson.resourceUrl} onChange={(e) => setNewLesson({ ...newLesson, resourceUrl: e.target.value })} className="px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <label className="flex items-center gap-2 px-2">
                  <input type="checkbox" checked={newLesson.isFreePreview} onChange={(e) => setNewLesson({ ...newLesson, isFreePreview: e.target.checked })} />
                  <span>{lang === 'ar' ? 'معاينة مجانية' : 'Free Preview'}</span>
                </label>
                <textarea rows={2} placeholder="محتوى الدرس (AR)" value={newLesson.contentAr} onChange={(e) => setNewLesson({ ...newLesson, contentAr: e.target.value })} className="sm:col-span-3 px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <textarea rows={2} placeholder="Lesson Content (EN)" value={newLesson.contentEn} onChange={(e) => setNewLesson({ ...newLesson, contentEn: e.target.value })} className="sm:col-span-3 px-3 py-2 rounded-lg border bg-white dark:bg-slate-900" />
                <button type="submit" disabled={busy} className="sm:col-span-3 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">
                  <Plus className="w-3.5 h-3.5 inline me-1" />
                  {lang === 'ar' ? 'إضافة الدرس' : 'Add Lesson'}
                </button>
              </form>

              <div className="space-y-2">
                <p className="font-bold">{lang === 'ar' ? 'الدروس الحالية' : 'Lessons List'}</p>
                {curriculum.lessons.map((les) => (
                  <div key={les.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <strong>{les.title_ar} / {les.title_en}</strong>
                      <span className="text-slate-400 ms-2">{les.video_duration_minutes}m</span>
                      {les.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                    </div>
                    {!les.deleted_at ? (
                      <button
                        type="button"
                        onClick={() =>
                          void runEduAction(async () => {
                            await apiFetch(`/api/super-admin/lessons/${les.id}`, { method: 'DELETE' });
                            await loadCurriculum(curriculumCourse.id, curriculumCourse.title);
                          })
                        }
                        className="text-red-600 font-semibold"
                      >
                        {t.common.delete}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void runEduAction(async () => {
                            await apiFetch(`/api/super-admin/lessons/${les.id}/restore`, { method: 'POST' });
                            await loadCurriculum(curriculumCourse.id, curriculumCourse.title);
                          })
                        }
                        className="text-emerald-600 font-semibold"
                      >
                        {lang === 'ar' ? 'استعادة' : 'Restore'}
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddResource} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <input required placeholder="اسم المرفق (AR)" value={newResource.titleAr} onChange={(e) => setNewResource({ ...newResource, titleAr: e.target.value })} className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                <input required placeholder="Resource Title (EN)" value={newResource.titleEn} onChange={(e) => setNewResource({ ...newResource, titleEn: e.target.value })} className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                <input required placeholder="File URL" value={newResource.fileUrl} onChange={(e) => setNewResource({ ...newResource, fileUrl: e.target.value })} className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg bg-[#071A3D] dark:bg-[#1769FF] text-white font-semibold disabled:opacity-60">
                  {lang === 'ar' ? 'إضافة مورد' : 'Add Resource'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* CATEGORIES */}
      {subTab === 'categories' && (
        <div className="space-y-6 text-xs">
          <form onSubmit={handleSaveCategory} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="font-bold text-sm">{catForm.id ? (lang === 'ar' ? 'تعديل التخصص' : 'Edit Category') : (lang === 'ar' ? 'إضافة تخصص جديد' : 'Add Category')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              {!catForm.id && (
                <input required placeholder="slug (e.g. robotics)" value={catForm.slug} onChange={(e) => setCatForm({ ...catForm, slug: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              )}
              <input required placeholder="الاسم (AR)" value={catForm.nameAr} onChange={(e) => setCatForm({ ...catForm, nameAr: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input required placeholder="Name (EN)" value={catForm.nameEn} onChange={(e) => setCatForm({ ...catForm, nameEn: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input type="number" min={1} value={catForm.sortOrder} onChange={(e) => setCatForm({ ...catForm, sortOrder: Number(e.target.value) })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">
                {catForm.id ? t.common.save : t.common.create}
              </button>
              {catForm.id && (
                <button type="button" onClick={() => setCatForm({ id: '', slug: '', nameAr: '', nameEn: '', sortOrder: 1 })} className="px-4 py-2 rounded-xl border font-semibold">
                  {t.common.cancel}
                </button>
              )}
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            {categories.map((cat) => (
              <div key={cat.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <strong>{cat.name_ar} / {cat.name_en}</strong>
                  <span className="text-slate-400 ms-2 font-mono-tabular">({cat.slug})</span>
                  {cat.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                </div>
                <div className="flex gap-2">
                  {!cat.deleted_at ? (
                    <>
                      <button type="button" onClick={() => setCatForm({ id: cat.id, slug: cat.slug, nameAr: cat.name_ar, nameEn: cat.name_en, sortOrder: cat.sort_order })} className="p-1.5 rounded-lg border"><Pencil className="w-3.5 h-3.5" /></button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: lang === 'ar' ? 'حذف التخصص' : 'Delete Category',
                            description: `${cat.name_en} (${cat.slug})`,
                            action: async () => {
                              await apiFetch(`/api/super-admin/categories/${cat.id}`, { method: 'DELETE' });
                              await loadEdu();
                            },
                          })
                        }
                        className="p-1.5 rounded-lg border border-red-200 text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        void runEduAction(async () => {
                          await apiFetch(`/api/super-admin/categories/${cat.id}/restore`, { method: 'POST' });
                          await loadEdu();
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      {lang === 'ar' ? 'استعادة' : 'Restore'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LEARNING PATHS */}
      {subTab === 'paths' && (
        <div className="space-y-6 text-xs">
          <form onSubmit={handleCreatePath} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h3 className="font-bold text-sm">{lang === 'ar' ? 'إضافة مسار تعليمي' : 'Add Learning Path'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required placeholder="slug (e.g. ai-foundations)" value={pathForm.slug} onChange={(e) => setPathForm({ ...pathForm, slug: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input required placeholder="العنوان (AR)" value={pathForm.titleAr} onChange={(e) => setPathForm({ ...pathForm, titleAr: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input required placeholder="Title (EN)" value={pathForm.titleEn} onChange={(e) => setPathForm({ ...pathForm, titleEn: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input placeholder="الوصف (AR)" value={pathForm.descriptionAr} onChange={(e) => setPathForm({ ...pathForm, descriptionAr: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input placeholder="Description (EN)" value={pathForm.descriptionEn} onChange={(e) => setPathForm({ ...pathForm, descriptionEn: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
              <input placeholder="Tags (comma-separated)" value={pathForm.interestTagsText} onChange={(e) => setPathForm({ ...pathForm, interestTagsText: e.target.value })} className="px-3 py-2 rounded-xl border bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">{t.common.create}</button>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            {paths.map((p) => (
              <div key={p.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <strong>{p.title_ar} / {p.title_en}</strong>
                  {p.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                </div>
                {!p.deleted_at && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmState({
                        title: lang === 'ar' ? 'حذف المسار' : 'Delete Learning Path',
                        description: p.title_en,
                        action: async () => {
                          await apiFetch(`/api/super-admin/learning-paths/${p.id}`, { method: 'DELETE' });
                          await loadEdu();
                        },
                      })
                    }
                    className="p-1.5 rounded-lg border border-red-200 text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* REVIEWS MODERATION */}
      {subTab === 'reviews' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
          <h3 className="font-bold text-sm">{lang === 'ar' ? 'إدارة تقييمات الطلاب' : 'Student Reviews Moderation'}</h3>
          {reviews.length === 0 ? (
            <p className="text-slate-500">{t.common.empty}</p>
          ) : (
            reviews.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <p className="font-bold">
                    {r.student_name} · <span className="text-amber-500 inline-flex items-center gap-0.5"><Star className="w-3 h-3 fill-current" /> {r.rating}/5</span>
                  </p>
                  <p className="text-slate-500">{lang === 'ar' ? r.course_title_ar : r.course_title_en}</p>
                  {r.review_text && <p className="mt-1">{r.review_text}</p>}
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runEduAction(async () => {
                        await apiFetch(`/api/super-admin/reviews/${r.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ isApproved: !r.is_approved }),
                        });
                        await loadEdu();
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border font-semibold disabled:opacity-60"
                  >
                    {r.is_approved ? (lang === 'ar' ? 'إخفاء' : 'Hide') : (lang === 'ar' ? 'إظهار' : 'Approve')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runEduAction(async () => {
                        await apiFetch(`/api/super-admin/reviews/${r.id}`, { method: 'DELETE' });
                        await loadEdu();
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 font-semibold disabled:opacity-60"
                  >
                    <Check className="w-3 h-3 inline me-1" />
                    {t.common.delete}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        loading={busy}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setBusy(true);
          try {
            await confirmState.action();
            setConfirmState(null);
          } catch (err) {
            notify(err, 'error');
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
