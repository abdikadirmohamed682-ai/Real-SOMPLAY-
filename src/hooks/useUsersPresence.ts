import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getUsersPresence,
  isUserOnline,
  normalizePresenceUserIds,
  PRESENCE_REFRESH_INTERVAL_MS,
} from '../services/presence';

interface UseUsersPresenceOptions {
  enabled?: boolean;
  refreshIntervalMs?: number;
}

const MIN_FOCUS_REFRESH_GAP_MS = 5_000;

export function useUsersPresence(
  userIds: readonly string[],
  options: UseUsersPresenceOptions = {}
): {
  presenceMap: Record<string, boolean>;
  isOnline: (userId?: string | null) => boolean;
} {
  const {
    enabled = true,
    refreshIntervalMs = PRESENCE_REFRESH_INTERVAL_MS,
  } = options;

  const idsKey = useMemo(() => {
    const normalized = normalizePresenceUserIds(userIds);
    normalized.sort();
    return normalized.join(',');
  }, [userIds]);

  const [presenceMap, setPresenceMap] = useState<Record<string, boolean>>({});
  const inFlightRef = useRef(false);
  const requestSeqRef = useRef(0);
  const lastFetchedAtRef = useRef(0);
  const lastKeyRef = useRef('');

  const fetchPresence = useCallback(
    async (force: boolean) => {
      if (!enabled || !isSupabaseConfigured || !idsKey) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const now = Date.now();
      if (
        !force &&
        lastKeyRef.current === idsKey &&
        now - lastFetchedAtRef.current < MIN_FOCUS_REFRESH_GAP_MS
      ) {
        return;
      }
      if (inFlightRef.current && lastKeyRef.current === idsKey) {
        return;
      }

      const seq = ++requestSeqRef.current;
      inFlightRef.current = true;
      lastKeyRef.current = idsKey;
      lastFetchedAtRef.current = now;

      const ids = idsKey.split(',').filter(Boolean);
      const nextMap = await getUsersPresence(ids);

      if (seq !== requestSeqRef.current) {
        return;
      }
      inFlightRef.current = false;
      setPresenceMap(nextMap);
    },
    [enabled, idsKey]
  );

  useEffect(() => {
    if (!enabled || !isSupabaseConfigured || !idsKey) {
      requestSeqRef.current += 1;
      inFlightRef.current = false;
      lastKeyRef.current = '';
      lastFetchedAtRef.current = 0;
      setPresenceMap({});
      return;
    }

    let active = true;
    const safeRefresh = (force: boolean) => {
      if (!active) return;
      void fetchPresence(force);
    };

    safeRefresh(true);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        safeRefresh(false);
      }
    };
    const onFocus = () => {
      safeRefresh(false);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);

    const intervalId = window.setInterval(() => {
      safeRefresh(true);
    }, refreshIntervalMs);

    return () => {
      active = false;
      requestSeqRef.current += 1;
      inFlightRef.current = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [enabled, idsKey, refreshIntervalMs, fetchPresence]);

  const checkOnline = useCallback(
    (userId?: string | null) => isUserOnline(presenceMap, userId),
    [presenceMap]
  );

  return {
    presenceMap,
    isOnline: checkOnline,
  };
}
