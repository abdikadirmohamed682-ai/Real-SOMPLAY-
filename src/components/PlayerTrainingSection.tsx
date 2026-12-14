import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Settings2, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getTrainingPlayers,
  subscribeToTrainingUpdates,
  toReadableTrainingError,
} from '../services/playerTraining';
import type { TrainingPlayer } from '../types/database';

interface PlayerTrainingSectionProps {
  onSelectPlayer: (playerId: string) => void;
  onOpenAdmin?: () => void;
  isActive?: boolean;
}

export function PlayerTrainingSection({
  onSelectPlayer,
  onOpenAdmin,
  isActive = true,
}: PlayerTrainingSectionProps) {
  const { isTrainingStaff } = useAuth();
  const { t } = useCustomerI18n();
  const [players, setPlayers] = useState<TrainingPlayer[]>([]);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);
  const [failedImageIds, setFailedImageIds] = useState<Record<string, boolean>>(
    {}
  );
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const dirtyRef = useRef(false);

  const loadPlayers = useCallback(async (silent = false) => {
    if (!isSupabaseConfigured) {
      setPlayers([]);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await getTrainingPlayers();
      setPlayers(data);
    } catch (err) {
      setError(
        toReadableTrainingError(err, t('trainingLoadFailed'))
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadPlayers(false);
  }, [loadPlayers]);

  useEffect(() => {
    const unsubscribe = subscribeToTrainingUpdates(() => {
      if (!isActiveRef.current) {
        dirtyRef.current = true;
        return;
      }
      void loadPlayers(true);
    });
    return unsubscribe;
  }, [loadPlayers]);

  useEffect(() => {
    if (isActive && dirtyRef.current) {
      dirtyRef.current = false;
      void loadPlayers(true);
    }
  }, [isActive, loadPlayers]);

  return (
    <div className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-4 px-3.5 py-4 sm:p-5">
      {isTrainingStaff && onOpenAdmin && (
        <div className="flex justify-end mb-4">
          <button
            type="button"
            onClick={onOpenAdmin}
            className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Settings2 className="w-4 h-4" />
            <span>Manage Players</span>
          </button>
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-2xl border border-red-200 bg-red-50/60 px-4 py-3 flex items-center justify-between gap-3">
          <p className="text-sm text-[#B91C1C]">{error}</p>
          <button
            type="button"
            onClick={() => void loadPlayers(false)}
            className="min-h-[36px] px-3 rounded-xl bg-white border border-black/[0.08] text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 gap-3.5 sm:gap-5">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="space-y-2.5 animate-pulse">
              <div className="w-full aspect-[3/4] rounded-2xl bg-[#F3F4F6]" />
              <div className="h-4 w-3/4 mx-auto rounded bg-[#F3F4F6]" />
            </div>
          ))}
        </div>
      ) : players.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center py-14 px-4 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#F8F9FA] text-[#D90429] flex items-center justify-center">
            <User className="w-6 h-6" />
          </div>
          <p className="font-display text-base font-bold text-[#111827]">
            No Players Added Yet
          </p>
          <p className="text-sm text-[#6B7280] max-w-xs">
            {t('trainingEmptyDesc')}
          </p>
          {isTrainingStaff && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="mt-1 min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold transition-colors"
            >
              Add First Player
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3.5 sm:gap-5">
          {players.map((player) => {
            const hasImageError = Boolean(failedImageIds[player.id]);
            return (
              <button
                key={player.id}
                type="button"
                onClick={() => onSelectPlayer(player.id)}
                className="group w-full text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429] rounded-2xl transition-transform active:scale-[0.985]"
              >
                <div className="w-full aspect-[3/4] rounded-2xl overflow-hidden bg-[#F8F9FA]">
                  {player.image_url && !hasImageError ? (
                    <img
                      src={player.image_url}
                      alt={player.name}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedImageIds((prev) => ({
                          ...prev,
                          [player.id]: true,
                        }))
                      }
                      className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[#9CA3AF]">
                      <User className="w-10 h-10" />
                    </div>
                  )}
                </div>
                <p className="mt-2.5 px-1 font-display text-sm sm:text-[15px] font-semibold text-[#111827] truncate">
                  {player.name}
                </p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
