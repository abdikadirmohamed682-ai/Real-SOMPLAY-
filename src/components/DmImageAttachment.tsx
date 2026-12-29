import { memo, useEffect, useState } from 'react';
import { ImageOff, X } from 'lucide-react';

interface DmImageAttachmentProps {
  signedUrl: string | null;
  loading: boolean;
  isMine: boolean;
  alt: string;
  onRetrySignedUrl?: () => void;
}

export const DmImageAttachment = memo(function DmImageAttachment({
  signedUrl,
  loading,
  isMine,
  alt,
  onRetrySignedUrl,
}: DmImageAttachmentProps) {
  const [hasError, setHasError] = useState(false);
  const [retried, setRetried] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [signedUrl]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  if (loading && !signedUrl) {
    return (
      <div
        className={`w-52 sm:w-60 h-40 rounded-xl animate-pulse ${
          isMine ? 'bg-white/20' : 'bg-[#E5E7EB]'
        }`}
        aria-label="Loading image"
      />
    );
  }

  if (!signedUrl || hasError) {
    return (
      <div
        className={`w-52 sm:w-60 rounded-xl px-3 py-5 flex flex-col items-center justify-center gap-1.5 text-center ${
          isMine
            ? 'bg-black/15 text-white/90'
            : 'bg-[#F3F4F6] text-[#6B7280]'
        }`}
      >
        <ImageOff className="w-5 h-5" aria-hidden="true" />
        <span className="text-xs font-medium">Image unavailable</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setLightboxOpen(true)}
        aria-label="View image"
        className="block w-full max-w-[260px] sm:max-w-[300px] overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]"
      >
        <img
          src={signedUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (!retried && onRetrySignedUrl) {
              setRetried(true);
              onRetrySignedUrl();
            } else {
              setHasError(true);
            }
          }}
          className="w-full max-h-72 object-cover rounded-xl bg-black/5"
        />
      </button>

      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>

          <img
            src={signedUrl}
            alt={alt}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88dvh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}
    </>
  );
});
