import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  apiFetch,
  configureApiAuthHandlers,
  getAuthToken,
  getFriendlyClientError,
  setAuthToken,
} from '../lib/api';
import { getSupabaseClient } from '../lib/supabaseClient';
import { translations } from '../i18n/translations';
import { classifySupabaseGetUserError, isJwtExpiringSoon } from '../shared/authHelpers';
import { classifyRawError, isSensitiveOrTechnicalText } from '../shared/errorCatalog';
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
  title?: string;
  message: string;
  hint?: string;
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
  loginSuccess: (token: string, user: AuthUser, refreshToken?: string | null) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  toasts: ToastItem[];
  notify: (messageOrError: unknown, type?: ToastItem['type'], hint?: string) => void;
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
  const userRef = useRef<AuthUser | null>(null);
  const loginInFlightRef = useRef(false);
  const refreshInFlightRef = useRef<Promise<{
    token: string | null;
    reason?: 'expired' | 'network' | 'service_error';
  }> | null>(null);
  const authBroadcastRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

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

  const notify = useCallback(
    (messageOrError: unknown, type: ToastItem['type'] = 'info', explicitHint?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      let title: string | undefined;
      let message = '';
      let hint = explicitHint;

      if (typeof messageOrError === 'string') {
        const trimmed = messageOrError.trim();
        if (type === 'error') {
          const classified = classifyRawError(trimmed);
          if (classified.code !== 'UNKNOWN_ERROR' || isSensitiveOrTechnicalText(trimmed) || !trimmed) {
            const resolved = getFriendlyClientError(trimmed, lang);
            title = resolved.title;
            message = resolved.message;
            hint = explicitHint || resolved.hint || undefined;
          } else {
            message = trimmed;
          }
        } else {
          message = isSensitiveOrTechnicalText(trimmed)
            ? getFriendlyClientError(trimmed, lang).message
            : trimmed;
        }
      } else {
        const resolved = getFriendlyClientError(messageOrError, lang);
        title = resolved.title;
        message = resolved.message;
        hint = explicitHint || resolved.hint || undefined;
      }

      const resolvedType: ToastItem['type'] =
        type === 'info' && messageOrError instanceof Error ? 'error' : type;

      setToasts((prev) => [...prev.slice(-2), { id, type: resolvedType, title, message, hint }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, resolvedType === 'error' ? 5800 : 3500);
    },
    [lang]
  );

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
      // Ignore transient public CMS background refresh failure
    }
  }, []);

  useEffect(() => {
    refreshCms();
  }, [refreshCms]);

  const clearLocalSessionState = useCallback(() => {
    setAuthToken(null);
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem('edulearn_local_token');
    } catch {
      // ignore storage access issues
    }
  }, []);

  const refreshAccessToken = useCallback(async (): Promise<{
    token: string | null;
    reason?: 'expired' | 'network' | 'service_error';
  }> => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const runner = (async (): Promise<{
      token: string | null;
      reason?: 'expired' | 'network' | 'service_error';
    }> => {
      const supabase = getSupabaseClient();
      if (!supabase) {
        return { token: null, reason: 'expired' };
      }

      try {
        const { data, error } = await supabase.auth.refreshSession();
        if (!error && data?.session?.access_token) {
          setAuthToken(data.session.access_token);
          setToken(data.session.access_token);
          return { token: data.session.access_token };
        }

        if (error) {
          const kind = classifySupabaseGetUserError(error);
          if (kind === 'service_error') {
            return { token: null, reason: 'service_error' };
          }
        }

        // Fallback: if browser storage has a refresh token that couldn't auto-refresh client-side,
        // check via /api/auth/refresh once.
        const { data: sessData } = await supabase.auth.getSession();
        const storedRefresh = sessData.session?.refresh_token;
        if (storedRefresh) {
          try {
            const srv = await apiFetch<{ token: string; refreshToken?: string; user?: AuthUser }>('/api/auth/refresh', {
              method: 'POST',
              body: JSON.stringify({ refreshToken: storedRefresh }),
            });
            if (srv.token) {
              setAuthToken(srv.token);
              setToken(srv.token);
              if (srv.user) setUser(srv.user);
              if (srv.refreshToken) {
                await supabase.auth
                  .setSession({ access_token: srv.token, refresh_token: srv.refreshToken })
                  .catch(() => {});
              }
              return { token: srv.token };
            }
          } catch (srvErr) {
            if (srvErr instanceof ApiError && (srvErr.status === 0 || srvErr.status >= 500)) {
              return { token: null, reason: 'service_error' };
            }
          }
        }

        return { token: null, reason: 'expired' };
      } catch (err) {
        const classified = classifyRawError(err);
        if (classified.code === 'NETWORK_ERROR' || classified.code === 'TIMEOUT_ERROR') {
          return { token: null, reason: 'network' };
        }
        return { token: null, reason: 'service_error' };
      }
    })();

    refreshInFlightRef.current = runner;
    try {
      return await runner;
    } finally {
      if (refreshInFlightRef.current === runner) {
        refreshInFlightRef.current = null;
      }
    }
  }, []);

  const ensureValidToken = useCallback(async (): Promise<string | null> => {
    const currentMem = getAuthToken();
    const supabase = getSupabaseClient();
    if (!supabase) {
      return currentMem;
    }

    if (currentMem && !isJwtExpiringSoon(currentMem, 30)) {
      return currentMem;
    }

    try {
      const { data } = await supabase.auth.getSession();
      const sessionToken = data.session?.access_token || null;
      if (sessionToken) {
        if (!isJwtExpiringSoon(sessionToken, 30)) {
          if (sessionToken !== currentMem) {
            setAuthToken(sessionToken);
            setToken(sessionToken);
          }
          return sessionToken;
        }
        const refreshed = await refreshAccessToken();
        if (refreshed.token) return refreshed.token;
        if (refreshed.reason === 'service_error' || refreshed.reason === 'network') {
          return sessionToken;
        }
        return null;
      }
    } catch {
      // Fallback to in-memory token if getSession fails transiently
    }

    return currentMem;
  }, [refreshAccessToken]);

  const handleSessionExpired = useCallback(() => {
    if (!userRef.current && !getAuthToken()) return;
    clearLocalSessionState();
    const supabase = getSupabaseClient();
    if (supabase) {
      void supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    try {
      authBroadcastRef.current?.postMessage({ type: 'LOGOUT' });
    } catch {
      // ignore
    }
  }, [clearLocalSessionState]);

  useEffect(() => {
    configureApiAuthHandlers({
      ensureValidToken,
      refreshAccessToken,
      onSessionExpired: handleSessionExpired,
    });
  }, [ensureValidToken, refreshAccessToken, handleSessionExpired]);

  const hydrateUserFromApi = useCallback(
    async (mountedCheck: () => boolean) => {
      try {
        const me = await apiFetch<{ user: AuthUser }>('/api/auth/me');
        if (mountedCheck()) {
          setUser(me.user);
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          if (mountedCheck()) {
            clearLocalSessionState();
          }
        }
        // Keep session intact on transient 5xx/network errors
      }
    },
    [clearLocalSessionState]
  );

  // Restore & synchronize Supabase Auth session cleanly on mount & across tabs
  useEffect(() => {
    const supabase = getSupabaseClient();
    let mounted = true;
    const isMounted = () => mounted;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const bc = new BroadcastChannel('edulearn-auth');
        authBroadcastRef.current = bc;
        bc.onmessage = async (evt) => {
          if (!mounted) return;
          const payload = evt.data as { type?: string } | null;
          if (payload?.type === 'LOGOUT') {
            clearLocalSessionState();
          } else if (payload?.type === 'LOGIN') {
            if (supabase) {
              const { data } = await supabase.auth.getSession();
              if (data.session?.access_token) {
                setAuthToken(data.session.access_token);
                setToken(data.session.access_token);
                await hydrateUserFromApi(isMounted);
              }
            } else {
              const localTok = localStorage.getItem('edulearn_local_token');
              if (localTok) {
                setAuthToken(localTok);
                setToken(localTok);
                await hydrateUserFromApi(isMounted);
              }
            }
          }
        };
      } catch {
        // BroadcastChannel optional
      }
    }

    const onStorageSync = (e: StorageEvent) => {
      if (!mounted) return;
      if (e.key === 'edulearn_local_token') {
        if (!e.newValue) {
          clearLocalSessionState();
        } else {
          setAuthToken(e.newValue);
          setToken(e.newValue);
          void hydrateUserFromApi(isMounted);
        }
        return;
      }
      if (e.key && /^sb-.*-auth-token$/.test(e.key)) {
        if (!e.newValue) {
          clearLocalSessionState();
        } else if (supabase && !userRef.current) {
          void supabase.auth.getSession().then(async ({ data }) => {
            if (!mounted) return;
            if (data.session?.access_token) {
              setAuthToken(data.session.access_token);
              setToken(data.session.access_token);
              await hydrateUserFromApi(isMounted);
            }
          });
        }
      }
    };
    window.addEventListener('storage', onStorageSync);

    if (!supabase) {
      let localTok: string | null = null;
      try {
        localTok = localStorage.getItem('edulearn_local_token');
      } catch {
        localTok = null;
      }
      if (localTok) {
        setAuthToken(localTok);
        setToken(localTok);
        void hydrateUserFromApi(isMounted).finally(() => {
          if (mounted) setAuthReady(true);
        });
      } else {
        setAuthReady(true);
      }
      return () => {
        mounted = false;
        window.removeEventListener('storage', onStorageSync);
        authBroadcastRef.current?.close();
        authBroadcastRef.current = null;
      };
    }

    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        let accessToken = data.session?.access_token || null;
        if (accessToken) {
          if (isJwtExpiringSoon(accessToken, 30)) {
            const refreshed = await refreshAccessToken();
            if (refreshed.token) {
              accessToken = refreshed.token;
            } else if (refreshed.reason === 'expired') {
              clearLocalSessionState();
              accessToken = null;
            }
          }
          if (accessToken && mounted) {
            setAuthToken(accessToken);
            setToken(accessToken);
            await hydrateUserFromApi(isMounted);
          }
        } else {
          let localTok: string | null = null;
          try {
            localTok = localStorage.getItem('edulearn_local_token');
          } catch {
            localTok = null;
          }
          if (localTok && mounted) {
            setAuthToken(localTok);
            setToken(localTok);
            await hydrateUserFromApi(isMounted);
          }
        }
      } finally {
        if (mounted) setAuthReady(true);
      }
    })();

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }
      if (event === 'SIGNED_OUT') {
        clearLocalSessionState();
        return;
      }
      if (event === 'INITIAL_SESSION' && !session) {
        return;
      }
      if (!session?.access_token) {
        return;
      }

      setAuthToken(session.access_token);
      setToken(session.access_token);

      if (event === 'TOKEN_REFRESHED') {
        return;
      }

      if (!loginInFlightRef.current && (!userRef.current || userRef.current.id !== session.user?.id || event === 'USER_UPDATED')) {
        await hydrateUserFromApi(isMounted);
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
      window.removeEventListener('storage', onStorageSync);
      authBroadcastRef.current?.close();
      authBroadcastRef.current = null;
      sub.subscription.unsubscribe();
      void supabase.removeChannel(channel);
    };
  }, [refreshCms, clearLocalSessionState, hydrateUserFromApi, refreshAccessToken]);

  const loginSuccess = useCallback(async (newToken: string, newUser: AuthUser, refreshToken?: string | null) => {
    loginInFlightRef.current = true;
    try {
      setAuthToken(newToken);
      setToken(newToken);
      setUser(newUser);
      setAuthReady(true);
      const supabase = getSupabaseClient();
      if (supabase && newToken && refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: newToken,
          refresh_token: refreshToken,
        });
        if (!error && data?.session?.access_token) {
          setAuthToken(data.session.access_token);
          setToken(data.session.access_token);
        }
      } else if (newToken) {
        try {
          localStorage.setItem('edulearn_local_token', newToken);
        } catch {
          // ignore
        }
      }
      try {
        authBroadcastRef.current?.postMessage({ type: 'LOGIN', userId: newUser.id });
      } catch {
        // ignore
      }
    } finally {
      loginInFlightRef.current = false;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const activeTok = await ensureValidToken();
    if (!activeTok) return;
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
      setUser(res.user);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        clearLocalSessionState();
      }
    }
  }, [ensureValidToken, clearLocalSessionState]);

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
    clearLocalSessionState();
    try {
      authBroadcastRef.current?.postMessage({ type: 'LOGOUT' });
    } catch {
      // ignore
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, [clearLocalSessionState]);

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
