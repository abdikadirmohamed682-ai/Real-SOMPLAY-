import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Globe,
  History,
  Inbox,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Truck,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { AdminAuditLogsPanel } from '../components/dashboard/AdminAuditLogsPanel';
import { AdminCheckoutFormSettingsPanel } from '../components/dashboard/AdminCheckoutFormSettingsPanel';
import { AdminEmployeesPanel } from '../components/dashboard/AdminEmployeesPanel';
import { AdminWebsiteEditorPanel } from '../components/dashboard/AdminWebsiteEditorPanel';
import { DashboardCharts } from '../components/dashboard/DashboardCharts';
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
  buildAdminDashboardSearch,
  commitDashboardSearch,
  parseAdminDashboardUrl,
  type AdminUrlSection,
  type ShippingUrlBucket,
} from '../services/dashboardUrlState';
import { getShippingOrderDetail } from '../services/shippingOrders';
import {
  formatBadgeCount,
  type StaffNotificationItem,
  type StaffOperationalDomain,
} from '../services/staffNotifications';
import {
  adminListEmployees,
  DEFAULT_SETTINGS_BUNDLE,
  getAdminStoreSettings,
  getSiteVisitsForAdmin,
  listWorkSessions,
  subscribeToStaffWorkSessions,
  toReadableStoreSettingsError,
} from '../services/storeManagement';
import {
  formatUsdPrice,
  getStoreProducts,
  subscribeToStoreProducts,
  toReadableStoreError,
} from '../services/storeProducts';
import { buildUnifiedOrderMetrics } from '../services/unifiedOrderMetrics';
import { getVerificationFieldLabels } from '../lib/checkoutForm';
import type {
  EmployeeAccount,
  SiteVisitRecord,
  StaffWorkSession,
  StoreProduct,
  StoreSettingsBundle,
} from '../types/database';

function getShippingCustomerStamp(row: {
  status: string;
  email_verification_status: string;
  active_code_round: number;
  total_code_attempts_used: number;
  queue_bucket: string;
  correction_phase: string;
}): string {
  return [
    row.status,
    row.email_verification_status,
    row.active_code_round,
    row.total_code_attempts_used,
    row.queue_bucket,
    row.correction_phase,
  ].join('|');
}

export type AdminSection = AdminUrlSection;

interface AdminDashboardPageProps {
  onBack: () => void;
  onOpenAuth?: () => void;
  initialSection?: AdminSection;
  notificationCenterLaunchNonce?: number;
}

export function AdminDashboardPage({
  onBack,
  onOpenAuth,
  initialSection = 'notifications',
  notificationCenterLaunchNonce = 0,
}: AdminDashboardPageProps) {
  const { user, isAdmin, profile } = useAuth();
  const { dir, locale, td } = useDashboardI18n('admin');

  const sidebarItems: Array<{
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: 'notifications', label: td('adminSectionNotifications'), icon: Inbox },
    { id: 'overview', label: td('adminSectionOverview'), icon: LayoutDashboard },
    {
      id: 'payment_verification',
      label: td('adminSidebarPaymentQueue'),
      icon: ShieldCheck,
    },
    { id: 'shipping_orders', label: td('adminSidebarShippingQueue'), icon: Truck },
    { id: 'refund_requests', label: td('adminSectionRefunds'), icon: RotateCcw },
    { id: 'support_tickets', label: td('adminSectionSupport'), icon: MessageSquare },
    { id: 'orders', label: td('adminSectionOrdersLegacy'), icon: ShoppingBag },
    { id: 'products', label: td('adminSidebarProducts'), icon: Package },
    { id: 'add_product', label: td('adminSidebarAddProduct'), icon: Plus },
    { id: 'customers', label: td('adminSectionCustomers'), icon: Users },
    { id: 'employees', label: td('adminSectionEmployees'), icon: UserCheck },
    { id: 'audit_logs', label: td('adminSidebarAuditLogs'), icon: History },
    { id: 'analytics', label: td('adminSectionAnalytics'), icon: BarChart3 },
    { id: 'website_editor', label: td('adminSectionWebsite'), icon: Globe },
    {
      id: 'checkout_form',
      label: td('adminSidebarCheckoutForm'),
      icon: SlidersHorizontal,
    },
    { id: 'settings', label: td('adminSectionSettings'), icon: Settings },
  ];
  const {
    realtimeState,
    paymentRequests,
    shippingOrders,
    refundRequests,
    supportTickets,
    legacyOrders: orders,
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
    parseAdminDashboardUrl(
      typeof window !== 'undefined' ? window.location.search : ''
    )
  );
  const [section, setSection] = useState<AdminSection>(
    () => initialUrlState.section ?? initialSection
  );
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(
    () => initialUrlState.recordId
  );
  const [shippingBucket, setShippingBucket] = useState<ShippingUrlBucket>(
    () => initialUrlState.shippingBucket ?? 'active'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [shpCustomerInfoById, setShpCustomerInfoById] = useState<
    Record<string, { email: string | null; playerId: string | null }>
  >({});
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [visits, setVisits] = useState<SiteVisitRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettingsBundle>(
    DEFAULT_SETTINGS_BUNDLE
  );
  const verificationLabels = useMemo(
    () => getVerificationFieldLabels(settings.website_content),
    [settings.website_content]
  );
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [loadedFlags, setLoadedFlags] = useState({
    products: false,
    employees: false,
    sessions: false,
    visits: false,
  });
  const loadedRef = useRef({
    products: false,
    employees: false,
    sessions: false,
    visits: false,
    settings: false,
  });
  const [loadingCustomerKeys, setLoadingCustomerKeys] = useState<Set<string>>(
    () => new Set()
  );

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addProductResetTrigger, setAddProductResetTrigger] = useState(0);
  const shpCustomerStampByIdRef = useRef<Record<string, string>>({});
  const lastLaunchNonceRef = useRef(notificationCenterLaunchNonce);

  const markLoaded = useCallback(
    (key: keyof typeof loadedFlags, value = true) => {
      loadedRef.current[key] = value;
      setLoadedFlags((prev) =>
        prev[key] === value ? prev : { ...prev, [key]: value }
      );
    },
    []
  );

  // Sync customer enrichment cache whenever shippingOrders changes
  useEffect(() => {
    const changedIds: string[] = [];
    for (const r of shippingOrders) {
      const prevStamp = shpCustomerStampByIdRef.current[r.id];
      const nextStamp = getShippingCustomerStamp(r);
      if (prevStamp && prevStamp !== nextStamp) {
        changedIds.push(r.id);
      }
    }
    if (changedIds.length > 0) {
      setShpCustomerInfoById((prev) => {
        let mutated = false;
        const next = { ...prev };
        for (const id of changedIds) {
          if (id in next) {
            delete next[id];
            delete shpCustomerStampByIdRef.current[id];
            mutated = true;
          }
        }
        return mutated ? next : prev;
      });
    }
  }, [shippingOrders]);

  const refreshProductsRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await getStoreProducts({
      includeInactive: true,
      force: true,
    }).catch(() => null);
    if (rows) {
      setProducts(rows);
      markLoaded('products', true);
    }
  }, [user, isAdmin, markLoaded]);

  const refreshEmployeesRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await adminListEmployees().catch(() => null);
    if (rows) {
      setEmployees(rows);
      markLoaded('employees', true);
    }
  }, [user, isAdmin, markLoaded]);

  const refreshSessionsRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await listWorkSessions().catch(() => null);
    if (rows) {
      setSessions(rows);
      markLoaded('sessions', true);
    }
  }, [user, isAdmin, markLoaded]);

  const refreshVisitsRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await getSiteVisitsForAdmin().catch(() => null);
    if (rows) {
      setVisits(rows);
      markLoaded('visits', true);
    }
  }, [user, isAdmin, markLoaded]);

  const refreshSettingsRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const latest = await getAdminStoreSettings().catch(() => null);
    if (latest) {
      setSettings(latest);
      loadedRef.current.settings = true;
      setSettingsLoaded(true);
    }
  }, [user, isAdmin]);

  const refreshRunnersRef = useRef<{
    products: ReturnType<typeof createCoalescedAsyncRunner>;
    employees: ReturnType<typeof createCoalescedAsyncRunner>;
    sessions: ReturnType<typeof createCoalescedAsyncRunner>;
    visits: ReturnType<typeof createCoalescedAsyncRunner>;
    settings: ReturnType<typeof createCoalescedAsyncRunner>;
  } | null>(null);

  const latestRawRef = useRef({
    refreshProductsRaw,
    refreshEmployeesRaw,
    refreshSessionsRaw,
    refreshVisitsRaw,
    refreshSettingsRaw,
  });
  latestRawRef.current = {
    refreshProductsRaw,
    refreshEmployeesRaw,
    refreshSessionsRaw,
    refreshVisitsRaw,
    refreshSettingsRaw,
  };

  if (!refreshRunnersRef.current) {
    refreshRunnersRef.current = {
      products: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshProductsRaw()
      ),
      employees: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshEmployeesRaw()
      ),
      sessions: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshSessionsRaw()
      ),
      visits: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshVisitsRaw()
      ),
      settings: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshSettingsRaw()
      ),
    };
  }

  useEffect(() => {
    const runners = refreshRunnersRef.current;
    return () => {
      if (!runners) return;
      Object.values(runners).forEach((r) => r.cancel());
    };
  }, []);

  const refreshProducts = useCallback(
    () =>
      refreshRunnersRef.current?.products.trigger() ??
      latestRawRef.current.refreshProductsRaw(),
    []
  );
  const refreshEmployees = useCallback(
    () =>
      refreshRunnersRef.current?.employees.trigger() ??
      latestRawRef.current.refreshEmployeesRaw(),
    []
  );
  const refreshSessions = useCallback(
    () =>
      refreshRunnersRef.current?.sessions.trigger() ??
      latestRawRef.current.refreshSessionsRaw(),
    []
  );
  const refreshVisits = useCallback(
    () =>
      refreshRunnersRef.current?.visits.trigger() ??
      latestRawRef.current.refreshVisitsRaw(),
    []
  );
  const refreshSettings = useCallback(
    () =>
      refreshRunnersRef.current?.settings.trigger() ??
      latestRawRef.current.refreshSettingsRaw(),
    []
  );

  const loadSectionDependencies = useCallback(
    async (targetSection: AdminSection, forceReload = false): Promise<void> => {
      if (!user || !isAdmin) {
        setLoading(false);
        return;
      }

      const needsVisits =
        targetSection === 'overview' || targetSection === 'analytics';
      const needsEmployees =
        targetSection === 'payment_verification' ||
        targetSection === 'shipping_orders' ||
        targetSection === 'refund_requests' ||
        targetSection === 'support_tickets' ||
        targetSection === 'orders' ||
        targetSection === 'employees';
      const needsSessions = targetSection === 'employees';
      const needsProducts =
        targetSection === 'products' ||
        targetSection === 'add_product' ||
        targetSection === 'shipping_orders';
      const needsSettings =
        targetSection === 'website_editor' ||
        targetSection === 'checkout_form' ||
        targetSection === 'settings';

      const fetchVisits =
        needsVisits && (forceReload || !loadedRef.current.visits);
      const fetchEmployees =
        needsEmployees && (forceReload || !loadedRef.current.employees);
      const fetchSessions =
        needsSessions && (forceReload || !loadedRef.current.sessions);
      const fetchProducts =
        needsProducts && (forceReload || !loadedRef.current.products);
      const fetchSettings =
        needsSettings && (forceReload || !loadedRef.current.settings);

      const shouldRefreshQueues =
        forceReload &&
        (targetSection === 'notifications' ||
          targetSection === 'overview' ||
          targetSection === 'analytics' ||
          targetSection === 'customers' ||
          targetSection === 'employees' ||
          targetSection === 'payment_verification' ||
          targetSection === 'shipping_orders' ||
          targetSection === 'refund_requests' ||
          targetSection === 'support_tickets' ||
          targetSection === 'orders');

      if (
        !fetchVisits &&
        !fetchEmployees &&
        !fetchSessions &&
        !fetchProducts &&
        !fetchSettings &&
        !shouldRefreshQueues
      ) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const [
          ,
          productsData,
          employeesData,
          sessionsData,
          visitsData,
          settingsData,
        ] = await Promise.all([
          shouldRefreshQueues
            ? refreshAllAuthorizedQueues(true)
            : Promise.resolve(),
          fetchProducts
            ? getStoreProducts({
                includeInactive: true,
                force: forceReload,
              })
            : Promise.resolve(null),
          fetchEmployees
            ? adminListEmployees().catch(() => [] as EmployeeAccount[])
            : Promise.resolve(null),
          fetchSessions
            ? listWorkSessions().catch(() => [] as StaffWorkSession[])
            : Promise.resolve(null),
          fetchVisits
            ? getSiteVisitsForAdmin().catch(() => [] as SiteVisitRecord[])
            : Promise.resolve(null),
          fetchSettings
            ? getAdminStoreSettings().catch((err) => {
                throw new Error(
                  toReadableStoreSettingsError(
                    err,
                    td('adminErrLoadSettings')
                  )
                );
              })
            : Promise.resolve(null),
        ]);

        if (productsData) {
          setProducts(productsData);
          markLoaded('products', true);
        }
        if (employeesData) {
          setEmployees(employeesData);
          markLoaded('employees', true);
        }
        if (sessionsData) {
          setSessions(sessionsData);
          markLoaded('sessions', true);
        }
        if (visitsData) {
          setVisits(visitsData);
          markLoaded('visits', true);
        }
        if (settingsData) {
          setSettings(settingsData);
          loadedRef.current.settings = true;
          setSettingsLoaded(true);
        }
      } catch (err) {
        setError(
          toReadableStoreError(err, td('adminErrLoadDashboard'))
        );
      } finally {
        setLoading(false);
      }
    },
    [user, isAdmin, markLoaded, refreshAllAuthorizedQueues, td]
  );

  useEffect(() => {
    loadedRef.current = {
      products: false,
      employees: false,
      sessions: false,
      visits: false,
      settings: false,
    };
    setLoadedFlags({
      products: false,
      employees: false,
      sessions: false,
      visits: false,
    });
    setSettingsLoaded(false);
  }, [user?.id, isAdmin]);

  useEffect(() => {
    void loadSectionDependencies(section, false);
  }, [section, loadSectionDependencies]);

  // Normalize initial dashboard URL on entry while preserving deep-linked section/record/bucket
  useEffect(() => {
    if (!user || !isAdmin || typeof window === 'undefined') return;
    commitDashboardSearch(
      buildAdminDashboardSearch(window.location.search, {
        section,
        recordId: selectedRecordId,
        shippingBucket: section === 'shipping_orders' ? shippingBucket : null,
      }),
      'replace'
    );
    // Only normalize on initial mount/auth grant; user actions commit explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, isAdmin]);

  // Respond to explicit Header Shield Notification Center clicks even when already inside AdminDashboardPage
  useEffect(() => {
    if (notificationCenterLaunchNonce === lastLaunchNonceRef.current) return;
    lastLaunchNonceRef.current = notificationCenterLaunchNonce;
    setSection('notifications');
    setSelectedRecordId(null);
    setMobileMenuOpen(false);
  }, [notificationCenterLaunchNonce]);

  // Browser back / forward recovery inside AdminDashboardPage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const rawRoute = new URLSearchParams(window.location.search).get('route');
      if (rawRoute && rawRoute !== 'admin_dashboard') return;
      const parsed = parseAdminDashboardUrl(window.location.search);
      if (!parsed.section) return;
      setSection(parsed.section);
      setSelectedRecordId(parsed.recordId);
      if (parsed.section === 'shipping_orders') {
        setShippingBucket(parsed.shippingBucket ?? 'active');
      }
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;

    const unsubProducts = subscribeToStoreProducts(() => {
      if (!loadedRef.current.products) return;
      void refreshProducts();
    });
    const unsubWorkSessions = subscribeToStaffWorkSessions(() => {
      if (!loadedRef.current.sessions) return;
      void refreshSessions();
    });
    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      const loaded = loadedRef.current;
      if (loaded.products) void refreshProducts();
      if (loaded.employees) void refreshEmployees();
      if (loaded.sessions) void refreshSessions();
      if (loaded.visits) void refreshVisits();
      if (loaded.settings) void refreshSettings();
    });

    return () => {
      unsubProducts();
      unsubWorkSessions();
      unsubCatchUp();
    };
  }, [
    isAdmin,
    refreshProducts,
    refreshEmployees,
    refreshSessions,
    refreshVisits,
    refreshSettings,
  ]);

  // Lightweight visible-tab sync strictly for tables excluded from supabase_realtime in existing DB schema
  // (site_visits, profiles, store_settings)
  useEffect(() => {
    if (!isAdmin) return;
    const needsVisitsPoll = section === 'overview' || section === 'analytics';
    const needsEmployeesPoll = section === 'employees';
    const needsSettingsPoll =
      section === 'website_editor' ||
      section === 'checkout_form' ||
      section === 'settings';

    if (!needsVisitsPoll && !needsEmployeesPoll && !needsSettingsPoll) {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (needsVisitsPoll && loadedRef.current.visits) {
        void refreshVisits();
      }
      if (needsEmployeesPoll && loadedRef.current.employees) {
        void refreshEmployees();
      }
      if (needsSettingsPoll && loadedRef.current.settings) {
        void refreshSettings();
      }
    }, 20_000);

    return () => window.clearInterval(intervalId);
  }, [isAdmin, section, refreshVisits, refreshEmployees, refreshSettings]);

  const unifiedOrders = useMemo(
    () =>
      buildUnifiedOrderMetrics({
        paymentRequests,
        shippingOrders,
        refundRequests,
        storeOrders: orders,
      }),
    [paymentRequests, shippingOrders, refundRequests, orders]
  );

  const handleLoadCustomerDetail = useCallback(
    async (customerKey: string, shippingOrderIds: string[]) => {
      const missingIds = shippingOrderIds.filter(
        (id) => !(id in shpCustomerInfoById)
      );
      if (missingIds.length === 0) return;

      setLoadingCustomerKeys((prev) => {
        const next = new Set(prev);
        next.add(customerKey);
        return next;
      });

      try {
        const results = await Promise.all(
          missingIds.map(async (shpId) => {
            const detail = await getShippingOrderDetail(shpId).catch(
              () => null
            );
            return {
              shpId,
              email: detail?.shipping_order.customer_email ?? null,
              playerId: detail?.shipping_order.player_id ?? null,
              stamp: detail ? getShippingCustomerStamp(detail.shipping_order) : '',
            };
          })
        );
        setShpCustomerInfoById((prev) => {
          const next = { ...prev };
          for (const r of results) {
            next[r.shpId] = { email: r.email, playerId: r.playerId };
            if (r.stamp) {
              shpCustomerStampByIdRef.current[r.shpId] = r.stamp;
            }
          }
          return next;
        });
      } finally {
        setLoadingCustomerKeys((prev) => {
          const next = new Set(prev);
          next.delete(customerKey);
          return next;
        });
      }
    },
    [shpCustomerInfoById]
  );

  // Computed Analytics Metrics (Unified canonical PRQ/SHP/Refund + deduplicated legacy archive)
  const metrics = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);

    const visitorsToday = visits.filter((v) => v.visit_date === todayIso).length;
    const totalVisitors = new Set(visits.map((v) => v.visitor_key)).size;

    const completedOrdersList = unifiedOrders.filter(
      (o) => o.bucket === 'completed'
    );
    const uniqueCustomersSet = new Set(
      completedOrdersList.map((o) => {
        const enriched = o.shipping_order_id
          ? shpCustomerInfoById[o.shipping_order_id]
          : undefined;
        const email = o.customer_email ?? enriched?.email ?? null;
        return o.customer_user_id
          ? `u:${o.customer_user_id}`
          : email
            ? `e:${email.toLowerCase()}`
            : `p:${o.sender_phone}`;
      })
    );

    const todaysOrders = unifiedOrders.filter(
      (o) => o.created_at.slice(0, 10) === todayIso
    ).length;
    const totalOrders = unifiedOrders.length;
    const completedOrders = completedOrdersList.length;
    const pendingOrders = unifiedOrders.filter(
      (o) => o.bucket === 'pending'
    ).length;
    const refundRequestedOrders = unifiedOrders.filter(
      (o) => o.bucket === 'refund_requested'
    ).length;
    const refundedOrders = unifiedOrders.filter(
      (o) => o.bucket === 'refund_completed'
    ).length;
    const failedOrders = unifiedOrders.filter(
      (o) => o.bucket === 'failed' || o.bucket === 'cancelled'
    ).length;

    const todaysRevenue = completedOrdersList
      .filter(
        (o) => (o.completed_at ?? o.created_at).slice(0, 10) === todayIso
      )
      .reduce((sum, o) => sum + o.expected_price, 0);
    const totalRevenue = completedOrdersList.reduce(
      (sum, o) => sum + o.expected_price,
      0
    );

    return {
      visitorsToday,
      totalVisitors,
      totalCustomers: uniqueCustomersSet.size,
      todaysOrders,
      totalOrders,
      completedOrders,
      pendingOrders,
      refundRequestedOrders,
      refundedOrders,
      failedOrders,
      todaysRevenue,
      totalRevenue,
    };
  }, [unifiedOrders, shpCustomerInfoById, visits]);

  // Distinct Customers Derived Exclusively from Completed Purchases
  const completedCustomers = useMemo(() => {
    const grouped = new Map<
      string,
      {
        key: string;
        email: string;
        phone: string;
        playerId: string;
        ordersCount: number;
        totalSpent: number;
        lastOrderAt: string;
        missingShpIds: string[];
      }
    >();

    for (const order of unifiedOrders) {
      if (order.bucket !== 'completed') continue;
      const enriched = order.shipping_order_id
        ? shpCustomerInfoById[order.shipping_order_id]
        : undefined;
      const email = order.customer_email ?? enriched?.email ?? null;
      const playerId = order.player_id ?? enriched?.playerId ?? null;
      const needsEnrichment =
        Boolean(order.shipping_order_id) &&
        !(order.shipping_order_id! in shpCustomerInfoById) &&
        (!email || !playerId);

      const key = order.customer_user_id
        ? `u:${order.customer_user_id}`
        : email
          ? `e:${email.toLowerCase()}`
          : `p:${order.sender_phone}`;

      const ts = order.completed_at ?? order.created_at;
      const prev = grouped.get(key);
      if (!prev) {
        grouped.set(key, {
          key,
          email: email ?? '—',
          phone: order.sender_phone,
          playerId: playerId ?? '—',
          ordersCount: 1,
          totalSpent: order.expected_price,
          lastOrderAt: ts,
          missingShpIds:
            needsEnrichment && order.shipping_order_id
              ? [order.shipping_order_id]
              : [],
        });
      } else {
        prev.ordersCount += 1;
        prev.totalSpent += order.expected_price;
        if (email && prev.email === '—') {
          prev.email = email;
        }
        if (playerId && prev.playerId === '—') {
          prev.playerId = playerId;
        }
        if (
          needsEnrichment &&
          order.shipping_order_id &&
          !prev.missingShpIds.includes(order.shipping_order_id)
        ) {
          prev.missingShpIds.push(order.shipping_order_id);
        }
        if (ts > prev.lastOrderAt) prev.lastOrderAt = ts;
      }
    }

    return Array.from(grouped.values()).sort(
      (a, b) =>
        new Date(b.lastOrderAt).getTime() - new Date(a.lastOrderAt).getTime()
    );
  }, [unifiedOrders, shpCustomerInfoById]);

  const commitAdminUrlState = useCallback(
    (
      nextSection: AdminSection,
      nextRecordId: string | null,
      nextBucket: ShippingUrlBucket,
      mode: 'push' | 'replace' = 'push'
    ) => {
      if (typeof window === 'undefined') return;
      commitDashboardSearch(
        buildAdminDashboardSearch(window.location.search, {
          section: nextSection,
          recordId: nextRecordId,
          shippingBucket:
            nextSection === 'shipping_orders' ? nextBucket : null,
        }),
        mode
      );
    },
    []
  );

  const handleSelectNotification = useCallback(
    (item: StaffNotificationItem) => {
      markNotificationRead(item.id);
      setMobileMenuOpen(false);
      const nextSection: AdminSection =
        item.domain === 'payment'
          ? 'payment_verification'
          : item.domain === 'shipping'
            ? 'shipping_orders'
            : item.domain === 'refund'
              ? 'refund_requests'
              : item.domain === 'support'
                ? 'support_tickets'
                : 'orders';
      const nextBucket: ShippingUrlBucket =
        item.domain === 'shipping' && item.targetBucket
          ? item.targetBucket
          : shippingBucket;

      setSection(nextSection);
      setSelectedRecordId(item.recordId);
      if (item.domain === 'shipping' && item.targetBucket) {
        setShippingBucket(item.targetBucket);
      }
      commitAdminUrlState(nextSection, item.recordId, nextBucket, 'push');
    },
    [markNotificationRead, shippingBucket, commitAdminUrlState]
  );

  const handleOpenDomain = useCallback(
    (domain: StaffOperationalDomain) => {
      const nextSection: AdminSection =
        domain === 'payment'
          ? 'payment_verification'
          : domain === 'shipping'
            ? 'shipping_orders'
            : domain === 'refund'
              ? 'refund_requests'
              : domain === 'support'
                ? 'support_tickets'
                : 'orders';
      setSection(nextSection);
      setSelectedRecordId(null);
      setMobileMenuOpen(false);
      commitAdminUrlState(nextSection, null, shippingBucket, 'push');
    },
    [shippingBucket, commitAdminUrlState]
  );

  const updateSelectedRecord = useCallback(
    (targetSection: AdminSection, id: string | null) => {
      setSelectedRecordId(id);
      commitAdminUrlState(targetSection, id, shippingBucket, 'push');
    },
    [shippingBucket, commitAdminUrlState]
  );

  const updateShippingBucket = useCallback(
    (nextBucket: ShippingUrlBucket) => {
      setShippingBucket(nextBucket);
      commitAdminUrlState('shipping_orders', selectedRecordId, nextBucket, 'replace');
    },
    [selectedRecordId, commitAdminUrlState]
  );

  const badgeCountBySection: Partial<Record<AdminSection, number>> = {
    notifications: unreadNotificationsCount,
    payment_verification: sectionBadges.payment,
    shipping_orders: sectionBadges.shipping,
    refund_requests: sectionBadges.refund,
    support_tickets: sectionBadges.support,
    orders: sectionBadges.legacy,
  };

  // Strict Role Gate — Deny Unauthorized Access Even on Direct URL Entry
  if (!user || !isAdmin) {
    return (
      <div dir={dir} className="w-full flex-1 flex flex-col px-3 md:px-0 py-8">
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3 max-w-md mx-auto">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <h1 className="font-display text-lg font-bold text-[#111827]">
            {!user
              ? td('adminSignInRequiredTitle')
              : td('adminAccessDeniedTitle')}
          </h1>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {!user
              ? td('adminSignInRequiredBody')
              : td('adminAccessDeniedBody')}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {!user && onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[40px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold transition-colors"
              >
                {td('adminLogInBtn')}
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className={`min-h-[40px] px-5 rounded-full text-xs font-bold transition-colors ${
                !user && onOpenAuth
                  ? 'border border-black/[0.12] bg-white text-[#111827] hover:bg-[#F3F4F6]'
                  : 'bg-[#D90429] text-white'
              }`}
            >
              {td('adminBackSomplayBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const selectSection = (s: AdminSection) => {
    if (s === 'add_product' && section !== 'add_product') {
      setAddProductResetTrigger((n) => n + 1);
    }
    setSection(s);
    setSelectedRecordId(null);
    setMobileMenuOpen(false);
    commitAdminUrlState(s, null, shippingBucket, 'push');
  };

  return (
    <div
      dir={dir}
      className="w-full flex-1 flex flex-col lg:flex-row gap-4 px-3 md:px-0 py-3.5 md:py-5"
    >
      {/* Desktop / Tablet Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 bg-white rounded-2xl border border-black/[0.06] p-3 h-fit sticky top-4 space-y-1">
        <div className="px-2.5 py-2 mb-1 border-b border-black/[0.06]">
          <p className="font-display text-sm font-extrabold text-[#111827]">
            {td('adminBrandTitle')}
          </p>
          <p className="text-[11px] text-[#6B7280] truncate">
            {profile?.full_name || profile?.username}
          </p>
        </div>

        {sidebarItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          const badgeText = formatBadgeCount(badgeCountBySection[item.id] ?? 0);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectSection(item.id)}
              className={`w-full min-h-[38px] px-3 rounded-xl flex items-center justify-between gap-2 text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#D90429] text-white'
                  : 'text-[#374151] hover:bg-[#F3F4F6]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {badgeText && (
                <span
                  className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold leading-none flex items-center justify-center tabular-nums shrink-0 ${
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

        <div className="pt-2 mt-2 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={onBack}
            className="w-full min-h-[38px] px-3 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            <span>{td('backToStore')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 space-y-4">
        {/* Top Bar (Mobile Menu Trigger + Current Section Title) */}
        <div className="bg-white rounded-2xl border border-black/[0.06] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={td('adminOpenMenu')}
              className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] flex items-center justify-center text-[#111827] shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onBack}
              aria-label={td('backToStore')}
              className="hidden sm:flex lg:hidden min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] items-center justify-center text-[#111827] shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            </button>
            <h1 className="font-display text-base font-bold text-[#111827] truncate">
              {sidebarItems.find((i) => i.id === section)?.label ??
                td('adminTitle')}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadSectionDependencies(section, true)}
              className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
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

        {/* Mobile Quick Sidebar Strip */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            const badgeText = formatBadgeCount(badgeCountBySection[item.id] ?? 0);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border shrink-0 ${
                  active
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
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

        {/* 0. DEDICATED NOTIFICATION CENTER */}
        {section === 'notifications' && (
          <StaffNotificationCenterView
            mode="admin"
            notifications={notifications}
            readIds={readNotificationIds}
            sectionBadges={sectionBadges}
            access={{
              canPayment: true,
              canShipping: true,
              canRefund: true,
              canSupport: true,
              canLegacy: true,
            }}
            onSelectNotification={handleSelectNotification}
            onOpenDomain={handleOpenDomain}
            onMarkAllRead={markAllNotificationsRead}
            onOpenSecondaryOverview={() => selectSection('overview')}
          />
        )}

        {/* 1. OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {[
                [td('adminVisitorsToday'), String(metrics.visitorsToday)],
                [td('adminTotalVisitors'), String(metrics.totalVisitors)],
                [td('adminTotalCustomers'), String(metrics.totalCustomers)],
                [td('adminTodaysOrders'), String(metrics.todaysOrders)],
                [td('adminTotalOrders'), String(metrics.totalOrders)],
                [td('adminCompletedOrders'), String(metrics.completedOrders)],
                [td('adminPendingOrders'), String(metrics.pendingOrders)],
                [td('adminRefundRequests'), String(metrics.refundRequestedOrders)],
                [td('adminConfirmedRefunds'), String(metrics.refundedOrders)],
                [td('adminVerificationFailed'), String(metrics.failedOrders)],
                [td('adminTodaysRevenue'), formatUsdPrice(metrics.todaysRevenue)],
                [td('adminTotalRevenue'), formatUsdPrice(metrics.totalRevenue)],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="bg-white rounded-2xl border border-black/[0.06] p-3 min-w-0"
                >
                  <p className="text-[11px] text-[#6B7280] truncate">{label}</p>
                  <p className="font-display text-base sm:text-lg font-extrabold text-[#111827] mt-1 tabular-nums break-words">
                    {val}
                  </p>
                </div>
              ))}
            </div>

            <DashboardCharts orders={unifiedOrders} visits={visits} />
          </div>
        )}

        {/* PAYMENT VERIFICATION QUEUE (Migration 011) */}
        {section === 'payment_verification' && (
          <PaymentVerificationQueuePanel
            isAdmin
            employees={employees}
            initialRequests={paymentRequests}
            hasExternalInitialRequests={sharedLoadedFlags.paymentRequests}
            selectedRequestId={selectedRecordId}
            onSelectRequestId={(id) =>
              updateSelectedRecord('payment_verification', id)
            }
            onRequestsLoaded={setPaymentRequestsExternal}
            onQueueMutated={() => void refreshDomain('shipping')}
          />
        )}

        {/* SHIPPING ORDERS QUEUE (Migration 011) */}
        {section === 'shipping_orders' && (
          <ShippingOrdersPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            externalProducts={loadedFlags.products ? products : undefined}
            externalPaymentRequests={
              sharedLoadedFlags.paymentRequests ? paymentRequests : undefined
            }
            externalSettings={settings}
            initialAllItems={shippingOrders}
            hasExternalInitialItems={sharedLoadedFlags.shippingOrders}
            selectedOrderId={selectedRecordId}
            onSelectOrderId={(id) =>
              updateSelectedRecord('shipping_orders', id)
            }
            initialBucket={shippingBucket}
            onBucketChange={updateShippingBucket}
            onQueueMutated={() => {
              void refreshDomain('shipping');
              void refreshDomain('refund');
            }}
          />
        )}

        {/* REFUND REQUESTS (Migration 011/012) */}
        {section === 'refund_requests' && (
          <RefundRequestsPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            externalSettings={settings}
            initialRequests={refundRequests}
            hasExternalInitialRequests={sharedLoadedFlags.refundRequests}
            selectedRefundId={selectedRecordId}
            onSelectRefundId={(id) =>
              updateSelectedRecord('refund_requests', id)
            }
            onRequestsLoaded={setRefundRequestsExternal}
            onQueueMutated={() => void refreshDomain('shipping')}
          />
        )}

        {/* SUPPORT TICKETS (Migration 011/012) */}
        {section === 'support_tickets' && (
          <SupportTicketsPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            initialTickets={supportTickets}
            hasExternalInitialTickets={sharedLoadedFlags.supportTickets}
            selectedTicketId={selectedRecordId}
            onSelectTicketId={(id) =>
              updateSelectedRecord('support_tickets', id)
            }
            onTicketsLoaded={setSupportTicketsExternal}
          />
        )}

        {/* SYSTEM AUDIT LOGS (Admin-only) */}
        {section === 'audit_logs' && <AdminAuditLogsPanel isAdmin />}

        {/* 2. ORDERS */}
        {section === 'orders' && (
          <StoreOrdersStaffPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            externalSettings={settings}
            initialOrders={orders}
            hasExternalInitialOrders={sharedLoadedFlags.legacyOrders}
            initialEvents={events}
            hasExternalInitialEvents={sharedLoadedFlags.legacyEvents}
            selectedOrderId={selectedRecordId}
            onSelectOrderId={(id) => updateSelectedRecord('orders', id)}
            onOrdersChanged={setLegacyOrdersExternal}
            onEventsChanged={setLegacyEventsExternal}
          />
        )}

        {/* 3 & 4. PRODUCTS + ADD/EDIT PRODUCT (with 1:1 Image Cropper & Card Preview) */}
        {(section === 'products' || section === 'add_product') && (
          <StoreProductsManagerPanel
            userId={user.id}
            isAdmin={isAdmin}
            canManageProducts
            canManageImages
            canDeleteProducts
            products={products}
            loading={loading}
            mode="split"
            splitView={section === 'products' ? 'list' : 'form'}
            onSplitViewChange={(v) =>
              selectSection(v === 'list' ? 'products' : 'add_product')
            }
            resetFormTrigger={addProductResetTrigger}
            onProductsMutated={refreshProducts}
          />
        )}

        {/* 5. CUSTOMERS (Only completed buyers, never unpurchased visitors) */}
        {section === 'customers' && (
          <div className="bg-white rounded-2xl border border-black/[0.06] overflow-hidden">
            <div className="p-4 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  {td('adminVerifiedCustomersTitle', {
                    count: completedCustomers.length,
                  })}
                </h2>
                <p className="text-[11px] text-[#6B7280]">
                  {td('adminVerifiedCustomersDescLive')}
                </p>
              </div>
            </div>

            {completedCustomers.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B7280]">
                {td('adminNoCompletedPurchasesYet')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-[#F9FAFB] text-[#6B7280] border-b border-black/[0.06]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">
                        {td('adminColSenderPhone')}
                      </th>
                      <th className="px-4 py-2.5 font-semibold">
                        {verificationLabels.emailLabel}
                      </th>
                      <th className="px-4 py-2.5 font-semibold">
                        {verificationLabels.playerIdLabel}
                      </th>
                      <th className="px-4 py-2.5 font-semibold">
                        {td('adminColOrders')}
                      </th>
                      <th className="px-4 py-2.5 font-semibold">
                        {td('adminColTotalSpent')}
                      </th>
                      <th className="px-4 py-2.5 font-semibold">
                        {td('adminColLastPurchase')}
                      </th>
                      <th className="px-4 py-2.5 font-semibold">
                        {td('adminColDetails')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {completedCustomers.map((c) => {
                      const isEnriching = loadingCustomerKeys.has(c.key);
                      const canLoadDetail =
                        c.missingShpIds.length > 0 &&
                        (c.email === '—' || c.playerId === '—');
                      return (
                        <tr key={c.key}>
                          <td
                            dir="ltr"
                            className="px-4 py-2.5 font-mono font-bold text-[#111827] rtl:text-right"
                          >
                            {c.phone}
                          </td>
                          <td
                            dir="ltr"
                            className="px-4 py-2.5 text-[#374151] rtl:text-right"
                          >
                            {c.email}
                          </td>
                          <td
                            dir="ltr"
                            className="px-4 py-2.5 font-mono text-[#374151] rtl:text-right"
                          >
                            {c.playerId}
                          </td>
                          <td className="px-4 py-2.5 font-bold tabular-nums">
                            {c.ordersCount}
                          </td>
                          <td className="px-4 py-2.5 font-bold text-[#16A34A] tabular-nums">
                            {formatUsdPrice(c.totalSpent)}
                          </td>
                          <td className="px-4 py-2.5 text-[#6B7280]">
                            {new Date(c.lastOrderAt).toLocaleDateString(locale)}
                          </td>
                          <td className="px-4 py-2.5">
                            {canLoadDetail ? (
                              <button
                                type="button"
                                disabled={isEnriching}
                                onClick={() =>
                                  void handleLoadCustomerDetail(
                                    c.key,
                                    c.missingShpIds
                                  )
                                }
                                className="min-h-[28px] px-2.5 rounded-lg border border-black/[0.1] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[11px] font-semibold text-[#111827] disabled:opacity-50"
                              >
                                {isEnriching
                                  ? td('loading')
                                  : td('adminLoadDetailsBtn')}
                              </button>
                            ) : (
                              <span className="text-[#9CA3AF]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 6. EMPLOYEES */}
        {section === 'employees' && (
          <AdminEmployeesPanel
            employees={employees}
            orders={orders}
            unifiedOrders={unifiedOrders}
            events={events}
            sessions={sessions}
            onRefresh={() => loadSectionDependencies('employees', true)}
          />
        )}

        {/* 7. ANALYTICS */}
        {section === 'analytics' && (
          <div className="space-y-4">
            <DashboardCharts orders={unifiedOrders} visits={visits} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  {td('adminRevenueByWalletTitle')}
                </h3>
                {(() => {
                  const completedUnified = unifiedOrders.filter(
                    (o) => o.bucket === 'completed'
                  );
                  if (completedUnified.length === 0) {
                    return (
                      <p className="text-xs text-[#6B7280]">
                        {td('adminNoCompletedWalletTxYet')}
                      </p>
                    );
                  }
                  const walletMap = new Map<
                    string,
                    { count: number; total: number }
                  >();
                  for (const o of completedUnified) {
                    const wName = o.wallet_name || td('adminOtherWallet');
                    const curr = walletMap.get(wName) ?? { count: 0, total: 0 };
                    curr.count += 1;
                    curr.total += o.expected_price;
                    walletMap.set(wName, curr);
                  }
                  return Array.from(walletMap.entries())
                    .sort((a, b) => b[1].total - a[1].total)
                    .map(([wName, stats]) => (
                      <div
                        key={wName}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5 border-b border-black/[0.05] last:border-0"
                      >
                        <span className="font-medium text-[#374151] min-w-0 break-words">
                          {wName} ({stats.count})
                        </span>
                        <span className="font-bold text-[#111827] tabular-nums shrink-0">
                          {formatUsdPrice(stats.total)}
                        </span>
                      </div>
                    ));
                })()}
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  {td('adminConversionTitle')}
                </h3>
                <p className="text-xs text-[#6B7280]">
                  {td('adminUniqueVisitors')}:{' '}
                  <span className="font-bold text-[#111827]">
                    {metrics.totalVisitors}
                  </span>{' '}
                  · {td('adminCompletedCustomers')}:{' '}
                  <span className="font-bold text-[#16A34A]">
                    {metrics.totalCustomers}
                  </span>
                </p>
                <p className="font-display text-2xl font-extrabold text-[#D90429] tabular-nums">
                  {metrics.totalVisitors > 0
                    ? `${(
                        (metrics.totalCustomers / metrics.totalVisitors) *
                        100
                      ).toFixed(1)}%`
                    : '0.0%'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 8. WEBSITE EDITOR */}
        {section === 'website_editor' && (
          <AdminWebsiteEditorPanel
            mode="website_editor"
            userId={user.id}
            isAdmin={isAdmin}
            settings={settings}
            settingsLoaded={settingsLoaded}
            onSaved={(next) => {
              setSettings(next);
              setSettingsLoaded(true);
            }}
          />
        )}

        {/* 8B. CHECKOUT FORM SETTINGS */}
        {section === 'checkout_form' && (
          <AdminCheckoutFormSettingsPanel
            userId={user.id}
            isAdmin={isAdmin}
            settings={settings}
            settingsLoaded={settingsLoaded}
            onSaved={(next) => {
              setSettings(next);
              setSettingsLoaded(true);
            }}
          />
        )}

        {/* 9. SETTINGS */}
        {section === 'settings' && (
          <div className="space-y-4">
            <DashboardLanguageSelectorCard scope="admin" />
            <AdminWebsiteEditorPanel
              mode="settings"
              userId={user.id}
              isAdmin={isAdmin}
              settings={settings}
              settingsLoaded={settingsLoaded}
              onSaved={(next) => {
                setSettings(next);
                setSettingsLoaded(true);
              }}
            />
          </div>
        )}
      </div>

      {/* Mobile Full Drawer Navigation */}
      {mobileMenuOpen && (
        <div
          dir={dir}
          className="fixed vv-overlay z-50 lg:hidden bg-black/45 flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-[min(17rem,84vw)] bg-white h-full p-4 space-y-1.5 overflow-y-auto overscroll-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-black/[0.06]">
              <p className="font-display text-sm font-extrabold text-[#111827]">
                {td('adminBrandTitle')}
              </p>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={td('close')}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              const badgeText = formatBadgeCount(
                badgeCountBySection[item.id] ?? 0
              );
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`w-full min-h-[40px] px-3 rounded-xl flex items-center justify-between gap-2 text-xs font-bold ${
                    active
                      ? 'bg-[#D90429] text-white'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {badgeText && (
                    <span
                      className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold leading-none flex items-center justify-center tabular-nums shrink-0 ${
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
            <div className="pt-3 mt-3 border-t border-black/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onBack();
                }}
                className="w-full min-h-[40px] px-3 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
                <span>{td('backToStore')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
