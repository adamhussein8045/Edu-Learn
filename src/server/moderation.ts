import { db } from './db';
import { getSupabaseAdmin } from './supabase';
import {
  DEFAULT_MODERATION_DICTIONARY,
  filterProfanity,
  type ModerationTerm,
  type ProfanityFilterResult,
} from '../shared/profanity';

export interface ActiveModerationConfig {
  enabled: boolean;
  strictEvasion: boolean;
  dictionary: ModerationTerm[];
}

interface CachedConfig {
  expiresAt: number;
  config: ActiveModerationConfig;
}

const CACHE_TTL_MS = 10_000;
let cachedConfig: CachedConfig | null = null;

export function invalidateModerationCache(): void {
  cachedConfig = null;
}

function parseBoolSetting(val: unknown, fallback = true): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    if (val === 'false' || val === '0') return false;
    if (val === 'true' || val === '1') return true;
    try {
      const parsed = JSON.parse(val);
      if (typeof parsed === 'boolean') return parsed;
    } catch {
      // ignore
    }
  }
  return fallback;
}

export async function getActiveModerationConfig(): Promise<ActiveModerationConfig> {
  if (cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig.config;
  }

  let enabled = true;
  let strictEvasion = true;
  let dictionary: ModerationTerm[] = [];

  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const [dictRes, settingsRes] = await Promise.all([
        admin.from('moderation_dictionary').select('id, term, language, severity, is_active'),
        admin
          .from('platform_settings')
          .select('key, value_json')
          .in('key', ['profanity_filter_enabled', 'profanity_strict_evasion']),
      ]);

      for (const s of settingsRes.data || []) {
        if (s.key === 'profanity_filter_enabled') enabled = parseBoolSetting(s.value_json, true);
        if (s.key === 'profanity_strict_evasion') strictEvasion = parseBoolSetting(s.value_json, true);
      }

      if (dictRes.data && dictRes.data.length > 0) {
        dictionary = dictRes.data.map((d: Record<string, unknown>) => ({
          id: String(d.id || ''),
          term: String(d.term || ''),
          language: (d.language === 'ar' || d.language === 'en' ? d.language : 'other') as ModerationTerm['language'],
          severity: (d.severity === 'low' || d.severity === 'high' ? d.severity : 'medium') as ModerationTerm['severity'],
          isActive: d.is_active === undefined ? true : Boolean(d.is_active),
        }));
      } else {
        dictionary = DEFAULT_MODERATION_DICTIONARY;
      }
    } catch {
      dictionary = DEFAULT_MODERATION_DICTIONARY;
    }
  } else {
    try {
      const settingRows = db
        .prepare("SELECT key, value_json FROM platform_settings WHERE key IN ('profanity_filter_enabled', 'profanity_strict_evasion')")
        .all() as Array<{ key: string; value_json: string }>;
      for (const s of settingRows) {
        if (s.key === 'profanity_filter_enabled') enabled = parseBoolSetting(s.value_json, true);
        if (s.key === 'profanity_strict_evasion') strictEvasion = parseBoolSetting(s.value_json, true);
      }

      const dictRows = db
        .prepare('SELECT id, term, language, severity, is_active FROM moderation_dictionary')
        .all() as Array<{ id: string; term: string; language: string; severity: string; is_active?: number }>;

      dictionary =
        dictRows.length > 0
          ? dictRows.map((d) => ({
              id: d.id,
              term: d.term,
              language: (d.language === 'ar' || d.language === 'en' ? d.language : 'other') as ModerationTerm['language'],
              severity: (d.severity === 'low' || d.severity === 'high' ? d.severity : 'medium') as ModerationTerm['severity'],
              isActive: d.is_active === undefined ? true : Boolean(d.is_active),
            }))
          : DEFAULT_MODERATION_DICTIONARY;
    } catch {
      dictionary = DEFAULT_MODERATION_DICTIONARY;
    }
  }

  const config: ActiveModerationConfig = { enabled, strictEvasion, dictionary };
  cachedConfig = { config, expiresAt: Date.now() + CACHE_TTL_MS };
  return config;
}

/**
 * Sanitizes any user-generated text before persistence using the active platform dictionary.
 * Never logs raw uncensored offensive terms.
 */
export async function sanitizeUserContent(text: string): Promise<ProfanityFilterResult> {
  if (!text) return { cleanedText: text, flagged: false, matchedTerms: [] };
  const config = await getActiveModerationConfig();
  return filterProfanity(text, config.dictionary, {
    enabled: config.enabled,
    strictEvasion: config.strictEvasion,
  });
}
