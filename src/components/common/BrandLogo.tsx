import { useState } from 'react';
import { useApp } from '../../context/AppContext';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'custom';
}

export function BrandLogo({ size = 'md' }: BrandLogoProps) {
  const { siteSettings } = useApp();
  const [imgFailed, setImgFailed] = useState(false);

  const width =
    size === 'custom'
      ? siteSettings.logo_width || 40
      : size === 'sm'
      ? Math.min(44, Math.max(28, siteSettings.logo_width || 34))
      : size === 'lg'
      ? Math.max(56, siteSettings.logo_width || 64)
      : siteSettings.logo_width || 40;

  const height =
    size === 'custom'
      ? siteSettings.logo_height || 40
      : size === 'sm'
      ? Math.min(44, Math.max(28, siteSettings.logo_height || 34))
      : size === 'lg'
      ? Math.max(56, siteSettings.logo_height || 64)
      : siteSettings.logo_height || 40;

  const src = siteSettings.logo_url || '/assets/edulearn-logo.webp';

  if (imgFailed) {
    return (
      <span
        style={{ width, height }}
        className="inline-flex items-center justify-center rounded-xl bg-[#071A3D] text-white font-bold shrink-0"
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" className="w-3/5 h-3/5" fill="none">
          <path d="M5 12L16 6L27 12L16 18L5 12Z" stroke="#00A8FF" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M8 15V23C8 23 12 26 16 26C20 26 24 23 24 23V15" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={siteSettings.site_name || 'EDU LEARN'}
      style={{ width, height }}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className="rounded-full object-cover bg-white shrink-0 border border-slate-200 dark:border-slate-700"
    />
  );
}
