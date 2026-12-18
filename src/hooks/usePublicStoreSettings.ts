import { useEffect, useMemo, useRef, useState } from 'react';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getStoreSettings,
  subscribeToStoreSettings,
} from '../services/storeManagement';
import type { StoreSettingsBundle } from '../types/database';

interface UsePublicStoreSettingsOptions {
  externalSettings?: StoreSettingsBundle;
  enabled?: boolean;
  forceOnMount?: boolean;
  refreshOnFocus?: boolean;
}

const FOCUS_REFRESH_THROTTLE_MS = 5000;

export function usePublicStoreSettings(
  options?: UsePublicStoreSettingsOptions
): StoreSettingsBundle {
  const externalSettings = options?.externalSettings;
  const enabled = options?.enabled ?? true;
  const forceOnMount = options?.forceOnMount ?? false;
  const refreshOnFocus = options?.refreshOnFocus ?? true;

  const [fetchedSettings, setFetchedSettings] =
    useState<StoreSettingsBundle | null>(null);
  const lastFocusRefreshRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled || !isSupabaseConfigured) return;

    let cancelled = false;
    const loadLatest = (force: boolean) => {
      void getStoreSettings({ force })
        .then((loaded) => {
          if (!cancelled) {
            setFetchedSettings(loaded);
          }
        })
        .catch(() => {});
    };

    loadLatest(forceOnMount);

    const unsubscribe = subscribeToStoreSettings(() => {
      loadLatest(true);
    });

    const handleFocus = () => {
      if (!refreshOnFocus) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < FOCUS_REFRESH_THROTTLE_MS) return;
      lastFocusRefreshRef.current = now;
      loadLatest(true);
    };

    if (refreshOnFocus && typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }

    return () => {
      cancelled = true;
      unsubscribe();
      if (refreshOnFocus && typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
    };
  }, [enabled, forceOnMount, refreshOnFocus]);

  return useMemo(() => {
    const hasMeaningfulExternal =
      Boolean(externalSettings) && externalSettings !== DEFAULT_SETTINGS_BUNDLE;

    if (hasMeaningfulExternal && externalSettings) {
      if (
        fetchedSettings &&
        fetchedSettings.updated_at &&
        (!externalSettings.updated_at ||
          fetchedSettings.updated_at > externalSettings.updated_at)
      ) {
        return fetchedSettings;
      }
      return externalSettings;
    }

    return fetchedSettings ?? externalSettings ?? DEFAULT_SETTINGS_BUNDLE;
  }, [externalSettings, fetchedSettings]);
}
