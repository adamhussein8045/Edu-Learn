import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SuperAdminEditShortcut } from '../../components/common/ConfirmDialog';

export function CustomCmsPage() {
  const { slug } = useParams<{ slug: string }>();
  const { lang, sitePages, siteSections, t } = useApp();
  const ArrowIcon = lang === 'ar' ? ArrowLeft : ArrowRight;

  const page = sitePages.find((p) => p.slug === slug && Boolean(p.is_visible));
  const sections = siteSections
    .filter((s) => s.page_slug === slug && Boolean(s.is_visible))
    .sort((a, b) => a.sort_order - b.sort_order);

  if (!page) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20 text-center space-y-4">
        <h1 className="text-3xl font-bold text-[#071A3D] dark:text-white">
          {lang === 'ar' ? 'الصفحة غير موجودة أو مخفية حالياً' : 'Page not found or currently hidden'}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {lang === 'ar'
            ? 'تحقق من الرابط أو ارجع إلى الصفحة الرئيسية.'
            : 'Please verify the link or return to the homepage.'}
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <Link
            to="/"
            className="px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4] transition-colors"
          >
            {t.nav.home}
          </Link>
          <SuperAdminEditShortcut tab="cms" labelAr="إدارة الصفحات" labelEn="Manage Pages" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-10">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="space-y-2 max-w-3xl">
          <h1 className="text-3xl sm:text-4xl font-extrabold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? page.title_ar : page.title_en}
          </h1>
          {(page.description_ar || page.description_en) && (
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {lang === 'ar' ? page.description_ar : page.description_en}
            </p>
          )}
        </div>
        <SuperAdminEditShortcut tab="cms" labelAr="تعديل الصفحة" labelEn="Edit Page" />
      </div>

      {sections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500">
          {lang === 'ar'
            ? 'لم تتم إضافة أقسام لهذه الصفحة بعد.'
            : 'No visible sections have been added to this page yet.'}
        </div>
      ) : (
        <div className="space-y-8">
          {sections.map((sec) => {
            const bgClass =
              sec.background_style === 'navy'
                ? 'bg-[#071A3D] text-white border-[#071A3D]'
                : sec.background_style === 'tinted'
                ? 'bg-[#1769FF]/5 dark:bg-[#1769FF]/10 border-[#1769FF]/20'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800';

            const title = lang === 'ar' ? sec.title_ar : sec.title_en;
            const subtitle = lang === 'ar' ? sec.subtitle_ar : sec.subtitle_en;
            const body = lang === 'ar' ? sec.body_ar : sec.body_en;
            const ctaLabel = lang === 'ar' ? sec.cta_label_ar : sec.cta_label_en;

            return (
              <section key={sec.id} className={`rounded-2xl border p-6 sm:p-10 ${bgClass}`}>
                <div
                  className={
                    sec.image_url && sec.layout_variant === 'split'
                      ? 'grid grid-cols-1 lg:grid-cols-12 gap-8 items-center'
                      : sec.layout_variant === 'centered'
                      ? 'max-w-3xl mx-auto text-center space-y-4'
                      : 'space-y-4'
                  }
                >
                  <div className={sec.image_url && sec.layout_variant === 'split' ? 'lg:col-span-7 space-y-4' : 'space-y-4'}>
                    {title && <h2 className="text-2xl font-bold">{title}</h2>}
                    {subtitle && (
                      <p className={sec.background_style === 'navy' ? 'text-slate-200 text-base' : 'text-slate-600 dark:text-slate-300 text-base'}>
                        {subtitle}
                      </p>
                    )}
                    {body && (
                      <p className={`text-sm leading-relaxed whitespace-pre-line ${sec.background_style === 'navy' ? 'text-slate-300' : 'text-slate-600 dark:text-slate-300'}`}>
                        {body}
                      </p>
                    )}
                    {ctaLabel && sec.cta_href && (
                      <div className="pt-2">
                        <Link
                          to={sec.cta_href}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold hover:bg-[#1254D4]"
                        >
                          <span>{ctaLabel}</span>
                          <ArrowIcon className="w-4 h-4" />
                        </Link>
                      </div>
                    )}
                  </div>
                  {sec.image_url && (
                    <div className={sec.layout_variant === 'split' ? 'lg:col-span-5' : ''}>
                      <img
                        src={sec.image_url}
                        alt={title || page.slug}
                        className="w-full rounded-xl object-cover max-h-72 border border-slate-200/40"
                      />
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
