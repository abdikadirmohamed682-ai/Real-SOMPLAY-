import { useCallback, useEffect, useRef, useState } from 'react';
import { createRealtimeChannelName, isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  getCustomerOrderBundle,
  isCustomerOrderResumable,
  isCustomerOrderSummaryEnded,
  listMyCustomerOrders,
  listSavedCustomerOrders,
  type CustomerOrderBundle,
  type CustomerOrderSummary,
} from '../services/customerOrders';
import {
  clearSavedCustomerOrderToken,
  fetchCustomerStoreOrder,
  listSavedStoreOrderTokens,
  type StoreOrder,
  type StoreOrderStatus,
} from '../services/storeOrders';

export type ActiveResumableOrder =
  | {
      kind: 'queue';
      orderRef: string;
      statusLabel: string;
      updatedAt: string;
    }
  | {
      kind: 'store';
      productId: string;
      order: StoreOrder;
      statusLabel: string;
      updatedAt: string;
    };

function formatQueueSummaryResumeLabel(ord: CustomerOrderSummary): string {
  const s = ord.shipping_status;
  if (!s) {
    switch (ord.payment_status) {
      case 'rejected':
        return 'Update payment';
      case 'pending_verification':
      case 'resubmitted':
        return 'Verifying payment';
      case 'approved':
        return 'Preparing queue';
      default:
        return 'In progress';
    }
  }

  switch (s) {
    case 'queued_for_shipping':
    case 'awaiting_account_email':
      return ord.queue_position !== null && ord.queue_position > 1
        ? `Queue position ${ord.queue_position}`
        : 'Submit account details';
    case 'email_not_verified':
      return 'Fix account email';
    case 'verifying_account_email':
      return 'Checking email';
    case 'awaiting_verification_code':
      return 'Enter code';
    case 'code_not_verified':
      return 'Retry code';
    case 'verifying_code':
      return 'Checking code';
    case 'topup_in_progress':
      return 'Top-up in progress';
    case 'frozen_by_staff':
      return 'Order paused';
    case 'incomplete_order':
      return 'Action needed';
    case 'escalated_to_support':
      return 'Support review';
    case 'refund_pending':
      return 'Refund under review';
    default:
      return 'In progress';
  }
}

function formatQueueBundleResumeLabel(bundle: CustomerOrderBundle): string {
  const shp = bundle.shipping_order;
  if (!shp) {
    switch (bundle.payment_request.status) {
      case 'rejected':
        return 'Update payment';
      case 'pending_verification':
      case 'resubmitted':
        return 'Verifying payment';
      case 'approved':
        return 'Preparing queue';
      default:
        return 'In progress';
    }
  }

  if (
    shp.queue_pass_status === 'passed_once' ||
    shp.queue_pass_status === 'passed_again'
  ) {
    return 'Queue turn passed';
  }

  switch (shp.status) {
    case 'queued_for_shipping':
    case 'awaiting_account_email':
      return shp.queue_position !== null && shp.queue_position > 1
        ? `Queue position ${shp.queue_position}`
        : 'Submit account details';
    case 'email_not_verified':
      return 'Fix account email';
    case 'verifying_account_email':
      return 'Checking email';
    case 'awaiting_verification_code':
      return 'Enter code';
    case 'code_not_verified':
      return 'Retry code';
    case 'verifying_code':
      return 'Checking code';
    case 'topup_in_progress':
      return 'Top-up in progress';
    case 'frozen_by_staff':
      return 'Order paused';
    case 'incomplete_order':
      return 'Action needed';
    case 'escalated_to_support':
      return 'Support review';
    case 'refund_pending':
      return 'Refund under review';
    default:
      return 'In progress';
  }
}

function formatStoreOrderResumeLabel(status: StoreOrderStatus): string {
  switch (status) {
    case 'verifying_payment':
      return 'Verifying payment';
    case 'payment_not_verified':
      return 'Retry payment';
    case 'payment_confirmed':
      return 'Submit account details';
    case 'awaiting_code':
      return 'Enter code';
    case 'code_not_verified':
      return 'Retry code';
    case 'verifying_code':
      return 'Checking code';
    case 'processing':
      return 'Processing';
    case 'refund_requested':
      return 'Refund requested';
    case 'refund_not_completed':
      return 'Update refund';
    default:
      return 'In progress';
  }
}

const RELEVANT_ORDER_STORAGE_KEYS = new Set([
  'somplay_v2_customer_orders_v1',
  'somplay_active_customer_orders_v1',
]);

export function useActiveResumableOrder(params: {
  userId: string | null;
  isModalOpen: boolean;
  enabled?: boolean;
}): {
  activeOrder: ActiveResumableOrder | null;
  refreshActiveOrder: () => Promise<void>;
} {
  const { userId, isModalOpen, enabled = true } = params;
  const [activeOrder, setActiveOrder] = useState<ActiveResumableOrder | null>(
    null
  );
  const isModalOpenRef = useRef(isModalOpen);
  isModalOpenRef.current = isModalOpen;
  const wasModalOpenRef = useRef(isModalOpen);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const wasEnabledRef = useRef(enabled);
  const needsRefreshOnEnableRef = useRef(false);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const lastFetchedAtRef = useRef(0);
  const trackedEntityIdsRef = useRef<Set<string>>(new Set());
  const hasWaitingQueueOrderRef = useRef(false);

  const runRefresh = useCallback(
    async (force = false) => {
      if (!isSupabaseConfigured) {
        setActiveOrder((prev) => (prev === null ? prev : null));
        trackedEntityIdsRef.current = new Set();
        hasWaitingQueueOrderRef.current = false;
        return;
      }

      if (!enabledRef.current) {
        if (force) {
          needsRefreshOnEnableRef.current = true;
        }
        return;
      }

      if (inFlightRef.current) {
        return inFlightRef.current;
      }

      const now = Date.now();
      if (!force && now - lastFetchedAtRef.current < 4000) {
        return;
      }

      const task = (async () => {
        try {
          lastFetchedAtRef.current = Date.now();
          const candidates: ActiveResumableOrder[] = [];
          const seenRefs = new Set<string>();
          const nextTrackedIds = new Set<string>();
          let hasWaitingQueue = false;

          // 1. Signed-in customer's queue orders (Migration 011/012)
          if (userId) {
            const myOrders = await listMyCustomerOrders(20).catch(
              () => [] as CustomerOrderSummary[]
            );
            for (const ord of myOrders) {
              seenRefs.add(ord.payment_request_id);
              if (ord.shipping_order_id) seenRefs.add(ord.shipping_order_id);
              if (!isCustomerOrderSummaryEnded(ord)) {
                nextTrackedIds.add(ord.payment_request_id);
                if (ord.shipping_order_id) {
                  nextTrackedIds.add(ord.shipping_order_id);
                }
                if (ord.queue_position !== null && ord.queue_position > 1) {
                  hasWaitingQueue = true;
                }
              }
            }
            const activeAccountOrder = myOrders.find(
              (ord) => !isCustomerOrderSummaryEnded(ord)
            );
            if (activeAccountOrder) {
              candidates.push({
                kind: 'queue',
                orderRef:
                  activeAccountOrder.shipping_order_id ||
                  activeAccountOrder.payment_request_id,
                statusLabel: formatQueueSummaryResumeLabel(activeAccountOrder),
                updatedAt:
                  activeAccountOrder.updated_at || activeAccountOrder.created_at,
              });
            }
          }

          // 2. Guest / device-saved queue orders (verified live via get_customer_order_bundle)
          const savedQueueOrders = listSavedCustomerOrders()
            .filter(
              (rec) =>
                !seenRefs.has(rec.orderRef) &&
                (!rec.shippingOrderId || !seenRefs.has(rec.shippingOrderId))
            )
            .slice(0, 4);

          if (savedQueueOrders.length > 0) {
            const bundles = await Promise.all(
              savedQueueOrders.map((rec) =>
                getCustomerOrderBundle(rec.orderRef, rec.accessToken).catch(
                  () => null
                )
              )
            );
            for (const bundle of bundles) {
              if (!bundle || !isCustomerOrderResumable(bundle)) continue;
              nextTrackedIds.add(bundle.payment_request.id);
              if (bundle.shipping_order?.id) {
                nextTrackedIds.add(bundle.shipping_order.id);
                if (
                  bundle.shipping_order.queue_bucket === 'active' &&
                  bundle.shipping_order.queue_position !== null &&
                  bundle.shipping_order.queue_position > 1
                ) {
                  hasWaitingQueue = true;
                }
              }
              for (const r of bundle.refund_requests) {
                if (r.id) nextTrackedIds.add(r.id);
              }
              for (const t of bundle.support_tickets) {
                if (t.id) nextTrackedIds.add(t.id);
              }
              candidates.push({
                kind: 'queue',
                orderRef:
                  bundle.shipping_order?.id ?? bundle.payment_request.id,
                statusLabel: formatQueueBundleResumeLabel(bundle),
                updatedAt:
                  bundle.shipping_order?.updated_at ??
                  bundle.payment_request.created_at,
              });
            }
          }

          // 3. StorePurchaseModal active orders (verified live via get_customer_store_order)
          const savedStoreTokens = listSavedStoreOrderTokens().slice(0, 4);
          if (savedStoreTokens.length > 0) {
            const storeResults = await Promise.all(
              savedStoreTokens.map(async (tok) => {
                const found = await fetchCustomerStoreOrder(
                  tok.orderId,
                  tok.accessToken
                ).catch(() => null);
                return { tok, found };
              })
            );
            for (const { tok, found } of storeResults) {
              if (!found) continue;
              if (
                found.status === 'completed' ||
                found.status === 'refund_completed'
              ) {
                clearSavedCustomerOrderToken(tok.productId);
                continue;
              }
              nextTrackedIds.add(found.id);
              candidates.push({
                kind: 'store',
                productId: found.product_id || tok.productId,
                order: { ...found, access_token: tok.accessToken },
                statusLabel: formatStoreOrderResumeLabel(found.status),
                updatedAt: found.updated_at || tok.updatedAt,
              });
            }
          }

          trackedEntityIdsRef.current = nextTrackedIds;
          hasWaitingQueueOrderRef.current = hasWaitingQueue;

          if (candidates.length === 0) {
            setActiveOrder((prev) => (prev === null ? prev : null));
            return;
          }

          candidates.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          const next = candidates[0];
          setActiveOrder((prev) => {
            if (
              prev &&
              prev.kind === next.kind &&
              prev.statusLabel === next.statusLabel &&
              prev.updatedAt === next.updatedAt
            ) {
              if (
                prev.kind === 'queue' &&
                next.kind === 'queue' &&
                prev.orderRef === next.orderRef
              ) {
                return prev;
              }
              if (
                prev.kind === 'store' &&
                next.kind === 'store' &&
                prev.order.id === next.order.id
              ) {
                return prev;
              }
            }
            return next;
          });
        } catch {
          // Keep current state cleanly on transient network errors
        } finally {
          inFlightRef.current = null;
        }
      })();

      inFlightRef.current = task;
      return task;
    },
    [userId]
  );

  const refreshActiveOrder = useCallback(() => runRefresh(true), [runRefresh]);

  // Initial load & account change sync
  useEffect(() => {
    void runRefresh(true);
  }, [runRefresh]);

  // Catch up quietly when re-enabled after tab inactivity
  useEffect(() => {
    const wasEnabled = wasEnabledRef.current;
    wasEnabledRef.current = enabled;
    if (!wasEnabled && enabled && !isModalOpenRef.current) {
      const shouldForce = needsRefreshOnEnableRef.current;
      needsRefreshOnEnableRef.current = false;
      void runRefresh(shouldForce);
    }
  }, [enabled, runRefresh]);

  // Refresh immediately when an order modal closes so completed/updated orders reflect right away
  useEffect(() => {
    const wasOpen = wasModalOpenRef.current;
    wasModalOpenRef.current = isModalOpen;
    if (wasOpen && !isModalOpen) {
      if (enabledRef.current) {
        void runRefresh(true);
      } else {
        needsRefreshOnEnableRef.current = true;
      }
    }
  }, [isModalOpen, runRefresh]);

  // Focus, tab visibility, and relevant order localStorage changes
  useEffect(() => {
    const handleRefresh = () => {
      if (
        enabledRef.current &&
        document.visibilityState !== 'hidden' &&
        !isModalOpenRef.current
      ) {
        void runRefresh(false);
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        !RELEVANT_ORDER_STORAGE_KEYS.has(event.key)
      ) {
        return;
      }
      if (!enabledRef.current) {
        needsRefreshOnEnableRef.current = true;
        return;
      }
      if (!isModalOpenRef.current) {
        void runRefresh(true);
      }
    };
    window.addEventListener('focus', handleRefresh);
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleRefresh);
    return () => {
      window.removeEventListener('focus', handleRefresh);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleRefresh);
    };
  }, [runRefresh]);

  // Realtime sync while an active order exists, modal is closed, and host section is active
  const hasActiveOrder = Boolean(activeOrder);
  useEffect(() => {
    if (!isSupabaseConfigured || !hasActiveOrder || isModalOpen || !enabled) {
      return;
    }

    let signalTimer: number | null = null;
    const scheduleRefresh = () => {
      if (signalTimer !== null) window.clearTimeout(signalTimer);
      signalTimer = window.setTimeout(() => {
        signalTimer = null;
        void runRefresh(true);
      }, 250);
    };

    const client = supabase;
    const channel = client
      ? client
          .channel(createRealtimeChannelName('coins-resume-bar-sync'))
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'order_sync_signals' },
            (payload) => {
              const row = (payload.new ?? null) as
                | { domain?: string; entity_id?: string }
                | null;
              const entityId = row?.entity_id ? String(row.entity_id) : '';
              const domain = row?.domain ? String(row.domain) : '';
              if (entityId && trackedEntityIdsRef.current.has(entityId)) {
                scheduleRefresh();
                return;
              }
              if (hasWaitingQueueOrderRef.current && domain === 'shipping') {
                scheduleRefresh();
              }
            }
          )
          .subscribe()
      : null;

    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void runRefresh(false);
      }
    }, 20_000);

    return () => {
      if (signalTimer !== null) window.clearTimeout(signalTimer);
      window.clearInterval(interval);
      if (client && channel) {
        void client.removeChannel(channel);
      }
    };
  }, [hasActiveOrder, isModalOpen, enabled, runRefresh]);

  return { activeOrder, refreshActiveOrder };
}
