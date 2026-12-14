import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  BarChart2,
  ChevronLeft,
  Crop,
  Image as ImageIcon,
  Plus,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { ModalLoadingFallback } from '../components/LoadingFallback';
import type { CropConfirmResult, CropState } from '../components/PostImageCropModal';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
import { createPost } from '../services/posts';

const PostImageCropModal = lazy(() =>
  import('../components/PostImageCropModal').then((m) => ({
    default: m.PostImageCropModal,
  }))
);

interface CreatePostPageProps {
  onCancel: () => void;
  onPublished: () => void;
  autoFocusImage?: boolean;
}

export function CreatePostPage({
  onCancel,
  onPublished,
  autoFocusImage = false,
}: CreatePostPageProps) {
  const { user, profile } = useAuth();
  const { t } = useCustomerI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [content, setContent] = useState('');
  const [rawSourceFile, setRawSourceFile] = useState<File | null>(null);
  const [lastCropState, setLastCropState] = useState<CropState | null>(null);
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropTargetFile, setCropTargetFile] = useState<File | null>(null);
  const [cropInitialState, setCropInitialState] = useState<CropState | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (autoFocusImage && fileInputRef.current) {
      const timer = window.setTimeout(() => {
        fileInputRef.current?.click();
      }, 150);
      return () => window.clearTimeout(timer);
    }
  }, [autoFocusImage]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const handleSelectImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError(t('createPostImageInvalid'));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError(t('createPostImageTooLarge'));
      return;
    }

    setError(null);
    setCropTargetFile(file);
    setCropInitialState(null);
    setCropModalOpen(true);
  };

  const handleConfirmCrop = (result: CropConfirmResult) => {
    setError(null);
    if (cropTargetFile) {
      setRawSourceFile(cropTargetFile);
    }
    setLastCropState(result.cropState);
    setImageFile(result.croppedFile);
    setImagePreviewUrl(result.previewUrl);
    setCropModalOpen(false);
    setCropTargetFile(null);
    setCropInitialState(null);
  };

  const handleCancelCrop = () => {
    setCropModalOpen(false);
    setCropTargetFile(null);
    setCropInitialState(null);
  };

  const handleReopenCrop = () => {
    if (!rawSourceFile) return;
    setCropTargetFile(rawSourceFile);
    setCropInitialState(lastCropState);
    setCropModalOpen(true);
  };

  const handleRemoveImage = () => {
    setImageFile(null);
    setImagePreviewUrl(null);
    setRawSourceFile(null);
    setLastCropState(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePollOptionChange = (index: number, value: string) => {
    setPollOptions((prev) => prev.map((opt, idx) => (idx === index ? value : opt)));
  };

  const handleAddPollOption = () => {
    if (pollOptions.length >= 4) return;
    setPollOptions((prev) => [...prev, '']);
  };

  const handleRemovePollOption = (index: number) => {
    if (pollOptions.length <= 2) return;
    setPollOptions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || publishing) return;
    setError(null);

    const trimmedContent = content.trim();
    const cleanedPollOptions = pollOptions
      .map((o) => o.trim())
      .filter((o) => o.length > 0);

    if (pollEnabled) {
      if (!pollQuestion.trim()) {
        setError(t('createPostPollMissingQuestion'));
        focusFieldAndScroll(document.getElementById('create-post-poll-question'));
        return;
      }
      if (cleanedPollOptions.length < 2) {
        setError(t('createPostPollMinOptions'));
        const firstEmptyIdx = pollOptions.findIndex((o) => !o.trim());
        focusFieldAndScroll(
          document.getElementById(
            `create-post-poll-option-${firstEmptyIdx >= 0 ? firstEmptyIdx : 0}`
          )
        );
        return;
      }
    } else if (!trimmedContent && !imageFile) {
      setError(t('createPostMissingContent'));
      focusFieldAndScroll(document.getElementById('create-post-textarea'));
      return;
    }

    setPublishing(true);
    try {
      await createPost({
        authorId: user.id,
        content: trimmedContent || undefined,
        imageFile,
        poll: pollEnabled
          ? {
              question: pollQuestion.trim(),
              options: cleanedPollOptions,
            }
          : null,
      });
      onPublished();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('createPostPublishFailed')
      );
    } finally {
      setPublishing(false);
    }
  };

  const canPublish = pollEnabled
    ? pollQuestion.trim().length > 0 &&
      pollOptions.filter((o) => o.trim().length > 0).length >= 2
    : content.trim().length > 0 || Boolean(imageFile);

  return (
    <div className="w-full flex-1 flex flex-col bg-white md:bg-transparent">
      {/* Sub-header matching Reference Image 1 */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-white border-b border-black/[0.06] px-3 h-12 flex items-center justify-between">
        <button
          type="button"
          onClick={onCancel}
          aria-label="Back"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6] transition-colors"
        >
          <ChevronLeft className="w-6 h-6" strokeWidth={2} />
        </button>

        <h1 className="font-display text-base font-bold text-[#111827]">
          Create Post
        </h1>

        <div className="w-[44px]" aria-hidden="true" />
      </div>

      <div className="flex-1 flex flex-col p-4 md:px-0 md:py-5">
        <form
          onSubmit={(e) => void handlePublish(e)}
          className="flex-1 md:flex-initial flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:shadow-[0_1px_3px_rgba(0,0,0,0.03)] md:p-5 space-y-4"
        >
          {/* User Identity Row */}
          <div className="flex items-center gap-3">
            <Avatar
              src={profile?.avatar_url}
              name={profile?.username || 'Player'}
              size="md"
            />
            <span className="font-display font-bold text-[15px] text-[#111827]">
              {profile?.username || 'Player'}
            </span>
          </div>

          {/* Text Input */}
          <div>
            <textarea
              id="create-post-textarea"
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t('createPostPlaceholder')}
              className="w-full rounded-xl border border-black/[0.1] bg-white px-3.5 py-3 text-base sm:text-[15px] text-[#111827] placeholder:text-[#6B7280] caret-[#D90429] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429] resize-none"
            />
          </div>

          {/* Native File Picker Upload Area (Images only, no URL fields) */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            onChange={handleSelectImage}
            className="hidden"
          />

          {imagePreviewUrl ? (
            <div className="relative w-full max-w-[380px] aspect-square rounded-xl overflow-hidden bg-[#F3F4F6] border border-black/[0.06]">
              <img
                src={imagePreviewUrl}
                alt="Selected upload preview"
                className="w-full h-full object-cover block"
              />
              {rawSourceFile && (
                <button
                  type="button"
                  onClick={handleReopenCrop}
                  className="absolute bottom-2.5 right-2.5 min-h-[34px] px-3 rounded-full bg-black/75 hover:bg-black text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Crop className="w-3.5 h-3.5" />
                  <span>Adjust crop</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRemoveImage}
                aria-label="Remove selected image"
                className="absolute top-2.5 right-2.5 min-h-[36px] min-w-[36px] rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[150px] flex-1 md:flex-initial max-h-[260px] rounded-xl bg-[#F3F4F6] hover:bg-[#EAECEF] transition-colors flex flex-col items-center justify-center gap-2 text-[#4B5563]"
            >
              <ImageIcon className="w-10 h-10 text-[#6B7280]" strokeWidth={1.6} />
              <span className="text-sm font-medium">{t('createPostUploadHint')}</span>
            </button>
          )}

          {/* Optional Poll Builder */}
          {pollEnabled && (
            <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.07] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-display text-xs font-bold text-[#111827]">
                  Poll Details
                </span>
                <button
                  type="button"
                  onClick={() => setPollEnabled(false)}
                  className="text-xs font-medium text-[#6B7280] hover:text-[#D90429]"
                >
                  Remove poll
                </button>
              </div>

              <input
                id="create-post-poll-question"
                type="text"
                enterKeyHint="next"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                onKeyDown={(e) => handleSequentialFieldKeyDown(e)}
                placeholder={t('createPostPollQuestionPlaceholder')}
                className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-black/[0.1] text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#D90429]"
              />

              <div className="space-y-2">
                {pollOptions.map((option, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      id={`create-post-poll-option-${idx}`}
                      type="text"
                      enterKeyHint={
                        idx === pollOptions.length - 1 ? 'done' : 'next'
                      }
                      value={option}
                      onChange={(e) =>
                        handlePollOptionChange(idx, e.target.value)
                      }
                      onKeyDown={(e) => handleSequentialFieldKeyDown(e)}
                      placeholder={t('createPostPollOptionPlaceholder', {
                        num: idx + 1,
                      })}
                      className="flex-1 min-w-0 min-h-[40px] px-3 rounded-lg bg-white border border-black/[0.1] text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#D90429]"
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemovePollOption(idx)}
                        aria-label={`Remove option ${idx + 1}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#6B7280] hover:text-[#D90429] hover:bg-white shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {pollOptions.length < 4 && (
                <button
                  type="button"
                  onClick={handleAddPollOption}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D90429] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add option</span>
                </button>
              )}
            </div>
          )}

          {error && (
            <p className="text-xs text-[#D90429] font-medium" role="alert">
              {error}
            </p>
          )}

          {/* Bottom Action Row: Poll button + Post CTA */}
          <div className="pt-1 border-t border-black/[0.06] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setPollEnabled((prev) => !prev)}
              className={`min-h-[42px] px-4 rounded-full border text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
                pollEnabled
                  ? 'bg-[#D90429]/10 border-[#D90429]/40 text-[#D90429]'
                  : 'bg-[#FFF5F5] border-[#D90429]/25 text-[#D90429] hover:bg-red-50'
              }`}
            >
              <BarChart2 className="w-4 h-4" strokeWidth={2.2} />
              <span>Poll</span>
            </button>

            <button
              type="submit"
              disabled={!canPublish || publishing}
              className="min-h-[42px] min-w-[128px] px-6 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors disabled:opacity-45"
            >
              {publishing ? 'Posting...' : 'Post'}
            </button>
          </div>
        </form>
      </div>

      {cropModalOpen && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <PostImageCropModal
            open={cropModalOpen}
            sourceFile={cropTargetFile}
            initialState={cropInitialState}
            onCancel={handleCancelCrop}
            onConfirm={handleConfirmCrop}
          />
        </Suspense>
      )}
    </div>
  );
}
