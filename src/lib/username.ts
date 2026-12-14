import type { CustomerLanguage } from '../i18n/types';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;
export const USERNAME_ALLOWED_REGEX = /^[a-z0-9_]+$/;

export interface UsernameValidationResult {
  valid: boolean;
  normalized: string;
  error: string | null;
}

/**
 * Normalizes a raw username input consistently:
 * trims surrounding whitespace and converts ASCII letters to lowercase
 * so capitalization differences cannot create duplicate identities.
 */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Validates raw username input before submitting or checking availability.
 * Explicitly checks empty input, leading/trailing spaces, min/max length,
 * and allowed characters (`a-z`, `0-9`, `_`).
 */
export function validateUsernameFormat(
  raw: string,
  lang: CustomerLanguage = 'en'
): UsernameValidationResult {
  if (raw.trim().length === 0) {
    return {
      valid: false,
      normalized: '',
      error:
        lang === 'so'
          ? 'Fadlan geli username.'
          : 'Username is required.',
    };
  }

  if (raw !== raw.trim()) {
    return {
      valid: false,
      normalized: normalizeUsername(raw),
      error:
        lang === 'so'
          ? 'Username-ku ma bilaaban karo mana ku dhammaan karo meel bannaan.'
          : 'Username cannot start or end with spaces.',
    };
  }

  const normalized = normalizeUsername(raw);

  if (normalized.length < USERNAME_MIN_LENGTH) {
    return {
      valid: false,
      normalized,
      error:
        lang === 'so'
          ? `Username-ku waa inuu noqdaa ugu yaraan ${USERNAME_MIN_LENGTH} xaraf.`
          : `Username must be at least ${USERNAME_MIN_LENGTH} characters.`,
    };
  }

  if (normalized.length > USERNAME_MAX_LENGTH) {
    return {
      valid: false,
      normalized,
      error:
        lang === 'so'
          ? `Username-ku waa inuu noqdaa ${USERNAME_MAX_LENGTH} xaraf ama ka yar.`
          : `Username must be ${USERNAME_MAX_LENGTH} characters or fewer.`,
    };
  }

  if (!USERNAME_ALLOWED_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error:
        lang === 'so'
          ? 'Isticmaal oo keliya xarfaha yaryar, tirooyinka, iyo calaamadda hoose (_).'
          : 'Use only lowercase letters, numbers, and underscores (_).',
    };
  }

  return {
    valid: true,
    normalized,
    error: null,
  };
}

/**
 * Escapes PostgreSQL LIKE/ILIKE wildcard characters (`\`, `%`, `_`) so
 * underscores in usernames match literally instead of acting as wildcards.
 */
export function escapePostgresLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function fitUsernameLength(candidate: string): string | null {
  const clean = candidate.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (clean.length < USERNAME_MIN_LENGTH) return null;
  if (clean.length <= USERNAME_MAX_LENGTH) return clean;
  return clean.slice(0, USERNAME_MAX_LENGTH);
}

function createSpellingTwist(base: string): string | null {
  if (base.length < 4) return null;

  // Insert/remove underscore when helpful
  if (base.includes('_')) {
    const joined = base.replace(/_/g, '');
    if (joined.length >= USERNAME_MIN_LENGTH && joined !== base) {
      return joined;
    }
  }

  // Slight vowel/character extension near the end (e.g. ahmed -> ahmeed, messi -> messii)
  const chars = base.split('');
  for (let i = chars.length - 1; i >= 1; i -= 1) {
    if ('aeiou'.includes(chars[i]) && chars[i] !== chars[i - 1]) {
      const doubled = `${base.slice(0, i + 1)}${chars[i]}${base.slice(i + 1)}`;
      if (doubled.length <= USERNAME_MAX_LENGTH) return doubled;
      break;
    }
  }

  // Fallback: double the final letter if not already doubled
  const last = base[base.length - 1];
  const prev = base[base.length - 2];
  if (last && last !== '_' && last !== prev) {
    const extended = `${base}${last}`;
    if (extended.length <= USERNAME_MAX_LENGTH) return extended;
  }

  return null;
}

/**
 * Generates recognizable TikTok-style username candidates anchored on the
 * user's entered username (and optional display name). Candidates must still
 * be verified against actual database availability before being displayed.
 */
export function generateUsernameCandidates(
  rawDesired: string,
  options?: { displayName?: string; pass?: number }
): string[] {
  const cleanBase = normalizeUsername(rawDesired).replace(/[^a-z0-9_]/g, '');
  const pass = options?.pass ?? 0;

  let seed = cleanBase;
  if (seed.length < USERNAME_MIN_LENGTH && options?.displayName) {
    seed = options.displayName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
  if (seed.length < USERNAME_MIN_LENGTH) {
    seed = `${seed || 'player'}_fc`;
  }

  const stem = seed.replace(/[0-9_]+$/g, '') || seed;
  const maxStem28 = stem.slice(0, USERNAME_MAX_LENGTH - 2);
  const maxBase26 = seed.slice(0, USERNAME_MAX_LENGTH - 4);
  const maxBase24 = seed.slice(0, USERNAME_MAX_LENGTH - 6);

  const rawList: Array<string | null> = [];

  if (pass === 0) {
    const spellingVariant = createSpellingTwist(seed);
    rawList.push(
      `${maxStem28}1`,
      `${maxStem28}7`,
      `${maxBase26}_1`,
      `${maxStem28}10`,
      spellingVariant,
      `${maxBase26}_fc`,
      `${maxBase26}_gg`,
      `${maxStem28}24`,
      `${maxStem28}99`,
      `its_${maxBase26}`,
      `${maxBase24}_pro`,
      `${maxBase26}_01`,
      `${maxStem28}11`,
      `${maxBase26}_x`
    );

    // If desired username ends in digits (e.g. ahmed7 -> ahmed_7, ahmed77)
    const trailingDigitsMatch = seed.match(/^([a-z0-9_]*?[a-z])(\d{1,4})$/);
    if (trailingDigitsMatch) {
      const [, prefix, digits] = trailingDigitsMatch;
      rawList.splice(
        1,
        0,
        `${prefix}_${digits}`,
        `${prefix}${digits}${digits[digits.length - 1]}`
      );
    }
  } else {
    const startNum = 12 + (pass - 1) * 18;
    for (let i = 0; i < 12; i += 1) {
      const num = startNum + i;
      rawList.push(`${maxStem28}${num}`);
      rawList.push(`${maxBase26}_${num}`);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of rawList) {
    if (!item) continue;
    const fitted = fitUsernameLength(item);
    if (!fitted) continue;
    if (fitted === cleanBase) continue;
    if (!USERNAME_ALLOWED_REGEX.test(fitted)) continue;
    if (seen.has(fitted)) continue;
    seen.add(fitted);
    result.push(fitted);
  }

  return result;
}
