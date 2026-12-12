import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { SomplayLogo } from '../components/SomplayLogo';
import { useAuth } from '../context/AuthContext';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
import {
  clearAuthCallbackUrlParams,
  isSupabaseConfigured,
} from '../lib/supabase';
import {
  formatAuthError,
  isValidEmailFormat,
  sendPasswordResetEmail,
  signInWithEmail,
  signUpWithEmail,
  updatePassword,
} from '../services/auth';

type AuthMode = 'login' | 'signup' | 'forgot' | 'recovery';

export function AuthPage() {
  const {
    user,
    isAdmin,
    isPasswordRecovery,
    recoveryError,
    clearPasswordRecovery,
    establishSession,
    refreshProfile,
  } = useAuth();
  const [mode, setMode] = useState<AuthMode>(
    isPasswordRecovery ? 'recovery' : 'login'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [recoveryCompleted, setRecoveryCompleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isPasswordRecovery && !recoveryCompleted) {
      setMode('recovery');
    }
  }, [isPasswordRecovery, recoveryCompleted]);

  const activeMode: AuthMode = mode;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setRecoveryCompleted(false);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setError('Authentication is not configured.');
      return;
    }

    setError(null);
    setNotice(null);
    setSubmitting(true);

    try {
      if (activeMode === 'login') {
        if (!isValidEmailFormat(email)) {
          focusFieldAndScroll(emailInputRef.current);
          throw new Error('Please enter a valid email address.');
        }
        const result = await signInWithEmail({ email, password });
        if (result.session && result.user) {
          await establishSession(result.session);
        }
      } else if (activeMode === 'signup') {
        if (!isValidEmailFormat(email)) {
          focusFieldAndScroll(emailInputRef.current);
          throw new Error('Please enter a valid email address.');
        }
        if (password.length < 6) {
          focusFieldAndScroll(passwordInputRef.current);
          throw new Error('Password must be at least 6 characters.');
        }
        const result = await signUpWithEmail({ email, password });
        if (result.session && result.user) {
          await establishSession(result.session);
        }
      } else if (activeMode === 'forgot') {
        if (!isValidEmailFormat(email)) {
          focusFieldAndScroll(emailInputRef.current);
          throw new Error('Please enter a valid email address.');
        }
        await sendPasswordResetEmail(email);
        setNotice(
          `Password recovery link sent to ${email.trim()}. Open the link in your inbox (or Spam folder) to set a new password.`
        );
      } else if (activeMode === 'recovery') {
        if (password.length < 6) {
          focusFieldAndScroll(passwordInputRef.current);
          throw new Error('New password must be at least 6 characters.');
        }
        if (password !== confirmPassword) {
          focusFieldAndScroll(confirmPasswordInputRef.current);
          throw new Error('Passwords do not match.');
        }
        await updatePassword(password);
        clearAuthCallbackUrlParams();
        await refreshProfile();
        setPassword('');
        setConfirmPassword('');
        setRecoveryCompleted(true);
        setNotice(
          'Your password has been updated on your existing account and you are now signed in.'
        );
      }
    } catch (err) {
      setError(formatAuthError(err, 'Authentication failed. Try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const visibleError = error ?? (activeMode === 'recovery' ? recoveryError : null);

  return (
    <div className="min-h-[100dvh] w-full bg-white sm:bg-[#F8F9FA] flex flex-col justify-center px-4 min-[360px]:px-5 py-6 sm:py-8 pt-safe pb-[calc(2rem+env(safe-area-inset-bottom,0px))]">
      <div className="w-full max-w-[420px] mx-auto space-y-6">
        <div className="flex justify-center">
          <SomplayLogo />
        </div>

        <div className="bg-white sm:rounded-2xl sm:border sm:border-black/[0.06] sm:shadow-[0_4px_24px_rgba(0,0,0,0.04)] sm:p-8 space-y-5">
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
              {activeMode === 'login'
                ? 'Log In'
                : activeMode === 'signup'
                  ? 'Create Account'
                  : activeMode === 'forgot'
                    ? 'Reset Password'
                    : recoveryCompleted
                      ? 'Password Updated'
                      : 'Set New Password'}
            </h1>
            <p className="text-sm text-[#6B7280]">
              {activeMode === 'login'
                ? 'Welcome back to SOMPLAY.'
                : activeMode === 'signup'
                  ? 'Enter your email and password to get started.'
                  : activeMode === 'forgot'
                    ? 'Enter your account email to receive a recovery link.'
                    : recoveryCompleted
                      ? `Signed in${user?.email ? ` as ${user.email}` : ''}.`
                      : user?.email
                        ? `Choose a new password for ${user.email}.`
                        : 'Choose a new password for your SOMPLAY account.'}
            </p>
          </div>

          {visibleError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              <p className="leading-relaxed">{visibleError}</p>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800 flex items-start gap-2"
            >
              {recoveryCompleted && (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              )}
              <span>{notice}</span>
            </div>
          )}

          {activeMode === 'recovery' && recoveryCompleted ? (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={clearPasswordRecovery}
                className="w-full min-h-[48px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors"
              >
                {isAdmin ? 'Continue to Admin Dashboard' : 'Continue to SOMPLAY'}
              </button>
            </div>
          ) : activeMode === 'recovery' && !user ? (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => switchMode('forgot')}
                className="w-full min-h-[48px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors"
              >
                Request New Recovery Link
              </button>
              <button
                type="button"
                onClick={clearPasswordRecovery}
                className="w-full min-h-[42px] rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold transition-colors"
              >
                Back to SOMPLAY
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {activeMode !== 'recovery' && (
                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-medium text-[#374151] mb-1.5"
                  >
                    Email
                  </label>
                  <input
                    ref={emailInputRef}
                    id="auth-email"
                    type="email"
                    required
                    enterKeyHint={activeMode === 'forgot' ? 'go' : 'next'}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => {
                      if (activeMode !== 'forgot') {
                        handleSequentialFieldKeyDown(e, {
                          nextTarget: passwordInputRef.current,
                        });
                      }
                    }}
                    placeholder="name@example.com"
                    className="w-full min-h-[48px] px-4 rounded-xl border border-black/[0.12] bg-white text-base sm:text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429] transition-colors"
                  />
                </div>
              )}

              {activeMode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-medium text-[#374151]"
                    >
                      {activeMode === 'recovery' ? 'New Password' : 'Password'}
                    </label>
                    {activeMode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-medium text-[#6B7280] hover:text-[#D90429] transition-colors"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      ref={passwordInputRef}
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      enterKeyHint={activeMode === 'recovery' ? 'next' : 'done'}
                      autoComplete={
                        activeMode === 'login'
                          ? 'current-password'
                          : 'new-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={(e) => {
                        if (activeMode === 'recovery') {
                          handleSequentialFieldKeyDown(e, {
                            nextTarget: confirmPasswordInputRef.current,
                          });
                        }
                      }}
                      placeholder="Minimum 6 characters"
                      className="w-full min-h-[48px] pl-4 pr-11 rounded-xl border border-black/[0.12] bg-white text-base sm:text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#6B7280] hover:text-[#111827] transition-colors"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {activeMode === 'recovery' && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-medium text-[#374151] mb-1.5"
                  >
                    Confirm New Password
                  </label>
                  <input
                    ref={confirmPasswordInputRef}
                    id="auth-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    enterKeyHint="done"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full min-h-[48px] px-4 rounded-xl border border-black/[0.12] bg-white text-base sm:text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429] transition-colors"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors disabled:opacity-50"
              >
                {submitting
                  ? 'Please wait...'
                  : activeMode === 'login'
                    ? 'Log In'
                    : activeMode === 'signup'
                      ? 'Create Account'
                      : activeMode === 'forgot'
                        ? 'Send Recovery Link'
                        : 'Update Password'}
              </button>
            </form>
          )}

          {activeMode === 'recovery' && !recoveryCompleted && user && (
            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={() => switchMode('forgot')}
                className="font-medium text-[#6B7280] hover:text-[#D90429] transition-colors"
              >
                Request new link
              </button>
              <button
                type="button"
                onClick={clearPasswordRecovery}
                className="font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
              >
                Cancel
              </button>
            </div>
          )}

          {activeMode === 'login' && (
            <p className="text-center text-xs text-[#6B7280]">
              Don&apos;t have an account?{' '}
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className="font-semibold text-[#D90429] hover:underline"
              >
                Create Account
              </button>
            </p>
          )}

          {activeMode === 'signup' && (
            <p className="text-center text-xs text-[#6B7280]">
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="font-semibold text-[#D90429] hover:underline"
              >
                Log In
              </button>
            </p>
          )}

          {activeMode === 'forgot' && (
            <button
              type="button"
              onClick={() => {
                if (isPasswordRecovery) {
                  clearPasswordRecovery();
                } else {
                  switchMode('login');
                }
              }}
              className="w-full min-h-[40px] text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
            >
              {isPasswordRecovery ? 'Back to SOMPLAY' : 'Back to Log In'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
