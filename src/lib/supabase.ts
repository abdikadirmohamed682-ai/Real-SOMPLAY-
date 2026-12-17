import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface InitialAuthCallbackInfo {
  isRecoveryUrl: boolean;
  hasUrlTokens: boolean;
  tokenHash: string | null;
  otpType: string | null;
  errorDescription: string | null;
}

function readInitialAuthCallbackInfo(): InitialAuthCallbackInfo {
  if (typeof window === 'undefined') {
    return {
      isRecoveryUrl: false,
      hasUrlTokens: false,
      tokenHash: null,
      otpType: null,
      errorDescription: null,
    };
  }

  const searchParams = new URLSearchParams(window.location.search);
  const rawHash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hashParams = new URLSearchParams(rawHash);

  const modeParam = searchParams.get('mode');
  const typeParam = hashParams.get('type') ?? searchParams.get('type');
  const tokenHash = searchParams.get('token_hash');
  const errorDescription =
    hashParams.get('error_description') ??
    searchParams.get('error_description') ??
    hashParams.get('error') ??
    searchParams.get('error');

  const hasUrlTokens = Boolean(
    hashParams.get('access_token') ||
      searchParams.get('code') ||
      tokenHash
  );

  return {
    isRecoveryUrl: typeParam === 'recovery' || modeParam === 'recovery',
    hasUrlTokens,
    tokenHash,
    otpType: typeParam,
    errorDescription,
  };
}

export const initialAuthCallbackInfo: InitialAuthCallbackInfo =
  readInitialAuthCallbackInfo();

export function clearAuthCallbackUrlParams(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  let changed = false;

  for (const key of [
    'mode',
    'code',
    'token_hash',
    'type',
    'error',
    'error_code',
    'error_description',
  ]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }

  if (
    url.hash.includes('access_token=') ||
    url.hash.includes('type=recovery') ||
    url.hash.includes('error=')
  ) {
    url.hash = '';
    changed = true;
  }

  if (changed) {
    window.history.replaceState(
      {},
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
  }
}

const rawUrl = import.meta.env?.VITE_SUPABASE_URL as string | undefined;
const rawAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined;

const supabaseUrl = rawUrl?.trim() ?? '';
const supabaseAnonKey = rawAnonKey?.trim() ?? '';

export const missingSupabaseVars: string[] = [
  ...(supabaseUrl ? [] : ['VITE_SUPABASE_URL']),
  ...(supabaseAnonKey ? [] : ['VITE_SUPABASE_ANON_KEY']),
];

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'implicit',
      },
    })
  : null;

export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      `Supabase is not configured. Missing environment variables: ${missingSupabaseVars.join(', ')}.`
    );
  }
  return supabase;
}

let realtimeChannelCounter = 0;

export function createRealtimeChannelName(prefix: string): string {
  realtimeChannelCounter += 1;
  return `${prefix}:${realtimeChannelCounter}`;
}
