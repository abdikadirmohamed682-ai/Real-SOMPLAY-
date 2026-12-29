import { SITE_ORIGIN } from './seo';
import {
  recordInfluencerVisit,
  type RecordInfluencerVisitResult,
} from '../services/influencers';

// Reuses the existing browser visitor key from storeManagement.ts when valid
// so existing site_visits tracking remains completely unaffected.
const VISITOR_KEY_STORAGE = 'somplay_visitor_anon_key';
// Session-scoped key stored strictly in sessionStorage so refreshes within
// the same tab keep the same key and are never recounted as a new visit.
const REFERRAL_SESSION_KEY_STORAGE = 'somplay_referral_session_key';

const OPAQUE_KEY_REGEX = /^[A-Za-z0-9_-]{12,128}$/;
const REFERRAL_CODE_REGEX = /^[A-Za-z0-9_-]{3,32}$/;

// In-memory guard only to avoid duplicate in-flight RPC calls during strict renders
const inFlightVisitKeys = new Set<string>();

function generateOpaqueKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const timestamp = Date.now().toString(36);
  const randA = Math.random().toString(36).slice(2, 12);
  const randB = Math.random().toString(36).slice(2, 12);
  return `${timestamp}_${randA}${randB}`.slice(0, 64);
}

function sanitizeLandingPath(rawPath: string | undefined): string {
  const trimmed = (rawPath ?? '/').trim();
  if (!trimmed) return '/';
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return normalized.slice(0, 200);
}

export function getOrCreateReferralVisitorKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const existing = window.localStorage.getItem(VISITOR_KEY_STORAGE);
    if (existing && OPAQUE_KEY_REGEX.test(existing)) {
      return existing;
    }
    const generated = generateOpaqueKey();
    window.localStorage.setItem(VISITOR_KEY_STORAGE, generated);
    return generated;
  } catch {
    return '';
  }
}

export function getOrCreateReferralSessionKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const existing = window.sessionStorage.getItem(REFERRAL_SESSION_KEY_STORAGE);
    if (existing && OPAQUE_KEY_REGEX.test(existing)) {
      return existing;
    }
    const generated = generateOpaqueKey();
    window.sessionStorage.setItem(REFERRAL_SESSION_KEY_STORAGE, generated);
    return generated;
  } catch {
    return '';
  }
}

export function readReferralCodeFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('ref');
    if (!raw) return null;
    const cleaned = raw.trim();
    return REFERRAL_CODE_REGEX.test(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
}

export function buildInfluencerReferralUrl(referralCode: string): string {
  const cleaned = referralCode.trim();
  if (!cleaned) return SITE_ORIGIN;
  return `${SITE_ORIGIN}/?ref=${encodeURIComponent(cleaned)}`;
}

// Sends the visit directly to Supabase where First-Touch (7-day window) and
// refresh deduplication (unique influencer_id + session_key) are enforced.
// Zero attribution state, stats, or expiry values are stored locally.
export async function recordReferralVisitFromUrl(): Promise<RecordInfluencerVisitResult | null> {
  if (typeof window === 'undefined') return null;

  const referralCode = readReferralCodeFromUrl();
  if (!referralCode) return null;

  const visitorKey = getOrCreateReferralVisitorKey();
  const sessionKey = getOrCreateReferralSessionKey();
  if (!visitorKey || !sessionKey) return null;

  const dedupToken = `${referralCode.toLowerCase()}:${sessionKey}`;
  if (inFlightVisitKeys.has(dedupToken)) return null;

  inFlightVisitKeys.add(dedupToken);
  try {
    return await recordInfluencerVisit({
      referralCode,
      visitorKey,
      sessionKey,
      landingPath: sanitizeLandingPath(window.location.pathname),
    });
  } catch {
    // Silent non-blocking tracking call
    return null;
  } finally {
    inFlightVisitKeys.delete(dedupToken);
  }
}
