import React, { useRef, useState } from 'react';
import { Check, KeyRound, Languages, LogOut, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { CUSTOMER_LANGUAGE_OPTIONS } from '../i18n/types';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
import { updatePassword } from '../services/auth';

interface SettingsModalProps {
  onClose: () => void;
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const { user, profile, logout } = useAuth();
  const { lang, setLang, tc } = useCustomerI18n();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newPasswordInputRef = useRef<HTMLInputElement | null>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement | null>(null);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (newPassword.length < 6) {
      setError(tc('settingsPasswordTooShort'));
      focusFieldAndScroll(newPasswordInputRef.current);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(tc('settingsPasswordMismatch'));
      focusFieldAndScroll(confirmPasswordInputRef.current);
      return;
    }

    setSaving(true);
    try {
      await updatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setMessage(tc('settingsPasswordUpdated'));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : tc('genericActionFailed')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    onClose();
  };

  return (
    <div
      className="fixed vv-overlay z-50 bg-black/45 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={user ? 'Account Settings' : 'Settings'}
    >
      <div
        className="w-full md:max-w-md bg-white rounded-t-3xl md:rounded-2xl max-h-[min(90dvh,calc(var(--vvh,100dvh)-0.75rem))] overflow-y-auto overscroll-contain p-4 min-[360px]:p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:p-6 space-y-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#111827]">
              {user ? 'Account Settings' : 'Settings'}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              {tc('settingsDescription')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Customer / Visitor Language Selector (English & Somali only) */}
        <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3.5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#111827]">
            <Languages className="w-4 h-4 text-[#D90429]" />
            <span>{tc('settingsLanguageTitle')}</span>
          </div>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {tc('settingsLanguageDesc')}
          </p>

          <div className="grid grid-cols-2 gap-2">
            {CUSTOMER_LANGUAGE_OPTIONS.map((opt) => {
              const selected = lang === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setLang(opt.value)}
                  aria-pressed={selected}
                  className={`min-h-[44px] px-3 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 ${
                    selected
                      ? 'border-[#D90429] bg-[#FEF2F2] text-[#111827]'
                      : 'border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-[#374151]'
                  }`}
                >
                  <span className="font-display text-sm font-bold">
                    {opt.nativeLabel}
                  </span>
                  {selected && (
                    <span className="w-5 h-5 rounded-full bg-[#D90429] text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="text-[11px] text-[#6B7280]">
            {tc('settingsLanguageSavedHint')}
          </p>
        </div>

        {user ? (
          <>
            <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3.5 space-y-1">
              <p className="text-xs text-[#6B7280]">{tc('settingsSignedInAs')}</p>
              <p className="font-display text-sm font-bold text-[#111827]">
                {profile?.username || 'Player'}
              </p>
              <p className="text-xs text-[#6B7280]">{user.email}</p>
            </div>

            <form
              onSubmit={(e) => void handlePasswordChange(e)}
              className="space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#111827]">
                <KeyRound className="w-4 h-4 text-[#6B7280]" />
                <span>Change Password</span>
              </div>
              <p className="text-[11px] text-[#6B7280]">
                {tc('settingsPasswordHint')}
              </p>

              <input
                ref={newPasswordInputRef}
                type="password"
                minLength={6}
                enterKeyHint="next"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    nextTarget: confirmPasswordInputRef.current,
                  })
                }
                placeholder={tc('settingsPasswordPlaceholderNew')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.1] text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
              />

              <input
                ref={confirmPasswordInputRef}
                type="password"
                minLength={6}
                enterKeyHint="done"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={tc('settingsPasswordPlaceholderConfirm')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.1] text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
              />

              {error && (
                <p className="text-xs text-[#D90429]" role="alert">
                  {error}
                </p>
              )}
              {message && (
                <p className="text-xs text-emerald-700" role="status">
                  {message}
                </p>
              )}

              <button
                type="submit"
                disabled={saving || !newPassword}
                className="w-full min-h-[42px] rounded-xl bg-[#111827] hover:bg-black text-white text-sm font-semibold disabled:opacity-45"
              >
                {saving ? 'Updating...' : 'Update Password'}
              </button>
            </form>

            <div className="pt-2 border-t border-black/[0.06] space-y-2">
              <p className="text-[11px] text-[#6B7280]">
                {tc('settingsLogoutDesc')}
              </p>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="w-full min-h-[44px] rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#D90429] text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Log Out</span>
              </button>
            </div>
          </>
        ) : (
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3.5 space-y-2">
            <p className="text-xs text-[#6B7280] leading-relaxed">
              {tc('settingsGuestNote')}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[40px] rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-semibold"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
