import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { createRealtimeChannelName, supabase } from '../lib/supabase';

export type RealtimeConnectionState =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'offline';

export interface OrderSyncSignalPayload {
  domain: 'payment' | 'shipping' | 'refund' | 'support' | string;
  entity_id: string;
  event_name: string;
}

type ChannelHealth = 'connecting' | 'subscribed' | 'error';

interface ManagedChannelEntry {
  id: string;
  prefix: string;
  client: SupabaseClient;
  configure: (channel: RealtimeChannel) => RealtimeChannel;
  channel: RealtimeChannel | null;
  health: ChannelHealth;
  hadError: boolean;
  attempt: number;
  reconnectTimer: number | null;
  disposed: boolean;
}

const managedEntries = new Map<string, ManagedChannelEntry>();
const connectionStateListeners = new Set<(state: RealtimeConnectionState) => void>();
const catchUpListeners = new Set<() => void>();

let globalListenersAttached = false;
let degradedPollTimer: number | null = null;
let lastHiddenAtMs: number | null = null;
let currentAggregateState: RealtimeConnectionState =
  typeof navigator !== 'undefined' && navigator.onLine === false
    ? 'offline'
    : 'connected';

function computeAggregateState(): RealtimeConnectionState {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }
  if (managedEntries.size === 0) {
    return 'connected';
  }
  let hasReconnecting = false;
  let hasConnecting = false;
  for (const entry of managedEntries.values()) {
    if (entry.health === 'error' || (entry.health === 'connecting' && entry.hadError)) {
      hasReconnecting = true;
    } else if (entry.health === 'connecting') {
      hasConnecting = true;
    }
  }
  if (hasReconnecting) return 'reconnecting';
  if (hasConnecting) return 'connecting';
  return 'connected';
}

function triggerCatchUpAll(): void {
  for (const listener of Array.from(catchUpListeners)) {
    try {
      listener();
    } catch {
      // Catch-up handlers manage their own errors
    }
  }
}

function syncDegradedPollTimer(state: RealtimeConnectionState): void {
  if (typeof window === 'undefined') return;
  const shouldPoll =
    state === 'reconnecting' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine !== false &&
    catchUpListeners.size > 0;

  if (shouldPoll && degradedPollTimer === null) {
    degradedPollTimer = window.setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      triggerCatchUpAll();
    }, 8_000);
  } else if (!shouldPoll && degradedPollTimer !== null) {
    window.clearInterval(degradedPollTimer);
    degradedPollTimer = null;
  }
}

function emitAggregateStateIfChanged(): void {
  const next = computeAggregateState();
  syncDegradedPollTimer(next);
  if (next === currentAggregateState) return;
  currentAggregateState = next;
  for (const listener of Array.from(connectionStateListeners)) {
    try {
      listener(next);
    } catch {
      // Ignore listener error
    }
  }
}

function clearReconnectTimer(entry: ManagedChannelEntry): void {
  if (entry.reconnectTimer !== null) {
    window.clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
}

function teardownChannelInstance(entry: ManagedChannelEntry): void {
  if (entry.channel) {
    const ch = entry.channel;
    entry.channel = null;
    void entry.client.removeChannel(ch);
  }
}

function scheduleEntryReconnect(entry: ManagedChannelEntry): void {
  if (entry.disposed || typeof window === 'undefined') return;
  if (entry.reconnectTimer !== null) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    entry.health = 'error';
    emitAggregateStateIfChanged();
    return;
  }

  const delayMs = Math.min(15_000, 1000 * Math.pow(2, entry.attempt)) +
    Math.floor(Math.random() * 400);
  entry.attempt = Math.min(entry.attempt + 1, 5);
  entry.reconnectTimer = window.setTimeout(() => {
    entry.reconnectTimer = null;
    if (!entry.disposed) {
      connectEntry(entry);
    }
  }, delayMs);
}

function connectEntry(entry: ManagedChannelEntry): void {
  if (entry.disposed) return;
  clearReconnectTimer(entry);
  teardownChannelInstance(entry);

  entry.health = 'connecting';
  emitAggregateStateIfChanged();

  const rawChannel = entry.client.channel(
    createRealtimeChannelName(entry.prefix)
  );
  const configured = entry.configure(rawChannel);
  entry.channel = configured;

  configured.subscribe((status) => {
    if (entry.disposed || entry.channel !== configured) return;

    if (status === 'SUBSCRIBED') {
      const recoveredFromDrop = entry.hadError;
      entry.health = 'subscribed';
      entry.hadError = false;
      entry.attempt = 0;
      clearReconnectTimer(entry);
      emitAggregateStateIfChanged();
      if (recoveredFromDrop) {
        triggerCatchUpAll();
      }
      return;
    }

    if (
      status === 'CHANNEL_ERROR' ||
      status === 'TIMED_OUT' ||
      status === 'CLOSED'
    ) {
      entry.health = 'error';
      entry.hadError = true;
      emitAggregateStateIfChanged();
      teardownChannelInstance(entry);
      scheduleEntryReconnect(entry);
    }
  });
}

function ensureGlobalBrowserListeners(): void {
  if (globalListenersAttached || typeof window === 'undefined') return;
  globalListenersAttached = true;

  window.addEventListener('online', () => {
    for (const entry of managedEntries.values()) {
      if (!entry.disposed && entry.health !== 'subscribed') {
        entry.attempt = 0;
        clearReconnectTimer(entry);
        connectEntry(entry);
      }
    }
    emitAggregateStateIfChanged();
    triggerCatchUpAll();
  });

  window.addEventListener('offline', () => {
    emitAggregateStateIfChanged();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtMs = Date.now();
        return;
      }
      const hiddenDuration =
        lastHiddenAtMs !== null ? Date.now() - lastHiddenAtMs : 0;
      lastHiddenAtMs = null;

      let reconnectedAny = false;
      for (const entry of managedEntries.values()) {
        if (!entry.disposed && entry.health !== 'subscribed') {
          entry.attempt = 0;
          clearReconnectTimer(entry);
          connectEntry(entry);
          reconnectedAny = true;
        }
      }

      if (reconnectedAny || hiddenDuration >= 2_500) {
        triggerCatchUpAll();
      }
    });
  }
}

function cleanupGlobalBrowserListenersIfIdle(): void {
  if (
    managedEntries.size === 0 &&
    catchUpListeners.size === 0 &&
    degradedPollTimer !== null
  ) {
    window.clearInterval(degradedPollTimer);
    degradedPollTimer = null;
  }
}

export function createManagedRealtimeSubscription(
  prefix: string,
  configure: (channel: RealtimeChannel) => RealtimeChannel
): () => void {
  const client = supabase;
  if (!client) return () => {};

  ensureGlobalBrowserListeners();

  const id = createRealtimeChannelName(`managed-${prefix}`);
  const entry: ManagedChannelEntry = {
    id,
    prefix,
    client,
    configure,
    channel: null,
    health: 'connecting',
    hadError: false,
    attempt: 0,
    reconnectTimer: null,
    disposed: false,
  };

  managedEntries.set(id, entry);
  connectEntry(entry);

  return () => {
    entry.disposed = true;
    clearReconnectTimer(entry);
    teardownChannelInstance(entry);
    managedEntries.delete(id);
    emitAggregateStateIfChanged();
    cleanupGlobalBrowserListenersIfIdle();
  };
}

export function getRealtimeConnectionState(): RealtimeConnectionState {
  return currentAggregateState;
}

export function subscribeToRealtimeConnectionState(
  listener: (state: RealtimeConnectionState) => void
): () => void {
  ensureGlobalBrowserListeners();
  connectionStateListeners.add(listener);
  listener(computeAggregateState());
  return () => {
    connectionStateListeners.delete(listener);
  };
}

export function subscribeToRealtimeCatchUp(onCatchUp: () => void): () => void {
  ensureGlobalBrowserListeners();
  catchUpListeners.add(onCatchUp);
  syncDegradedPollTimer(computeAggregateState());
  return () => {
    catchUpListeners.delete(onCatchUp);
    syncDegradedPollTimer(computeAggregateState());
    cleanupGlobalBrowserListenersIfIdle();
  };
}

const allOrderSignalsListeners = new Set<
  (payload: OrderSyncSignalPayload) => void
>();
let disposeAllOrderSignalsChannel: (() => void) | null = null;
let allOrderSignalsDebounceTimer: number | null = null;
let latestOrderSignalPayload: OrderSyncSignalPayload = {
  domain: 'unknown',
  entity_id: '',
  event_name: '',
};

export function subscribeToAllOrderSyncSignals(
  onSignal: (payload: OrderSyncSignalPayload) => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  allOrderSignalsListeners.add(onSignal);

  if (!disposeAllOrderSignalsChannel) {
    disposeAllOrderSignalsChannel = createManagedRealtimeSubscription(
      'all-order-sync-signals',
      (channel) =>
        channel.on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'order_sync_signals',
          },
          (payload) => {
            const row = payload.new as Record<string, unknown> | undefined;
            latestOrderSignalPayload = {
              domain: String(row?.domain ?? 'unknown'),
              entity_id: String(row?.entity_id ?? ''),
              event_name: String(row?.event_name ?? ''),
            };
            if (allOrderSignalsDebounceTimer !== null) {
              window.clearTimeout(allOrderSignalsDebounceTimer);
            }
            allOrderSignalsDebounceTimer = window.setTimeout(() => {
              allOrderSignalsDebounceTimer = null;
              for (const listener of Array.from(allOrderSignalsListeners)) {
                listener(latestOrderSignalPayload);
              }
            }, 200);
          }
        )
    );
  }

  return () => {
    allOrderSignalsListeners.delete(onSignal);
    if (allOrderSignalsListeners.size === 0) {
      if (allOrderSignalsDebounceTimer !== null) {
        window.clearTimeout(allOrderSignalsDebounceTimer);
        allOrderSignalsDebounceTimer = null;
      }
      if (disposeAllOrderSignalsChannel) {
        disposeAllOrderSignalsChannel();
        disposeAllOrderSignalsChannel = null;
      }
    }
  };
}

export interface CoalescedAsyncRunner {
  trigger: () => Promise<void>;
  cancel: () => void;
}

export function createCoalescedAsyncRunner(
  task: () => Promise<void>
): CoalescedAsyncRunner {
  let inFlight: Promise<void> | null = null;
  let queued = false;
  let cancelled = false;

  const runLoop = async (): Promise<void> => {
    while (!cancelled) {
      queued = false;
      try {
        await task();
      } catch {
        // Callers handle errors internally
      }
      if (!queued || cancelled) break;
    }
  };

  return {
    trigger: () => {
      if (cancelled) return Promise.resolve();
      if (inFlight) {
        queued = true;
        return inFlight;
      }
      inFlight = runLoop().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    cancel: () => {
      cancelled = true;
      queued = false;
    },
  };
}
