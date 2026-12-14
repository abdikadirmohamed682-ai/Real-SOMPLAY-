import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { UsernameCheckStatus } from '../hooks/useUsernameAvailability';
import { useCustomerI18n } from '../context/LanguageContext';
import { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '../lib/username';

interface UsernameFieldProps {
  id: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (nextValue: string) => void;
  onSelectSuggestion: (username: string) => void;
  status: UsernameCheckStatus;
  message: string | null;
  suggestions: string[];
  loadingSuggestions: boolean;
  onRetryCheck: () => void;
  disabled?: boolean;
  enterKeyHint?: 'next' | 'done';
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

export function UsernameField({
  id,
  inputRef,
  value,
  onChange,
  onSelectSuggestion,
  status,
  message,
  suggestions,
  loadingSuggestions,
  onRetryCheck,
  disabled = false,
  enterKeyHint = 'next',
  onKeyDown,
}: UsernameFieldProps) {
  const { t } = useCustomerI18n();
  const isNegative = status === 'invalid' || status === 'taken';
  const isPositive = status === 'available' || status === 'unchanged';

  const borderClasses = isNegative
    ? 'border-[#D90429] focus-within:border-[#D90429] focus-within:ring-2 focus-within:ring-[#D90429]/15'
    : isPositive
      ? 'border-emerald-500 focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/15'
      : 'border-black/[0.12] focus-within:border-[#D90429] focus-within:ring-2 focus-within:ring-[#D90429]/15';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="block text-xs font-medium text-[#374151]"
        >
          Username <span className="text-[#D90429]">*</span>
        </label>
        <span className="text-[11px] text-[#6B7280] tabular-nums">
          {value.trim().length}/{USERNAME_MAX_LENGTH}
        </span>
      </div>

      <div
        className={`flex items-center min-h-[48px] rounded-xl border bg-white px-3.5 transition-colors ${borderClasses}`}
      >
        <span
          aria-hidden="true"
          className="text-sm font-semibold text-[#6B7280] select-none pr-1"
        >
          @
        </span>
        <input
          ref={inputRef}
          id={id}
          type="text"
          required
          minLength={USERNAME_MIN_LENGTH}
          maxLength={USERNAME_MAX_LENGTH}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="username"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value.toLowerCase())}
          onKeyDown={onKeyDown}
          placeholder="your_username"
          aria-invalid={isNegative || status === 'error'}
          aria-describedby={`${id}-feedback`}
          className="w-full min-h-[44px] bg-transparent text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none disabled:opacity-60"
        />
        <div className="shrink-0 pl-2 flex items-center">
          {status === 'checking' && (
            <Loader2
              className="w-4 h-4 text-[#6B7280] animate-spin"
              aria-hidden="true"
            />
          )}
          {isPositive && (
            <CheckCircle2
              className="w-4 h-4 text-emerald-600"
              aria-hidden="true"
            />
          )}
          {isNegative && (
            <XCircle
              className="w-4 h-4 text-[#D90429]"
              aria-hidden="true"
            />
          )}
          {status === 'error' && (
            <AlertCircle
              className="w-4 h-4 text-amber-600"
              aria-hidden="true"
            />
          )}
        </div>
      </div>

      <div id={`${id}-feedback`} aria-live="polite" className="min-h-[18px]">
        {status === 'idle' && (
          <p className="text-[11px] text-[#6B7280]">
            {t('usernameRuleHint')}
          </p>
        )}

        {status === 'checking' && message && (
          <p className="text-xs text-[#6B7280] flex items-center gap-1.5">
            <span>{message}</span>
          </p>
        )}

        {(status === 'available' || status === 'unchanged') && message && (
          <p
            role="status"
            className="text-xs font-medium text-emerald-700 flex items-center gap-1.5"
          >
            <span>{message}</span>
          </p>
        )}

        {(status === 'invalid' || status === 'taken') && message && (
          <p
            role="alert"
            className="text-xs font-medium text-[#D90429] leading-relaxed"
          >
            {message}
          </p>
        )}

        {status === 'error' && message && (
          <div
            role="alert"
            className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2"
          >
            <span className="text-xs text-amber-900 leading-snug">
              {message}
            </span>
            <button
              type="button"
              onClick={onRetryCheck}
              className="shrink-0 min-h-[34px] px-2.5 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100 inline-flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        )}
      </div>

      {status === 'taken' && (loadingSuggestions || suggestions.length > 0) && (
        <div className="pt-1 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#374151]">
            <span>{t('usernameSuggestionsHeading')}</span>
            {loadingSuggestions && (
              <Loader2 className="w-3 h-3 animate-spin text-[#6B7280]" />
            )}
          </div>
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectSuggestion(suggestion)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-black/[0.12] bg-[#F8F9FA] hover:bg-[#111827] hover:text-white hover:border-[#111827] text-xs font-semibold text-[#111827] whitespace-nowrap transition-colors disabled:opacity-50"
                >
                  @{suggestion}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
