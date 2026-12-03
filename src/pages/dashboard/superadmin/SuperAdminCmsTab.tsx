import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  FilePlus2,
  Megaphone,
  Navigation,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp, type FaqItem } from '../../../context/AppContext';
import { apiFetch, validateUploadFile } from '../../../lib/api';
import { UPLOAD_POLICIES } from '../../../shared/errorCatalog';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog';
import { ErrorBanner, FieldError, LoadingSkeleton } from '../../../components/common/States';
import type {
  AnnouncementBanner,
  NavigationItem,
  SiteContentItem,
  SitePage,
  SiteSection,
  SiteSettings,
} from '../../../shared/types';

export function SuperAdminCmsTab() {
  const { lang, t, notify, refreshCms, faqItems: currentFaqItems } = useApp();
  const [subTab, setSubTab] = useState<'branding' | 'announcements' | 'navigation' | 'pages' | 'sections' | 'content' | 'revisions'>('branding');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [brandUploadError, setBrandUploadError] = useState('');

  // Branding state
  const [branding, setBranding] = useState({
    siteName: 'EDU LEARN',
    siteDescriptionAr: '',
    siteDescriptionEn: '',
    sloganAr: '',
    sloganEn: '',
    logoUrl: '/assets/edulearn-logo.webp',
    logoWidth: 40,
    logoHeight: 40,
    faviconUrl: '/assets/edulearn-logo.webp',
    primaryColor: '#1769FF',
    secondaryColor: '#00A8FF',
    accentColor: '#7547E8',
    navyColor: '#071A3D',
    defaultTheme: 'light' as 'light' | 'dark',
    fontAr: 'Cairo',
    fontEn: 'Plus Jakarta Sans',
    footerTextAr: '',
    footerTextEn: '',
    copyrightAr: '',
    copyrightEn: '',
    registrationEnabled: true,
    maintenanceMode: false,
  });

  // CMS Lists
  const [announcements, setAnnouncements] = useState<AnnouncementBanner[]>([]);
  const [navItems, setNavItems] = useState<NavigationItem[]>([]);
  const [pages, setPages] = useState<SitePage[]>([]);
  const [sections, setSections] = useState<SiteSection[]>([]);
  const [contentItems, setContentItems] = useState<SiteContentItem[]>([]);
  const [revisions, setRevisions] = useState<Array<{ id: string; entity_type: string; entity_id: string; editor_name: string | null; created_at: string }>>([]);
  const [faqDraft, setFaqDraft] = useState<FaqItem[]>([]);

  // Page/Section forms
  const [sectionPageFilter, setSectionPageFilter] = useState('home');
  const [newAnn, setNewAnn] = useState({ titleAr: '', titleEn: '', bodyAr: '', bodyEn: '', linkUrl: '', linkLabelAr: '', linkLabelEn: '', variant: 'brand' as 'brand' | 'info' | 'warning' });
  const [editingAnn, setEditingAnn] = useState<AnnouncementBanner | null>(null);

  const [newNav, setNewNav] = useState({ location: 'header' as 'header' | 'footer_platform' | 'footer_support', labelAr: '', labelEn: '', href: '/', sortOrder: 10, openInNewTab: false });
  const [editingNav, setEditingNav] = useState<NavigationItem | null>(null);

  const [newPage, setNewPage] = useState({ slug: '', titleAr: '', titleEn: '', descriptionAr: '', descriptionEn: '', sortOrder: 10, isVisible: true });
  const [editingPage, setEditingPage] = useState<SitePage | null>(null);

  const [newSec, setNewSec] = useState({
    pageSlug: 'home',
    sectionKey: '',
    titleAr: '',
    titleEn: '',
    subtitleAr: '',
    subtitleEn: '',
    bodyAr: '',
    bodyEn: '',
    ctaLabelAr: '',
    ctaLabelEn: '',
    ctaHref: '',
    backgroundStyle: 'default' as 'default' | 'tinted' | 'navy' | 'card',
    layoutVariant: 'split' as 'split' | 'centered' | 'grid' | 'banner',
    imageUrl: '',
    sortOrder: 10,
  });
  const [editingSec, setEditingSec] = useState<SiteSection | null>(null);

  const [newContent, setNewContent] = useState({ contentKey: '', groupName: 'general', elementType: 'label' as 'heading' | 'paragraph' | 'button' | 'label' | 'icon' | 'image', valueAr: '', valueEn: '' });

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    danger?: boolean;
    confirmLabel?: string;
    action: () => Promise<void>;
  } | null>(null);

  const loadAllCms = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [sRes, aRes, nRes, pRes, secRes, cRes, rRes] = await Promise.all([
        apiFetch<{ settings: SiteSettings | null }>('/api/super-admin/site-settings'),
        apiFetch<{ announcements: AnnouncementBanner[] }>('/api/super-admin/announcements'),
        apiFetch<{ items: NavigationItem[] }>('/api/super-admin/navigation'),
        apiFetch<{ pages: SitePage[] }>('/api/super-admin/pages'),
        apiFetch<{ sections: SiteSection[] }>('/api/super-admin/sections'),
        apiFetch<{ items: SiteContentItem[] }>('/api/super-admin/content'),
        apiFetch<{ revisions: typeof revisions }>('/api/super-admin/revisions'),
      ]);

      if (sRes.settings) {
        const s = sRes.settings;
        setBranding({
          siteName: s.site_name,
          siteDescriptionAr: s.site_description_ar,
          siteDescriptionEn: s.site_description_en,
          sloganAr: s.slogan_ar,
          sloganEn: s.slogan_en,
          logoUrl: s.logo_url,
          logoWidth: Number(s.logo_width) || 40,
          logoHeight: Number(s.logo_height) || 40,
          faviconUrl: s.favicon_url,
          primaryColor: s.primary_color,
          secondaryColor: s.secondary_color,
          accentColor: s.accent_color,
          navyColor: s.navy_color,
          defaultTheme: (s.default_theme === 'dark' ? 'dark' : 'light'),
          fontAr: s.font_ar,
          fontEn: s.font_en,
          footerTextAr: s.footer_text_ar,
          footerTextEn: s.footer_text_en,
          copyrightAr: s.copyright_ar,
          copyrightEn: s.copyright_en,
          registrationEnabled: Boolean(s.registration_enabled),
          maintenanceMode: Boolean(s.maintenance_mode),
        });
      }
      setAnnouncements(aRes.announcements || []);
      setNavItems(nRes.items || []);
      setPages(pRes.pages || []);
      setSections(secRes.sections || []);
      setContentItems((cRes.items || []).filter((i) => i.content_key !== 'faq.items_json'));
      setRevisions(rRes.revisions || []);
      setFaqDraft(currentFaqItems);
    } catch (err) {
      setLoadError(err);
    } finally {
      setLoading(false);
    }
  }, [currentFaqItems]);

  useEffect(() => {
    loadAllCms();
  }, [loadAllCms]);

  const handleUploadBrandAsset = async (file: File, target: 'logoUrl' | 'faviconUrl') => {
    setBrandUploadError('');
    const policy = target === 'logoUrl' ? UPLOAD_POLICIES.ADMIN_LOGO : UPLOAD_POLICIES.ADMIN_FAVICON;
    const check = validateUploadFile(file, policy, lang);
    if (!check.valid) {
      const msg = check.hint ? `${check.error} ${check.hint}` : check.error || '';
      setBrandUploadError(msg);
      notify(check.error || msg, 'error', check.hint);
      return;
    }

    const fd = new FormData();
    fd.append('file', file);
    fd.append('folder', 'branding');
    try {
      const res = await apiFetch<{ asset: { file_url: string } }>('/api/super-admin/media/upload', {
        method: 'POST',
        body: fd,
      });
      setBranding((prev) => ({ ...prev, [target]: res.asset.file_url }));
      notify(lang === 'ar' ? 'تم رفع الصورة وتحديث الرابط — احفظ الإعدادات لتطبيقها' : 'Uploaded! Click Save Branding to apply.', 'success');
    } catch (err) {
      notify(err, 'error');
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/super-admin/site-settings', {
        method: 'PUT',
        body: JSON.stringify(branding),
      });
      await refreshCms();
      notify(lang === 'ar' ? 'تم حفظ الهوية والإعدادات بنجاح' : 'Branding & appearance saved live', 'success');
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingAnn) {
        await apiFetch(`/api/super-admin/announcements/${editingAnn.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            titleAr: editingAnn.title_ar,
            titleEn: editingAnn.title_en,
            bodyAr: editingAnn.body_ar,
            bodyEn: editingAnn.body_en,
            linkUrl: editingAnn.link_url,
            linkLabelAr: editingAnn.link_label_ar,
            linkLabelEn: editingAnn.link_label_en,
            variant: editingAnn.variant,
            isActive: Boolean(editingAnn.is_active),
          }),
        });
        setEditingAnn(null);
      } else {
        await apiFetch('/api/super-admin/announcements', {
          method: 'POST',
          body: JSON.stringify({ ...newAnn, isActive: true }),
        });
        setNewAnn({ titleAr: '', titleEn: '', bodyAr: '', bodyEn: '', linkUrl: '', linkLabelAr: '', linkLabelEn: '', variant: 'brand' });
      }
      await refreshCms();
      notify(lang === 'ar' ? 'تم حفظ الإعلان' : 'Announcement saved', 'success');
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNav = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingNav) {
        await apiFetch(`/api/super-admin/navigation/${editingNav.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            location: editingNav.location,
            labelAr: editingNav.label_ar,
            labelEn: editingNav.label_en,
            href: editingNav.href,
            iconName: editingNav.icon_name || '',
            sortOrder: Number(editingNav.sort_order) || 1,
            isVisible: Boolean(editingNav.is_visible),
            openInNewTab: Boolean(editingNav.open_in_new_tab),
          }),
        });
        setEditingNav(null);
      } else {
        await apiFetch('/api/super-admin/navigation', {
          method: 'POST',
          body: JSON.stringify({ ...newNav, isVisible: true }),
        });
        setNewNav({ location: 'header', labelAr: '', labelEn: '', href: '/', sortOrder: 10, openInNewTab: false });
      }
      await refreshCms();
      notify(lang === 'ar' ? 'تم تحديث روابط التنقل' : 'Navigation updated', 'success');
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePage = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingPage) {
        await apiFetch(`/api/super-admin/pages/${editingPage.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            titleAr: editingPage.title_ar,
            titleEn: editingPage.title_en,
            descriptionAr: editingPage.description_ar,
            descriptionEn: editingPage.description_en,
            isVisible: Boolean(editingPage.is_visible),
            sortOrder: Number(editingPage.sort_order) || 1,
          }),
        });
        setEditingPage(null);
      } else {
        await apiFetch('/api/super-admin/pages', {
          method: 'POST',
          body: JSON.stringify(newPage),
        });
        setNewPage({ slug: '', titleAr: '', titleEn: '', descriptionAr: '', descriptionEn: '', sortOrder: 10, isVisible: true });
      }
      await refreshCms();
      notify(lang === 'ar' ? 'تم حفظ الصفحة' : 'Page saved', 'success');
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSection = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingSec) {
        await apiFetch(`/api/super-admin/sections/${editingSec.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            titleAr: editingSec.title_ar,
            titleEn: editingSec.title_en,
            subtitleAr: editingSec.subtitle_ar,
            subtitleEn: editingSec.subtitle_en,
            bodyAr: editingSec.body_ar,
            bodyEn: editingSec.body_en,
            ctaLabelAr: editingSec.cta_label_ar,
            ctaLabelEn: editingSec.cta_label_en,
            ctaHref: editingSec.cta_href,
            backgroundStyle: editingSec.background_style,
            layoutVariant: editingSec.layout_variant,
            imageUrl: editingSec.image_url || null,
            sortOrder: Number(editingSec.sort_order) || 1,
            isVisible: Boolean(editingSec.is_visible),
          }),
        });
        setEditingSec(null);
      } else {
        await apiFetch('/api/super-admin/sections', {
          method: 'POST',
          body: JSON.stringify({ ...newSec, pageSlug: sectionPageFilter, imageUrl: newSec.imageUrl || null }),
        });
        setNewSec({
          pageSlug: sectionPageFilter,
          sectionKey: '',
          titleAr: '',
          titleEn: '',
          subtitleAr: '',
          subtitleEn: '',
          bodyAr: '',
          bodyEn: '',
          ctaLabelAr: '',
          ctaLabelEn: '',
          ctaHref: '',
          backgroundStyle: 'default',
          layoutVariant: 'split',
          imageUrl: '',
          sortOrder: 10,
        });
      }
      await refreshCms();
      notify(lang === 'ar' ? 'تم حفظ القسم' : 'Section saved', 'success');
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveSection = async (list: SiteSection[], index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    try {
      await apiFetch('/api/super-admin/sections/reorder', {
        method: 'POST',
        body: JSON.stringify({ orderedIds: reordered.map((s) => s.id) }),
      });
      await refreshCms();
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    }
  };

  const handleSaveContentKey = async (key: string, groupName: string, elementType: SiteContentItem['element_type'], valueAr: string, valueEn: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/super-admin/content/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify({ groupName, elementType, valueAr, valueEn }),
      });
      await refreshCms();
      notify(lang === 'ar' ? 'تم حفظ النص' : 'Content updated', 'success');
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveFaq = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/super-admin/faq', {
        method: 'PUT',
        body: JSON.stringify({ items: faqDraft }),
      });
      await refreshCms();
      notify(lang === 'ar' ? 'تم تحديث الأسئلة الشائعة' : 'FAQ updated', 'success');
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  const runCmsAction = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await refreshCms();
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    }
  };

  const confirmAndRun = async () => {
    if (!confirmState) return;
    setBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
      await refreshCms();
      await loadAllCms();
    } catch (err) {
      notify(err, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;
  if (loadError) return <ErrorBanner error={loadError} onRetry={loadAllCms} />;

  const pageSections = sections
    .filter((s) => s.page_slug === sectionPageFilter)
    .sort((a, b) => a.sort_order - b.sort_order);

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        {(
          [
            { id: 'branding', icon: Palette, label: lang === 'ar' ? 'الهوية والشعار والمظهر' : 'Branding & Theme' },
            { id: 'announcements', icon: Megaphone, label: lang === 'ar' ? 'الإعلانات والبنرات' : 'Announcements' },
            { id: 'navigation', icon: Navigation, label: lang === 'ar' ? 'القوائم والروابط' : 'Navigation' },
            { id: 'pages', icon: FilePlus2, label: lang === 'ar' ? 'إدارة الصفحات' : 'Pages' },
            { id: 'sections', icon: Pencil, label: lang === 'ar' ? 'الأقسام والترتيب' : 'Sections' },
            { id: 'content', icon: Save, label: lang === 'ar' ? 'النصوص والأسئلة الشائعة' : 'Labels & FAQ' },
            { id: 'revisions', icon: RotateCcw, label: lang === 'ar' ? 'سجل الإصدارات' : 'Revisions' },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                subTab === item.id ? 'bg-[#1769FF] text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. BRANDING & APPEARANCE */}
      {subTab === 'branding' && (
        <form onSubmit={handleSaveBranding} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-base font-bold text-[#071A3D] dark:text-white">
                {lang === 'ar' ? 'التحكم الكامل بهوية الموقع ومظهره' : 'Website Branding, Logo & Theme Control'}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === 'ar' ? 'أي تعديل هنا ينعكس فوراً على كامل صفحات المنصة.' : 'Updates apply across the entire site upon saving.'}
              </p>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-xs font-semibold hover:bg-[#1254D4]"
            >
              <Save className="w-4 h-4" />
              <span>{lang === 'ar' ? 'حفظ التغييرات' : 'Save Branding'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'اسم المنصة' : 'Website Name'}</label>
              <input
                required
                value={branding.siteName}
                onChange={(e) => setBranding({ ...branding, siteName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{lang === 'ar' ? 'المظهر الافتراضي' : 'Default Theme'}</label>
                <select
                  value={branding.defaultTheme}
                  onChange={(e) => setBranding({ ...branding, defaultTheme: e.target.value as 'light' | 'dark' })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                >
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>
              <div className="flex flex-col justify-end gap-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={branding.registrationEnabled}
                    onChange={(e) => setBranding({ ...branding, registrationEnabled: e.target.checked })}
                  />
                  <span>{lang === 'ar' ? 'تفعيل التسجيل الجديد' : 'Registration Open'}</span>
                </label>
                <label className="flex items-center gap-2 font-semibold text-amber-600">
                  <input
                    type="checkbox"
                    checked={branding.maintenanceMode}
                    onChange={(e) => setBranding({ ...branding, maintenanceMode: e.target.checked })}
                  />
                  <span>{lang === 'ar' ? 'وضع الصيانة' : 'Maintenance Mode'}</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'الشعار اللفظي (AR)' : 'Slogan (AR)'}</label>
              <input
                value={branding.sloganAr}
                onChange={(e) => setBranding({ ...branding, sloganAr: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'الشعار اللفظي (EN)' : 'Slogan (EN)'}</label>
              <input
                value={branding.sloganEn}
                onChange={(e) => setBranding({ ...branding, sloganEn: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'وصف المنصة (AR)' : 'Site Description (AR)'}</label>
              <textarea
                rows={2}
                value={branding.siteDescriptionAr}
                onChange={(e) => setBranding({ ...branding, siteDescriptionAr: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'وصف المنصة (EN)' : 'Site Description (EN)'}</label>
              <textarea
                rows={2}
                value={branding.siteDescriptionEn}
                onChange={(e) => setBranding({ ...branding, siteDescriptionEn: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
          </div>

          {/* Logo + Favicon + Dimensions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs">
            <div className="space-y-3">
              <label className="block font-bold">{lang === 'ar' ? 'شعار الموقع (Logo URL / Upload)' : 'Website Logo'}</label>
              <div className="flex items-center gap-4">
                <img
                  src={branding.logoUrl}
                  alt="Logo Preview"
                  style={{ width: `${branding.logoWidth}px`, height: `${branding.logoHeight}px` }}
                  className="rounded-xl object-contain border border-slate-200 dark:border-slate-700 bg-white p-1"
                />
                <div className="flex-1 space-y-2">
                  <input
                    value={branding.logoUrl}
                    onChange={(e) => setBranding({ ...branding, logoUrl: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'رفع شعار جديد' : 'Upload Logo File'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleUploadBrandAsset(f, 'logoUrl');
                      }}
                    />
                  </label>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Logo Width (px)</label>
                  <input
                    type="number"
                    min={20}
                    max={240}
                    value={branding.logoWidth}
                    onChange={(e) => setBranding({ ...branding, logoWidth: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Logo Height (px)</label>
                  <input
                    type="number"
                    min={20}
                    max={240}
                    value={branding.logoHeight}
                    onChange={(e) => setBranding({ ...branding, logoHeight: Number(e.target.value) })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <label className="block font-bold">{lang === 'ar' ? 'أيقونة التبويب (Favicon)' : 'Favicon'}</label>
              <input
                value={branding.faviconUrl}
                onChange={(e) => setBranding({ ...branding, faviconUrl: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold">
                <Upload className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'رفع Favicon' : 'Upload Favicon'}</span>
                <input
                  type="file"
                  accept="image/png,image/webp,image/x-icon,image/vnd.microsoft.icon,image/svg+xml"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void handleUploadBrandAsset(f, 'faviconUrl');
                  }}
                />
              </label>
              <FieldError message={brandUploadError} />

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block font-semibold mb-1">{lang === 'ar' ? 'الخط العربي' : 'Arabic Font'}</label>
                  <select
                    value={branding.fontAr}
                    onChange={(e) => setBranding({ ...branding, fontAr: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  >
                    <option value="Cairo">Cairo</option>
                    <option value="Tajawal">Tajawal</option>
                    <option value="Almarai">Almarai</option>
                    <option value="IBM Plex Sans Arabic">IBM Plex Sans Arabic</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{lang === 'ar' ? 'الخط الإنجليزي' : 'English Font'}</label>
                  <select
                    value={branding.fontEn}
                    onChange={(e) => setBranding({ ...branding, fontEn: e.target.value })}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  >
                    <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                    <option value="Inter">Inter</option>
                    <option value="DM Sans">DM Sans</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Colors & Footer */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs">
            {(
              [
                ['primaryColor', 'Primary Color'],
                ['secondaryColor', 'Secondary Color'],
                ['accentColor', 'Accent Color'],
                ['navyColor', 'Navy Dark'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label className="block font-semibold mb-1">{label}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={branding[field]}
                    onChange={(e) => setBranding({ ...branding, [field]: e.target.value })}
                    className="w-9 h-9 rounded-lg border border-slate-200"
                  />
                  <input
                    value={branding[field]}
                    onChange={(e) => setBranding({ ...branding, [field]: e.target.value })}
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 font-mono-tabular"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs border-t border-slate-100 dark:border-slate-800 pt-4">
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'نص التذييل (AR)' : 'Footer Description (AR)'}</label>
              <input value={branding.footerTextAr} onChange={(e) => setBranding({ ...branding, footerTextAr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'نص التذييل (EN)' : 'Footer Description (EN)'}</label>
              <input value={branding.footerTextEn} onChange={(e) => setBranding({ ...branding, footerTextEn: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'حقوق النشر (AR)' : 'Copyright (AR)'}</label>
              <input value={branding.copyrightAr} onChange={(e) => setBranding({ ...branding, copyrightAr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">{lang === 'ar' ? 'حقوق النشر (EN)' : 'Copyright (EN)'}</label>
              <input value={branding.copyrightEn} onChange={(e) => setBranding({ ...branding, copyrightEn: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
            </div>
          </div>
        </form>
      )}

      {/* 2. ANNOUNCEMENTS */}
      {subTab === 'announcements' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveAnnouncement} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">
              {editingAnn
                ? lang === 'ar' ? 'تعديل الإعلان' : 'Edit Announcement'
                : lang === 'ar' ? 'إضافة إعلان / بانر جديد' : 'Create Announcement Banner'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                required
                placeholder="العنوان (AR)"
                value={editingAnn ? editingAnn.title_ar : newAnn.titleAr}
                onChange={(e) => editingAnn ? setEditingAnn({ ...editingAnn, title_ar: e.target.value }) : setNewAnn({ ...newAnn, titleAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                required
                placeholder="Title (EN)"
                value={editingAnn ? editingAnn.title_en : newAnn.titleEn}
                onChange={(e) => editingAnn ? setEditingAnn({ ...editingAnn, title_en: e.target.value }) : setNewAnn({ ...newAnn, titleEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <select
                value={editingAnn ? editingAnn.variant : newAnn.variant}
                onChange={(e) => editingAnn ? setEditingAnn({ ...editingAnn, variant: e.target.value as 'brand' | 'info' | 'warning' }) : setNewAnn({ ...newAnn, variant: e.target.value as 'brand' | 'info' | 'warning' })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              >
                <option value="brand">Navy Brand</option>
                <option value="info">Blue Info</option>
                <option value="warning">Amber Warning</option>
              </select>
              <input
                placeholder="النص الإضافي (AR)"
                value={editingAnn ? editingAnn.body_ar : newAnn.bodyAr}
                onChange={(e) => editingAnn ? setEditingAnn({ ...editingAnn, body_ar: e.target.value }) : setNewAnn({ ...newAnn, bodyAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="Body (EN)"
                value={editingAnn ? editingAnn.body_en : newAnn.bodyEn}
                onChange={(e) => editingAnn ? setEditingAnn({ ...editingAnn, body_en: e.target.value }) : setNewAnn({ ...newAnn, bodyEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="Link URL (e.g. /courses)"
                value={editingAnn ? editingAnn.link_url : newAnn.linkUrl}
                onChange={(e) => editingAnn ? setEditingAnn({ ...editingAnn, link_url: e.target.value }) : setNewAnn({ ...newAnn, linkUrl: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">
                {editingAnn ? t.common.save : t.common.create}
              </button>
              {editingAnn && (
                <button type="button" onClick={() => setEditingAnn(null)} className="px-4 py-2 rounded-xl border font-semibold">
                  {t.common.cancel}
                </button>
              )}
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2 text-xs">
            {announcements.length === 0 ? (
              <p className="text-slate-500">{t.common.empty}</p>
            ) : (
              announcements.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <div>
                    <p className="font-bold text-[#071A3D] dark:text-white">
                      {lang === 'ar' ? a.title_ar : a.title_en}{' '}
                      <span className="text-slate-400 font-normal">({a.variant})</span>
                      {a.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                    </p>
                    <p className="text-slate-500">{lang === 'ar' ? a.body_ar : a.body_en}</p>
                  </div>
                  <div className="flex gap-1.5">
                    {!a.deleted_at ? (
                      <>
                        <button type="button" onClick={() => setEditingAnn(a)} className="px-2.5 py-1 rounded-lg border font-semibold">
                          {t.common.edit}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: lang === 'ar' ? 'حذف الإعلان' : 'Delete Announcement',
                              description: lang === 'ar' ? 'سيتم أرشفة الإعلان مع إمكانية استعادته لاحقاً.' : 'Soft-delete this banner? You can restore it later.',
                              action: async () => {
                                await apiFetch(`/api/super-admin/announcements/${a.id}`, { method: 'DELETE' });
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
                        onClick={() => void runCmsAction(() => apiFetch(`/api/super-admin/announcements/${a.id}/restore`, { method: 'POST' }))}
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
        </div>
      )}

      {/* 3. NAVIGATION */}
      {subTab === 'navigation' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveNav} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">
              {editingNav ? (lang === 'ar' ? 'تعديل رابط تنقل' : 'Edit Navigation Item') : (lang === 'ar' ? 'إضافة رابط تنقل' : 'Add Navigation Link')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <select
                value={editingNav ? editingNav.location : newNav.location}
                onChange={(e) => editingNav ? setEditingNav({ ...editingNav, location: e.target.value as NavigationItem['location'] }) : setNewNav({ ...newNav, location: e.target.value as NavigationItem['location'] })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              >
                <option value="header">Header Navbar</option>
                <option value="footer_platform">Footer: Platform</option>
                <option value="footer_support">Footer: Support</option>
              </select>
              <input
                required
                placeholder="النص (AR)"
                value={editingNav ? editingNav.label_ar : newNav.labelAr}
                onChange={(e) => editingNav ? setEditingNav({ ...editingNav, label_ar: e.target.value }) : setNewNav({ ...newNav, labelAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                required
                placeholder="Label (EN)"
                value={editingNav ? editingNav.label_en : newNav.labelEn}
                onChange={(e) => editingNav ? setEditingNav({ ...editingNav, label_en: e.target.value }) : setNewNav({ ...newNav, labelEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                required
                placeholder="Path / URL (e.g. /courses)"
                value={editingNav ? editingNav.href : newNav.href}
                onChange={(e) => editingNav ? setEditingNav({ ...editingNav, href: e.target.value }) : setNewNav({ ...newNav, href: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                type="number"
                min={1}
                value={editingNav ? editingNav.sort_order : newNav.sortOrder}
                onChange={(e) => editingNav ? setEditingNav({ ...editingNav, sort_order: Number(e.target.value) }) : setNewNav({ ...newNav, sortOrder: Number(e.target.value) })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">
                {editingNav ? t.common.save : t.common.create}
              </button>
              {editingNav && (
                <button type="button" onClick={() => setEditingNav(null)} className="px-4 py-2 rounded-xl border font-semibold">
                  {t.common.cancel}
                </button>
              )}
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2 text-xs">
            {navItems.map((nav) => (
              <div key={nav.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <span className="font-semibold text-[#1769FF] me-2">[{nav.location}]</span>
                  <strong className="text-[#071A3D] dark:text-white">{nav.label_ar} / {nav.label_en}</strong>
                  <span className="text-slate-400 ms-2 font-mono-tabular">→ {nav.href} (#{nav.sort_order})</span>
                  {nav.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                </div>
                <div className="flex gap-1.5">
                  {!nav.deleted_at ? (
                    <>
                      <button type="button" onClick={() => setEditingNav(nav)} className="px-2.5 py-1 rounded-lg border font-semibold">{t.common.edit}</button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: lang === 'ar' ? 'حذف عنصر القائمة' : 'Delete Navigation Item',
                            description: `${nav.label_en} (${nav.href})`,
                            action: async () => {
                              await apiFetch(`/api/super-admin/navigation/${nav.id}`, { method: 'DELETE' });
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
                      onClick={() => void runCmsAction(() => apiFetch(`/api/super-admin/navigation/${nav.id}/restore`, { method: 'POST' }))}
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

      {/* 4. PAGES BUILDER */}
      {subTab === 'pages' && (
        <div className="space-y-6">
          <form onSubmit={handleSavePage} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">{editingPage ? (lang === 'ar' ? 'تعديل صفحة' : 'Edit Page') : (lang === 'ar' ? 'إنشاء صفحة جديدة (/p/:slug)' : 'Create New Page (/p/:slug)')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {!editingPage && (
                <input
                  required
                  placeholder="slug (e.g. scholarships)"
                  value={newPage.slug}
                  onChange={(e) => setNewPage({ ...newPage, slug: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                />
              )}
              <input
                required
                placeholder="العنوان (AR)"
                value={editingPage ? editingPage.title_ar : newPage.titleAr}
                onChange={(e) => editingPage ? setEditingPage({ ...editingPage, title_ar: e.target.value }) : setNewPage({ ...newPage, titleAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                required
                placeholder="Title (EN)"
                value={editingPage ? editingPage.title_en : newPage.titleEn}
                onChange={(e) => editingPage ? setEditingPage({ ...editingPage, title_en: e.target.value }) : setNewPage({ ...newPage, titleEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="الوصف (AR)"
                value={editingPage ? editingPage.description_ar : newPage.descriptionAr}
                onChange={(e) => editingPage ? setEditingPage({ ...editingPage, description_ar: e.target.value }) : setNewPage({ ...newPage, descriptionAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="Description (EN)"
                value={editingPage ? editingPage.description_en : newPage.descriptionEn}
                onChange={(e) => editingPage ? setEditingPage({ ...editingPage, description_en: e.target.value }) : setNewPage({ ...newPage, descriptionEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <label className="flex items-center gap-2 px-3 py-2">
                <input
                  type="checkbox"
                  checked={editingPage ? Boolean(editingPage.is_visible) : newPage.isVisible}
                  onChange={(e) => editingPage ? setEditingPage({ ...editingPage, is_visible: e.target.checked }) : setNewPage({ ...newPage, isVisible: e.target.checked })}
                />
                <span>{lang === 'ar' ? 'مرئية للزوار' : 'Visible to visitors'}</span>
              </label>
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">
                {editingPage ? t.common.save : t.common.create}
              </button>
              {editingPage && (
                <button type="button" onClick={() => setEditingPage(null)} className="px-4 py-2 rounded-xl border font-semibold">
                  {t.common.cancel}
                </button>
              )}
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2 text-xs">
            {pages.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <strong className="text-[#071A3D] dark:text-white">{p.title_ar} / {p.title_en}</strong>
                  <span className="text-slate-400 ms-2 font-mono-tabular">
                    ({p.is_system ? `/${p.slug === 'home' ? '' : p.slug}` : `/p/${p.slug}`})
                  </span>
                  {!p.is_visible && <span className="text-amber-600 ms-2">[Hidden]</span>}
                  {p.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                </div>
                <div className="flex gap-1.5">
                  {!p.deleted_at ? (
                    <>
                      <button type="button" onClick={() => setEditingPage(p)} className="px-2.5 py-1 rounded-lg border font-semibold">{t.common.edit}</button>
                      {!p.is_system && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: lang === 'ar' ? 'حذف الصفحة' : 'Delete Page',
                              description: `${p.title_en} (/p/${p.slug})`,
                              action: async () => {
                                await apiFetch(`/api/super-admin/pages/${p.id}`, { method: 'DELETE' });
                              },
                            })
                          }
                          className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 font-semibold"
                        >
                          {t.common.delete}
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void runCmsAction(() => apiFetch(`/api/super-admin/pages/${p.id}/restore`, { method: 'POST' }))}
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

      {/* 5. SECTIONS BUILDER */}
      {subTab === 'sections' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-bold">{lang === 'ar' ? 'عرض أقسام صفحة:' : 'Filter sections by page:'}</label>
            <select
              value={sectionPageFilter}
              onChange={(e) => setSectionPageFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              {pages.filter((p) => !p.deleted_at).map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.slug} — {lang === 'ar' ? p.title_ar : p.title_en}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleSaveSection} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">
              {editingSec
                ? `${lang === 'ar' ? 'تحرير قسم:' : 'Edit Section:'} ${editingSec.section_key}`
                : `${lang === 'ar' ? 'إضافة قسم جديد في صفحة' : 'Add Section to'} "${sectionPageFilter}"`}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {!editingSec && (
                <input
                  required
                  placeholder="sectionKey (e.g. partners_banner)"
                  value={newSec.sectionKey}
                  onChange={(e) => setNewSec({ ...newSec, sectionKey: e.target.value })}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                />
              )}
              <input
                placeholder="العنوان (AR)"
                value={editingSec ? editingSec.title_ar : newSec.titleAr}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, title_ar: e.target.value }) : setNewSec({ ...newSec, titleAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="Title (EN)"
                value={editingSec ? editingSec.title_en : newSec.titleEn}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, title_en: e.target.value }) : setNewSec({ ...newSec, titleEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="العنوان الفرعي (AR)"
                value={editingSec ? editingSec.subtitle_ar : newSec.subtitleAr}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, subtitle_ar: e.target.value }) : setNewSec({ ...newSec, subtitleAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="Subtitle (EN)"
                value={editingSec ? editingSec.subtitle_en : newSec.subtitleEn}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, subtitle_en: e.target.value }) : setNewSec({ ...newSec, subtitleEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="Image URL (optional)"
                value={editingSec ? editingSec.image_url || '' : newSec.imageUrl}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, image_url: e.target.value }) : setNewSec({ ...newSec, imageUrl: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="زر الإجراء (AR)"
                value={editingSec ? editingSec.cta_label_ar : newSec.ctaLabelAr}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, cta_label_ar: e.target.value }) : setNewSec({ ...newSec, ctaLabelAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="CTA Label (EN)"
                value={editingSec ? editingSec.cta_label_en : newSec.ctaLabelEn}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, cta_label_en: e.target.value }) : setNewSec({ ...newSec, ctaLabelEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <input
                placeholder="CTA Link (/courses)"
                value={editingSec ? editingSec.cta_href : newSec.ctaHref}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, cta_href: e.target.value }) : setNewSec({ ...newSec, ctaHref: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <select
                value={editingSec ? editingSec.background_style : newSec.backgroundStyle}
                onChange={(e) =>
                  editingSec
                    ? setEditingSec({ ...editingSec, background_style: e.target.value })
                    : setNewSec({ ...newSec, backgroundStyle: e.target.value as 'default' | 'tinted' | 'navy' | 'card' })
                }
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              >
                <option value="default">Background: Default</option>
                <option value="tinted">Background: Brand Tinted</option>
                <option value="navy">Background: Deep Navy</option>
                <option value="card">Background: Card</option>
              </select>
              <select
                value={editingSec ? editingSec.layout_variant : newSec.layoutVariant}
                onChange={(e) =>
                  editingSec
                    ? setEditingSec({ ...editingSec, layout_variant: e.target.value })
                    : setNewSec({ ...newSec, layoutVariant: e.target.value as 'split' | 'centered' | 'grid' | 'banner' })
                }
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              >
                <option value="split">Layout: Split</option>
                <option value="centered">Layout: Centered</option>
                <option value="grid">Layout: Grid</option>
                <option value="banner">Layout: Banner</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <textarea
                rows={2}
                placeholder="محتوى الفقرة (AR)"
                value={editingSec ? editingSec.body_ar : newSec.bodyAr}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, body_ar: e.target.value }) : setNewSec({ ...newSec, bodyAr: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
              <textarea
                rows={2}
                placeholder="Body paragraph (EN)"
                value={editingSec ? editingSec.body_en : newSec.bodyEn}
                onChange={(e) => editingSec ? setEditingSec({ ...editingSec, body_en: e.target.value }) : setNewSec({ ...newSec, bodyEn: e.target.value })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold">
                {editingSec ? t.common.save : t.common.create}
              </button>
              {editingSec && (
                <button type="button" onClick={() => setEditingSec(null)} className="px-4 py-2 rounded-xl border font-semibold">
                  {t.common.cancel}
                </button>
              )}
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2 text-xs">
            {pageSections.map((sec, idx) => (
              <div key={sec.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <span className="font-mono-tabular text-[#1769FF] me-2">#{sec.sort_order} [{sec.section_key}]</span>
                  <strong className="text-[#071A3D] dark:text-white">{sec.title_ar || sec.title_en || sec.section_key}</strong>
                  {!sec.is_visible && <span className="text-amber-600 ms-2">[Hidden]</span>}
                  {sec.deleted_at && <span className="text-red-500 ms-2">[Deleted]</span>}
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => handleMoveSection(pageSections, idx, -1)} aria-label="Move section up" className="p-1.5 rounded-lg border"><ArrowUp className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => handleMoveSection(pageSections, idx, 1)} aria-label="Move section down" className="p-1.5 rounded-lg border"><ArrowDown className="w-3.5 h-3.5" /></button>
                  <button
                    type="button"
                    onClick={() =>
                      void runCmsAction(() =>
                        apiFetch(`/api/super-admin/sections/${sec.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({
                            titleAr: sec.title_ar,
                            titleEn: sec.title_en,
                            subtitleAr: sec.subtitle_ar,
                            subtitleEn: sec.subtitle_en,
                            bodyAr: sec.body_ar,
                            bodyEn: sec.body_en,
                            ctaLabelAr: sec.cta_label_ar,
                            ctaLabelEn: sec.cta_label_en,
                            ctaHref: sec.cta_href,
                            backgroundStyle: sec.background_style,
                            layoutVariant: sec.layout_variant,
                            imageUrl: sec.image_url || null,
                            sortOrder: sec.sort_order,
                            isVisible: !sec.is_visible,
                          }),
                        })
                      )
                    }
                    className="p-1.5 rounded-lg border"
                    aria-label={sec.is_visible ? 'Hide section' : 'Show section'}
                  >
                    {sec.is_visible ? <Eye className="w-3.5 h-3.5 text-emerald-600" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                  </button>
                  <button type="button" onClick={() => setEditingSec(sec)} className="px-2.5 py-1 rounded-lg border font-semibold">{t.common.edit}</button>
                  {!sec.deleted_at ? (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: lang === 'ar' ? 'حذف القسم' : 'Delete Section',
                          description: sec.section_key,
                          action: async () => {
                            await apiFetch(`/api/super-admin/sections/${sec.id}`, { method: 'DELETE' });
                          },
                        })
                      }
                      className="p-1.5 rounded-lg border border-red-200 text-red-600"
                      aria-label={`Delete ${sec.section_key}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void runCmsAction(() => apiFetch(`/api/super-admin/sections/${sec.id}/restore`, { method: 'POST' }))}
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

      {/* 6. GRANULAR LABELS & FAQ */}
      {subTab === 'content' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
            <h3 className="font-bold text-sm">{lang === 'ar' ? 'العناوين والنصوص والأزرار القابلة للتعديل' : 'Editable Site Headings, Labels & Buttons'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 border-b border-slate-100 dark:border-slate-800 pb-4">
              <input placeholder="Key (e.g. home.hero.cta)" value={newContent.contentKey} onChange={(e) => setNewContent({ ...newContent, contentKey: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
              <input placeholder="النص العربي" value={newContent.valueAr} onChange={(e) => setNewContent({ ...newContent, valueAr: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
              <input placeholder="English Text" value={newContent.valueEn} onChange={(e) => setNewContent({ ...newContent, valueEn: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800" />
              <button
                type="button"
                onClick={() => {
                  if (!newContent.contentKey.trim()) return;
                  void handleSaveContentKey(newContent.contentKey, newContent.groupName, newContent.elementType, newContent.valueAr, newContent.valueEn).then(() =>
                    setNewContent({ contentKey: '', groupName: 'general', elementType: 'label', valueAr: '', valueEn: '' })
                  );
                }}
                className="px-4 py-2 rounded-xl bg-[#1769FF] text-white font-semibold"
              >
                {lang === 'ar' ? 'إضافة / تحديث مفتاح' : 'Add / Update Key'}
              </button>
            </div>

            <div className="space-y-3">
              {contentItems.map((item) => (
                <div key={item.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center border-b border-slate-100 dark:border-slate-800 pb-2">
                  <div className="sm:col-span-3 font-mono-tabular font-semibold text-[#1769FF] truncate" title={item.content_key}>
                    {item.content_key}
                  </div>
                  <input
                    value={item.value_ar}
                    onChange={(e) => setContentItems((prev) => prev.map((c) => (c.id === item.id ? { ...c, value_ar: e.target.value } : c)))}
                    className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  />
                  <input
                    value={item.value_en}
                    onChange={(e) => setContentItems((prev) => prev.map((c) => (c.id === item.id ? { ...c, value_en: e.target.value } : c)))}
                    className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveContentKey(item.content_key, item.group_name, item.element_type, item.value_ar, item.value_en)}
                    className="sm:col-span-1 px-2.5 py-1.5 rounded-lg bg-[#071A3D] dark:bg-[#1769FF] text-white font-semibold"
                  >
                    {t.common.save}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* FAQ Editor */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">{lang === 'ar' ? 'إدارة الأسئلة الشائعة (FAQ)' : 'FAQ Management'}</h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setFaqDraft((prev) => [
                      ...prev,
                      { id: `faq-${Date.now()}`, qAr: 'سؤال جديد', aAr: 'الإجابة هنا', qEn: 'New Question', aEn: 'Answer here' },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'سؤال جديد' : 'Add Question'}</span>
                </button>
                <button type="button" onClick={handleSaveFaq} disabled={busy} className="px-4 py-1.5 rounded-lg bg-[#1769FF] text-white font-semibold">
                  {t.common.save}
                </button>
              </div>
            </div>
            {faqDraft.map((fq, idx) => (
              <div key={fq.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={fq.qAr} onChange={(e) => setFaqDraft((p) => p.map((x, i) => (i === idx ? { ...x, qAr: e.target.value } : x)))} placeholder="السؤال (AR)" className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                  <input value={fq.qEn} onChange={(e) => setFaqDraft((p) => p.map((x, i) => (i === idx ? { ...x, qEn: e.target.value } : x)))} placeholder="Question (EN)" className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                  <textarea rows={2} value={fq.aAr} onChange={(e) => setFaqDraft((p) => p.map((x, i) => (i === idx ? { ...x, aAr: e.target.value } : x)))} placeholder="الإجابة (AR)" className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                  <textarea rows={2} value={fq.aEn} onChange={(e) => setFaqDraft((p) => p.map((x, i) => (i === idx ? { ...x, aEn: e.target.value } : x)))} placeholder="Answer (EN)" className="px-3 py-1.5 rounded-lg border bg-[#F5F8FF] dark:bg-slate-800" />
                </div>
                <button
                  type="button"
                  onClick={() => setFaqDraft((p) => p.filter((_, i) => i !== idx))}
                  className="text-red-600 font-semibold hover:underline"
                >
                  {t.common.delete}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. REVISION HISTORY */}
      {subTab === 'revisions' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
          <h3 className="font-bold text-sm">{lang === 'ar' ? 'سجل التعديلات والاسترجاع (Version Rollback)' : 'Version History & Restore'}</h3>
          {revisions.length === 0 ? (
            <p className="text-slate-500">{lang === 'ar' ? 'لا توجد نسخ محفوظة بعد.' : 'No saved revisions yet.'}</p>
          ) : (
            revisions.map((rev) => (
              <div key={rev.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                <div>
                  <span className="font-semibold text-[#1769FF]">{rev.entity_type}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span>{rev.editor_name || 'Super Admin'}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="font-mono-tabular text-slate-500">{new Date(rev.created_at).toLocaleString()}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmState({
                      danger: false,
                      confirmLabel: lang === 'ar' ? 'استعادة النسخة' : 'Restore Version',
                      title: lang === 'ar' ? 'استعادة هذه النسخة' : 'Restore Revision',
                      description: `${rev.entity_type} (${new Date(rev.created_at).toLocaleString()})`,
                      action: async () => {
                        await apiFetch(`/api/super-admin/revisions/${rev.id}/restore`, { method: 'POST' });
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-[#1769FF]/30 text-[#1769FF] font-semibold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'استعادة' : 'Restore'}</span>
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        loading={busy}
        danger={confirmState?.danger ?? true}
        confirmLabel={confirmState?.confirmLabel}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        onCancel={() => setConfirmState(null)}
        onConfirm={confirmAndRun}
      />
    </div>
  );
}
