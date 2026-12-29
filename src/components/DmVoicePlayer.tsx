import { memo, useEffect, useId, useRef, useState } from 'react';
import { MicOff, Pause, Play, RefreshCw } from 'lucide-react';
import { formatVoiceDuration } from '../services/messages';

const DM_AUDIO_PLAY_EVENT = 'somplay:dm-audio-play';

interface DmVoicePlayerProps {
  src: string | null;
  durationMs?: number | null;
  loading?: boolean;
  isMine?: boolean;
  compact?: boolean;
  onRetrySignedUrl?: () => void;
}

export const DmVoicePlayer = memo(function DmVoicePlayer({
  src,
  durationMs = null,
  loading = false,
  isMine = false,
  compact = false,
  onRetrySignedUrl,
}: DmVoicePlayerProps) {
  const playerId = useId();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [resolvedDurationMs, setResolvedDurationMs] = useState<number>(
    durationMs && durationMs > 0 ? Math.min(30_000, durationMs) : 0
  );
  const [hasError, setHasError] = useState(false);
  const [retried, setRetried] = useState(false);

  useEffect(() => {
    setHasError(false);
    setIsPlaying(false);
    setCurrentMs(0);
    setRetried(false);
  }, [src]);

  useEffect(() => {
    if (durationMs && Number.isFinite(durationMs) && durationMs > 0) {
      setResolvedDurationMs(Math.min(30_000, Math.round(durationMs)));
    }
  }, [durationMs]);

  useEffect(() => {
    const handleOtherPlay = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail !== playerId && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsPlaying(false);
      }
    };
    window.addEventListener(DM_AUDIO_PLAY_EVENT, handleOtherPlay);
    return () => {
      window.removeEventListener(DM_AUDIO_PLAY_EVENT, handleOtherPlay);
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [playerId]);

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !src || hasError) return;

    if (!audio.paused) {
      audio.pause();
      setIsPlaying(false);
      return;
    }

    try {
      window.dispatchEvent(
        new CustomEvent<string>(DM_AUDIO_PLAY_EVENT, { detail: playerId })
      );
      await audio.play();
      setIsPlaying(true);
    } catch {
      if (!retried && onRetrySignedUrl) {
        setRetried(true);
        onRetrySignedUrl();
      } else {
        setHasError(true);
        setIsPlaying(false);
      }
    }
  };

  const handleSeek = (valueMs: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(valueMs)) return;
    const clamped = Math.max(0, Math.min(effectiveDurationMs || valueMs, valueMs));
    audio.currentTime = clamped / 1000;
    setCurrentMs(clamped);
  };

  const effectiveDurationMs = resolvedDurationMs > 0 ? resolvedDurationMs : 0;
  const progressPercent =
    effectiveDurationMs > 0
      ? Math.min(100, Math.max(0, (currentMs / effectiveDurationMs) * 100))
      : 0;
  const displayTimeMs = isPlaying || currentMs > 0 ? currentMs : effectiveDurationMs;

  if (loading && !src) {
    return (
      <div
        className={`${
          compact ? 'w-full' : 'w-[216px] sm:w-[244px]'
        } h-11 rounded-full animate-pulse ${
          isMine ? 'bg-white/20' : 'bg-[#E5E7EB]'
        }`}
        aria-label="Loading voice message"
      />
    );
  }

  if (!src || hasError) {
    return (
      <div
        className={`${
          compact ? 'w-full' : 'w-[216px] sm:w-[244px]'
        } rounded-xl px-3 py-2 flex items-center justify-between gap-2 ${
          isMine
            ? 'bg-black/15 text-white/90'
            : 'bg-[#F3F4F6] text-[#6B7280]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <MicOff className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="text-xs font-medium truncate">
            Voice unavailable
          </span>
        </div>
        {onRetrySignedUrl && (
          <button
            type="button"
            onClick={() => {
              setHasError(false);
              setRetried(false);
              onRetrySignedUrl();
            }}
            aria-label="Retry loading voice message"
            className={`min-h-[30px] min-w-[30px] rounded-full flex items-center justify-center transition-colors shrink-0 ${
              isMine ? 'hover:bg-white/15' : 'hover:bg-black/[0.06]'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={`flex items-center gap-2.5 ${
        compact ? 'w-full min-w-0' : 'w-[220px] sm:w-[252px]'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        playsInline
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setResolvedDurationMs((prev) =>
              prev > 0 ? prev : Math.min(30_000, Math.round(d * 1000))
            );
          }
        }}
        onTimeUpdate={(e) => {
          setCurrentMs(Math.round(e.currentTarget.currentTime * 1000));
        }}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentMs(0);
        }}
        onPause={() => {
          setIsPlaying(false);
        }}
        onPlay={() => {
          setIsPlaying(true);
        }}
        onError={() => {
          if (!retried && onRetrySignedUrl) {
            setRetried(true);
            onRetrySignedUrl();
          } else {
            setHasError(true);
            setIsPlaying(false);
          }
        }}
        className="hidden"
      />

      <button
        type="button"
        onClick={() => void handleTogglePlay()}
        aria-label={isPlaying ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429] ${
          isMine
            ? 'bg-white text-[#D90429] hover:bg-white/90'
            : 'bg-[#D90429] text-white hover:bg-[#B80322]'
        }`}
      >
        {isPlaying ? (
          <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
        ) : (
          <Play
            className="w-4 h-4 fill-current translate-x-[1px]"
            aria-hidden="true"
          />
        )}
      </button>

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="relative h-5 flex items-center">
          <div
            className={`w-full h-1.5 rounded-full overflow-hidden ${
              isMine ? 'bg-white/30' : 'bg-black/[0.1]'
            }`}
          >
            <div
              className={`h-full rounded-full transition-[width] duration-100 ${
                isMine ? 'bg-white' : 'bg-[#D90429]'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={effectiveDurationMs || 1}
            step={50}
            value={Math.min(currentMs, effectiveDurationMs || 1)}
            disabled={effectiveDurationMs <= 0}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="Seek voice message"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] leading-none tabular-nums">
          <span className={isMine ? 'text-white/90' : 'text-[#4B5563]'}>
            {formatVoiceDuration(displayTimeMs)}
          </span>
          {!compact && effectiveDurationMs > 0 && isPlaying && (
            <span className={isMine ? 'text-white/75' : 'text-[#6B7280]'}>
              {formatVoiceDuration(effectiveDurationMs)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
});
