import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, setAuthToken } from '../lib/api';
import { getSupabaseClient } from '../lib/supabaseClient';
import { translations } from '../i18n/translations';
import type {
  AnnouncementBanner,
  Language,
  NavigationItem,
  SitePage,
  SiteSection,
  SiteSettings,
  ThemeMode,
  UserRole,
} from '../shared/types';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  accountTypeLabel: string;
  teacherStatus: string;
  accountStatus?: 'active' | 'inactive' | 'suspended';
  xpTotal: number;
  avatarUrl: string | null;
  bio: string;
  createdAt: string;
  lastSignInAt?: string | null;
}

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'error';
  message: string;
}

export interface CmsSiteConfig {
  platformName?: string;
  sloganAr?: string;
  sloganEn?: string;
  heroTitleAr?: string;
  heroTitleEn?: string;
  heroSubtitleAr?: string;
  heroSubtitleEn?: string;
  announcementBannerAr?: string;
  announcementBannerEn?: string;
}

export interface FaqItem {
  id: string;
  qAr: string;
  aAr: string;
  qEn: string;
  aEn: string;
}

export type SiteContentMap = Record<string, { valueAr: string; valueEn: string }>;

const DEFAULT_SITE_SETTINGS: SiteSettings = {
  id: 'default',
  site_name: 'EDU LEARN',
  site_description_ar: 'بيئة تعليمية متكاملة تجمع بين الدورات، الفصول المباشرة، السبورة التفاعلية، ومشاريع الطلاب.',
  site_description_en: 'An integrated educational platform uniting structured courses, live classrooms, interactive whiteboards, and student portfolios.',
  slogan_ar: 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  slogan_en: 'Learn. Build. Grow. Shape Your Future.',
  logo_url: '/assets/edulearn-logo.webp',
  logo_width: 40,
  logo_height: 40,
  favicon_url: '/assets/edulearn-logo.webp',
  primary_color: '#1769FF',
  secondary_color: '#00A8FF',
  accent_color: '#7547E8',
  navy_color: '#071A3D',
  default_theme: 'light',
  font_ar: 'Cairo',
  font_en: 'Plus Jakarta Sans',
  footer_text_ar: 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  footer_text_en: 'Learn. Build. Grow. Shape Your Future.',
  copyright_ar: 'EDU LEARN — منصة تعليمية رقمية متكاملة',
  copyright_en: 'EDU LEARN — Digital Educational Platform',
  registration_enabled: 1,
  maintenance_mode: 0,
  updated_at: '',
};

interface AppContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (typeof translations)['ar'] | (typeof translations)['en'];
  theme: ThemeMode;
  toggleTheme: () => void;
  user: AuthUser | null;
  authReady: boolean;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
  loginSuccess: (token: string, user: AuthUser, refreshToken?: string | null) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  toasts: ToastItem[];
  notify: (message: string, type?: ToastItem['type']) => void;
  dismissToast: (id: string) => void;
  wsSocket: WebSocket | null;
  wsConnected: boolean;
  addWsListener: (fn: (event: string, payload: unknown) => void) => () => void;
  sendWsEvent: (event: string, payload: Record<string, unknown>) => void;
  supabaseConnected: boolean;
  siteSettings: SiteSettings;
  sitePages: SitePage[];
  siteSections: SiteSection[];
  siteContent: SiteContentMap;
  navigationItems: NavigationItem[];
  announcements: AnnouncementBanner[];
  getContent: (key: string, fallbackAr: string, fallbackEn: string) => string;
  cmsConfig: CmsSiteConfig;
  faqItems: FaqItem[];
  realPlatformCounts: {
    approvedCoursesCount: number;
    approvedTeachersCount: number;
    publicProjectsCount: number;
    registeredUsersCount: number;
  };
  refreshCms: () => Promise<void>;
  aiNoticeOpen: boolean;
  aiNoticeFeature: string;
  openAiComingSoon: (featureName: string) => void;
  closeAiComingSoon: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Language>('ar');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [themeManuallyChanged, setThemeManuallyChanged] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [supabaseConnected, setSupabaseConnected] = useState(false);

  const [siteSettings, setSiteSettings] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
  const [sitePages, setSitePages] = useState<SitePage[]>([]);
  const [siteSections, setSiteSections] = useState<SiteSection[]>([]);
  const [siteContent, setSiteContent] = useState<SiteContentMap>({});
  const [navigationItems, setNavigationItems] = useState<NavigationItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementBanner[]>([]);
  const [cmsConfig, setCmsConfig] = useState<CmsSiteConfig>({});
  const [faqItems, setFaqItems] = useState<FaqItem[]>([]);
  const [realPlatformCounts, setRealPlatformCounts] = useState({
    approvedCoursesCount: 0,
    approvedTeachersCount: 0,
    publicProjectsCount: 0,
    registeredUsersCount: 0,
  });

  const [aiNoticeOpen, setAiNoticeOpen] = useState(false);
  const [aiNoticeFeature, setAiNoticeFeature] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Set<(event: string, payload: unknown) => void>>(new Set());

  const setLang = useCallback((nextLang: Language) => {
    setLangState(nextLang);
    document.documentElement.lang = nextLang;
    document.documentElement.dir = nextLang === 'ar' ? 'rtl' : 'ltr';
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setThemeManuallyChanged(true);
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const notify = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-1), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Apply branding CSS variables, document title, meta description & favicon dynamically
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--edu-blue', siteSettings.primary_color || '#1769FF');
    root.style.setProperty('--edu-electric', siteSettings.secondary_color || '#00A8FF');
    root.style.setProperty('--edu-purple', siteSettings.accent_color || '#7547E8');
    root.style.setProperty('--edu-navy', siteSettings.navy_color || '#071A3D');
    root.style.setProperty('--edu-font-ar', `"${siteSettings.font_ar || 'Cairo'}"`);
    root.style.setProperty('--edu-font-en', `"${siteSettings.font_en || 'Plus Jakarta Sans'}"`);

    const titleSlogan = lang === 'ar' ? siteSettings.slogan_ar : siteSettings.slogan_en;
    document.title = `${siteSettings.site_name || 'EDU LEARN'} — ${titleSlogan}`;
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) {
      descMeta.setAttribute(
        'content',
        lang === 'ar' ? siteSettings.site_description_ar : siteSettings.site_description_en
      );
    }
    if (siteSettings.favicon_url) {
      let fav = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!fav) {
        fav = document.createElement('link');
        fav.rel = 'icon';
        document.head.appendChild(fav);
      }
      fav.href = siteSettings.favicon_url;
    }
    if (!themeManuallyChanged && (siteSettings.default_theme === 'dark' || siteSettings.default_theme === 'light')) {
      setTheme(siteSettings.default_theme);
    }
  }, [siteSettings, lang, themeManuallyChanged]);

  const refreshCms = useCallback(async () => {
    try {
      const res = await apiFetch<{
        supabaseConnected?: boolean;
        siteSettings?: SiteSettings | null;
        sitePages?: SitePage[];
        siteSections?: SiteSection[];
        siteContent?: SiteContentMap;
        navigationItems?: NavigationItem[];
        announcements?: AnnouncementBanner[];
        faqItems?: FaqItem[];
        cms?: { site_config?: CmsSiteConfig; faq?: { items?: FaqItem[] } };
        realPlatformCounts?: {
          approvedCoursesCount: number;
          approvedTeachersCount: number;
          publicProjectsCount: number;
          registeredUsersCount?: number;
        };
      }>('/api/cms/public');

      if (typeof res.supabaseConnected === 'boolean') setSupabaseConnected(res.supabaseConnected);
      if (res.siteSettings) setSiteSettings(res.siteSettings);
      if (Array.isArray(res.sitePages)) setSitePages(res.sitePages);
      if (Array.isArray(res.siteSections)) setSiteSections(res.siteSections);
      if (res.siteContent) setSiteContent(res.siteContent);
      if (Array.isArray(res.navigationItems)) setNavigationItems(res.navigationItems);
      if (Array.isArray(res.announcements)) setAnnouncements(res.announcements);
      if (res.cms?.site_config) setCmsConfig(res.cms.site_config);
      if (Array.isArray(res.faqItems)) setFaqItems(res.faqItems);
      else if (res.cms?.faq?.items) setFaqItems(res.cms.faq.items);
      if (res.realPlatformCounts) {
        setRealPlatformCounts({
          approvedCoursesCount: res.realPlatformCounts.approvedCoursesCount || 0,
          approvedTeachersCount: res.realPlatformCounts.approvedTeachersCount || 0,
          publicProjectsCount: res.realPlatformCounts.publicProjectsCount || 0,
          registeredUsersCount: res.realPlatformCounts.registeredUsersCount || 0,
        });
      }
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    refreshCms();
  }, [refreshCms]);

  // Restore & synchronize Supabase Auth session cleanly on mount
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      const accessToken = data.session?.access_token;
      if (accessToken) {
        setAuthToken(accessToken);
        setToken(accessToken);
        try {
          const me = await apiFetch<{ user: AuthUser }>('/api/auth/me');
          if (mounted) setUser(me.user);
        } catch {
          setAuthToken(null);
          setToken(null);
          if (mounted) setUser(null);
        }
      }
      if (mounted) setAuthReady(true);
    });

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }
      if (event === 'SIGNED_OUT' || !session?.access_token) {
        setAuthToken(null);
        setToken(null);
        setUser(null);
        return;
      }
      if (session?.access_token) {
        setAuthToken(session.access_token);
        setToken(session.access_token);
        try {
          const me = await apiFetch<{ user: AuthUser }>('/api/auth/me');
          if (mounted) setUser(me.user);
        } catch {
          // ignore if profile pending
        }
      }
    });

    // Supabase Realtime sync for CMS & platform changes
    const channel = supabase
      .channel('edulearn-live-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_settings' }, () => refreshCms())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_sections' }, () => refreshCms())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'navigation_items' }, () => refreshCms())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, () => refreshCms())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'courses' }, () => refreshCms())
      .subscribe();

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
      void supabase.removeChannel(channel);
    };
  }, [refreshCms]);

  const loginSuccess = useCallback((newToken: string, newUser: AuthUser, refreshToken?: string | null) => {
    setAuthToken(newToken);
    setToken(newToken);
    setUser(newUser);
    const supabase = getSupabaseClient();
    if (supabase && newToken && refreshToken) {
      void supabase.auth.setSession({ access_token: newToken, refresh_token: refreshToken });
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
      setUser(res.user);
    } catch {
      setAuthToken(null);
      setToken(null);
      setUser(null);
    }
  }, [token]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
    setAuthToken(null);
    setToken(null);
    setUser(null);
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, []);

  // Real WebSocket lifecycle bound to authenticated token
  useEffect(() => {
    if (!token) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!cancelled) setWsConnected(true);
      };
      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as { event: string; payload: unknown };
          if (parsed.event === 'cms:updated') {
            void refreshCms();
          }
          for (const listener of listenersRef.current) {
            listener(parsed.event, parsed.payload);
          }
        } catch {
          // ignore malformed payload
        }
      };
      ws.onclose = () => {
        if (!cancelled) {
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [token, refreshCms]);

  const addWsListener = useCallback((fn: (event: string, payload: unknown) => void) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  const sendWsEvent = useCallback((event: string, payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ event, payload }));
    }
  }, []);

  const getContent = useCallback(
    (key: string, fallbackAr: string, fallbackEn: string) => {
      const entry = siteContent[key];
      if (!entry) return lang === 'ar' ? fallbackAr : fallbackEn;
      const val = lang === 'ar' ? entry.valueAr : entry.valueEn;
      return val && val.trim().length > 0 ? val : lang === 'ar' ? fallbackAr : fallbackEn;
    },
    [siteContent, lang]
  );

  const openAiComingSoon = useCallback((featureName: string) => {
    setAiNoticeFeature(featureName);
    setAiNoticeOpen(true);
  }, []);

  const closeAiComingSoon = useCallback(() => {
    setAiNoticeOpen(false);
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  return (
    <AppContext.Provider
      value={{
        lang,
        setLang,
        t: translations[lang],
        theme,
        toggleTheme,
        user,
        authReady,
        isPasswordRecovery,
        clearPasswordRecovery,
        loginSuccess,
        logout,
        refreshUser,
        toasts,
        notify,
        dismissToast,
        wsSocket: wsRef.current,
        wsConnected,
        addWsListener,
        sendWsEvent,
        supabaseConnected,
        siteSettings,
        sitePages,
        siteSections,
        siteContent,
        navigationItems,
        announcements,
        getContent,
        cmsConfig,
        faqItems,
        realPlatformCounts,
        refreshCms,
        aiNoticeOpen,
        aiNoticeFeature,
        openAiComingSoon,
        closeAiComingSoon,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
