import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
  subscribeToRealtimeConnectionState,
  type RealtimeConnectionState,
} from '../services/dashboardRealtime';
import {
  listPaymentVerificationRequests,
  subscribeToPaymentSyncSignals,
  type PaymentVerificationRequest,
} from '../services/paymentVerification';
import {
  isCorrectionWaitingStatus,
  listShippingQueue,
  subscribeToShippingSyncSignals,
  type ShippingQueueItem,
} from '../services/shippingOrders';
import {
  buildStaffNotifications,
  computeSectionBadgeCounts,
  getSessionReadNotificationIds,
  markAllSessionNotificationsRead,
  markSessionNotificationRead,
  resolveStaffDomainAccess,
  type StaffNotificationItem,
  type StaffOperationalDomain,
  type StaffSectionBadgeCounts,
} from '../services/staffNotifications';
import {
  listStaffRefundRequests,
  subscribeToRefundSyncSignals,
  type StaffRefundRequest,
} from '../services/staffRefunds';
import {
  listStaffSupportTickets,
  subscribeToSupportSyncSignals,
  type StaffSupportTicketSummary,
} from '../services/staffSupport';
import {
  listStoreOrderEvents,
  listStoreOrdersForStaff,
  subscribeToStoreOrdersRealtime,
  type StoreOrder,
} from '../services/storeOrders';
import type { StaffPermissions, StoreOrderEvent } from '../types/database';
import { useAuth } from './AuthContext';

export interface StaffAccessPermissions {
  canPayment: boolean;
  canShipping: boolean;
  canRefund: boolean;
  canSupport: boolean;
  canLegacy: boolean;
  canManageProducts: boolean;
  canManageProductImages: boolean;
  canAccessProducts: boolean;
}

interface StaffNotificationsContextValue {
  hasStaffAccess: boolean;
  permissions: StaffPermissions;
  domainAccess: StaffAccessPermissions;
  realtimeState: RealtimeConnectionState;
  paymentRequests: PaymentVerificationRequest[];
  shippingOrders: ShippingQueueItem[];
  refundRequests: StaffRefundRequest[];
  supportTickets: StaffSupportTicketSummary[];
  legacyOrders: StoreOrder[];
  legacyEvents: StoreOrderEvent[];
  loadedFlags: {
    paymentRequests: boolean;
    shippingOrders: boolean;
    refundRequests: boolean;
    supportTickets: boolean;
    legacyOrders: boolean;
    legacyEvents: boolean;
  };
  loadingQueues: boolean;
  sectionBadges: StaffSectionBadgeCounts;
  notifications: StaffNotificationItem[];
  readNotificationIds: Set<string>;
  unreadNotificationsCount: number;
  markNotificationRead: (notificationId: string) => void;
  markAllNotificationsRead: () => void;
  setPaymentRequestsExternal: (rows: PaymentVerificationRequest[]) => void;
  setRefundRequestsExternal: (rows: StaffRefundRequest[]) => void;
  setSupportTicketsExternal: (rows: StaffSupportTicketSummary[]) => void;
  setLegacyOrdersExternal: (rows: StoreOrder[]) => void;
  setLegacyEventsExternal: (rows: StoreOrderEvent[]) => void;
  refreshDomain: (domain: StaffOperationalDomain) => Promise<void>;
  refreshAllAuthorizedQueues: (force?: boolean) => Promise<void>;
}

const DEFAULT_STAFF_PERMISSIONS: StaffPermissions = {
  can_verify_payment: false,
  can_verify_code: false,
  can_complete_order: false,
  can_handle_refund: false,
  can_view_unassigned_orders: false,
  manage_product_images: false,
  can_handle_shipping: false,
  can_verify_email: false,
  can_review_refund: false,
  can_confirm_refund: false,
  can_correct_verified_sender: false,
  can_handle_support: false,
  can_manage_products: false,
  can_view_audit_logs: false,
};

const ADMIN_FULL_PERMISSIONS: StaffPermissions = {
  can_verify_payment: true,
  can_verify_code: true,
  can_complete_order: true,
  can_handle_refund: true,
  can_view_unassigned_orders: true,
  manage_product_images: true,
  can_handle_shipping: true,
  can_verify_email: true,
  can_review_refund: true,
  can_confirm_refund: true,
  can_correct_verified_sender: true,
  can_handle_support: true,
  can_manage_products: true,
  can_view_audit_logs: true,
};

const StaffNotificationsContext = createContext<
  StaffNotificationsContextValue | undefined
>(undefined);

export function StaffNotificationsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();

  const hasStaffAccess = Boolean(user) && isStaffActive && (isAdmin || isEmployee);

  const permissions = useMemo<StaffPermissions>(
    () =>
      isAdmin
        ? ADMIN_FULL_PERMISSIONS
        : (profile?.staff_permissions ?? DEFAULT_STAFF_PERMISSIONS),
    [isAdmin, profile?.staff_permissions]
  );

  const resolvedAccess = useMemo(
    () =>
      resolveStaffDomainAccess({
        isAdmin,
        permissions,
        isStaffActive: hasStaffAccess,
      }),
    [isAdmin, permissions, hasStaffAccess]
  );

  const domainAccess = useMemo<StaffAccessPermissions>(() => {
    const canManageProducts =
      hasStaffAccess &&
      Boolean(isAdmin || permissions.can_manage_products === true);
    const canManageProductImages =
      hasStaffAccess &&
      Boolean(
        isAdmin ||
          permissions.can_manage_products === true ||
          permissions.manage_product_images === true
      );

    return {
      canPayment: hasStaffAccess && resolvedAccess.canPayment,
      canShipping: hasStaffAccess && resolvedAccess.canShipping,
      canRefund: hasStaffAccess && resolvedAccess.canRefund,
      canSupport: hasStaffAccess && resolvedAccess.canSupport,
      canLegacy: hasStaffAccess && resolvedAccess.canLegacy,
      canManageProducts,
      canManageProductImages,
      canAccessProducts: canManageProducts || canManageProductImages,
    };
  }, [hasStaffAccess, isAdmin, permissions, resolvedAccess]);

  const [paymentRequests, setPaymentRequests] = useState<
    PaymentVerificationRequest[]
  >([]);
  const [shippingOrders, setShippingOrders] = useState<ShippingQueueItem[]>([]);
  const [refundRequests, setRefundRequests] = useState<StaffRefundRequest[]>(
    []
  );
  const [supportTickets, setSupportTickets] = useState<
    StaffSupportTicketSummary[]
  >([]);
  const [legacyOrders, setLegacyOrders] = useState<StoreOrder[]>([]);
  const [legacyEvents, setLegacyEvents] = useState<StoreOrderEvent[]>([]);

  const [loadedFlags, setLoadedFlags] = useState({
    paymentRequests: false,
    shippingOrders: false,
    refundRequests: false,
    supportTickets: false,
    legacyOrders: false,
    legacyEvents: false,
  });
  const loadedRef = useRef({
    paymentRequests: false,
    shippingOrders: false,
    refundRequests: false,
    supportTickets: false,
    legacyOrders: false,
    legacyEvents: false,
  });
  const [loadingQueues, setLoadingQueues] = useState(false);
  const [realtimeState, setRealtimeState] =
    useState<RealtimeConnectionState>('connected');
  const [notificationNowMs, setNotificationNowMs] = useState(() => Date.now());
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(
    () => getSessionReadNotificationIds(user?.id)
  );

  const markLoaded = useCallback(
    (key: keyof typeof loadedFlags, value = true) => {
      loadedRef.current[key] = value;
      setLoadedFlags((prev) =>
        prev[key] === value ? prev : { ...prev, [key]: value }
      );
    },
    []
  );

  const refreshPaymentRaw = useCallback(async () => {
    if (!user || !domainAccess.canPayment) return;
    const rows = await listPaymentVerificationRequests({ limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setPaymentRequests(rows);
      markLoaded('paymentRequests', true);
    }
  }, [user, domainAccess.canPayment, markLoaded]);

  const refreshShippingRaw = useCallback(async () => {
    if (!user || !domainAccess.canShipping) return;
    const rows = await listShippingQueue({ bucket: null, limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setShippingOrders(rows);
      markLoaded('shippingOrders', true);
    }
  }, [user, domainAccess.canShipping, markLoaded]);

  const refreshRefundRaw = useCallback(async () => {
    if (!user || !domainAccess.canRefund) return;
    const rows = await listStaffRefundRequests({ limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setRefundRequests(rows);
      markLoaded('refundRequests', true);
    }
  }, [user, domainAccess.canRefund, markLoaded]);

  const refreshSupportRaw = useCallback(async () => {
    if (!user || !domainAccess.canSupport) return;
    const rows = await listStaffSupportTickets({
      status: null,
      limit: 300,
    }).catch(() => null);
    if (rows) {
      setSupportTickets(rows);
      markLoaded('supportTickets', true);
    }
  }, [user, domainAccess.canSupport, markLoaded]);

  const refreshLegacyRaw = useCallback(async () => {
    if (!user || !domainAccess.canLegacy) return;
    const [ordRows, evRows] = await Promise.all([
      listStoreOrdersForStaff().catch(() => null),
      listStoreOrderEvents().catch(() => null),
    ]);
    if (ordRows) {
      setLegacyOrders(ordRows);
      markLoaded('legacyOrders', true);
    }
    if (evRows) {
      setLegacyEvents(evRows);
      markLoaded('legacyEvents', true);
    }
  }, [user, domainAccess.canLegacy, markLoaded]);

  const runnersRef = useRef<{
    payment: ReturnType<typeof createCoalescedAsyncRunner>;
    shipping: ReturnType<typeof createCoalescedAsyncRunner>;
    refund: ReturnType<typeof createCoalescedAsyncRunner>;
    support: ReturnType<typeof createCoalescedAsyncRunner>;
    legacy: ReturnType<typeof createCoalescedAsyncRunner>;
  } | null>(null);

  const latestRawRef = useRef({
    refreshPaymentRaw,
    refreshShippingRaw,
    refreshRefundRaw,
    refreshSupportRaw,
    refreshLegacyRaw,
  });
  latestRawRef.current = {
    refreshPaymentRaw,
    refreshShippingRaw,
    refreshRefundRaw,
    refreshSupportRaw,
    refreshLegacyRaw,
  };

  if (!runnersRef.current) {
    runnersRef.current = {
      payment: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshPaymentRaw()
      ),
      shipping: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshShippingRaw()
      ),
      refund: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshRefundRaw()
      ),
      support: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshSupportRaw()
      ),
      legacy: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshLegacyRaw()
      ),
    };
  }

  useEffect(() => {
    const runners = runnersRef.current;
    return () => {
      if (!runners) return;
      Object.values(runners).forEach((r) => r.cancel());
    };
  }, []);

  const refreshDomain = useCallback(async (domain: StaffOperationalDomain) => {
    const runner = runnersRef.current?.[domain];
    if (runner) {
      await runner.trigger();
      return;
    }
    if (domain === 'payment') await latestRawRef.current.refreshPaymentRaw();
    else if (domain === 'shipping') await latestRawRef.current.refreshShippingRaw();
    else if (domain === 'refund') await latestRawRef.current.refreshRefundRaw();
    else if (domain === 'support') await latestRawRef.current.refreshSupportRaw();
    else if (domain === 'legacy') await latestRawRef.current.refreshLegacyRaw();
  }, []);

  const refreshAllAuthorizedQueues = useCallback(
    async (force = false) => {
      if (!user || !hasStaffAccess) {
        setLoadingQueues(false);
        return;
      }

      const fetchPayment =
        domainAccess.canPayment && (force || !loadedRef.current.paymentRequests);
      const fetchShipping =
        domainAccess.canShipping && (force || !loadedRef.current.shippingOrders);
      const fetchRefund =
        domainAccess.canRefund && (force || !loadedRef.current.refundRequests);
      const fetchSupport =
        domainAccess.canSupport && (force || !loadedRef.current.supportTickets);
      const fetchLegacy =
        domainAccess.canLegacy &&
        (force ||
          !loadedRef.current.legacyOrders ||
          !loadedRef.current.legacyEvents);

      if (
        !fetchPayment &&
        !fetchShipping &&
        !fetchRefund &&
        !fetchSupport &&
        !fetchLegacy
      ) {
        setLoadingQueues(false);
        return;
      }

      setLoadingQueues(true);
      try {
        await Promise.all([
          fetchPayment ? latestRawRef.current.refreshPaymentRaw() : Promise.resolve(),
          fetchShipping ? latestRawRef.current.refreshShippingRaw() : Promise.resolve(),
          fetchRefund ? latestRawRef.current.refreshRefundRaw() : Promise.resolve(),
          fetchSupport ? latestRawRef.current.refreshSupportRaw() : Promise.resolve(),
          fetchLegacy ? latestRawRef.current.refreshLegacyRaw() : Promise.resolve(),
        ]);
      } finally {
        setLoadingQueues(false);
      }
    },
    [
      user,
      hasStaffAccess,
      domainAccess.canPayment,
      domainAccess.canShipping,
      domainAccess.canRefund,
      domainAccess.canSupport,
      domainAccess.canLegacy,
    ]
  );

  // Reset on user/role change
  useEffect(() => {
    loadedRef.current = {
      paymentRequests: false,
      shippingOrders: false,
      refundRequests: false,
      supportTickets: false,
      legacyOrders: false,
      legacyEvents: false,
    };
    setLoadedFlags({
      paymentRequests: false,
      shippingOrders: false,
      refundRequests: false,
      supportTickets: false,
      legacyOrders: false,
      legacyEvents: false,
    });
    setPaymentRequests([]);
    setShippingOrders([]);
    setRefundRequests([]);
    setSupportTickets([]);
    setLegacyOrders([]);
    setLegacyEvents([]);
    setReadNotificationIds(getSessionReadNotificationIds(user?.id));
  }, [user?.id, hasStaffAccess, isAdmin]);

  // Clear revoked domain state immediately if employee permissions change live
  useEffect(() => {
    if (!domainAccess.canPayment) {
      setPaymentRequests([]);
      markLoaded('paymentRequests', false);
    }
    if (!domainAccess.canShipping) {
      setShippingOrders([]);
      markLoaded('shippingOrders', false);
    }
    if (!domainAccess.canRefund) {
      setRefundRequests([]);
      markLoaded('refundRequests', false);
    }
    if (!domainAccess.canSupport) {
      setSupportTickets([]);
      markLoaded('supportTickets', false);
    }
    if (!domainAccess.canLegacy) {
      setLegacyOrders([]);
      setLegacyEvents([]);
      markLoaded('legacyOrders', false);
      markLoaded('legacyEvents', false);
    }
  }, [
    domainAccess.canPayment,
    domainAccess.canShipping,
    domainAccess.canRefund,
    domainAccess.canSupport,
    domainAccess.canLegacy,
    markLoaded,
  ]);

  // Initial preload whenever staff user has access or gains a new domain permission
  useEffect(() => {
    if (!hasStaffAccess) return;
    void refreshAllAuthorizedQueues(false);
  }, [hasStaffAccess, refreshAllAuthorizedQueues]);

  // Shared Realtime subscriptions using existing dashboardRealtime.ts infrastructure
  useEffect(() => {
    if (!hasStaffAccess) return;

    const unsubConn = subscribeToRealtimeConnectionState(setRealtimeState);
    const unsubPayment = domainAccess.canPayment
      ? subscribeToPaymentSyncSignals(() => {
          void refreshDomain('payment');
        })
      : () => {};
    const unsubShipping = domainAccess.canShipping
      ? subscribeToShippingSyncSignals(() => {
          void refreshDomain('shipping');
        })
      : () => {};
    const unsubRefund = domainAccess.canRefund
      ? subscribeToRefundSyncSignals(() => {
          void refreshDomain('refund');
        })
      : () => {};
    const unsubSupport = domainAccess.canSupport
      ? subscribeToSupportSyncSignals(() => {
          void refreshDomain('support');
        })
      : () => {};
    const unsubLegacy = domainAccess.canLegacy
      ? subscribeToStoreOrdersRealtime(() => {
          void refreshDomain('legacy');
        })
      : () => {};

    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      if (domainAccess.canPayment) void refreshDomain('payment');
      if (domainAccess.canShipping) void refreshDomain('shipping');
      if (domainAccess.canRefund) void refreshDomain('refund');
      if (domainAccess.canSupport) void refreshDomain('support');
      if (domainAccess.canLegacy) void refreshDomain('legacy');
    });

    return () => {
      unsubConn();
      unsubPayment();
      unsubShipping();
      unsubRefund();
      unsubSupport();
      unsubLegacy();
      unsubCatchUp();
    };
  }, [
    hasStaffAccess,
    domainAccess.canPayment,
    domainAccess.canShipping,
    domainAccess.canRefund,
    domainAccess.canSupport,
    domainAccess.canLegacy,
    refreshDomain,
  ]);

  // Earliest-deadline wake-up for active shipping correction timers
  useEffect(() => {
    if (!domainAccess.canShipping) return;
    const now = Date.now();
    setNotificationNowMs(now);

    let earliestNextExpiryMs: number | null = null;
    for (const item of shippingOrders) {
      if (
        item.queue_bucket !== 'active' ||
        !isCorrectionWaitingStatus(item.status) ||
        item.timer_expired_flag ||
        item.correction_phase === 'none' ||
        item.correction_phase === 'expired_awaiting_staff' ||
        !item.correction_phase_expires_at
      ) {
        continue;
      }
      const expiresMs = new Date(item.correction_phase_expires_at).getTime();
      if (
        Number.isFinite(expiresMs) &&
        expiresMs > now &&
        (earliestNextExpiryMs === null || expiresMs < earliestNextExpiryMs)
      ) {
        earliestNextExpiryMs = expiresMs;
      }
    }

    if (earliestNextExpiryMs === null) return;

    const delayMs = Math.min(
      Math.max(50, earliestNextExpiryMs - now + 50),
      2_147_483_647
    );
    const timerId = window.setTimeout(() => {
      setNotificationNowMs(Date.now());
    }, delayMs);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        earliestNextExpiryMs !== null &&
        Date.now() >= earliestNextExpiryMs
      ) {
        setNotificationNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [domainAccess.canShipping, shippingOrders]);

  const accessScope = useMemo(
    () => ({
      isAdmin,
      permissions,
      isStaffActive: hasStaffAccess,
    }),
    [isAdmin, permissions, hasStaffAccess]
  );

  const sectionBadges = useMemo(
    () =>
      hasStaffAccess
        ? computeSectionBadgeCounts({
            scope: accessScope,
            paymentRequests: domainAccess.canPayment ? paymentRequests : [],
            shippingOrders: domainAccess.canShipping ? shippingOrders : [],
            refundRequests: domainAccess.canRefund ? refundRequests : [],
            supportTickets: domainAccess.canSupport ? supportTickets : [],
            legacyOrders: domainAccess.canLegacy ? legacyOrders : [],
          })
        : { payment: 0, shipping: 0, refund: 0, support: 0, legacy: 0 },
    [
      hasStaffAccess,
      accessScope,
      domainAccess.canPayment,
      domainAccess.canShipping,
      domainAccess.canRefund,
      domainAccess.canSupport,
      domainAccess.canLegacy,
      paymentRequests,
      shippingOrders,
      refundRequests,
      supportTickets,
      legacyOrders,
    ]
  );

  const notifications = useMemo(
    () =>
      hasStaffAccess
        ? buildStaffNotifications({
            scope: accessScope,
            paymentRequests: domainAccess.canPayment ? paymentRequests : [],
            shippingOrders: domainAccess.canShipping ? shippingOrders : [],
            refundRequests: domainAccess.canRefund ? refundRequests : [],
            supportTickets: domainAccess.canSupport ? supportTickets : [],
            legacyOrders: domainAccess.canLegacy ? legacyOrders : [],
            nowMs: notificationNowMs,
          })
        : [],
    [
      hasStaffAccess,
      accessScope,
      domainAccess.canPayment,
      domainAccess.canShipping,
      domainAccess.canRefund,
      domainAccess.canSupport,
      domainAccess.canLegacy,
      paymentRequests,
      shippingOrders,
      refundRequests,
      supportTickets,
      legacyOrders,
      notificationNowMs,
    ]
  );

  const unreadNotificationsCount = useMemo(
    () =>
      notifications.reduce(
        (acc, item) => acc + (readNotificationIds.has(item.id) ? 0 : 1),
        0
      ),
    [notifications, readNotificationIds]
  );

  const markNotificationRead = useCallback(
    (notificationId: string) => {
      setReadNotificationIds(
        markSessionNotificationRead(user?.id, notificationId)
      );
    },
    [user?.id]
  );

  const markAllNotificationsRead = useCallback(() => {
    setReadNotificationIds(
      markAllSessionNotificationsRead(
        user?.id,
        notifications.map((n) => n.id)
      )
    );
  }, [user?.id, notifications]);

  const setPaymentRequestsExternal = useCallback(
    (rows: PaymentVerificationRequest[]) => {
      setPaymentRequests(rows);
      markLoaded('paymentRequests', true);
    },
    [markLoaded]
  );

  const setRefundRequestsExternal = useCallback(
    (rows: StaffRefundRequest[]) => {
      setRefundRequests(rows);
      markLoaded('refundRequests', true);
    },
    [markLoaded]
  );

  const setSupportTicketsExternal = useCallback(
    (rows: StaffSupportTicketSummary[]) => {
      setSupportTickets(rows);
      markLoaded('supportTickets', true);
    },
    [markLoaded]
  );

  const setLegacyOrdersExternal = useCallback(
    (rows: StoreOrder[]) => {
      setLegacyOrders(rows);
      markLoaded('legacyOrders', true);
    },
    [markLoaded]
  );

  const setLegacyEventsExternal = useCallback(
    (rows: StoreOrderEvent[]) => {
      setLegacyEvents(rows);
      markLoaded('legacyEvents', true);
    },
    [markLoaded]
  );

  const value = useMemo<StaffNotificationsContextValue>(
    () => ({
      hasStaffAccess,
      permissions,
      domainAccess,
      realtimeState,
      paymentRequests,
      shippingOrders,
      refundRequests,
      supportTickets,
      legacyOrders,
      legacyEvents,
      loadedFlags,
      loadingQueues,
      sectionBadges,
      notifications,
      readNotificationIds,
      unreadNotificationsCount,
      markNotificationRead,
      markAllNotificationsRead,
      setPaymentRequestsExternal,
      setRefundRequestsExternal,
      setSupportTicketsExternal,
      setLegacyOrdersExternal,
      setLegacyEventsExternal,
      refreshDomain,
      refreshAllAuthorizedQueues,
    }),
    [
      hasStaffAccess,
      permissions,
      domainAccess,
      realtimeState,
      paymentRequests,
      shippingOrders,
      refundRequests,
      supportTickets,
      legacyOrders,
      legacyEvents,
      loadedFlags,
      loadingQueues,
      sectionBadges,
      notifications,
      readNotificationIds,
      unreadNotificationsCount,
      markNotificationRead,
      markAllNotificationsRead,
      setPaymentRequestsExternal,
      setRefundRequestsExternal,
      setSupportTicketsExternal,
      setLegacyOrdersExternal,
      setLegacyEventsExternal,
      refreshDomain,
      refreshAllAuthorizedQueues,
    ]
  );

  return (
    <StaffNotificationsContext.Provider value={value}>
      {children}
    </StaffNotificationsContext.Provider>
  );
}

export function useStaffNotifications(): StaffNotificationsContextValue {
  const ctx = useContext(StaffNotificationsContext);
  if (!ctx) {
    throw new Error(
      'useStaffNotifications must be used inside StaffNotificationsProvider'
    );
  }
  return ctx;
}
