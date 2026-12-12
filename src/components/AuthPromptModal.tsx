import React, { useRef, useState } from 'react';
import { ChevronLeft, Eye, EyeOff, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { focusFieldAndScroll, handleSequentialFieldKeyDown } from '../lib/mobileFormNavigation';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  formatAuthError,
  isValidEmailFormat,
  sendPasswordResetEmail,
  signInWithEmail,
  signUpWithEmail,
} from '../services/auth';
import { SomplayLogo } from './SomplayLogo';

export type AuthPromptStep = 'choose' | 'login' | 'signup' | 'forgot';

interface AuthPromptModalProps {
  reason: string;
  initialStep?: AuthPromptStep;
  onClose: () => void;
  onAuthenticated: (
    userId: string,
    options?: { isNewSignup?: boolean }
  ) => void;
}

export function AuthPromptModal({
  reason,
  initialStep = 'choose',
  onClose,
  onAuthenticated,
}: AuthPromptModalProps) {
  const { establishSession } = useAuth();
  const [step, setStep] = useState<AuthPromptStep>(initialStep);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const goToStep = (next: AuthPromptStep) => {
    setStep(next);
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
      if (!isValidEmailFormat(email)) {
        focusFieldAndScroll(emailInputRef.current);
        throw new Error('Please enter a valid email address.');
      }

      if (step === 'login') {
        const res = await signInWithEmail({ email, password });
        if (res.user && res.session) {
          await establishSession(res.session);
          onAuthenticated(res.user.id);
        }
      } else if (step === 'signup') {
        if (password.length < 6) {
          focusFieldAndScroll(passwordInputRef.current);
          throw new Error('Password must be at least 6 characters.');
        }
        const res = await signUpWithEmail({ email, password });
        if (res.session && res.user) {
          await establishSession(res.session);
          onAuthenticated(res.user.id, { isNewSignup: true });
        }
      } else if (step === 'forgot') {
        await sendPasswordResetEmail(email);
        setNotice(
          `Password recovery link sent to ${email.trim()}. Follow the link in your inbox (or Spam folder) to set a new password.`
        );
      }
    } catch (err) {
      setError(formatAuthError(err, 'Authentication failed. Try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed vv-overlay z-50 bg-black/40 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={
        step === 'login'
          ? 'Log In'
          : step === 'signup'
            ? 'Create Account'
            : step === 'forgot'
              ? 'Reset Password'
              : 'Account required'
      }
    >
      <div
        className="w-full md:max-w-[420px] bg-white rounded-t-3xl md:rounded-2xl border border-black/[0.06] max-h-[min(92dvh,calc(var(--vvh,100dvh)-0.75rem))] overflow-y-auto overscroll-contain shadow-[0_20px_50px_rgba(0,0,0,0.12)] px-4 min-[360px]:px-6 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] md:p-8 space-y-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden w-10 h-1 bg-[#E5E7EB] rounded-full mx-auto -mt-1" />

        <div className="flex items-center justify-between gap-2">
          {step === 'forgot' ? (
            <button
              type="button"
              onClick={() => goToStep('login')}
              className="min-h-[40px] -ml-2 px-2 rounded-lg text-sm font-medium text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
          ) : (
            <SomplayLogo />
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] -mr-1.5 flex items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'choose' ? (
          <div className="space-y-6">
            <div className="space-y-1.5">
              <h2 className="font-display text-xl font-bold text-[#111827] tracking-tight">
                Sign in to continue
              </h2>
              <p className="text-sm text-[#6B7280] leading-relaxed">
                Log in or create a SOMPLAY account to {reason}.
              </p>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => goToStep('login')}
                className="w-full min-h-[48px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors"
              >
                Log In
              </button>

              <button
                type="button"
                onClick={() => goToStep('signup')}
                className="w-full min-h-[48px] rounded-xl border border-black/[0.12] bg-white hover:bg-[#F8F9FA] text-[#111827] font-display font-semibold text-sm transition-colors"
              >
                Create Account
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[40px] text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
            >
              Continue browsing as guest
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
                {step === 'login'
                  ? 'Log In'
                  : step === 'signup'
                    ? 'Create Account'
                    : 'Reset Password'}
              </h2>
              <p className="text-sm text-[#6B7280]">
                {step === 'login'
                  ? 'Welcome back to SOMPLAY.'
                  : step === 'signup'
                    ? 'Enter your email and password to get started.'
                    : 'Enter your email address to receive a recovery link.'}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
              >
                <p className="leading-relaxed">{error}</p>
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800"
              >
                {notice}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="modal-auth-email"
                  className="block text-xs font-medium text-[#374151] mb-1.5"
                >
                  Email
                </label>
                <input
                  ref={emailInputRef}
                  id="modal-auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  enterKeyHint={step === 'forgot' ? 'go' : 'next'}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (step !== 'forgot') {
                      handleSequentialFieldKeyDown(e, {
                        nextTarget: passwordInputRef.current,
                      });
                    }
                  }}
                  placeholder="name@example.com"
                  className="w-full min-h-[48px] px-4 rounded-xl border border-black/[0.12] bg-white text-base sm:text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429] transition-colors"
                />
              </div>

              {step !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="modal-auth-password"
                      className="block text-xs font-medium text-[#374151]"
                    >
                      Password
                    </label>
                    {step === 'login' && (
                      <button
                        type="button"
                        onClick={() => goToStep('forgot')}
                        className="text-xs font-medium text-[#6B7280] hover:text-[#D90429] transition-colors"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      ref={passwordInputRef}
                      id="modal-auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      enterKeyHint="done"
                      autoComplete={
                        step === 'login' ? 'current-password' : 'new-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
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

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors disabled:opacity-50"
              >
                {submitting
                  ? 'Please wait...'
                  : step === 'login'
                    ? 'Log In'
                    : step === 'signup'
                      ? 'Create Account'
                      : 'Send Recovery Link'}
              </button>
            </form>

            {step === 'login' && (
              <p className="text-center text-xs text-[#6B7280]">
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={() => goToStep('signup')}
                  className="font-semibold text-[#D90429] hover:underline"
                >
                  Create Account
                </button>
              </p>
            )}

            {step === 'signup' && (
              <p className="text-center text-xs text-[#6B7280]">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => goToStep('login')}
                  className="font-semibold text-[#D90429] hover:underline"
                >
                  Log In
                </button>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
