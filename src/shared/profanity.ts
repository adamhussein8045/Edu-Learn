export interface ModerationTerm {
  id?: string;
  term: string;
  language: 'ar' | 'en' | 'other';
  severity: 'low' | 'medium' | 'high';
  isActive?: boolean;
}

export interface ProfanityFilterOptions {
  enabled?: boolean;
  strictEvasion?: boolean;
}

export interface ProfanityFilterResult {
  cleanedText: string;
  flagged: boolean;
  matchedTerms: string[];
}

export const PROFANITY_MASK = '****';

const HOMOGLYPH_MAP: Record<string, string> = {
  '\u0430': 'a', // Cyrillic а
  '\u0435': 'e', // Cyrillic е
  '\u043E': 'o', // Cyrillic о
  '\u0440': 'p', // Cyrillic р
  '\u0441': 'c', // Cyrillic с
  '\u0445': 'x', // Cyrillic х
  '\u0443': 'y', // Cyrillic у
  '\u0456': 'i', // Cyrillic і
  '\u043A': 'k', // Cyrillic к
  '\u0455': 's', // Cyrillic ѕ
};

const LEET_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '$': 's',
  '5': 's',
  '7': 't',
  '!': 'i',
  '|': 'l',
  '+': 't',
  '8': 'b',
  '9': 'g',
};

const ZERO_WIDTH_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/**
 * Normalizes Arabic diacritics/tatweel/alef variants, zero-width chars, homoglyphs,
 * and English leetspeak/repeated chars for evasion-resistant moderation matching.
 */
export function normalizeForModeration(token: string, collapseRepeats = true): string {
  let s = token.normalize('NFKC').replace(ZERO_WIDTH_REGEX, '').toLowerCase();

  // Map Cyrillic/lookalike homoglyphs
  s = s
    .split('')
    .map((ch) => HOMOGLYPH_MAP[ch] ?? ch)
    .join('');

  // Remove Arabic tatweel & diacritics (harakat + Quranic marks)
  s = s.replace(/[\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/g, '');

  // Normalize Arabic alef/teh/alef maksura/hamza carrier forms
  s = s
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');

  // Map common English leetspeak substitutions when token isn't pure Arabic
  if (!/[\u0600-\u06FF]/.test(s) && /[a-z@$!01345789|+]/i.test(s)) {
    s = s
      .split('')
      .map((ch) => LEET_MAP[ch] ?? ch)
      .join('');
  }

  // Strip internal obfuscation punctuation (e.g. f.u.c.k, f-u_c*k, f/u/c/k)
  s = s.replace(/[._\-*/\\~`^]+/g, '');

  if (collapseRepeats) {
    // Collapse stretched letters like fuuuuuck -> fuck, غبييي -> غبي
    s = s.replace(/(.)\1+/g, '$1');
  }

  return s;
}

function stripOuterDelimiters(part: string): { prefix: string; core: string; suffix: string } {
  const cleanPart = part.replace(ZERO_WIDTH_REGEX, '');
  // Preserve internal @, $, ! when attached to letters (e.g., @$$, sh!t, b!tch)
  const match = cleanPart.match(
    /^([.,?;:"'()\[\]{}«»؟،*_~<>-]*)(.+?)([.,!?;:"'()\[\]{}«»؟،*_~<>-]*)$/
  );
  if (!match) {
    return { prefix: '', core: cleanPart, suffix: '' };
  }
  return {
    prefix: match[1] || '',
    core: match[2] || cleanPart,
    suffix: match[3] || '',
  };
}

/**
 * Checks wildcard censor patterns like `f*ck`, `b*tch`, `sh*t` without matching
 * unrelated symbols or short numeric expressions.
 */
function matchesWildcardTerm(core: string, dictNormalizedSet: Map<string, string>): string | null {
  if (!core.includes('*') || !/[a-z\u0600-\u06FF]/i.test(core)) return null;
  const normalizedWithWildcard = normalizeForModeration(core.replace(/\*/g, '\uE000'), true).replace(
    /\uE000/g,
    '*'
  );
  if (!normalizedWithWildcard.includes('*')) return null;

  const escaped = normalizedWithWildcard
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.{1,2}');
  const regex = new RegExp(`^${escaped}$`);

  for (const [normTerm, rawTerm] of dictNormalizedSet.entries()) {
    if (normTerm.length >= 4 && regex.test(normTerm)) {
      return rawTerm;
    }
  }
  return null;
}

export function filterProfanity(
  text: string,
  dictionary: ModerationTerm[],
  options: ProfanityFilterOptions = {}
): ProfanityFilterResult {
  if (!text || options.enabled === false || dictionary.length === 0) {
    return { cleanedText: text, flagged: false, matchedTerms: [] };
  }

  const strictEvasion = options.strictEvasion !== false;
  const normalizedDict = new Map<string, string>();
  const exactLowerDict = new Map<string, string>();

  for (const entry of dictionary) {
    if (entry.isActive === false) continue;
    const rawTrimmed = entry.term.trim();
    if (!rawTrimmed) continue;
    exactLowerDict.set(rawTrimmed.toLowerCase(), rawTrimmed);
    const norm = normalizeForModeration(rawTrimmed, true);
    // Require >= 3 chars after repeat collapse to prevent false positives like "ass" -> "as"
    if (norm.length >= 3) {
      normalizedDict.set(norm, rawTrimmed);
    }
  }

  if (normalizedDict.size === 0 && exactLowerDict.size === 0) {
    return { cleanedText: text, flagged: false, matchedTerms: [] };
  }

  const matched = new Set<string>();
  const parts = text.split(/(\s+)/);
  const replacedIndices = new Map<number, string>();

  // Pass 1: Detect spaced-letter evasion (e.g. "f u c k", "f . u . c . k", "ك ل ب")
  if (strictEvasion) {
    const wordPositions: Array<{ partIdx: number; norm: string; rawAlphaLen: number }> = [];
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i] || !parts[i].trim()) continue;
      const { core } = stripOuterDelimiters(parts[i]);
      const norm = normalizeForModeration(core, false);
      const rawAlphaLen = norm.length;
      wordPositions.push({ partIdx: i, norm, rawAlphaLen });
    }

    let w = 0;
    while (w < wordPositions.length) {
      if (wordPositions[w].rawAlphaLen === 0 || wordPositions[w].rawAlphaLen > 2) {
        w++;
        continue;
      }

      let matchedEnd = -1;
      let matchedTermRaw = '';
      let combined = '';
      let twoCharChunks = 0;

      for (let end = w; end < Math.min(wordPositions.length, w + 12); end++) {
        const cur = wordPositions[end];
        if (cur.rawAlphaLen === 0 || cur.rawAlphaLen > 2) break;
        if (cur.rawAlphaLen === 2) twoCharChunks++;
        // Require at least mostly 1-char fragments so normal short words like "go to my" don't merge
        if (twoCharChunks > 1) break;

        combined += cur.norm;
        const collapsedCombined = combined.replace(/(.)\1+/g, '$1');
        if (end > w && collapsedCombined.length >= 3 && normalizedDict.has(collapsedCombined)) {
          matchedEnd = end;
          matchedTermRaw = normalizedDict.get(collapsedCombined)!;
        }
      }

      if (matchedEnd > w) {
        matched.add(matchedTermRaw);
        const startPartIdx = wordPositions[w].partIdx;
        const endPartIdx = wordPositions[matchedEnd].partIdx;
        const { prefix } = stripOuterDelimiters(parts[startPartIdx]);
        const { suffix } = stripOuterDelimiters(parts[endPartIdx]);
        replacedIndices.set(startPartIdx, `${prefix}${PROFANITY_MASK}${suffix}`);
        for (let p = startPartIdx + 1; p <= endPartIdx; p++) {
          replacedIndices.set(p, '');
        }
        w = matchedEnd + 1;
        continue;
      }
      w++;
    }
  }

  // Pass 2: Single-token matching (case, leetspeak, repeats, symbols, zero-width, Arabic variants)
  const cleanedParts = parts.map((part, idx) => {
    if (replacedIndices.has(idx)) {
      return replacedIndices.get(idx)!;
    }
    if (!part.trim()) return part;

    const { prefix, core, suffix } = stripOuterDelimiters(part);
    if (!core) return part;

    const coreLower = core.replace(ZERO_WIDTH_REGEX, '').toLowerCase();
    if (exactLowerDict.has(coreLower)) {
      matched.add(exactLowerDict.get(coreLower)!);
      return `${prefix}${PROFANITY_MASK}${suffix}`;
    }

    const normCore = normalizeForModeration(core, true);
    if (normCore.length >= 3 && normalizedDict.has(normCore)) {
      matched.add(normalizedDict.get(normCore)!);
      return `${prefix}${PROFANITY_MASK}${suffix}`;
    }

    if (strictEvasion) {
      const wildcardMatch = matchesWildcardTerm(core, normalizedDict);
      if (wildcardMatch) {
        matched.add(wildcardMatch);
        return `${prefix}${PROFANITY_MASK}${suffix}`;
      }
    }

    return part;
  });

  return {
    cleanedText: cleanedParts.join(''),
    flagged: matched.size > 0,
    matchedTerms: Array.from(matched),
  };
}

export const DEFAULT_MODERATION_DICTIONARY: ModerationTerm[] = [
  { term: 'fuck', language: 'en', severity: 'high', isActive: true },
  { term: 'shit', language: 'en', severity: 'high', isActive: true },
  { term: 'bitch', language: 'en', severity: 'high', isActive: true },
  { term: 'asshole', language: 'en', severity: 'high', isActive: true },
  { term: 'bastard', language: 'en', severity: 'medium', isActive: true },
  { term: 'dick', language: 'en', severity: 'high', isActive: true },
  { term: 'slut', language: 'en', severity: 'high', isActive: true },
  { term: 'whore', language: 'en', severity: 'high', isActive: true },
  { term: 'idiot', language: 'en', severity: 'low', isActive: true },
  { term: 'stupid', language: 'en', severity: 'low', isActive: true },
  { term: 'كلب', language: 'ar', severity: 'medium', isActive: true },
  { term: 'حمار', language: 'ar', severity: 'medium', isActive: true },
  { term: 'غبي', language: 'ar', severity: 'low', isActive: true },
  { term: 'تافه', language: 'ar', severity: 'low', isActive: true },
  { term: 'حقير', language: 'ar', severity: 'high', isActive: true },
  { term: 'وسخ', language: 'ar', severity: 'high', isActive: true },
  { term: 'شرموط', language: 'ar', severity: 'high', isActive: true },
  { term: 'قحبة', language: 'ar', severity: 'high', isActive: true },
  { term: 'متخلف', language: 'ar', severity: 'medium', isActive: true },
  { term: 'لعنة', language: 'ar', severity: 'medium', isActive: true },
];
