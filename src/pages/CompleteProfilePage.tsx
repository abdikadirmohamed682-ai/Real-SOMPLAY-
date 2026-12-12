import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, LogOut, Trash2 } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ProfileImageCropModal } from '../components/ProfileImageCropModal';
import { SomplayLogo } from '../components/SomplayLogo';
import { UsernameField } from '../components/UsernameField';
import { useAuth } from '../context/AuthContext';
import { useUsernameAvailability } from '../hooks/useUsernameAvailability';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
import {
  completeUserProfile,
  formatProfileError,
  isDatabaseUniqueViolation,
  UsernameTakenError,
} from '../services/profiles';
import { uploadAvatarImage } from '../services/storage';

interface CompleteProfilePageProps {
  onCompleted?: () => void;
}

export function CompleteProfilePage({ onCompleted }: CompleteProfilePageProps) {
  const { user, profile, refreshProfile, logout } = useAuth();

  const [displayName, setDisplayName] = useState(
    () => profile?.full_name?.trim() || ''
  );
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState(() => profile?.bio?.trim() || '');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(
    () => profile?.avatar_url ?? null
  );
  const [cropSession, setCropSession] = useState<{
    open: boolean;
    file: File | null;
  }>({ open: false, file: null });
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const displayNameInputRef = useRef<HTMLInputElement | null>(null);
  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const bioInputRef = useRef<HTMLTextAreaElement | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const uploadedAvatarCacheRef = useRef<{
    file: File;
    url: string;
  } | null>(null);

  const registerBlobUrl = useCallback((url: string) => {
    if (url.startsWith('blob:')) {
      blobUrlsRef.current.push(url);
    }
  }, []);

  const revokeBlobUrls = useCallback(() => {
    for (const url of blobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      revokeBlobUrls();
    };
  }, [revokeBlobUrls]);

  const usernameCheck = useUsernameAvailability({
    value: username,
    displayName,
    excludeUserId: user?.id ?? null,
    enabled: Boolean(user),
  });

  const handleSelectAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setFormError('Please select a JPEG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Profile picture must be 5 MB or smaller.');
      return;
    }
    setFormError(null);
    setCropSession({ open: true, file });
  };

  const handleConfirmCrop = (result: {
    croppedFile: File;
    previewUrl: string;
  }) => {
    registerBlobUrl(result.previewUrl);
    uploadedAvatarCacheRef.current = null;
    setAvatarFile(result.croppedFile);
    setAvatarPreview(result.previewUrl);
    setCropSession({ open: false, file: null });
  };

  const handleRemoveAvatar = () => {
    uploadedAvatarCacheRef.current = null;
    setAvatarFile(null);
    setAvatarPreview(null);
  };

  const handleSelectSuggestion = (suggested: string) => {
    setFormError(null);
    setUsername(suggested);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || saving) return;

    setFormError(null);

    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setFormError('Please enter your display name.');
      focusFieldAndScroll(displayNameInputRef.current);
      return;
    }

    const verified = await usernameCheck.verifyBeforeSubmit();
    if (!verified.ok) {
      focusFieldAndScroll(usernameInputRef.current);
      return;
    }

    setSaving(true);
    try {
      let finalAvatarUrl: string | null = profile?.avatar_url ?? null;
      if (avatarFile) {
        if (uploadedAvatarCacheRef.current?.file === avatarFile) {
          finalAvatarUrl = uploadedAvatarCacheRef.current.url;
        } else {
          finalAvatarUrl = await uploadAvatarImage(user.id, avatarFile);
          uploadedAvatarCacheRef.current = {
            file: avatarFile,
            url: finalAvatarUrl,
          };
        }
      } else if (avatarPreview === null) {
        finalAvatarUrl = null;
      }

      await completeUserProfile({
        userId: user.id,
        fullName: trimmedName,
        username: verified.normalized,
        bio: bio.trim(),
        avatarUrl: finalAvatarUrl,
      });

      await refreshProfile();
      revokeBlobUrls();
      onCompleted?.();
    } catch (err) {
      if (err instanceof UsernameTakenError || isDatabaseUniqueViolation(err)) {
        await usernameCheck.markTakenFromServerRace(verified.normalized);
        focusFieldAndScroll(usernameInputRef.current);
      } else {
        setFormError(
          formatProfileError(
            err,
            'Unable to save your profile right now. Please try again.'
          )
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    if (saving || signingOut) return;
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#F8F9FA] text-[#111827] flex flex-col">
      {/* Original Header Positioning with SOMPLAY Logo */}
      <header className="sticky top-0 z-30 bg-white border-b border-black/[0.06] pt-safe">
        <div className="max-w-3xl mx-auto h-14 px-3.5 min-[360px]:px-4 sm:px-6 flex items-center justify-between gap-3">
          <SomplayLogo />
          <button
            type="button"
            disabled={saving || signingOut}
            onClick={() => void handleLogout()}
            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            <span>{signingOut ? 'Signing out...' : 'Log Out'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full flex flex-col justify-start sm:justify-center px-3.5 min-[360px]:px-4 py-5 sm:py-8 pb-[calc(2rem+env(safe-area-inset-bottom,0px))]">
        <div className="w-full max-w-lg mx-auto bg-white rounded-2xl border border-black/[0.06] shadow-[0_4px_24px_rgba(0,0,0,0.04)] p-4 min-[360px]:p-5 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#111827] tracking-tight">
              Complete Your Profile
            </h1>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Set up your SOMPLAY display name, unique username, and profile
              picture before entering the community.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
            {/* A. Profile Picture (Circular Crop + Silhouette Placeholder) */}
            <div className="flex items-center gap-4 pt-1">
              <Avatar
                src={avatarPreview}
                name={displayName || username || 'Player'}
                size="xl"
              />
              <div className="space-y-1.5 min-w-0">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleSelectAvatar}
                  className="hidden"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => avatarInputRef.current?.click()}
                    className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-[#F8F9FA] hover:bg-[#F1F3F5] text-xs font-semibold text-[#111827] inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{avatarPreview ? 'Change Photo' : 'Upload Photo'}</span>
                  </button>
                  {avatarPreview && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleRemoveAvatar}
                      aria-label="Remove selected photo"
                      className="min-h-[44px] px-3 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#6B7280] hover:text-[#D90429] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[#6B7280]">
                  Optional · Circular 1:1 crop · Up to 5 MB
                </p>
              </div>
            </div>

            {/* B. Display Name (Required) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="setup-display-name"
                  className="block text-xs font-medium text-[#374151]"
                >
                  Display Name <span className="text-[#D90429]">*</span>
                </label>
                <span className="text-[11px] text-[#6B7280] tabular-nums">
                  {displayName.trim().length}/50
                </span>
              </div>
              <input
                ref={displayNameInputRef}
                id="setup-display-name"
                type="text"
                required
                maxLength={50}
                enterKeyHint="next"
                autoComplete="name"
                disabled={saving}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (formError) setFormError(null);
                }}
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    nextTarget: usernameInputRef.current,
                  })
                }
                placeholder="How players see you on SOMPLAY"
                className="w-full min-h-[48px] px-4 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/15 focus:border-[#D90429] transition-colors disabled:opacity-60"
              />
            </div>

            {/* C & D. Unique Username + Verified Available Suggestions */}
            <UsernameField
              id="setup-username"
              inputRef={usernameInputRef}
              value={username}
              onChange={(nextVal) => {
                setUsername(nextVal);
                if (formError) setFormError(null);
              }}
              onSelectSuggestion={handleSelectSuggestion}
              status={usernameCheck.status}
              message={usernameCheck.message}
              suggestions={usernameCheck.suggestions}
              loadingSuggestions={usernameCheck.loadingSuggestions}
              onRetryCheck={usernameCheck.retry}
              disabled={saving}
              enterKeyHint="next"
              onKeyDown={(e) =>
                handleSequentialFieldKeyDown(e, {
                  nextTarget: bioInputRef.current,
                })
              }
            />

            {/* E. Bio (Optional) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="setup-bio"
                  className="block text-xs font-medium text-[#374151]"
                >
                  Bio{' '}
                  <span className="text-[#6B7280] font-normal">(Optional)</span>
                </label>
                <span className="text-[11px] text-[#6B7280] tabular-nums">
                  {bio.trim().length}/160
                </span>
              </div>
              <textarea
                ref={bioInputRef}
                id="setup-bio"
                rows={3}
                maxLength={160}
                enterKeyHint="done"
                disabled={saving}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Tell players about your squad, rank, or playstyle"
                className="w-full px-4 py-3 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/15 focus:border-[#D90429] resize-none transition-colors disabled:opacity-60"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] leading-relaxed"
              >
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[48px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-55"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? 'Saving Profile...' : 'Complete Profile'}</span>
            </button>
          </form>
        </div>
      </main>

      <ProfileImageCropModal
        open={cropSession.open}
        sourceFile={cropSession.file}
        onCancel={() => setCropSession({ open: false, file: null })}
        onConfirm={handleConfirmCrop}
      />
    </div>
  );
}
