import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Award,
  Loader2,
  MessageSquare,
  Package,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Truck,
  WifiOff,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { PaymentVerificationQueuePanel } from '../components/dashboard/PaymentVerificationQueuePanel';
import { RefundRequestsPanel } from '../components/dashboard/RefundRequestsPanel';
import { ShippingOrdersPanel } from '../components/dashboard/ShippingOrdersPanel';
import { StoreProductsManagerPanel } from '../components/dashboard/StoreProductsManagerPanel';
import { SupportTicketsPanel } from '../components/dashboard/SupportTicketsPanel';
import { useAuth } from '../context/AuthContext';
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
  listShippingQueue,
  subscribeToShippingSyncSignals,
  type ShippingQueueItem,
} from '../services/shippingOrders';
import {
  listStaffRefundRequests,
  subscribeToRefundSyncSignals,
  type StaffRefundRequest,
} from '../services/staffRefunds';
import {
  clockInStaff,
  clockOutStaff,
  formatDurationMs,
  listWorkSessions,
  subscribeToStaffWorkSessions,
} from '../services/storeManagement';
import {
  listStoreOrderEvents,
  listStoreOrdersForStaff,
  subscribeToStoreOrdersRealtime,
  toReadableOrderError,
  type StoreOrder,
} from '../services/storeOrders';
import {
  getStoreProducts,
  subscribeToStoreProducts,
} from '../services/storeProducts';
import { buildUnifiedOrderMetrics } from '../services/unifiedOrderMetrics';
import type {
  StaffWorkSession,
  StoreOrderEvent,
  StoreProduct,
} from '../types/database';

type EmployeeTab =
  | 'payment_queue'
  | 'shipping_queue'
  | 'refunds'
  | 'support'
  | 'products'
  | 'performance'
  | 'legacy_orders';

interface EmployeeDashboardPageProps {
  onBack: () => void;
}

export function EmployeeDashboardPage({ onBack }: EmployeeDashboardPageProps) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();
  const [activeTab, setActiveTab] = useState<EmployeeTab>('performance');
  const [tabInitialized, setTabInitialized] = useState(false);

  const [paymentRequests, setPaymentRequests] = useState<
    PaymentVerificationRequest[]
  >([]);
  const [shippingOrders, setShippingOrders] = useState<ShippingQueueItem[]>([]);
  const [refundRequests, setRefundRequests] = useState<StaffRefundRequest[]>(
    []
  );
  const [legacyOrders, setLegacyOrders] = useState<StoreOrder[]>([]);
  const [events, setEvents] = useState<StoreOrderEvent[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [storeProducts, setStoreProducts] = useState<StoreProduct[]>([]);
  const [loadedFlags, setLoadedFlags] = useState({
    paymentRequests: false,
    shippingOrders: false,
    refundRequests: false,
    legacyOrders: false,
    events: false,
    sessions: false,
    products: false,
  });
  const loadedRef = useRef({
    paymentRequests: false,
    shippingOrders: false,
    refundRequests: false,
    legacyOrders: false,
    events: false,
    sessions: false,
    products: false,
  });
  const [loading, setLoading] = useState(false);
  const [clockBusy, setClockBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] =
    useState<RealtimeConnectionState>('connected');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const markLoaded = useCallback(
    (key: keyof typeof loadedFlags, value = true) => {
      loadedRef.current[key] = value;
      setLoadedFlags((prev) =>
        prev[key] === value ? prev : { ...prev, [key]: value }
      );
    },
    []
  );

  const hasAccess = Boolean(user) && (isEmployee || isAdmin) && isStaffActive;
  const permissions = useMemo(
    () =>
      isAdmin
        ? {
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
          }
        : (profile?.staff_permissions ?? {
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
          }),
    [isAdmin, profile?.staff_permissions]
  );

  const canAccessPayment = Boolean(
    isAdmin || permissions.can_verify_payment === true
  );
  const canAccessShipping = Boolean(
    isAdmin ||
      permissions.can_handle_shipping === true ||
      permissions.can_complete_order === true ||
      permissions.can_verify_email === true ||
      permissions.can_verify_code === true
  );
  const canAccessRefunds = Boolean(isAdmin);
  const canAccessSupport = Boolean(
    isAdmin || permissions.can_handle_support === true
  );
  const canManageProducts = Boolean(
    isAdmin || permissions.can_manage_products === true
  );
  const canManageProductImages = Boolean(
    isAdmin ||
      permissions.can_manage_products === true ||
      permissions.manage_product_images === true
  );
  const canAccessProducts = canManageProducts || canManageProductImages;

  useEffect(() => {
    if (!hasAccess) {
      setTabInitialized(false);
      return;
    }
    if (tabInitialized) return;
    const firstTab: EmployeeTab = canAccessPayment
      ? 'payment_queue'
      : canAccessShipping
        ? 'shipping_queue'
        : canAccessRefunds
          ? 'refunds'
          : canAccessSupport
            ? 'support'
            : canAccessProducts
              ? 'products'
              : 'performance';
    setActiveTab(firstTab);
    setTabInitialized(true);
  }, [
    canAccessPayment,
    canAccessProducts,
    canAccessRefunds,
    canAccessShipping,
    canAccessSupport,
    hasAccess,
    tabInitialized,
  ]);

  const activeTabRef = useRef<EmployeeTab>(activeTab);
  activeTabRef.current = activeTab;
  const shippingDirtyRef = useRef(false);

  const refreshWorkSessionsRaw = useCallback(async () => {
    if (!user || !hasAccess) return;
    const rows = await listWorkSessions(user.id).catch(() => null);
    if (rows) {
      setSessions(rows);
      markLoaded('sessions', true);
    }
  }, [user, hasAccess, markLoaded]);

  const refreshPaymentQueueRaw = useCallback(async () => {
    if (!user || !hasAccess || !canAccessPayment) return;
    const rows = await listPaymentVerificationRequests({ limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setPaymentRequests(rows);
      markLoaded('paymentRequests', true);
    }
  }, [user, hasAccess, canAccessPayment, markLoaded]);

  const refreshShippingQueueRaw = useCallback(async () => {
    if (!user || !hasAccess || !canAccessShipping) return;
    shippingDirtyRef.current = false;
    const rows = await listShippingQueue({ bucket: null, limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setShippingOrders(rows);
      markLoaded('shippingOrders', true);
    }
  }, [user, hasAccess, canAccessShipping, markLoaded]);

  const refreshRefundQueueRaw = useCallback(async () => {
    if (!user || !hasAccess || !canAccessRefunds) return;
    const rows = await listStaffRefundRequests({ limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setRefundRequests(rows);
      markLoaded('refundRequests', true);
    }
  }, [user, hasAccess, canAccessRefunds, markLoaded]);

  const refreshLegacyOrdersAndEventsRaw = useCallback(
    async (includeOrders = true, includeEvents = true) => {
      if (!user || !hasAccess) return;
      const [ordList, evList] = await Promise.all([
        includeOrders
          ? listStoreOrdersForStaff().catch(() => null)
          : Promise.resolve(null),
        includeEvents
          ? listStoreOrderEvents().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (ordList) {
        setLegacyOrders(ordList);
        markLoaded('legacyOrders', true);
      }
      if (evList) {
        setEvents(evList);
        markLoaded('events', true);
      }
    },
    [user, hasAccess, markLoaded]
  );

  const refreshProductsRaw = useCallback(async () => {
    if (!user || !hasAccess || !canAccessProducts) return;
    const rows = await getStoreProducts({
      includeInactive: true,
      force: true,
    }).catch(() => null);
    if (rows) {
      setStoreProducts(rows);
      markLoaded('products', true);
    }
  }, [user, hasAccess, canAccessProducts, markLoaded]);

  const runnersRef = useRef<{
    sessions: ReturnType<typeof createCoalescedAsyncRunner>;
    payment: ReturnType<typeof createCoalescedAsyncRunner>;
    shipping: ReturnType<typeof createCoalescedAsyncRunner>;
    refund: ReturnType<typeof createCoalescedAsyncRunner>;
    legacy: ReturnType<typeof createCoalescedAsyncRunner>;
    products: ReturnType<typeof createCoalescedAsyncRunner>;
  } | null>(null);

  const latestRawRef = useRef({
    refreshWorkSessionsRaw,
    refreshPaymentQueueRaw,
    refreshShippingQueueRaw,
    refreshRefundQueueRaw,
    refreshLegacyOrdersAndEventsRaw,
    refreshProductsRaw,
  });
  latestRawRef.current = {
    refreshWorkSessionsRaw,
    refreshPaymentQueueRaw,
    refreshShippingQueueRaw,
    refreshRefundQueueRaw,
    refreshLegacyOrdersAndEventsRaw,
    refreshProductsRaw,
  };

  if (!runnersRef.current) {
    runnersRef.current = {
      sessions: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshWorkSessionsRaw()
      ),
      payment: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshPaymentQueueRaw()
      ),
      shipping: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshShippingQueueRaw()
      ),
      refund: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshRefundQueueRaw()
      ),
      legacy: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshLegacyOrdersAndEventsRaw(
          loadedRef.current.legacyOrders,
          loadedRef.current.events
        )
      ),
      products: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshProductsRaw()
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

  const refreshWorkSessions = useCallback(
    () =>
      runnersRef.current?.sessions.trigger() ??
      latestRawRef.current.refreshWorkSessionsRaw(),
    []
  );
  const refreshPaymentQueue = useCallback(
    () =>
      runnersRef.current?.payment.trigger() ??
      latestRawRef.current.refreshPaymentQueueRaw(),
    []
  );
  const refreshShippingQueue = useCallback(
    () =>
      runnersRef.current?.shipping.trigger() ??
      latestRawRef.current.refreshShippingQueueRaw(),
    []
  );
  const refreshRefundQueue = useCallback(
    () =>
      runnersRef.current?.refund.trigger() ??
      latestRawRef.current.refreshRefundQueueRaw(),
    []
  );
  const refreshLegacyOrdersAndEvents = useCallback(
    () =>
      runnersRef.current?.legacy.trigger() ??
      latestRawRef.current.refreshLegacyOrdersAndEventsRaw(
        loadedRef.current.legacyOrders,
        loadedRef.current.events
      ),
    []
  );
  const refreshProducts = useCallback(
    () =>
      runnersRef.current?.products.trigger() ??
      latestRawRef.current.refreshProductsRaw(),
    []
  );

  const handleShippingPanelMutated = useCallback(() => {
    shippingDirtyRef.current = true;
    if (loadedRef.current.shippingOrders) {
      void refreshShippingQueue();
    }
  }, [refreshShippingQueue]);

  const loadTabDependencies = useCallback(
    async (tab: EmployeeTab, forceReload = false) => {
      if (!user || !hasAccess) {
        setLoading(false);
        return;
      }

      const fetchSessions = forceReload || !loadedRef.current.sessions;
      const fetchProducts =
        tab === 'products' &&
        canAccessProducts &&
        (forceReload || !loadedRef.current.products);

      const isPerformance = tab === 'performance';
      const fetchPayment =
        (isPerformance || (forceReload && tab === 'payment_queue')) &&
        canAccessPayment &&
        (forceReload || !loadedRef.current.paymentRequests);
      const fetchShipping =
        (isPerformance || (forceReload && tab === 'shipping_queue')) &&
        canAccessShipping &&
        (forceReload || !loadedRef.current.shippingOrders);
      const fetchRefunds =
        (isPerformance || (forceReload && tab === 'refunds')) &&
        canAccessRefunds &&
        (forceReload || !loadedRef.current.refundRequests);
      const fetchLegacyOrders =
        (isPerformance || (forceReload && tab === 'legacy_orders')) &&
        (forceReload || !loadedRef.current.legacyOrders);
      const fetchEvents =
        (isPerformance || (forceReload && tab === 'legacy_orders')) &&
        (forceReload || !loadedRef.current.events);

      if (
        !fetchSessions &&
        !fetchProducts &&
        !fetchPayment &&
        !fetchShipping &&
        !fetchRefunds &&
        !fetchLegacyOrders &&
        !fetchEvents
      ) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      if (fetchShipping) shippingDirtyRef.current = false;
      try {
        const [
          prqList,
          shpList,
          rfdList,
          ordList,
          evList,
          shiftList,
          prodList,
        ] = await Promise.all([
          fetchPayment
            ? listPaymentVerificationRequests({ limit: 300 }).catch(
                () => [] as PaymentVerificationRequest[]
              )
            : Promise.resolve(null),
          fetchShipping
            ? listShippingQueue({ bucket: null, limit: 300 }).catch(
                () => [] as ShippingQueueItem[]
              )
            : Promise.resolve(null),
          fetchRefunds
            ? listStaffRefundRequests({ limit: 300 }).catch(
                () => [] as StaffRefundRequest[]
              )
            : Promise.resolve(null),
          fetchLegacyOrders
            ? listStoreOrdersForStaff().catch(() => [] as StoreOrder[])
            : Promise.resolve(null),
          fetchEvents
            ? listStoreOrderEvents().catch(() => [] as StoreOrderEvent[])
            : Promise.resolve(null),
          fetchSessions
            ? listWorkSessions(user.id).catch(() => [] as StaffWorkSession[])
            : Promise.resolve(null),
          fetchProducts
            ? getStoreProducts({ includeInactive: true, force: forceReload }).catch(
                () => [] as StoreProduct[]
              )
            : Promise.resolve(null),
        ]);
        if (prqList) {
          setPaymentRequests(prqList);
          markLoaded('paymentRequests', true);
        }
        if (shpList) {
          setShippingOrders(shpList);
          markLoaded('shippingOrders', true);
        }
        if (rfdList) {
          setRefundRequests(rfdList);
          markLoaded('refundRequests', true);
        }
        if (ordList) {
          setLegacyOrders(ordList);
          markLoaded('legacyOrders', true);
        }
        if (evList) {
          setEvents(evList);
          markLoaded('events', true);
        }
        if (shiftList) {
          setSessions(shiftList);
          markLoaded('sessions', true);
        }
        if (prodList) {
          setStoreProducts(prodList);
          markLoaded('products', true);
        }
      } catch (err) {
        setError(
          toReadableOrderError(err, 'Unable to load employee dashboard data.')
        );
      } finally {
        setLoading(false);
      }
    },
    [
      user,
      hasAccess,
      canAccessPayment,
      canAccessProducts,
      canAccessShipping,
      canAccessRefunds,
      markLoaded,
    ]
  );

  useEffect(() => {
    loadedRef.current = {
      paymentRequests: false,
      shippingOrders: false,
      refundRequests: false,
      legacyOrders: false,
      events: false,
      sessions: false,
      products: false,
    };
    setLoadedFlags({
      paymentRequests: false,
      shippingOrders: false,
      refundRequests: false,
      legacyOrders: false,
      events: false,
      sessions: false,
      products: false,
    });
  }, [user?.id, hasAccess]);

  useEffect(() => {
    if (!hasAccess || !tabInitialized) return;
    void loadTabDependencies(activeTab, false);
  }, [hasAccess, tabInitialized, activeTab, loadTabDependencies]);

  useEffect(() => {
    if (
      activeTab !== 'shipping_queue' &&
      shippingDirtyRef.current &&
      loadedRef.current.shippingOrders
    ) {
      void refreshShippingQueue();
    }
  }, [activeTab, refreshShippingQueue]);

  useEffect(() => {
    if (!hasAccess) return;

    const unsubConn = subscribeToRealtimeConnectionState(setRealtimeState);
    const unsubPayment = canAccessPayment
      ? subscribeToPaymentSyncSignals(() => {
          if (activeTabRef.current === 'payment_queue') return;
          if (!loadedRef.current.paymentRequests) return;
          void refreshPaymentQueue();
        })
      : () => {};
    const unsubShipping = canAccessShipping
      ? subscribeToShippingSyncSignals(() => {
          if (activeTabRef.current === 'shipping_queue') {
            shippingDirtyRef.current = true;
          }
          if (!loadedRef.current.shippingOrders) return;
          void refreshShippingQueue();
        })
      : () => {};
    const unsubRefund = canAccessRefunds
      ? subscribeToRefundSyncSignals(() => {
          if (activeTabRef.current === 'refunds') return;
          if (!loadedRef.current.refundRequests) return;
          void refreshRefundQueue();
        })
      : () => {};
    const unsubLegacy = subscribeToStoreOrdersRealtime(() => {
      if (activeTabRef.current === 'legacy_orders') return;
      if (!loadedRef.current.legacyOrders && !loadedRef.current.events) return;
      void refreshLegacyOrdersAndEvents();
    });
    const unsubProducts = canAccessProducts
      ? subscribeToStoreProducts(() => {
          if (!loadedRef.current.products) return;
          void refreshProducts();
        })
      : () => {};
    const unsubWorkSessions = subscribeToStaffWorkSessions(() => {
      void refreshWorkSessions();
    });

    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      const loaded = loadedRef.current;
      void refreshWorkSessions();
      if (
        canAccessPayment &&
        loaded.paymentRequests &&
        activeTabRef.current !== 'payment_queue'
      ) {
        void refreshPaymentQueue();
      }
      if (canAccessShipping && loaded.shippingOrders) {
        void refreshShippingQueue();
      }
      if (
        canAccessRefunds &&
        loaded.refundRequests &&
        activeTabRef.current !== 'refunds'
      ) {
        void refreshRefundQueue();
      }
      if (
        (loaded.legacyOrders || loaded.events) &&
        activeTabRef.current !== 'legacy_orders'
      ) {
        void refreshLegacyOrdersAndEvents();
      }
      if (canAccessProducts && loaded.products) {
        void refreshProducts();
      }
    });

    return () => {
      unsubConn();
      unsubPayment();
      unsubShipping();
      unsubRefund();
      unsubLegacy();
      unsubProducts();
      unsubWorkSessions();
      unsubCatchUp();
    };
  }, [
    hasAccess,
    canAccessPayment,
    canAccessShipping,
    canAccessRefunds,
    canAccessProducts,
    refreshWorkSessions,
    refreshPaymentQueue,
    refreshShippingQueue,
    refreshRefundQueue,
    refreshLegacyOrdersAndEvents,
    refreshProducts,
  ]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.clock_out === null) ?? null,
    [sessions]
  );

  // Live timer ticker while clocked in
  useEffect(() => {
    if (!activeSession) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  const unifiedOrders = useMemo(
    () =>
      buildUnifiedOrderMetrics({
        paymentRequests,
        shippingOrders,
        refundRequests,
        storeOrders: legacyOrders,
      }),
    [paymentRequests, shippingOrders, refundRequests, legacyOrders]
  );

  if (!hasAccess) {
    return (
      <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-8">
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3 max-w-md mx-auto">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <h1 className="font-display text-lg font-bold text-[#111827]">
            Employee Access Denied
          </h1>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {!user
              ? 'Please sign in with an active staff account to access the Employee Dashboard.'
              : !isStaffActive
                ? 'Your staff account is currently deactivated by the administrator.'
                : 'Your account does not have Employee permissions.'}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-5 rounded-full bg-[#D90429] text-white text-xs font-bold"
          >
            Back to SOMPLAY
          </button>
        </div>
      </div>
    );
  }

  const handleClockIn = async () => {
    setClockBusy(true);
    setError(null);
    try {
      await clockInStaff();
      await refreshWorkSessions();
    } catch (err) {
      setError(toReadableOrderError(err, 'Unable to clock in.'));
    } finally {
      setClockBusy(false);
    }
  };

  const handleClockOut = async () => {
    setClockBusy(true);
    setError(null);
    try {
      await clockOutStaff();
      await refreshWorkSessions();
    } catch (err) {
      setError(toReadableOrderError(err, 'Unable to clock out.'));
    } finally {
      setClockBusy(false);
    }
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const myUnifiedOrders = unifiedOrders.filter(
    (o) => o.assigned_employee_id === user?.id || o.handled_by === user?.id
  );
  const completedToday = myUnifiedOrders.filter(
    (o) =>
      o.bucket === 'completed' &&
      (o.completed_at ?? o.created_at).slice(0, 10) === todayIso
  ).length;
  const myPendingCount = myUnifiedOrders.filter(
    (o) => o.bucket === 'pending'
  ).length;
  const myUnsuccessfulCount = myUnifiedOrders.filter(
    (o) =>
      o.bucket === 'failed' ||
      o.bucket === 'cancelled' ||
      o.bucket === 'refund_completed'
  ).length;

  const totalWorkedMs = sessions.reduce((acc, s) => {
    const start = new Date(s.clock_in).getTime();
    const end = s.clock_out ? new Date(s.clock_out).getTime() : nowMs;
    return acc + Math.max(0, end - start);
  }, 0);

  const myEvents = events.filter((e) => e.actor_id === user?.id);

  const tabs: Array<{
    id: EmployeeTab;
    label: string;
    icon: typeof ShieldCheck;
  }> = [
    ...(canAccessPayment
      ? [
          {
            id: 'payment_queue' as const,
            label: 'Payment Queue',
            icon: ShieldCheck,
          },
        ]
      : []),
    ...(canAccessShipping
      ? [
          {
            id: 'shipping_queue' as const,
            label: 'Shipping Queue',
            icon: Truck,
          },
        ]
      : []),
    ...(canAccessRefunds
      ? [
          {
            id: 'refunds' as const,
            label: 'Refund Requests',
            icon: RotateCcw,
          },
        ]
      : []),
    ...(canAccessSupport
      ? [
          {
            id: 'support' as const,
            label: 'Support Tickets',
            icon: MessageSquare,
          },
        ]
      : []),
    ...(canAccessProducts
      ? [
          {
            id: 'products' as const,
            label: 'Products',
            icon: Package,
          },
        ]
      : []),
    { id: 'performance', label: 'My Performance', icon: Award },
    { id: 'legacy_orders', label: 'Legacy Archive', icon: Archive },
  ];

  return (
    <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-4">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to store"
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate">
              Employee Dashboard
            </h1>
            <p className="text-[11px] text-[#6B7280] truncate">
              {profile?.full_name || profile?.username} ·{' '}
              {activeSession ? 'On Shift (Clocked In)' : 'Off Shift'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {activeSession ? (
            <button
              type="button"
              disabled={clockBusy}
              onClick={() => void handleClockOut()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {clockBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-current" />
              )}
              <span>
                Clock Out (
                {formatDurationMs(
                  nowMs - new Date(activeSession.clock_in).getTime()
                )}
                )
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={clockBusy}
              onClick={() => void handleClockIn()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {clockBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>Clock In</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadTabDependencies(activeTab, true)}
            aria-label="Refresh"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] bg-white hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {(realtimeState === 'reconnecting' || realtimeState === 'offline') && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 flex items-center gap-2"
        >
          {realtimeState === 'offline' ? (
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          )}
          <span>
            {realtimeState === 'offline'
              ? 'Connection offline — live updates will resume automatically when back online.'
              : 'Reconnecting live updates...'}
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {/* Horizontal Scrollable Section Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border transition-colors shrink-0 ${
                active
                  ? 'bg-[#D90429] text-white border-[#D90429]'
                  : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'payment_queue' && canAccessPayment && (
        <PaymentVerificationQueuePanel
          isAdmin={isAdmin}
          permissions={permissions}
          initialRequests={paymentRequests}
          hasExternalInitialRequests={loadedFlags.paymentRequests}
          onRequestsLoaded={(rows) => {
            setPaymentRequests(rows);
            markLoaded('paymentRequests', true);
          }}
          onQueueMutated={
            canAccessShipping && loadedFlags.shippingOrders
              ? refreshShippingQueue
              : undefined
          }
        />
      )}

      {activeTab === 'shipping_queue' && canAccessShipping && (
        <ShippingOrdersPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          externalProducts={
            canAccessProducts && loadedFlags.products
              ? storeProducts
              : undefined
          }
          externalPaymentRequests={
            canAccessPayment && loadedFlags.paymentRequests
              ? paymentRequests
              : undefined
          }
          initialAllItems={shippingOrders}
          hasExternalInitialItems={loadedFlags.shippingOrders}
          onQueueMutated={handleShippingPanelMutated}
        />
      )}

      {activeTab === 'refunds' && isAdmin && canAccessRefunds && (
        <RefundRequestsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialRequests={refundRequests}
          hasExternalInitialRequests={loadedFlags.refundRequests}
          onRequestsLoaded={(rows) => {
            setRefundRequests(rows);
            markLoaded('refundRequests', true);
          }}
          onQueueMutated={
            canAccessShipping && loadedFlags.shippingOrders
              ? refreshShippingQueue
              : undefined
          }
        />
      )}

      {activeTab === 'support' && canAccessSupport && (
        <SupportTicketsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
        />
      )}

      {activeTab === 'products' && canAccessProducts && user && (
        <StoreProductsManagerPanel
          userId={user.id}
          isAdmin={isAdmin}
          canManageProducts={canManageProducts}
          canManageImages={canManageProductImages}
          canDeleteProducts={isAdmin}
          products={storeProducts}
          loading={loading}
          mode="combined"
          onProductsMutated={refreshProducts}
        />
      )}

      {activeTab === 'legacy_orders' && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="all"
          assignedOnly={false}
          initialOrders={legacyOrders}
          hasExternalInitialOrders={loadedFlags.legacyOrders}
          initialEvents={events}
          hasExternalInitialEvents={loadedFlags.events}
          onOrdersChanged={(rows) => {
            setLegacyOrders(rows);
            markLoaded('legacyOrders', true);
          }}
          onEventsChanged={(evRows) => {
            setEvents(evRows);
            markLoaded('events', true);
          }}
        />
      )}

      {activeTab === 'performance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">Completed Today</p>
              <p className="font-display text-xl font-extrabold text-[#16A34A] mt-1 tabular-nums">
                {completedToday}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">Pending Assigned</p>
              <p className="font-display text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                {myPendingCount}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">
                Failed / Refunded
              </p>
              <p className="font-display text-xl font-extrabold text-[#D90429] mt-1 tabular-nums">
                {myUnsuccessfulCount}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">Recorded Hours</p>
              <p className="font-display text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                {formatDurationMs(totalWorkedMs)}
              </p>
            </div>
          </div>

          {/* Shift History */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              Recorded Work Shifts
            </h2>
            {sessions.length === 0 ? (
              <p className="text-xs text-[#6B7280]">
                No shifts recorded yet. Press Clock In when you begin your
                shift.
              </p>
            ) : (
              <div className="space-y-2">
                {sessions.slice(0, 15).map((s) => {
                  const start = new Date(s.clock_in).getTime();
                  const end = s.clock_out
                    ? new Date(s.clock_out).getTime()
                    : nowMs;
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 text-xs rounded-xl bg-[#F9FAFB] border border-black/[0.05] px-3 py-2"
                    >
                      <div>
                        <p className="font-semibold text-[#111827]">
                          {new Date(s.clock_in).toLocaleDateString()} ·{' '}
                          {new Date(s.clock_in).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          –{' '}
                          {s.clock_out
                            ? new Date(s.clock_out).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Active'}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-[#111827]">
                        {formatDurationMs(end - start)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Activity Log */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              My Activity History
            </h2>
            {myEvents.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No order actions yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {myEvents.slice(0, 30).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-black/[0.05] last:border-0"
                  >
                    <span>
                      <span className="font-mono font-bold text-[#111827]">
                        {ev.order_id}
                      </span>{' '}
                      · {ev.action.replace(/_/g, ' ')}
                      {ev.to_status ? ` (${ev.to_status})` : ''}
                    </span>
                    <span className="text-[11px] text-[#6B7280] shrink-0">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
