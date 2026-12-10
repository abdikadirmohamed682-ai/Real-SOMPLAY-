import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Globe,
  History,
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
  Truck,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { AdminAuditLogsPanel } from '../components/dashboard/AdminAuditLogsPanel';
import { AdminEmployeesPanel } from '../components/dashboard/AdminEmployeesPanel';
import { AdminWebsiteEditorPanel } from '../components/dashboard/AdminWebsiteEditorPanel';
import { DashboardCharts } from '../components/dashboard/DashboardCharts';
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
  getShippingOrderDetail,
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
  adminListEmployees,
  DEFAULT_SETTINGS_BUNDLE,
  getAdminStoreSettings,
  getSiteVisitsForAdmin,
  listWorkSessions,
  subscribeToStaffWorkSessions,
  toReadableStoreSettingsError,
} from '../services/storeManagement';
import {
  listStoreOrderEvents,
  listStoreOrdersForStaff,
  subscribeToStoreOrdersRealtime,
  type StoreOrder,
} from '../services/storeOrders';
import {
  formatUsdPrice,
  getStoreProducts,
  subscribeToStoreProducts,
  toReadableStoreError,
} from '../services/storeProducts';
import { buildUnifiedOrderMetrics } from '../services/unifiedOrderMetrics';
import type {
  EmployeeAccount,
  SiteVisitRecord,
  StaffWorkSession,
  StoreOrderEvent,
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

export type AdminSection =
  | 'overview'
  | 'payment_verification'
  | 'shipping_orders'
  | 'refund_requests'
  | 'support_tickets'
  | 'orders'
  | 'products'
  | 'add_product'
  | 'customers'
  | 'employees'
  | 'audit_logs'
  | 'analytics'
  | 'website_editor'
  | 'settings';

interface AdminDashboardPageProps {
  onBack: () => void;
  onOpenAuth?: () => void;
  initialSection?: AdminSection;
}

const SIDEBAR_ITEMS: Array<{
  id: AdminSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'payment_verification', label: 'Payment Queue', icon: ShieldCheck },
  { id: 'shipping_orders', label: 'Shipping Queue', icon: Truck },
  { id: 'refund_requests', label: 'Refund Requests', icon: RotateCcw },
  { id: 'support_tickets', label: 'Support Tickets', icon: MessageSquare },
  { id: 'orders', label: 'Orders (Legacy)', icon: ShoppingBag },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'add_product', label: 'Add Product', icon: Plus },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'employees', label: 'Employees', icon: UserCheck },
  { id: 'audit_logs', label: 'Audit Logs', icon: History },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'website_editor', label: 'Website Editor', icon: Globe },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AdminDashboardPage({
  onBack,
  onOpenAuth,
  initialSection = 'overview',
}: AdminDashboardPageProps) {
  const { user, isAdmin, profile } = useAuth();
  const [section, setSection] = useState<AdminSection>(initialSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<
    PaymentVerificationRequest[]
  >([]);
  const [shippingOrders, setShippingOrders] = useState<ShippingQueueItem[]>([]);
  const [refundRequests, setRefundRequests] = useState<StaffRefundRequest[]>(
    []
  );
  const [shpCustomerInfoById, setShpCustomerInfoById] = useState<
    Record<string, { email: string | null; playerId: string | null }>
  >({});
  const [events, setEvents] = useState<StoreOrderEvent[]>([]);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [visits, setVisits] = useState<SiteVisitRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettingsBundle>(
    DEFAULT_SETTINGS_BUNDLE
  );
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [loadedFlags, setLoadedFlags] = useState({
    paymentRequests: false,
    shippingOrders: false,
    refundRequests: false,
    orders: false,
    events: false,
    products: false,
    employees: false,
    sessions: false,
    visits: false,
  });
  const loadedRef = useRef({
    paymentRequests: false,
    shippingOrders: false,
    refundRequests: false,
    orders: false,
    events: false,
    products: false,
    employees: false,
    sessions: false,
    visits: false,
    settings: false,
  });
  const [loadingCustomerKeys, setLoadingCustomerKeys] = useState<Set<string>>(
    () => new Set()
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] =
    useState<RealtimeConnectionState>('connected');
  const [addProductResetTrigger, setAddProductResetTrigger] = useState(0);
  const sectionRef = useRef<AdminSection>(section);
  sectionRef.current = section;
  const shippingDirtyRef = useRef(false);
  const shpCustomerStampByIdRef = useRef<Record<string, string>>({});

  const markLoaded = useCallback(
    (key: keyof typeof loadedFlags, value = true) => {
      loadedRef.current[key] = value;
      setLoadedFlags((prev) =>
        prev[key] === value ? prev : { ...prev, [key]: value }
      );
    },
    []
  );

  const refreshPaymentQueueRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await listPaymentVerificationRequests({ limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setPaymentRequests(rows);
      markLoaded('paymentRequests', true);
    }
  }, [user, isAdmin, markLoaded]);

  const refreshShippingQueueRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    shippingDirtyRef.current = false;
    const rows = await listShippingQueue({ bucket: null, limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setShippingOrders(rows);
      markLoaded('shippingOrders', true);
      const changedIds: string[] = [];
      for (const r of rows) {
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
    }
  }, [user, isAdmin, markLoaded]);

  const refreshRefundQueueRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const rows = await listStaffRefundRequests({ limit: 300 }).catch(
      () => null
    );
    if (rows) {
      setRefundRequests(rows);
      markLoaded('refundRequests', true);
    }
  }, [user, isAdmin, markLoaded]);

  const refreshLegacyOrdersRaw = useCallback(
    async (includeEvents = true) => {
      if (!user || !isAdmin) return;
      const [ordRows, evRows] = await Promise.all([
        listStoreOrdersForStaff().catch(() => null),
        includeEvents
          ? listStoreOrderEvents().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (ordRows) {
        setOrders(ordRows);
        markLoaded('orders', true);
      }
      if (evRows) {
        setEvents(evRows);
        markLoaded('events', true);
      }
    },
    [user, isAdmin, markLoaded]
  );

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
    payment: ReturnType<typeof createCoalescedAsyncRunner>;
    shipping: ReturnType<typeof createCoalescedAsyncRunner>;
    refund: ReturnType<typeof createCoalescedAsyncRunner>;
    legacy: ReturnType<typeof createCoalescedAsyncRunner>;
    products: ReturnType<typeof createCoalescedAsyncRunner>;
    employees: ReturnType<typeof createCoalescedAsyncRunner>;
    sessions: ReturnType<typeof createCoalescedAsyncRunner>;
    visits: ReturnType<typeof createCoalescedAsyncRunner>;
    settings: ReturnType<typeof createCoalescedAsyncRunner>;
  } | null>(null);

  const latestRawRef = useRef({
    refreshPaymentQueueRaw,
    refreshShippingQueueRaw,
    refreshRefundQueueRaw,
    refreshLegacyOrdersRaw,
    refreshProductsRaw,
    refreshEmployeesRaw,
    refreshSessionsRaw,
    refreshVisitsRaw,
    refreshSettingsRaw,
  });
  latestRawRef.current = {
    refreshPaymentQueueRaw,
    refreshShippingQueueRaw,
    refreshRefundQueueRaw,
    refreshLegacyOrdersRaw,
    refreshProductsRaw,
    refreshEmployeesRaw,
    refreshSessionsRaw,
    refreshVisitsRaw,
    refreshSettingsRaw,
  };

  if (!refreshRunnersRef.current) {
    refreshRunnersRef.current = {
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
        latestRawRef.current.refreshLegacyOrdersRaw(loadedRef.current.events)
      ),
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

  const refreshPaymentQueue = useCallback(
    () =>
      refreshRunnersRef.current?.payment.trigger() ??
      latestRawRef.current.refreshPaymentQueueRaw(),
    []
  );
  const refreshShippingQueue = useCallback(
    () =>
      refreshRunnersRef.current?.shipping.trigger() ??
      latestRawRef.current.refreshShippingQueueRaw(),
    []
  );
  const refreshRefundQueue = useCallback(
    () =>
      refreshRunnersRef.current?.refund.trigger() ??
      latestRawRef.current.refreshRefundQueueRaw(),
    []
  );
  const refreshLegacyOrders = useCallback(
    () =>
      refreshRunnersRef.current?.legacy.trigger() ??
      latestRawRef.current.refreshLegacyOrdersRaw(loadedRef.current.events),
    []
  );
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

  const handleShippingPanelMutated = useCallback(() => {
    shippingDirtyRef.current = true;
    if (loadedRef.current.shippingOrders) {
      void refreshShippingQueue();
    }
  }, [refreshShippingQueue]);

  const loadSectionDependencies = useCallback(
    async (targetSection: AdminSection, forceReload = false): Promise<void> => {
      if (!user || !isAdmin) {
        setLoading(false);
        return;
      }

      const needsCoreOrders =
        targetSection === 'overview' ||
        targetSection === 'analytics' ||
        targetSection === 'customers' ||
        targetSection === 'employees';
      const needsVisits =
        targetSection === 'overview' || targetSection === 'analytics';
      const needsEmployees =
        targetSection === 'payment_verification' ||
        targetSection === 'shipping_orders' ||
        targetSection === 'refund_requests' ||
        targetSection === 'support_tickets' ||
        targetSection === 'orders' ||
        targetSection === 'employees';
      const needsSessionsAndEvents = targetSection === 'employees';
      const needsProducts =
        targetSection === 'products' || targetSection === 'add_product';
      const needsSettings =
        targetSection === 'website_editor' || targetSection === 'settings';

      const fetchPayment =
        needsCoreOrders && (forceReload || !loadedRef.current.paymentRequests);
      const fetchShipping =
        needsCoreOrders && (forceReload || !loadedRef.current.shippingOrders);
      const fetchRefunds =
        needsCoreOrders && (forceReload || !loadedRef.current.refundRequests);
      const fetchOrders =
        needsCoreOrders && (forceReload || !loadedRef.current.orders);
      const fetchEvents =
        needsSessionsAndEvents && (forceReload || !loadedRef.current.events);
      const fetchVisits =
        needsVisits && (forceReload || !loadedRef.current.visits);
      const fetchEmployees =
        needsEmployees && (forceReload || !loadedRef.current.employees);
      const fetchSessions =
        needsSessionsAndEvents && (forceReload || !loadedRef.current.sessions);
      const fetchProducts =
        needsProducts && (forceReload || !loadedRef.current.products);
      const fetchSettings =
        needsSettings && (forceReload || !loadedRef.current.settings);

      if (
        !fetchPayment &&
        !fetchShipping &&
        !fetchRefunds &&
        !fetchOrders &&
        !fetchEvents &&
        !fetchVisits &&
        !fetchEmployees &&
        !fetchSessions &&
        !fetchProducts &&
        !fetchSettings
      ) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      if (fetchShipping) shippingDirtyRef.current = false;

      try {
        const [
          prqData,
          shpData,
          rfdData,
          ordersData,
          eventsData,
          productsData,
          employeesData,
          sessionsData,
          visitsData,
          settingsData,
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
          fetchOrders
            ? listStoreOrdersForStaff().catch(() => [] as StoreOrder[])
            : Promise.resolve(null),
          fetchEvents
            ? listStoreOrderEvents().catch(() => [] as StoreOrderEvent[])
            : Promise.resolve(null),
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
                    'Unable to load admin store settings.'
                  )
                );
              })
            : Promise.resolve(null),
        ]);

        if (prqData) {
          setPaymentRequests(prqData);
          markLoaded('paymentRequests', true);
        }
        if (shpData) {
          setShippingOrders(shpData);
          markLoaded('shippingOrders', true);
        }
        if (rfdData) {
          setRefundRequests(rfdData);
          markLoaded('refundRequests', true);
        }
        if (ordersData) {
          setOrders(ordersData);
          markLoaded('orders', true);
        }
        if (eventsData) {
          setEvents(eventsData);
          markLoaded('events', true);
        }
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
          toReadableStoreError(err, 'Unable to load admin dashboard.')
        );
      } finally {
        setLoading(false);
      }
    },
    [user, isAdmin, markLoaded]
  );

  useEffect(() => {
    loadedRef.current = {
      paymentRequests: false,
      shippingOrders: false,
      refundRequests: false,
      orders: false,
      events: false,
      products: false,
      employees: false,
      sessions: false,
      visits: false,
      settings: false,
    };
    setLoadedFlags({
      paymentRequests: false,
      shippingOrders: false,
      refundRequests: false,
      orders: false,
      events: false,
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

  useEffect(() => {
    if (
      section !== 'shipping_orders' &&
      shippingDirtyRef.current &&
      loadedRef.current.shippingOrders
    ) {
      void refreshShippingQueue();
    }
  }, [section, refreshShippingQueue]);

  useEffect(() => {
    if (!isAdmin) return;

    const unsubConn = subscribeToRealtimeConnectionState(setRealtimeState);
    const unsubPayment = subscribeToPaymentSyncSignals(() => {
      if (sectionRef.current === 'payment_verification') return;
      if (!loadedRef.current.paymentRequests) return;
      void refreshPaymentQueue();
    });
    const unsubShipping = subscribeToShippingSyncSignals(() => {
      if (sectionRef.current === 'shipping_orders') {
        shippingDirtyRef.current = true;
      }
      if (!loadedRef.current.shippingOrders) return;
      void refreshShippingQueue();
    });
    const unsubRefund = subscribeToRefundSyncSignals(() => {
      if (sectionRef.current === 'refund_requests') return;
      if (!loadedRef.current.refundRequests) return;
      void refreshRefundQueue();
    });
    const unsubLegacy = subscribeToStoreOrdersRealtime(() => {
      if (sectionRef.current === 'orders') return;
      if (!loadedRef.current.orders && !loadedRef.current.events) return;
      void refreshLegacyOrders();
    });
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
      if (loaded.paymentRequests && sectionRef.current !== 'payment_verification') {
        void refreshPaymentQueue();
      }
      if (loaded.shippingOrders) {
        void refreshShippingQueue();
      }
      if (loaded.refundRequests && sectionRef.current !== 'refund_requests') {
        void refreshRefundQueue();
      }
      if ((loaded.orders || loaded.events) && sectionRef.current !== 'orders') {
        void refreshLegacyOrders();
      }
      if (loaded.products) {
        void refreshProducts();
      }
      if (loaded.employees) {
        void refreshEmployees();
      }
      if (loaded.sessions) {
        void refreshSessions();
      }
      if (loaded.visits) {
        void refreshVisits();
      }
      if (loaded.settings) {
        void refreshSettings();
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
    isAdmin,
    refreshPaymentQueue,
    refreshShippingQueue,
    refreshRefundQueue,
    refreshLegacyOrders,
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
      section === 'website_editor' || section === 'settings';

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

  // Strict Role Gate — Deny Unauthorized Access Even on Direct URL Entry
  if (!user || !isAdmin) {
    return (
      <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-8">
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3 max-w-md mx-auto">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <h1 className="font-display text-lg font-bold text-[#111827]">
            {!user ? 'Administrator Sign In Required' : 'Administrator Access Denied'}
          </h1>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {!user
              ? 'Sign in with your authorized SOMPLAY Administrator email and password to continue.'
              : 'This dashboard is restricted to the authorized SOMPLAY Administrator account.'}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {!user && onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[40px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold transition-colors"
              >
                Log In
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
              Back to SOMPLAY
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
    setMobileMenuOpen(false);
  };

  return (
    <div className="w-full flex-1 flex flex-col lg:flex-row gap-4 px-3 md:px-0 py-3.5 md:py-5">
      {/* Desktop / Tablet Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 bg-white rounded-2xl border border-black/[0.06] p-3 h-fit sticky top-4 space-y-1">
        <div className="px-2.5 py-2 mb-1 border-b border-black/[0.06]">
          <p className="font-display text-sm font-extrabold text-[#111827]">
            SOMPLAY Admin
          </p>
          <p className="text-[11px] text-[#6B7280] truncate">
            {profile?.full_name || profile?.username}
          </p>
        </div>

        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectSection(item.id)}
              className={`w-full min-h-[38px] px-3 rounded-xl flex items-center gap-2.5 text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#D90429] text-white'
                  : 'text-[#374151] hover:bg-[#F3F4F6]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        <div className="pt-2 mt-2 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={onBack}
            className="w-full min-h-[38px] px-3 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Store</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 space-y-4">
        {/* Top Bar (Mobile Menu Trigger + Current Section Title) */}
        <div className="bg-white rounded-2xl border border-black/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open Admin Menu"
              className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] flex items-center justify-center text-[#111827]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Store"
              className="hidden sm:flex lg:hidden min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] items-center justify-center text-[#111827]"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="font-display text-base font-bold text-[#111827] truncate">
              {SIDEBAR_ITEMS.find((i) => i.id === section)?.label ??
                'Admin Dashboard'}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void loadSectionDependencies(section, true)}
            className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Mobile Quick Sidebar Strip */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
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

        {/* 1. OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {[
                ['Visitors Today', String(metrics.visitorsToday)],
                ['Total Visitors', String(metrics.totalVisitors)],
                ['Total Customers', String(metrics.totalCustomers)],
                ["Today's Orders", String(metrics.todaysOrders)],
                ['Total Orders', String(metrics.totalOrders)],
                ['Completed Orders', String(metrics.completedOrders)],
                ['Pending Orders', String(metrics.pendingOrders)],
                ['Refund Requests', String(metrics.refundRequestedOrders)],
                ['Confirmed Refunds', String(metrics.refundedOrders)],
                ['Verification Failed', String(metrics.failedOrders)],
                ["Today's Revenue", formatUsdPrice(metrics.todaysRevenue)],
                ['Total Revenue', formatUsdPrice(metrics.totalRevenue)],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="bg-white rounded-2xl border border-black/[0.06] p-3"
                >
                  <p className="text-[11px] text-[#6B7280] truncate">{label}</p>
                  <p className="font-display text-lg font-extrabold text-[#111827] mt-1 tabular-nums">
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
            hasExternalInitialRequests={loadedFlags.paymentRequests}
            onRequestsLoaded={(rows) => {
              setPaymentRequests(rows);
              markLoaded('paymentRequests', true);
            }}
            onQueueMutated={
              loadedFlags.shippingOrders ? refreshShippingQueue : undefined
            }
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
              loadedFlags.paymentRequests ? paymentRequests : undefined
            }
            initialAllItems={shippingOrders}
            hasExternalInitialItems={loadedFlags.shippingOrders}
            onQueueMutated={handleShippingPanelMutated}
          />
        )}

        {/* REFUND REQUESTS (Migration 011/012) */}
        {section === 'refund_requests' && (
          <RefundRequestsPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
            initialRequests={refundRequests}
            hasExternalInitialRequests={loadedFlags.refundRequests}
            onRequestsLoaded={(rows) => {
              setRefundRequests(rows);
              markLoaded('refundRequests', true);
            }}
            onQueueMutated={
              loadedFlags.shippingOrders ? refreshShippingQueue : undefined
            }
          />
        )}

        {/* SUPPORT TICKETS (Migration 011/012) */}
        {section === 'support_tickets' && (
          <SupportTicketsPanel
            isAdmin
            currentUserId={user.id}
            employees={employees}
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
            initialOrders={orders}
            hasExternalInitialOrders={loadedFlags.orders}
            initialEvents={events}
            hasExternalInitialEvents={loadedFlags.events}
            onOrdersChanged={(rows) => {
              setOrders(rows);
              markLoaded('orders', true);
            }}
            onEventsChanged={(evRows) => {
              setEvents(evRows);
              markLoaded('events', true);
            }}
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
              setSection(v === 'list' ? 'products' : 'add_product')
            }
            resetFormTrigger={addProductResetTrigger}
            onProductsMutated={refreshProducts}
          />
        )}

        {/* 5. CUSTOMERS (Only completed buyers, never unpurchased visitors) */}
        {section === 'customers' && (
          <div className="bg-white rounded-2xl border border-black/[0.06] overflow-hidden">
            <div className="p-4 border-b border-black/[0.06] flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Verified Customers ({completedCustomers.length})
                </h2>
                <p className="text-[11px] text-[#6B7280]">
                  Only includes customers with at least one completed order.
                </p>
              </div>
            </div>

            {completedCustomers.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B7280]">
                No completed customer purchases yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F9FAFB] text-[#6B7280] border-b border-black/[0.06]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Sender Phone</th>
                      <th className="px-4 py-2.5 font-semibold">Email</th>
                      <th className="px-4 py-2.5 font-semibold">Player ID</th>
                      <th className="px-4 py-2.5 font-semibold">Orders</th>
                      <th className="px-4 py-2.5 font-semibold">Total Spent</th>
                      <th className="px-4 py-2.5 font-semibold">Last Purchase</th>
                      <th className="px-4 py-2.5 font-semibold">Details</th>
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
                          <td className="px-4 py-2.5 font-mono font-bold text-[#111827]">
                            {c.phone}
                          </td>
                          <td className="px-4 py-2.5 text-[#374151]">{c.email}</td>
                          <td className="px-4 py-2.5 font-mono text-[#374151]">
                            {c.playerId}
                          </td>
                          <td className="px-4 py-2.5 font-bold tabular-nums">
                            {c.ordersCount}
                          </td>
                          <td className="px-4 py-2.5 font-bold text-[#16A34A] tabular-nums">
                            {formatUsdPrice(c.totalSpent)}
                          </td>
                          <td className="px-4 py-2.5 text-[#6B7280]">
                            {new Date(c.lastOrderAt).toLocaleDateString()}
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
                                {isEnriching ? 'Loading...' : 'Load details'}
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
                  Completed Revenue by Wallet
                </h3>
                {(() => {
                  const completedUnified = unifiedOrders.filter(
                    (o) => o.bucket === 'completed'
                  );
                  if (completedUnified.length === 0) {
                    return (
                      <p className="text-xs text-[#6B7280]">
                        No completed wallet transactions yet.
                      </p>
                    );
                  }
                  const walletMap = new Map<
                    string,
                    { count: number; total: number }
                  >();
                  for (const o of completedUnified) {
                    const wName = o.wallet_name || 'Other Wallet';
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
                        className="flex items-center justify-between text-xs py-1.5 border-b border-black/[0.05] last:border-0"
                      >
                        <span className="font-medium text-[#374151]">
                          {wName} ({stats.count})
                        </span>
                        <span className="font-bold text-[#111827] tabular-nums">
                          {formatUsdPrice(stats.total)}
                        </span>
                      </div>
                    ));
                })()}
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  Visitor-to-Customer Conversion
                </h3>
                <p className="text-xs text-[#6B7280]">
                  Unique Visitors:{' '}
                  <span className="font-bold text-[#111827]">
                    {metrics.totalVisitors}
                  </span>{' '}
                  · Completed Customers:{' '}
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

        {/* 9. SETTINGS */}
        {section === 'settings' && (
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
        )}
      </div>

      {/* Mobile Full Drawer Navigation */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-black/45 flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-64 bg-white h-full p-4 space-y-1.5 overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-black/[0.06]">
              <p className="font-display text-sm font-extrabold text-[#111827]">
                SOMPLAY Admin
              </p>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {SIDEBAR_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`w-full min-h-[40px] px-3 rounded-xl flex items-center gap-2.5 text-xs font-bold ${
                    active
                      ? 'bg-[#D90429] text-white'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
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
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Store</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
