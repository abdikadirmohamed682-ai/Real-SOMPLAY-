import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import type { CustomerLanguage } from '../i18n/types';
import { requireSupabase, supabase } from '../lib/supabase';

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmailFormat(email: string): boolean {
  return EMAIL_FORMAT_REGEX.test(email.trim());
}

function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed')
  );
}

export function formatAuthError(
  err: unknown,
  fallback: string,
  lang: CustomerLanguage = 'en'
): string {
  if (isNetworkError(err)) {
    return lang === 'so'
      ? 'Khalad dhanka internet-ka ah ayaa dhacay. Fadlan hubi khadkaaga oo isku day mar kale.'
      : 'Network error. Please check your internet connection and try again.';
  }
  if (err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export async function signUpWithEmail(params: {
  email: string;
  password: string;
}): Promise<{ user: User | null; session: Session | null }> {
  const client = requireSupabase();
  const cleanEmail = params.email.trim();

  if (!isValidEmailFormat(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }

  if (params.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const { data, error } = await client.auth.signUp({
    email: cleanEmail,
    password: params.password,
    options: {
      data: {
        profile_completed: false,
      },
    },
  });

  if (error) throw error;

  if (
    data.user &&
    Array.isArray(data.user.identities) &&
    data.user.identities.length === 0
  ) {
    throw new Error(
      'An account with this email already exists. Please log in instead.'
    );
  }

  if (data.session && data.user) {
    return { user: data.user, session: data.session };
  }

  // Fallback: immediately sign in if signUp created the user without returning a session
  const signInResult = await client.auth.signInWithPassword({
    email: cleanEmail,
    password: params.password,
  });

  if (signInResult.error) throw signInResult.error;

  return {
    user: signInResult.data.user,
    session: signInResult.data.session,
  };
}

export async function signInWithEmail(params: {
  email: string;
  password: string;
}): Promise<{ user: User | null; session: Session | null }> {
  const client = requireSupabase();
  const cleanEmail = params.email.trim();

  if (!isValidEmailFormat(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: cleanEmail,
    password: params.password,
  });

  if (error) throw error;
  return { user: data.user, session: data.session };
}

export async function signOut(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function getPasswordResetRedirectUrl(): string {
  const configuredAppUrl = (import.meta.env.VITE_APP_URL || '').trim();
  const injectedAppUrl = (import.meta.env.VITE_DEV_APP_URL || '').trim();
  const windowOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  let baseOrigin = windowOrigin;

  if (configuredAppUrl && /^https?:\/\//i.test(configuredAppUrl)) {
    baseOrigin = configuredAppUrl;
  } else if (
    (!windowOrigin || isLoopbackOrigin(windowOrigin)) &&
    injectedAppUrl &&
    /^https?:\/\//i.test(injectedAppUrl)
  ) {
    baseOrigin = injectedAppUrl;
  }

  const redirectUrl = new URL(baseOrigin || 'http://localhost:3000');
  redirectUrl.pathname = '/';
  redirectUrl.search = '';
  redirectUrl.hash = '';
  redirectUrl.searchParams.set('mode', 'recovery');
  return redirectUrl.toString();
}

export async function sendPasswordResetEmail(email: string): Promise<void> {
  const client = requireSupabase();
  const cleanEmail = email.trim();

  if (!isValidEmailFormat(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }

  const { error } = await client.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo: getPasswordResetRedirectUrl(),
  });
  if (error) throw error;
}

export async function verifyRecoveryTokenHash(
  tokenHash: string
): Promise<Session | null> {
  const client = requireSupabase();
  const { data, error } = await client.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'recovery',
  });
  if (error) throw error;
  return data.session;
}

export async function updatePassword(newPassword: string): Promise<User | null> {
  const client = requireSupabase();
  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }

  const { data: sessionData, error: sessionError } =
    await client.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sessionData.session) {
    throw new Error(
      'Your password recovery session has expired or is invalid. Please request a new recovery link.'
    );
  }

  const { data, error } = await client.auth.updateUser({
    password: newPassword,
  });
  if (error) throw error;
  return data.user;
}

export async function getCurrentSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function subscribeToAuthChanges(
  callback: (event: AuthChangeEvent, session: Session | null) => void
): () => void {
  if (!supabase) return () => {};
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange(callback);
  return () => subscription.unsubscribe();
}
