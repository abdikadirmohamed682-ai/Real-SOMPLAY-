import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, RefreshCw, Settings2, User } from 'lucide-react';
import { TrainingAttributeIcon } from '../components/TrainingAttributeIcon';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getTrainingPlayerById,
  subscribeToTrainingUpdates,
  toReadableTrainingError,
  TRAINING_ICON_OPTIONS,
} from '../services/playerTraining';
import type {
  TrainingIconKey,
  TrainingPlayerWithAttributes,
} from '../types/database';

interface PlayerDetailPageProps {
  playerId: string;
  onBack: () => void;
  onOpenAdmin?: (playerId: string) => void;
}

function StadiumBannerBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 overflow-hidden bg-gradient-to-b from-[#ECEFF4] via-[#F4F6F9] to-[#E2E8F0]"
    >
      {/* Realistic Architectural Stadium Silhouette */}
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

        {/* Upper stadium roof truss & bowl tiers */}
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

        {/* Subtle stadium seating tier lines */}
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

        {/* Pitch perimeter horizon */}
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

        {/* Floodlight glows */}
        <rect width="800" height="320" fill="url(#floodlightLeft)" />
        <rect width="800" height="320" fill="url(#floodlightRight)" />

        {/* Subtle SOMPLAY diagonal speed streaks */}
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

        {/* Soft center studio spotlight for crisp player blending */}
        <rect width="800" height="320" fill="url(#centerHalo)" />
      </svg>
    </div>
  );
}

export function PlayerDetailPage({
  playerId,
  onBack,
  onOpenAdmin,
}: PlayerDetailPageProps) {
  const { isTrainingStaff } = useAuth();
  const { t } = useCustomerI18n();
  const [player, setPlayer] = useState<TrainingPlayerWithAttributes | null>(
    null
  );
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const [isLandscapeImage, setIsLandscapeImage] = useState(false);

  const loadPlayer = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured) {
        setPlayer(null);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const result = await getTrainingPlayerById(playerId);
        setPlayer(result);
        setImageError(false);
        setIsLandscapeImage(false);
      } catch (err) {
        setError(
          toReadableTrainingError(err, t('trainingDetailLoadFailed'))
        );
      } finally {
        setLoading(false);
      }
    },
    [playerId, t]
  );

  useEffect(() => {
    void loadPlayer(false);
  }, [loadPlayer]);

  useEffect(() => {
    const unsubscribe = subscribeToTrainingUpdates(() => {
      void loadPlayer(true);
    });
    return unsubscribe;
  }, [loadPlayer]);

  const attributeValueMap = useMemo(() => {
    const map = new Map<TrainingIconKey, number>();
    if (!player) return map;
    for (const attr of player.attributes) {
      if (!map.has(attr.icon_key)) {
        map.set(attr.icon_key, attr.value);
      }
    }
    return map;
  }, [player]);

  return (
    <div className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-4 overflow-hidden">
      {loading ? (
        <div className="flex-1 px-3.5 sm:px-5 py-3 space-y-4 animate-pulse">
          <div className="w-full h-[215px] sm:h-[250px] rounded-[20px] bg-[#F3F4F6]" />
          <div className="px-1 space-y-2">
            <div className="h-6 w-44 rounded bg-[#F3F4F6]" />
            <div className="h-[3px] w-11 rounded-full bg-[#E5E7EB]" />
          </div>
          <div className="rounded-[24px] border border-black/[0.06] p-5 space-y-3">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((idx) => (
              <div key={idx} className="h-10 rounded-xl bg-[#F8F9FA]" />
            ))}
          </div>
        </div>
      ) : error ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 py-14 text-center space-y-3">
          <p className="text-sm text-[#B91C1C]">{error}</p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[42px] px-4 rounded-xl border border-black/[0.1] text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6] transition-colors"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => void loadPlayer(false)}
              className="min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : !player ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 py-14 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#F8F9FA] text-[#D90429] flex items-center justify-center">
            <User className="w-6 h-6" />
          </div>
          <p className="font-display text-base font-bold text-[#111827]">
            Player Not Found
          </p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold transition-colors"
          >
            Back to Player Training
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col px-3 min-[360px]:px-3.5 sm:px-5 pt-2.5 pb-6 space-y-3.5">
          {/* Wide Horizontal Player Banner */}
          <div className="relative w-full h-[200px] min-[360px]:h-[215px] sm:h-[250px] rounded-[20px] overflow-hidden shadow-[0_4px_18px_rgba(15,23,42,0.06)] border border-black/[0.05]">
            <StadiumBannerBackdrop />

            {/* Player Upper-Body Framing */}
            <div className="relative z-[1] w-full h-full flex justify-center items-start pt-1">
              {player.image_url && !imageError ? (
                <img
                  src={player.image_url}
                  alt={player.name}
                  referrerPolicy="no-referrer"
                  onLoad={(e) => {
                    const { naturalWidth, naturalHeight } = e.currentTarget;
                    setIsLandscapeImage(naturalWidth > naturalHeight * 1.15);
                  }}
                  onError={() => setImageError(true)}
                  className={
                    isLandscapeImage
                      ? 'w-full h-full object-cover object-top select-none'
                      : 'h-[130%] w-auto max-w-[84%] object-contain object-top select-none [mask-image:linear-gradient(to_right,transparent_0%,black_15%,black_85%,transparent_100%)]'
                  }
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[#9CA3AF]">
                  <User className="w-14 h-14" />
                </div>
              )}
            </div>

            {/* Top-left Circular Back Button */}
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Player Training"
              className="absolute top-3 left-3 z-10 w-10 h-10 rounded-full bg-white/95 hover:bg-white text-[#111827] shadow-[0_2px_10px_rgba(15,23,42,0.12)] border border-black/[0.06] flex items-center justify-center transition-transform active:scale-95"
            >
              <ArrowLeft className="w-5 h-5" strokeWidth={2.2} />
            </button>

            {/* Staff-only Edit Shortcut */}
            {isTrainingStaff && onOpenAdmin && (
              <button
                type="button"
                onClick={() => onOpenAdmin(player.id)}
                className="absolute top-3 right-3 z-10 min-h-[36px] px-3 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}
          </div>

          {/* Player Name Directly Below the Banner */}
          <div className="px-1">
            <h1 className="font-display text-[22px] sm:text-2xl font-bold text-[#111827] tracking-tight leading-tight">
              {player.name}
            </h1>
            <div className="mt-1.5 h-[3px] w-11 rounded-full bg-[#D90429]" />
          </div>

          {/* Ten Permanent Development Rows — Icon on Left, Numeric Value on Right */}
          <div className="rounded-[24px] bg-white border border-black/[0.06] shadow-[0_6px_26px_rgba(15,23,42,0.06)] px-4 sm:px-5 py-1 divide-y divide-black/[0.06]">
            {TRAINING_ICON_OPTIONS.map((opt) => {
              const numericValue = attributeValueMap.get(opt.key) ?? 0;
              return (
                <div
                  key={opt.key}
                  className="py-3 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center justify-center text-[#111827] shrink-0">
                    <TrainingAttributeIcon
                      iconKey={opt.key}
                      className="w-7 h-7"
                    />
                  </div>
                  <span className="font-display text-[22px] font-bold tabular-nums text-[#111827] leading-none">
                    {numericValue}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
