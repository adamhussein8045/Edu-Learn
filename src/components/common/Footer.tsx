import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { BrandLogo } from './BrandLogo';

export function Footer() {
  const { lang, t, siteSettings, navigationItems } = useApp();
  const footerText =
    lang === 'ar'
      ? siteSettings.footer_text_ar || siteSettings.slogan_ar || t.slogan
      : siteSettings.footer_text_en || siteSettings.slogan_en || t.slogan;

  const copyright =
    lang === 'ar'
      ? siteSettings.copyright_ar || `${siteSettings.site_name} — منصة تعليمية رقمية متكاملة`
      : siteSettings.copyright_en || `${siteSettings.site_name} — Digital Learning Platform`;

  const platformLinks = navigationItems.filter((i) => i.location === 'footer_platform');
  const supportLinks = navigationItems.filter((i) => i.location === 'footer_support');

  return (
    <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#071A3D] text-slate-600 dark:text-slate-300">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-4 gap-8">
        <div className="md:col-span-2 space-y-3">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" />
            <span className="text-lg font-bold text-[#071A3D] dark:text-white">
              {siteSettings.site_name || 'EDU LEARN'}
            </span>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md">{footerText}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noSubscriptionNote}</p>
        </div>

        <div className="space-y-2.5 text-sm">
          <h3 className="font-semibold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'المنصة' : 'Platform'}
          </h3>
          <ul className="space-y-2">
            {platformLinks.length > 0 ? (
              platformLinks.map((item) => (
                <li key={item.id}>
                  <Link to={item.href} className="hover:text-[#1769FF] transition-colors">
                    {lang === 'ar' ? item.label_ar : item.label_en}
                  </Link>
                </li>
              ))
            ) : (
              <>
                <li><Link to="/courses" className="hover:text-[#1769FF] transition-colors">{t.nav.courses}</Link></li>
                <li><Link to="/teachers" className="hover:text-[#1769FF] transition-colors">{t.nav.teachers}</Link></li>
                <li><Link to="/projects" className="hover:text-[#1769FF] transition-colors">{t.nav.projects}</Link></li>
                <li><Link to="/roadmap" className="hover:text-[#1769FF] transition-colors">{t.sidebar.roadmap}</Link></li>
              </>
            )}
          </ul>
        </div>

        <div className="space-y-2.5 text-sm">
          <h3 className="font-semibold text-[#071A3D] dark:text-white">
            {lang === 'ar' ? 'الدعم والسياسات' : 'Support & Legal'}
          </h3>
          <ul className="space-y-2">
            {supportLinks.length > 0 ? (
              supportLinks.map((item) => (
                <li key={item.id}>
                  <Link to={item.href} className="hover:text-[#1769FF] transition-colors">
                    {lang === 'ar' ? item.label_ar : item.label_en}
                  </Link>
                </li>
              ))
            ) : (
              <>
                <li><Link to="/about" className="hover:text-[#1769FF] transition-colors">{t.nav.about}</Link></li>
                <li><Link to="/contact" className="hover:text-[#1769FF] transition-colors">{t.nav.contact}</Link></li>
                <li><Link to="/faq" className="hover:text-[#1769FF] transition-colors">{t.nav.faq}</Link></li>
                <li><Link to="/terms" className="hover:text-[#1769FF] transition-colors">{lang === 'ar' ? 'الشروط والأحكام' : 'Terms & Conditions'}</Link></li>
                <li><Link to="/privacy" className="hover:text-[#1769FF] transition-colors">{lang === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy'}</Link></li>
              </>
            )}
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-200 dark:border-slate-800/80 py-4 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
        © {new Date().getFullYear()} {copyright}
      </div>
    </footer>
  );
}
