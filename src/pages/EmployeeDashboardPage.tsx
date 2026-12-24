import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Award,
  Inbox,
  Loader2,
  MessageSquare,
  Package,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Square,
  Truck,
  WifiOff,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { DashboardLanguageSelectorCard } from '../components/dashboard/DashboardLanguageSelectorCard';
import { PaymentVerificationQueuePanel } from '../components/dashboard/PaymentVerificationQueuePanel';
import { RefundRequestsPanel } from '../components/dashboard/RefundRequestsPanel';
import { ShippingOrdersPanel } from '../components/dashboard/ShippingOrdersPanel';
import { StaffNotificationCenterView } from '../components/dashboard/StaffNotificationCenterView';
import { StoreProductsManagerPanel } from '../components/dashboard/StoreProductsManagerPanel';
import { SupportTicketsPanel } from '../components/dashboard/SupportTicketsPanel';
import { useAuth } from '../context/AuthContext';
import { useDashboardI18n } from '../context/LanguageContext';
import { useStaffNotifications } from '../context/StaffNotificationsContext';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
} from '../services/dashboardRealtime';
import {
  buildEmployeeDashboardSearch,
  commitDashboardSearch,
  isEmployeeTabAuthorized,
  parseEmployeeDashboardUrl,
  type EmployeeUrlTab,
  type ShippingUrlBucket,
} from '../services/dashboardUrlState';
import {
  formatBadgeCount,
  type StaffNotificationItem,
  type StaffOperationalDomain,
} from '../services/staffNotifications';
import {
  clockInStaff,
  clockOutStaff,
  formatDurationMs,
  listWorkSessions,
  subscribeToStaffWorkSessions,
} from '../services/storeManagement';
import { toReadableOrderError } from '../services/storeOrders';
import {
  getStoreProducts,
  subscribeToStoreProducts,
} from '../services/storeProducts';
import { buildUnifiedOrderMetrics } from '../services/unifiedOrderMetrics';
import type { StaffWorkSession, StoreProduct } from '../types/database';

type EmployeeTab = EmployeeUrlTab;

interface EmployeeDashboardPageProps {
  onBack: () => void;
  notificationCenterLaunchNonce?: number;
}

export function EmployeeDashboardPage({
  onBack,
  notificationCenterLaunchNonce = 0,
}: EmployeeDashboardPageProps) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();
  const { dir, locale, td } = useDashboardI18n('employee');
  const {
    permissions,
    domainAccess,
    realtimeState,
    paymentRequests,
    shippingOrders,
    refundRequests,
    supportTickets,
    legacyOrders,
    legacyEvents: events,
    loadedFlags: sharedLoadedFlags,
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
  } = useStaffNotifications();

  const [initialUrlState] = useState(() =>
    parseEmployeeDashboardUrl(
      typeof window !== 'undefined' ? window.location.search : ''
    )
  );
  const [activeTab, setActiveTab] = useState<EmployeeTab>(
    () => initialUrlState.tab ?? 'notifications'
  );
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(
    () => initialUrlState.recordId
  );
  const [shippingBucket, setShippingBucket] = useState<ShippingUrlBucket>(
    () => initialUrlState.shippingBucket ?? 'active'
  );
  const [urlRequestedTab, setUrlRequestedTab] = useState<EmployeeTab | null>(
    () => initialUrlState.tab
  );
  const [tabInitialized, setTabInitialized] = useState(false);

  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [storeProducts, setStoreProducts] = useState<StoreProduct[]>([]);
  const loadedRef = useRef({
    sessions: false,
    products: false,
  });
  const [loading, setLoading] = useState(false);
  const [clockBusy, setClockBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastLaunchNonceRef = useRef(notificationCenterLaunchNonce);

  const hasAccess = Boolean(user) && (isEmployee || isAdmin) && isStaffActive;
  const permissionsLoaded = isAdmin || Boolean(profile);

  const {
    canPayment: canAccessPayment,
    canShipping: canAccessShipping,
    canRefund: canAccessRefunds,
    canSupport: canAccessSupport,
    canManageProducts,
    canManageProductImages,
    canAccessProducts,
    canLegacy: canAccessLegacy,
  } = domainAccess;

  const isCurrentTabAuthorized = isEmployeeTabAuthorized(activeTab, domainAccess);

  const commitEmployeeUrlState = useCallback(
    (
      nextTab: EmployeeTab,
      nextRecordId: string | null,
      nextBucket: ShippingUrlBucket,
      mode: 'push' | 'replace' = 'push'
    ) => {
      if (typeof window === 'undefined') return;
      commitDashboardSearch(
        buildEmployeeDashboardSearch(window.location.search, {
          tab: nextTab,
          recordId: nextRecordId,
          shippingBucket: nextTab === 'shipping_queue' ? nextBucket : null,
        }),
        mode
      );
    },
    []
  );

  useEffect(() => {
    if (!hasAccess || !permissionsLoaded) {
      setTabInitialized(false);
      return;
    }
    if (tabInitialized) return;
    if (initialUrlState.tab) {
      setActiveTab(initialUrlState.tab);
      setTabInitialized(true);
      return;
    }
    setActiveTab('notifications');
    setTabInitialized(true);
    commitEmployeeUrlState('notifications', null, shippingBucket, 'replace');
  }, [
    hasAccess,
    permissionsLoaded,
    tabInitialized,
    initialUrlState.tab,
    shippingBucket,
    commitEmployeeUrlState,
  ]);

  // Clear revoked domain state if permissions change live; redirect only if NOT an explicit URL request
  useEffect(() => {
    if (!canAccessProducts) {
      setStoreProducts([]);
      loadedRef.current.products = false;
    }

    if (!hasAccess || !permissionsLoaded || !tabInitialized) return;

    if (!isCurrentTabAuthorized && urlRequestedTab !== activeTab) {
      setSelectedRecordId(null);
      setActiveTab('notifications');
      commitEmployeeUrlState('notifications', null, shippingBucket, 'replace');
    }
  }, [
    activeTab,
    canAccessProducts,
    commitEmployeeUrlState,
    hasAccess,
    isCurrentTabAuthorized,
    permissionsLoaded,
    shippingBucket,
    tabInitialized,
    urlRequestedTab,
  ]);

  // Respond to explicit Header Briefcase Notification Center clicks even when already inside EmployeeDashboardPage
  useEffect(() => {
    if (notificationCenterLaunchNonce === lastLaunchNonceRef.current) return;
    lastLaunchNonceRef.current = notificationCenterLaunchNonce;
    setUrlRequestedTab(null);
    setActiveTab('notifications');
    setSelectedRecordId(null);
  }, [notificationCenterLaunchNonce]);

  // Browser back / forward recovery inside EmployeeDashboardPage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const rawRoute = new URLSearchParams(window.location.search).get('route');
      if (rawRoute && rawRoute !== 'employee_dashboard') return;
      const parsed = parseEmployeeDashboardUrl(window.location.search);
      if (!parsed.tab) return;
      setUrlRequestedTab(parsed.tab);
      setActiveTab(parsed.tab);
      setSelectedRecordId(parsed.recordId);
      if (parsed.tab === 'shipping_queue') {
        setShippingBucket(parsed.shippingBucket ?? 'active');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const refreshWorkSessionsRaw = useCallback(async () => {
    if (!user || !hasAccess) return;
    const rows = await listWorkSessions(user.id).catch(() => null);
    if (rows) {
      setSessions(rows);
      loadedRef.current.sessions = true;
    }
  }, [user, hasAccess]);

  const refreshProductsRaw = useCallback(async () => {
    if (!user || !hasAccess || !canAccessProducts) return;
    const rows = await getStoreProducts({
      includeInactive: true,
      force: true,
    }).catch(() => null);
    if (rows) {
      setStoreProducts(rows);
      loadedRef.current.products = true;
    }
  }, [user, hasAccess, canAccessProducts]);

  const runnersRef = useRef<{
    sessions: ReturnType<typeof createCoalescedAsyncRunner>;
    products: ReturnType<typeof createCoalescedAsyncRunner>;
  } | null>(null);

  const latestRawRef = useRef({
    refreshWorkSessionsRaw,
    refreshProductsRaw,
  });
  latestRawRef.current = {
    refreshWorkSessionsRaw,
    refreshProductsRaw,
  };

  if (!runnersRef.current) {
    runnersRef.current = {
      sessions: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshWorkSessionsRaw()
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
  const refreshProducts = useCallback(
    () =>
      runnersRef.current?.products.trigger() ??
      latestRawRef.current.refreshProductsRaw(),
    []
  );

  const loadTabDependencies = useCallback(
    async (tab: EmployeeTab, forceReload = false) => {
      if (!user || !hasAccess) {
        setLoading(false);
        return;
      }

      const fetchSessions = forceReload || !loadedRef.current.sessions;
      const fetchProducts =
        (tab === 'products' || tab === 'shipping_queue') &&
        canAccessProducts &&
        (forceReload || !loadedRef.current.products);
      const shouldRefreshQueues = forceReload;

      if (!fetchSessions && !fetchProducts && !shouldRefreshQueues) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const [, shiftList, prodList] = await Promise.all([
          shouldRefreshQueues
            ? refreshAllAuthorizedQueues(true)
            : Promise.resolve(),
          fetchSessions
            ? listWorkSessions(user.id).catch(() => [] as StaffWorkSession[])
            : Promise.resolve(null),
          fetchProducts
            ? getStoreProducts({ includeInactive: true, force: forceReload }).catch(
                () => [] as StoreProduct[]
              )
            : Promise.resolve(null),
        ]);
        if (shiftList) {
          setSessions(shiftList);
          loadedRef.current.sessions = true;
        }
        if (prodList) {
          setStoreProducts(prodList);
          loadedRef.current.products = true;
        }
      } catch (err) {
        setError(
          toReadableOrderError(err, td('empErrLoadData'))
        );
      } finally {
        setLoading(false);
      }
    },
    [user, hasAccess, canAccessProducts, refreshAllAuthorizedQueues, td]
  );

  useEffect(() => {
    loadedRef.current = {
      sessions: false,
      products: false,
    };
  }, [user?.id, hasAccess]);

  useEffect(() => {
    if (!hasAccess || !tabInitialized) return;
    void loadTabDependencies(activeTab, false);
  }, [hasAccess, tabInitialized, activeTab, loadTabDependencies]);

  useEffect(() => {
    if (!hasAccess) return;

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
      void refreshWorkSessions();
      if (canAccessProducts && loadedRef.current.products) {
        void refreshProducts();
      }
    });

    return () => {
      unsubProducts();
      unsubWorkSessions();
      unsubCatchUp();
    };
  }, [hasAccess, canAccessProducts, refreshWorkSessions, refreshProducts]);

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

  const selectTab = useCallback(
    (nextTab: EmployeeTab) => {
      setUrlRequestedTab(null);
      setActiveTab(nextTab);
      setSelectedRecordId(null);
      commitEmployeeUrlState(nextTab, null, shippingBucket, 'push');
    },
    [shippingBucket, commitEmployeeUrlState]
  );

  const handleSelectNotification = useCallback(
    (item: StaffNotificationItem) => {
      if (
        (item.domain === 'payment' && !canAccessPayment) ||
        (item.domain === 'shipping' && !canAccessShipping) ||
        (item.domain === 'refund' && !canAccessRefunds) ||
        (item.domain === 'support' && !canAccessSupport) ||
        (item.domain === 'legacy' && !canAccessLegacy)
      ) {
        return;
      }

      markNotificationRead(item.id);
      setUrlRequestedTab(null);

      const nextTab: EmployeeTab =
        item.domain === 'payment'
          ? 'payment_queue'
          : item.domain === 'shipping'
            ? 'shipping_queue'
            : item.domain === 'refund'
              ? 'refunds'
              : item.domain === 'support'
                ? 'support'
                : 'legacy_orders';
      const nextBucket: ShippingUrlBucket =
        item.domain === 'shipping' && item.targetBucket
          ? item.targetBucket
          : shippingBucket;

      setActiveTab(nextTab);
      setSelectedRecordId(item.recordId);
      if (item.domain === 'shipping' && item.targetBucket) {
        setShippingBucket(item.targetBucket);
      }
      commitEmployeeUrlState(nextTab, item.recordId, nextBucket, 'push');
    },
    [
      canAccessPayment,
      canAccessShipping,
      canAccessRefunds,
      canAccessSupport,
      canAccessLegacy,
      markNotificationRead,
      shippingBucket,
      commitEmployeeUrlState,
    ]
  );

  const handleOpenDomain = useCallback(
    (domain: StaffOperationalDomain) => {
      if (
        (domain === 'payment' && !canAccessPayment) ||
        (domain === 'shipping' && !canAccessShipping) ||
        (domain === 'refund' && !canAccessRefunds) ||
        (domain === 'support' && !canAccessSupport) ||
        (domain === 'legacy' && !canAccessLegacy)
      ) {
        return;
      }
      const nextTab: EmployeeTab =
        domain === 'payment'
          ? 'payment_queue'
          : domain === 'shipping'
            ? 'shipping_queue'
            : domain === 'refund'
              ? 'refunds'
              : domain === 'support'
                ? 'support'
                : 'legacy_orders';
      selectTab(nextTab);
    },
    [
      canAccessPayment,
      canAccessShipping,
      canAccessRefunds,
      canAccessSupport,
      canAccessLegacy,
      selectTab,
    ]
  );

  const updateSelectedRecord = useCallback(
    (targetTab: EmployeeTab, id: string | null) => {
      setSelectedRecordId(id);
      commitEmployeeUrlState(targetTab, id, shippingBucket, 'push');
    },
    [shippingBucket, commitEmployeeUrlState]
  );

  const updateShippingBucket = useCallback(
    (nextBucket: ShippingUrlBucket) => {
      setShippingBucket(nextBucket);
      commitEmployeeUrlState(
        'shipping_queue',
        selectedRecordId,
        nextBucket,
        'replace'
      );
    },
    [selectedRecordId, commitEmployeeUrlState]
  );

  if (!hasAccess) {
    return (
      <div dir={dir} className="w-full flex-1 flex flex-col px-3 md:px-0 py-8">
        <div className="bg-white rounded-2xl border border-red-200 p-6 sm:p-8 text-center space-y-3.5 max-w-md mx-auto w-full">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <div className="space-y-1">
            <h1 className="font-display text-lg font-bold text-[#111827]">
              {td('empAccessDeniedTitle')}
            </h1>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              {!user
                ? td('empAccessDeniedSignIn')
                : !isStaffActive
                  ? td('empAccessDeniedDeactivated')
                  : td('empAccessDeniedNoPerms')}
            </p>
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold transition-colors"
            >
              {td('adminBackSomplayBtn')}
            </button>
          </div>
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
      setError(toReadableOrderError(err, td('empErrClockIn')));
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
      setError(toReadableOrderError(err, td('empErrClockOut')));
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

  type EmployeeTabItem = {
    id: EmployeeTab;
    label: string;
    icon: typeof ShieldCheck;
  };
  const rawTabGroups: EmployeeTabItem[][] = [
    [
      {
        id: 'notifications',
        label: td('employeeTabNotifications'),
        icon: Inbox,
      },
      ...(canAccessPayment
        ? [
            {
              id: 'payment_queue' as const,
              label: td('adminSidebarPaymentQueue'),
              icon: ShieldCheck,
            },
          ]
        : []),
      ...(canAccessShipping
        ? [
            {
              id: 'shipping_queue' as const,
              label: td('adminSidebarShippingQueue'),
              icon: Truck,
            },
          ]
        : []),
      ...(canAccessRefunds
        ? [
            {
              id: 'refunds' as const,
              label: td('employeeTabRefunds'),
              icon: RotateCcw,
            },
          ]
        : []),
      ...(canAccessSupport
        ? [
            {
              id: 'support' as const,
              label: td('adminSectionSupport'),
              icon: MessageSquare,
            },
          ]
        : []),
    ],
    [
      ...(canAccessProducts
        ? [
            {
              id: 'products' as const,
              label: td('employeeTabProducts'),
              icon: Package,
            },
          ]
        : []),
      ...(canAccessLegacy
        ? [
            {
              id: 'legacy_orders' as const,
              label: td('coinsTabLegacy'),
              icon: Archive,
            },
          ]
        : []),
    ],
    [
      { id: 'performance', label: td('employeeTabPerformance'), icon: Award },
      { id: 'settings', label: td('employeeTabSettings'), icon: Settings },
    ],
  ];
  const tabGroups = rawTabGroups.filter((group) => group.length > 0);

  const badgeCountByTab: Partial<Record<EmployeeTab, number>> = {
    notifications: unreadNotificationsCount,
    payment_queue: sectionBadges.payment,
    shipping_queue: sectionBadges.shipping,
    refunds: sectionBadges.refund,
    support: sectionBadges.support,
    legacy_orders: sectionBadges.legacy,
  };

  return (
    <div
      dir={dir}
      className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-3.5 sm:space-y-4"
    >
      {/* Header */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center justify-between gap-2 min-w-0 flex-1">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBack}
              aria-label={td('backToStore')}
              className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl border border-black/[0.08] bg-[#FAFAFB] hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate leading-tight">
                {td('empDeskTitle')}
              </h1>
              <p className="text-[11px] text-[#6B7280] flex items-center gap-1.5 min-w-0 mt-0.5">
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    activeSession ? 'bg-[#16A34A]' : 'bg-[#9CA3AF]'
                  }`}
                />
                <span className="truncate">
                  {profile?.full_name || profile?.username} ·{' '}
                  {activeSession
                    ? td('empOnShiftClockedIn')
                    : td('employeeOffShift')}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadTabDependencies(activeTab, true)}
            aria-label={td('refresh')}
            className="sm:hidden min-h-[44px] min-w-[44px] rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0 transition-colors"
          >
            <RefreshCw
              className={`w-4 h-4 ${
                loading || loadingQueues ? 'animate-spin' : ''
              }`}
            />
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeSession ? (
            <button
              type="button"
              disabled={clockBusy}
              onClick={() => void handleClockOut()}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap transition-colors tabular-nums"
            >
              {clockBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-current shrink-0" />
              )}
              <span>
                {td('empClockOutDuration', {
                  duration: formatDurationMs(
                    nowMs - new Date(activeSession.clock_in).getTime()
                  ),
                })}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={clockBusy}
              onClick={() => void handleClockIn()}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              {clockBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              )}
              <span>{td('employeeClockIn')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadTabDependencies(activeTab, true)}
            aria-label={td('refresh')}
            className="hidden sm:inline-flex min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loading || loadingQueues ? 'animate-spin' : ''
              }`}
            />
            <span>{td('refresh')}</span>
          </button>
        </div>
      </div>

      {(realtimeState === 'reconnecting' || realtimeState === 'offline') && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 flex items-center gap-2"
        >
          {realtimeState === 'offline' ? (
            <WifiOff className="w-4 h-4 shrink-0" />
          ) : (
            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
          )}
          <span>
            {realtimeState === 'offline'
              ? td('coinsOfflineBanner')
              : td('coinsReconnectingBanner')}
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

      {/* Grouped Horizontal Scrollable Section Tabs */}
      <nav
        aria-label={td('empDeskTitle')}
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
      >
        {tabGroups.map((group, groupIdx) => (
          <div
            key={groupIdx}
            className={`flex items-center gap-1.5 shrink-0 ${
              groupIdx > 0 ? 'ps-2 ms-0.5 border-s border-black/[0.1]' : ''
            }`}
          >
            {group.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              const badgeText = formatBadgeCount(badgeCountByTab[tab.id] ?? 0);
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border transition-colors shrink-0 ${
                    active
                      ? 'bg-[#D90429] text-white border-[#D90429]'
                      : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6] hover:text-[#111827]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                  {badgeText && (
                    <span
                      className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold leading-none flex items-center justify-center tabular-nums ${
                        active
                          ? 'bg-white text-[#D90429]'
                          : 'bg-[#D90429] text-white'
                      }`}
                    >
                      {badgeText}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {!permissionsLoaded && (
        <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-2">
          <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
          <p className="text-xs text-[#6B7280]">
            {td('empVerifyingPerms')}
          </p>
        </div>
      )}

      {permissionsLoaded && !isCurrentTabAuthorized && (
        <div className="bg-white rounded-2xl border border-red-200 p-6 sm:p-8 text-center space-y-3">
          <ShieldAlert className="w-9 h-9 text-[#D90429] mx-auto" />
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-[#111827]">
              {td('empAccessNotAuthTitle')}
            </h2>
            <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
              {selectedRecordId ? (
                <>
                  {td('empAccessDeniedSectionPrefix')}
                  <span dir="ltr" className="font-mono font-semibold text-[#111827]">
                    {selectedRecordId}
                  </span>
                  {td('empAccessDeniedSectionSuffix')}
                </>
              ) : (
                td('empAccessDeniedSectionOnly')
              )}
            </p>
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => selectTab('notifications')}
              className="min-h-[44px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-2 transition-colors"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{td('empBackToNotifCenter')}</span>
            </button>
          </div>
        </div>
      )}

      {permissionsLoaded && isCurrentTabAuthorized && activeTab === 'notifications' && (
        <StaffNotificationCenterView
          mode="employee"
          notifications={notifications}
          readIds={readNotificationIds}
          sectionBadges={sectionBadges}
          access={{
            canPayment: canAccessPayment,
            canShipping: canAccessShipping,
            canRefund: canAccessRefunds,
            canSupport: canAccessSupport,
            canLegacy: canAccessLegacy,
          }}
          onSelectNotification={handleSelectNotification}
          onOpenDomain={handleOpenDomain}
          onMarkAllRead={markAllNotificationsRead}
          onOpenSecondaryOverview={() => selectTab('performance')}
        />
      )}

      {permissionsLoaded && activeTab === 'payment_queue' && canAccessPayment && (
        <PaymentVerificationQueuePanel
          isAdmin={isAdmin}
          permissions={permissions}
          initialRequests={paymentRequests}
          hasExternalInitialRequests={sharedLoadedFlags.paymentRequests}
          selectedRequestId={selectedRecordId}
          onSelectRequestId={(id) =>
            updateSelectedRecord('payment_queue', id)
          }
          onRequestsLoaded={setPaymentRequestsExternal}
          onQueueMutated={
            canAccessShipping ? () => void refreshDomain('shipping') : undefined
          }
        />
      )}

      {permissionsLoaded && activeTab === 'shipping_queue' && canAccessShipping && (
        <ShippingOrdersPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          externalProducts={
            canAccessProducts && loadedRef.current.products
              ? storeProducts
              : undefined
          }
          externalPaymentRequests={
            canAccessPayment && sharedLoadedFlags.paymentRequests
              ? paymentRequests
              : undefined
          }
          initialAllItems={shippingOrders}
          hasExternalInitialItems={sharedLoadedFlags.shippingOrders}
          selectedOrderId={selectedRecordId}
          onSelectOrderId={(id) => updateSelectedRecord('shipping_queue', id)}
          initialBucket={shippingBucket}
          onBucketChange={updateShippingBucket}
          onQueueMutated={() => void refreshDomain('shipping')}
        />
      )}

      {permissionsLoaded && activeTab === 'refunds' && isAdmin && canAccessRefunds && (
        <RefundRequestsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialRequests={refundRequests}
          hasExternalInitialRequests={sharedLoadedFlags.refundRequests}
          selectedRefundId={selectedRecordId}
          onSelectRefundId={(id) => updateSelectedRecord('refunds', id)}
          onRequestsLoaded={setRefundRequestsExternal}
          onQueueMutated={
            canAccessShipping ? () => void refreshDomain('shipping') : undefined
          }
        />
      )}

      {permissionsLoaded && activeTab === 'support' && canAccessSupport && (
        <SupportTicketsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialTickets={supportTickets}
          hasExternalInitialTickets={sharedLoadedFlags.supportTickets}
          selectedTicketId={selectedRecordId}
          onSelectTicketId={(id) => updateSelectedRecord('support', id)}
          onTicketsLoaded={setSupportTicketsExternal}
        />
      )}

      {permissionsLoaded && activeTab === 'products' && canAccessProducts && user && (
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

      {permissionsLoaded && activeTab === 'legacy_orders' && canAccessLegacy && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="all"
          assignedOnly={false}
          initialOrders={legacyOrders}
          hasExternalInitialOrders={sharedLoadedFlags.legacyOrders}
          initialEvents={events}
          hasExternalInitialEvents={sharedLoadedFlags.legacyEvents}
          selectedOrderId={selectedRecordId}
          onSelectOrderId={(id) => updateSelectedRecord('legacy_orders', id)}
          onOrdersChanged={setLegacyOrdersExternal}
          onEventsChanged={setLegacyEventsExternal}
        />
      )}

      {activeTab === 'performance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0">
              <p className="text-[11px] font-medium text-[#6B7280] truncate">
                {td('empKpiCompletedToday')}
              </p>
              <p className="font-display text-xl font-extrabold text-[#16A34A] mt-1 tabular-nums">
                {completedToday}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0">
              <p className="text-[11px] font-medium text-[#6B7280] truncate">
                {td('empKpiPendingAssigned')}
              </p>
              <p className="font-display text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                {myPendingCount}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0">
              <p className="text-[11px] font-medium text-[#6B7280] truncate">
                {td('empKpiFailedRefunded')}
              </p>
              <p className="font-display text-xl font-extrabold text-[#D90429] mt-1 tabular-nums">
                {myUnsuccessfulCount}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0">
              <p className="text-[11px] font-medium text-[#6B7280] truncate">
                {td('empKpiRecordedHours')}
              </p>
              <p className="font-display text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                {formatDurationMs(totalWorkedMs)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Shift History */}
            <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-black/[0.06]">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  {td('empRecordedShiftsTitle')}
                </h2>
              </div>
              <div className="p-3.5 sm:p-4">
                {sessions.length === 0 ? (
                  <div className="rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] p-5 text-center text-xs text-[#6B7280]">
                    {td('empNoShiftsRecordedHint')}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {sessions.slice(0, 15).map((s) => {
                      const start = new Date(s.clock_in).getTime();
                      const end = s.clock_out
                        ? new Date(s.clock_out).getTime()
                        : nowMs;
                      const isActive = !s.clock_out;
                      return (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-3 text-xs rounded-xl bg-[#FAFAFB] border border-black/[0.06] px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#111827] truncate">
                              {new Date(s.clock_in).toLocaleDateString(locale)}
                            </p>
                            <p className="text-[11px] text-[#6B7280] tabular-nums mt-0.5">
                              {new Date(s.clock_in).toLocaleTimeString(locale, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              –{' '}
                              {s.clock_out
                                ? new Date(s.clock_out).toLocaleTimeString(
                                    locale,
                                    {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    }
                                  )
                                : td('empShiftActiveBadge')}
                            </p>
                          </div>
                          <span
                            className={`font-mono font-bold tabular-nums shrink-0 ${
                              isActive ? 'text-[#16A34A]' : 'text-[#111827]'
                            }`}
                          >
                            {formatDurationMs(end - start)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Activity Log */}
            <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
              <div className="px-4 py-3 border-b border-black/[0.06]">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  {td('empMyActivityTitle')}
                </h2>
              </div>
              <div className="p-3.5 sm:p-4">
                {myEvents.length === 0 ? (
                  <div className="rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] p-5 text-center text-xs text-[#6B7280]">
                    {td('empNoOrderActionsYet')}
                  </div>
                ) : (
                  <div className="divide-y divide-black/[0.05] max-h-72 overflow-y-auto">
                    {myEvents.slice(0, 30).map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 text-xs py-2 first:pt-0 last:pb-0"
                      >
                        <span className="min-w-0 break-words text-[#374151]">
                          <span
                            dir="ltr"
                            className="font-mono font-bold text-[#111827]"
                          >
                            {ev.order_id}
                          </span>{' '}
                          · {ev.action.replace(/_/g, ' ')}
                          {ev.to_status ? ` (${ev.to_status})` : ''}
                        </span>
                        <span className="text-[11px] text-[#6B7280] tabular-nums shrink-0">
                          {new Date(ev.created_at).toLocaleString(locale)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {permissionsLoaded && isCurrentTabAuthorized && activeTab === 'settings' && (
        <DashboardLanguageSelectorCard scope="employee" />
      )}
    </div>
  );
}
