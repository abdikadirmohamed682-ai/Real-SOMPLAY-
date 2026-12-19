import { useEffect, useState, type ReactNode } from 'react';
import { User } from 'lucide-react';
import {
  clampBannerPosition,
  clampBannerScale,
  normalizeBannerFit,
} from '../services/playerTraining';
import type { TrainingBannerFit } from '../types/database';

interface TrainingPlayerBannerProps {
  imageUrl: string | null;
  alt: string;
  fit?: TrainingBannerFit | string | null;
  posX?: number | null;
  posY?: number | null;
  scale?: number | null;
  className?: string;
  children?: ReactNode;
}

function StadiumBannerBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 overflow-hidden bg-gradient-to-b from-[#ECEFF4] via-[#F4F6F9] to-[#E2E8F0]"
    >
      <svg
        viewBox="0 0 800 320"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full opacity-90"
      >
        <defs>
          <linearGradient id="stadiumSky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#DDE3EC" />
            <stop offset="55%" stopColor="#EEF1F6" />
            <stop offset="100%" stopColor="#D7DEE8" />
          </linearGradient>
          <radialGradient id="floodlightLeft" cx="18%" cy="18%" r="42%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#F8FAFC" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="floodlightRight" cx="82%" cy="18%" r="42%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#F8FAFC" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="centerHalo" cx="50%" cy="48%" r="46%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
            <stop offset="62%" stopColor="#F8FAFC" stopOpacity="0.78" />
            <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="800" height="320" fill="url(#stadiumSky)" />
        <path
          d="M0 78 Q400 22 800 78 L800 132 Q400 84 0 132 Z"
          fill="#CBD5E1"
          fillOpacity="0.55"
        />
        <path
          d="M0 132 Q400 88 800 132 L800 196 Q400 158 0 196 Z"
          fill="#94A3B8"
          fillOpacity="0.22"
        />
        <path
          d="M0 196 Q400 162 800 196 L800 258 Q400 232 0 258 Z"
          fill="#64748B"
          fillOpacity="0.16"
        />
        <path
          d="M0 154 Q400 112 800 154"
          stroke="#FFFFFF"
          strokeOpacity="0.45"
          strokeWidth="1.5"
          fill="none"
        />
        <path
          d="M0 176 Q400 136 800 176"
          stroke="#FFFFFF"
          strokeOpacity="0.35"
          strokeWidth="1.2"
          fill="none"
        />
        <path
          d="M0 222 Q400 192 800 222"
          stroke="#FFFFFF"
          strokeOpacity="0.32"
          strokeWidth="1.2"
          fill="none"
        />
        <path
          d="M0 258 Q400 236 800 258 L800 320 L0 320 Z"
          fill="#CBD5E1"
          fillOpacity="0.48"
        />
        <path
          d="M0 274 Q400 254 800 274"
          stroke="#FFFFFF"
          strokeOpacity="0.6"
          strokeWidth="2"
          fill="none"
        />
        <rect width="800" height="320" fill="url(#floodlightLeft)" />
        <rect width="800" height="320" fill="url(#floodlightRight)" />
        <polygon
          points="560,0 800,0 800,320 430,320"
          fill="#FFFFFF"
          fillOpacity="0.25"
        />
        <polygon
          points="730,0 800,0 800,56 645,175 612,175"
          fill="#D90429"
          fillOpacity="0.72"
        />
        <polygon
          points="665,320 800,192 800,256 732,320"
          fill="#D90429"
          fillOpacity="0.84"
        />
        <polygon
          points="754,320 800,276 800,320"
          fill="#B80322"
          fillOpacity="0.92"
        />
        <polygon
          points="0,248 165,120 185,120 0,264"
          fill="#D90429"
          fillOpacity="0.28"
        />
        <rect width="800" height="320" fill="url(#centerHalo)" />
      </svg>
    </div>
  );
}

export function TrainingPlayerBanner({
  imageUrl,
  alt,
  fit,
  posX,
  posY,
  scale,
  className = '',
  children,
}: TrainingPlayerBannerProps) {
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [imageUrl]);

  const safeFit = normalizeBannerFit(fit);
  const safeX = clampBannerPosition(posX);
  const safeY = clampBannerPosition(posY);
  const safeScale = clampBannerScale(scale);
  const hasImage = Boolean(imageUrl && !imageError);
  const focalPoint = `${safeX}% ${safeY}%`;
  const scaleTransform = `scale(${safeScale / 100})`;

  return (
    <div
      className={`relative w-full h-[200px] min-[360px]:h-[215px] sm:h-[250px] rounded-[20px] overflow-hidden shadow-[0_4px_18px_rgba(15,23,42,0.06)] border border-black/[0.05] ${
        safeFit === 'contain' || !hasImage ? 'bg-[#ECEFF4]' : 'bg-[#111827]'
      } ${className}`}
    >
      {/* Background Layer */}
      {hasImage && safeFit === 'smart_contain' ? (
        <>
          <img
            src={imageUrl!}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl saturate-125 brightness-[0.8] select-none pointer-events-none"
            style={{ objectPosition: focalPoint }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-black/15 pointer-events-none"
          />
        </>
      ) : (
        <StadiumBannerBackdrop />
      )}

      {/* Foreground Player Image */}
      {hasImage ? (
        <div className="relative z-[1] w-full h-full flex items-center justify-center overflow-hidden">
          <img
            src={imageUrl!}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className={
              safeFit === 'cover'
                ? 'w-full h-full object-cover select-none'
                : 'w-full h-full object-contain select-none'
            }
            style={{
              objectPosition: focalPoint,
              transform: scaleTransform,
              transformOrigin: focalPoint,
            }}
          />
        </div>
      ) : (
        <div className="relative z-[1] w-full h-full flex items-center justify-center text-[#9CA3AF]">
          <User className="w-14 h-14" />
        </div>
      )}

      {children}
    </div>
  );
}
