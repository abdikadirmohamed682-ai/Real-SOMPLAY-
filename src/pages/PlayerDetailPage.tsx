import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, RefreshCw, Settings2, User } from 'lucide-react';
import { TrainingAttributeIcon } from '../components/TrainingAttributeIcon';
import { TrainingPlayerBanner } from '../components/TrainingPlayerBanner';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getTrainingPlayerById,
  subscribeToTrainingUpdates,
  toReadableTrainingError,
  TRAINING_ICON_OPTIONS,
} from '../services/playerTraining';
import {
  applyPageSeo,
  setDynamicJsonLd,
  SITE_ORIGIN,
} from '../lib/seo';
import type {
  TrainingIconKey,
  TrainingPlayerWithAttributes,
} from '../types/database';

interface PlayerDetailPageProps {
  playerId: string;
  onBack: () => void;
  onOpenAdmin?: (playerId: string) => void;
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

  useEffect(() => {
    if (!player) return;
    const playerPath = `/player-training?player=${encodeURIComponent(player.id)}`;
    applyPageSeo({
      title: `${player.name} — eFootball Player Training Build | SOMPLAY`,
      description: `Free eFootball training progression build and attribute guide for ${player.name} on SOMPLAY.`,
      path: playerPath,
    });
    setDynamicJsonLd({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'SOMPLAY',
          item: `${SITE_ORIGIN}/`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Player Training',
          item: `${SITE_ORIGIN}/player-training`,
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: player.name,
          item: `${SITE_ORIGIN}${playerPath}`,
        },
      ],
    });
    return () => {
      setDynamicJsonLd(null);
    };
  }, [player]);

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
          <TrainingPlayerBanner
            imageUrl={player.banner_image_url || player.image_url}
            alt={`${player.name} — eFootball Player Stats & Training Guide on SOMPLAY`}
            fit={player.banner_fit}
            posX={player.banner_pos_x}
            posY={player.banner_pos_y}
            scale={player.banner_scale}
          >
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
          </TrainingPlayerBanner>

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
