import type { TrainingPlayersPageCursor } from './playerTraining';
import type { TrainingPlayer } from '../types/database';

export const PREDICTIVE_PRELOAD_COUNT = 6;
export const PLAYER_TRAINING_BATCH_SIZE = 10;

const PRELOAD_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const MAX_CONCURRENT_PRELOADS = 2;
const MAX_RETAINED_IMAGE_REFS = 48;

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface PrimedTrainingSeed {
  players: TrainingPlayer[];
  hasMore: boolean;
  nextCursor: TrainingPlayersPageCursor | null;
  fetchedAt: number;
}

let primedSeed: PrimedTrainingSeed | null = null;
let inFlightSeedPromise: Promise<PrimedTrainingSeed | null> | null = null;
let preloadCancelToken = 0;
let scheduledCleanup: (() => void) | null = null;
let hasScheduledOnAppOpen = false;

const loadedImageUrls = new Set<string>();
const failedImageUrls = new Set<string>();
const inFlightImageLoads = new Map<string, Promise<boolean>>();
const retainedImageRefs = new Map<string, HTMLImageElement>();

function getNetworkConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection ?? null;
}

export function isBandwidthConstrained(): boolean {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return true;
  }
  const conn = getNetworkConnection();
  if (!conn) return false;
  if (conn.saveData) return true;
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') {
    return true;
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 0.7) {
    return true;
  }
  return false;
}

export function isTrainingImageLoaded(url: string | null | undefined): boolean {
  if (!url) return false;
  return loadedImageUrls.has(url.trim());
}

export function markTrainingImageLoaded(url: string | null | undefined): void {
  if (!url) return;
  const clean = url.trim();
  if (!clean) return;
  loadedImageUrls.add(clean);
  failedImageUrls.delete(clean);
}

export function preloadSingleTrainingImage(
  rawUrl: string | null | undefined,
  options?: { priority?: 'low' | 'auto' | 'high' }
): Promise<boolean> {
  const url = rawUrl?.trim();
  if (!url || typeof Image === 'undefined') {
    return Promise.resolve(false);
  }
  if (loadedImageUrls.has(url)) {
    return Promise.resolve(true);
  }
  if (failedImageUrls.has(url)) {
    return Promise.resolve(false);
  }
  const existing = inFlightImageLoads.get(url);
  if (existing) return existing;

  const promise = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if ('fetchPriority' in img && options?.priority) {
      (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority =
        options.priority;
    }

    const cleanupAndKeepRef = (ok: boolean) => {
      img.onload = null;
      img.onerror = null;
      inFlightImageLoads.delete(url);
      if (ok) {
        loadedImageUrls.add(url);
        failedImageUrls.delete(url);
        if (!retainedImageRefs.has(url)) {
          if (retainedImageRefs.size >= MAX_RETAINED_IMAGE_REFS) {
            const oldestKey = retainedImageRefs.keys().next().value;
            if (typeof oldestKey === 'string') {
              retainedImageRefs.delete(oldestKey);
            }
          }
          retainedImageRefs.set(url, img);
        }
      } else {
        failedImageUrls.add(url);
      }
      resolve(ok);
    };

    img.onload = () => cleanupAndKeepRef(true);
    img.onerror = () => cleanupAndKeepRef(false);
    img.src = url;
  });

  inFlightImageLoads.set(url, promise);
  return promise;
}

export function preloadTrainingImagesWithLimit(
  players: TrainingPlayer[],
  options?: {
    maxCount?: number;
    concurrency?: number;
    priority?: 'low' | 'auto' | 'high';
    respectBandwidth?: boolean;
    cancelToken?: number;
  }
): void {
  const maxCount = options?.maxCount ?? players.length;
  const concurrency = Math.max(1, options?.concurrency ?? MAX_CONCURRENT_PRELOADS);
  const priority = options?.priority ?? 'low';
  const respectBandwidth = options?.respectBandwidth ?? true;
  const token = options?.cancelToken;

  const queue = players
    .slice(0, maxCount)
    .map((p) => p.image_url?.trim() ?? '')
    .filter(
      (url) =>
        Boolean(url) &&
        !loadedImageUrls.has(url) &&
        !failedImageUrls.has(url) &&
        !inFlightImageLoads.has(url)
    );

  if (queue.length === 0) return;

  let cursor = 0;

  const runWorker = () => {
    if (token !== undefined && token !== preloadCancelToken) return;
    if (respectBandwidth && isBandwidthConstrained()) return;
    if (cursor >= queue.length) return;

    const url = queue[cursor++];
    void preloadSingleTrainingImage(url, { priority }).finally(() => {
      runWorker();
    });
  };

  const workerCount = Math.min(concurrency, queue.length);
  for (let i = 0; i < workerCount; i += 1) {
    runWorker();
  }
}

export function cancelPredictiveImagePreloads(): void {
  preloadCancelToken += 1;
}

export function clearPrimedTrainingSeed(): void {
  primedSeed = null;
}

export function getFreshPrimedTrainingSeed(): PrimedTrainingSeed | null {
  if (!primedSeed) return null;
  if (Date.now() - primedSeed.fetchedAt > PRELOAD_CACHE_TTL_MS) {
    primedSeed = null;
    return null;
  }
  return primedSeed;
}

async function runPredictivePreload(): Promise<PrimedTrainingSeed | null> {
  if (isBandwidthConstrained()) return null;
  const existing = getFreshPrimedTrainingSeed();
  if (existing) return existing;
  if (inFlightSeedPromise) return inFlightSeedPromise;

  const token = ++preloadCancelToken;

  inFlightSeedPromise = (async () => {
    try {
      const { getTrainingPlayersPage } = await import('./playerTraining');
      if (token !== preloadCancelToken || isBandwidthConstrained()) {
        return null;
      }

      const result = await getTrainingPlayersPage({
        category: 'all',
        limit: PREDICTIVE_PRELOAD_COUNT,
        cursor: null,
      });

      const seed: PrimedTrainingSeed = {
        players: result.players,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
        fetchedAt: Date.now(),
      };
      primedSeed = seed;

      if (token === preloadCancelToken && !isBandwidthConstrained()) {
        preloadTrainingImagesWithLimit(seed.players, {
          maxCount: PREDICTIVE_PRELOAD_COUNT,
          concurrency: MAX_CONCURRENT_PRELOADS,
          priority: 'low',
          respectBandwidth: true,
          cancelToken: token,
        });
      }
      return seed;
    } catch {
      // Predictive preload must never disturb the homepage
      return null;
    } finally {
      inFlightSeedPromise = null;
    }
  })();

  return inFlightSeedPromise;
}

/**
 * Schedules low-priority background preloading of the first 6 Player Training
 * records & images after the homepage has finished rendering and the browser is idle.
 * Returns a cleanup function.
 */
export function schedulePredictiveTrainingPreload(options?: {
  enabled: boolean;
}): () => void {
  if (!options?.enabled || typeof window === 'undefined') {
    return () => {};
  }
  if (hasScheduledOnAppOpen) {
    return () => {};
  }
  hasScheduledOnAppOpen = true;

  let idleId: number | null = null;
  let timerId: number | null = null;
  let cancelled = false;

  const conn = getNetworkConnection();
  const handleConnectionChange = () => {
    if (isBandwidthConstrained()) {
      cancelPredictiveImagePreloads();
    }
  };
  conn?.addEventListener?.('change', handleConnectionChange);

  const startAfterIdle = () => {
    if (cancelled || isBandwidthConstrained()) return;
    const win = window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number }
      ) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(
        () => {
          idleId = null;
          if (!cancelled) void runPredictivePreload();
        },
        { timeout: 4000 }
      );
    } else {
      timerId = window.setTimeout(() => {
        timerId = null;
        if (!cancelled) void runPredictivePreload();
      }, 2500);
    }
  };

  const handleLoad = () => {
    window.setTimeout(startAfterIdle, 800);
  };

  if (document.readyState === 'complete') {
    timerId = window.setTimeout(startAfterIdle, 1200);
  } else {
    window.addEventListener('load', handleLoad, { once: true });
  }

  const cleanup = () => {
    cancelled = true;
    cancelPredictiveImagePreloads();
    window.removeEventListener('load', handleLoad);
    conn?.removeEventListener?.('change', handleConnectionChange);
    if (idleId !== null) {
      const win = window as Window & {
        cancelIdleCallback?: (handle: number) => void;
      };
      win.cancelIdleCallback?.(idleId);
      idleId = null;
    }
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    if (scheduledCleanup === cleanup) {
      scheduledCleanup = null;
    }
  };

  scheduledCleanup = cleanup;
  return cleanup;
}
