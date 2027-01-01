import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  BarChart3,
  Globe,
  History,
  Inbox,
  LayoutDashboard,
  Megaphone,
  Menu,
  MessageSquare,
  MessageSquareHeart,
  Package,
  Plus,
  ReceiptText,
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
import { AdminVerificationPanel } from '../components/admin/AdminVerificationPanel';
import { AdminAuditLogsPanel } from '../components/dashboard/AdminAuditLogsPanel';
import { AdminCheckoutFormSettingsPanel } from '../components/dashboard/AdminCheckoutFormSettingsPanel';
import { AdminEmployeesPanel } from '../components/dashboard/AdminEmployeesPanel';
import { AdminFeedbackPanel } from '../components/dashboard/AdminFeedbackPanel';
import { AdminInfluencersPanel } from '../components/dashboard/AdminInfluencersPanel';
import { AdminInfluencerPurchasesPanel } from '../components/dashboard/AdminInfluencerPurchasesPanel';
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
  getAdminAnalyticsSummary,
  getAdminAnalyticsTimeseries,
  getAdminCompletedCustomers,
  getAdminSignupStatistics,
  toReadableAnalyticsError,
  toReadableSignupStatsError,
  type AdminAnalyticsSummary,
  type AdminAnalyticsTimeseries,
  type AdminSignupStatistics,
  type AnalyticsRangeDays,
  type CompletedCustomersPage,
} from '../services/adminAnalytics';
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
import { subscribeToPaymentSyncSignals } from '../services/paymentVerification';
import { subscribeToShippingSyncSignals } from '../services/shippingOrders';
import {
  formatBadgeCount,
  type StaffNotificationItem,
  type StaffOperationalDomain,
} from '../services/staffNotifications';
import {
  adminListEmployees,
  DEFAULT_SETTINGS_BUNDLE,
  getAdminStoreSettings,
  listWorkSessions,
  subscribeToStaffWorkSessions,
  toReadableStoreSettingsError,
} from '../services/storeManagement';
import { subscribeToRefundSyncSignals } from '../services/staffRefunds';
import { subscribeToStoreOrdersRealtime } from '../services/storeOrders';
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
  StaffWorkSession,
  StoreProduct,
  StoreSettingsBundle,
} from '../types/database';

const CUSTOMERS_PAGE_SIZE = 50;

function formatMogadishuDate(iso: string, locale: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  try {
    return parsed.toLocaleDateString([locale], {
      timeZone: 'Africa/Mogadishu',
    });
  } catch {
    return parsed.toLocaleDateString(locale);
  }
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
  const [selectedPurchaseInfluencerId, setSelectedPurchaseInfluencerId] =
    useState<string | null>(null);
  const [selectedPurchaseScope, setSelectedPurchaseScope] = useState<
    'all' | 'current'
  >('all');

  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [analyticsSummary, setAnalyticsSummary] =
    useState<AdminAnalyticsSummary | null>(null);
  const [analyticsTimeseries, setAnalyticsTimeseries] =
    useState<AdminAnalyticsTimeseries | null>(null);
  const [overviewTimeseries, setOverviewTimeseries] =
    useState<AdminAnalyticsTimeseries | null>(null);
  const [timeseriesDays, setTimeseriesDays] = useState<AnalyticsRangeDays>(7);
  const [completedCustomersPage, setCompletedCustomersPage] =
    useState<CompletedCustomersPage | null>(null);
  const [customersOffset, setCustomersOffset] = useState(0);
  const [signupStats, setSignupStats] =
    useState<AdminSignupStatistics | null>(null);

  const [analyticsLoading, setAnalyticsLoading] = useState({
    summary: false,
    overviewSeries: false,
    analyticsSeries: false,
    customers: false,
    signupStats: false,
  });
  const [analyticsError, setAnalyticsError] = useState<{
    summary: string | null;
    timeseries: string | null;
    customers: string | null;
    signupStats: string | null;
  }>({
    summary: null,
    timeseries: null,
    customers: null,
    signupStats: null,
  });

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
    analyticsSummary: false,
    overviewSeries: false,
    analyticsSeries: false,
    customers: false,
    signupStats: false,
  });
  const loadedRef = useRef({
    products: false,
    employees: false,
    sessions: false,
    analyticsSummary: false,
    overviewSeries: false,
    analyticsSeries: false,
    customers: false,
    signupStats: false,
    settings: false,
  });
  const loadedTimeseriesDaysRef = useRef<AnalyticsRangeDays | null>(null);
  const loadedCustomersOffsetRef = useRef<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addProductResetTrigger, setAddProductResetTrigger] = useState(0);
  const lastLaunchNonceRef = useRef(notificationCenterLaunchNonce);
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const timeseriesDaysRef = useRef(timeseriesDays);
  timeseriesDaysRef.current = timeseriesDays;
  const customersOffsetRef = useRef(customersOffset);
  customersOffsetRef.current = customersOffset;

  const markLoaded = useCallback(
    (key: keyof typeof loadedFlags, value = true) => {
      loadedRef.current[key] = value;
      setLoadedFlags((prev) =>
        prev[key] === value ? prev : { ...prev, [key]: value }
      );
    },
    []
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

  const refreshAnalyticsSummaryRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    setAnalyticsLoading((prev) => ({ ...prev, summary: true }));
    try {
      const data = await getAdminAnalyticsSummary();
      setAnalyticsSummary(data);
      setAnalyticsError((prev) => ({ ...prev, summary: null }));
      markLoaded('analyticsSummary', true);
    } catch (err) {
      setAnalyticsError((prev) => ({
        ...prev,
        summary: toReadableAnalyticsError(err, td('adminAnalyticsErrLoad')),
      }));
    } finally {
      setAnalyticsLoading((prev) => ({ ...prev, summary: false }));
    }
  }, [user, isAdmin, markLoaded, td]);

  const refreshSignupStatsRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    setAnalyticsLoading((prev) => ({ ...prev, signupStats: true }));
    try {
      const data = await getAdminSignupStatistics();
      setSignupStats(data);
      setAnalyticsError((prev) => ({ ...prev, signupStats: null }));
      markLoaded('signupStats', true);
    } catch (err) {
      setAnalyticsError((prev) => ({
        ...prev,
        signupStats: toReadableSignupStatsError(err),
      }));
    } finally {
      setAnalyticsLoading((prev) => ({ ...prev, signupStats: false }));
    }
  }, [user, isAdmin, markLoaded]);

  const refreshOverviewSeriesRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    setAnalyticsLoading((prev) => ({ ...prev, overviewSeries: true }));
    try {
      const data = await getAdminAnalyticsTimeseries({ days: 7 });
      setOverviewTimeseries(data);
      setAnalyticsError((prev) => ({ ...prev, timeseries: null }));
      markLoaded('overviewSeries', true);
    } catch (err) {
      setAnalyticsError((prev) => ({
        ...prev,
        timeseries: toReadableAnalyticsError(err, td('adminAnalyticsErrLoad')),
      }));
    } finally {
      setAnalyticsLoading((prev) => ({ ...prev, overviewSeries: false }));
    }
  }, [user, isAdmin, markLoaded, td]);

  const refreshAnalyticsSeriesRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const targetDays = timeseriesDaysRef.current;
    setAnalyticsLoading((prev) => ({ ...prev, analyticsSeries: true }));
    try {
      const data = await getAdminAnalyticsTimeseries({ days: targetDays });
      if (timeseriesDaysRef.current === targetDays) {
        setAnalyticsTimeseries(data);
        loadedTimeseriesDaysRef.current = targetDays;
        setAnalyticsError((prev) => ({ ...prev, timeseries: null }));
        markLoaded('analyticsSeries', true);
      }
    } catch (err) {
      setAnalyticsError((prev) => ({
        ...prev,
        timeseries: toReadableAnalyticsError(err, td('adminAnalyticsErrLoad')),
      }));
    } finally {
      setAnalyticsLoading((prev) => ({ ...prev, analyticsSeries: false }));
    }
  }, [user, isAdmin, markLoaded, td]);

  const refreshCustomersRaw = useCallback(async () => {
    if (!user || !isAdmin) return;
    const targetOffset = customersOffsetRef.current;
    setAnalyticsLoading((prev) => ({ ...prev, customers: true }));
    try {
      const data = await getAdminCompletedCustomers({
        limit: CUSTOMERS_PAGE_SIZE,
        offset: targetOffset,
      });
      if (customersOffsetRef.current === targetOffset) {
        setCompletedCustomersPage(data);
        loadedCustomersOffsetRef.current = targetOffset;
        setAnalyticsError((prev) => ({ ...prev, customers: null }));
        markLoaded('customers', true);
      }
    } catch (err) {
      setAnalyticsError((prev) => ({
        ...prev,
        customers: toReadableAnalyticsError(err, td('adminAnalyticsErrLoad')),
      }));
    } finally {
      setAnalyticsLoading((prev) => ({ ...prev, customers: false }));
    }
  }, [user, isAdmin, markLoaded, td]);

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
    analyticsSummary: ReturnType<typeof createCoalescedAsyncRunner>;
    overviewSeries: ReturnType<typeof createCoalescedAsyncRunner>;
    analyticsSeries: ReturnType<typeof createCoalescedAsyncRunner>;
    customers: ReturnType<typeof createCoalescedAsyncRunner>;
    signupStats: ReturnType<typeof createCoalescedAsyncRunner>;
    settings: ReturnType<typeof createCoalescedAsyncRunner>;
  } | null>(null);

  const latestRawRef = useRef({
    refreshProductsRaw,
    refreshEmployeesRaw,
    refreshSessionsRaw,
    refreshAnalyticsSummaryRaw,
    refreshOverviewSeriesRaw,
    refreshAnalyticsSeriesRaw,
    refreshCustomersRaw,
    refreshSignupStatsRaw,
    refreshSettingsRaw,
  });
  latestRawRef.current = {
    refreshProductsRaw,
    refreshEmployeesRaw,
    refreshSessionsRaw,
    refreshAnalyticsSummaryRaw,
    refreshOverviewSeriesRaw,
    refreshAnalyticsSeriesRaw,
    refreshCustomersRaw,
    refreshSignupStatsRaw,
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
      analyticsSummary: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshAnalyticsSummaryRaw()
      ),
      overviewSeries: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshOverviewSeriesRaw()
      ),
      analyticsSeries: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshAnalyticsSeriesRaw()
      ),
      customers: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshCustomersRaw()
      ),
      signupStats: createCoalescedAsyncRunner(() =>
        latestRawRef.current.refreshSignupStatsRaw()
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
  const refreshAnalyticsSummary = useCallback(
    () =>
      refreshRunnersRef.current?.analyticsSummary.trigger() ??
      latestRawRef.current.refreshAnalyticsSummaryRaw(),
    []
  );
  const refreshOverviewSeries = useCallback(
    () =>
      refreshRunnersRef.current?.overviewSeries.trigger() ??
      latestRawRef.current.refreshOverviewSeriesRaw(),
    []
  );
  const refreshAnalyticsSeries = useCallback(
    () =>
      refreshRunnersRef.current?.analyticsSeries.trigger() ??
      latestRawRef.current.refreshAnalyticsSeriesRaw(),
    []
  );
  const refreshCustomers = useCallback(
    () =>
      refreshRunnersRef.current?.customers.trigger() ??
      latestRawRef.current.refreshCustomersRaw(),
    []
  );
  const refreshSignupStats = useCallback(
    () =>
      refreshRunnersRef.current?.signupStats.trigger() ??
      latestRawRef.current.refreshSignupStatsRaw(),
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

      const needsAnalyticsSummary =
        targetSection === 'overview' || targetSection === 'analytics';
      const needsOverviewSeries = targetSection === 'overview';
      const needsSignupStats = targetSection === 'overview';
      const needsAnalyticsSeries = targetSection === 'analytics';
      const needsCustomers = targetSection === 'customers';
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

      const fetchAnalyticsSummary =
        needsAnalyticsSummary &&
        (forceReload || !loadedRef.current.analyticsSummary);
      const fetchOverviewSeries =
        needsOverviewSeries &&
        (forceReload || !loadedRef.current.overviewSeries);
      const fetchSignupStats =
        needsSignupStats && (forceReload || !loadedRef.current.signupStats);
      const fetchAnalyticsSeries =
        needsAnalyticsSeries &&
        (forceReload ||
          !loadedRef.current.analyticsSeries ||
          loadedTimeseriesDaysRef.current !== timeseriesDaysRef.current);
      const fetchCustomers =
        needsCustomers &&
        (forceReload ||
          !loadedRef.current.customers ||
          loadedCustomersOffsetRef.current !== customersOffsetRef.current);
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
        !fetchAnalyticsSummary &&
        !fetchOverviewSeries &&
        !fetchSignupStats &&
        !fetchAnalyticsSeries &&
        !fetchCustomers &&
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
        const [, productsData, employeesData, sessionsData, settingsData] =
          await Promise.all([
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
            fetchAnalyticsSummary
              ? refreshAnalyticsSummary()
              : Promise.resolve(),
            fetchOverviewSeries ? refreshOverviewSeries() : Promise.resolve(),
            fetchSignupStats ? refreshSignupStats() : Promise.resolve(),
            fetchAnalyticsSeries ? refreshAnalyticsSeries() : Promise.resolve(),
            fetchCustomers ? refreshCustomers() : Promise.resolve(),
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
        if (settingsData) {
          setSettings(settingsData);
          loadedRef.current.settings = true;
          setSettingsLoaded(true);
        }
      } catch (err) {
        setError(toReadableStoreError(err, td('adminErrLoadDashboard')));
      } finally {
        setLoading(false);
      }
    },
    [
      user,
      isAdmin,
      markLoaded,
      refreshAllAuthorizedQueues,
      refreshAnalyticsSummary,
      refreshOverviewSeries,
      refreshSignupStats,
      refreshAnalyticsSeries,
      refreshCustomers,
      td,
    ]
  );

  useEffect(() => {
    loadedRef.current = {
      products: false,
      employees: false,
      sessions: false,
      analyticsSummary: false,
      overviewSeries: false,
      analyticsSeries: false,
      customers: false,
      signupStats: false,
      settings: false,
    };
    loadedTimeseriesDaysRef.current = null;
    loadedCustomersOffsetRef.current = null;
    setLoadedFlags({
      products: false,
      employees: false,
      sessions: false,
      analyticsSummary: false,
      overviewSeries: false,
      analyticsSeries: false,
      customers: false,
      signupStats: false,
    });
    setAnalyticsSummary(null);
    setAnalyticsTimeseries(null);
    setOverviewTimeseries(null);
    setCompletedCustomersPage(null);
    setSignupStats(null);
    setAnalyticsError({
      summary: null,
      timeseries: null,
      customers: null,
      signupStats: null,
    });
    setSettingsLoaded(false);
  }, [user?.id, isAdmin]);

  useEffect(() => {
    void loadSectionDependencies(section, false);
  }, [section, loadSectionDependencies]);

  // Refetch Analytics time-series when user switches 7D / 30D / 90D
  useEffect(() => {
    if (!isAdmin || section !== 'analytics') return;
    if (loadedTimeseriesDaysRef.current === timeseriesDays) return;
    void refreshAnalyticsSeries();
  }, [isAdmin, section, timeseriesDays, refreshAnalyticsSeries]);

  // Refetch Completed Customers page when pagination offset changes
  useEffect(() => {
    if (!isAdmin || section !== 'customers') return;
    if (loadedCustomersOffsetRef.current === customersOffset) return;
    void refreshCustomers();
  }, [isAdmin, section, customersOffset, refreshCustomers]);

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

    let analyticsDebounceTimer: number | null = null;
    const scheduleAnalyticsRefresh = () => {
      if (analyticsDebounceTimer !== null) {
        window.clearTimeout(analyticsDebounceTimer);
      }
      analyticsDebounceTimer = window.setTimeout(() => {
        analyticsDebounceTimer = null;
        const activeSection = sectionRef.current;
        if (activeSection === 'overview') {
          void refreshAnalyticsSummary();
          void refreshOverviewSeries();
        } else if (activeSection === 'analytics') {
          void refreshAnalyticsSummary();
          void refreshAnalyticsSeries();
        } else if (activeSection === 'customers') {
          void refreshCustomers();
        }
      }, 500);
    };

    const unsubProducts = subscribeToStoreProducts(() => {
      if (!loadedRef.current.products) return;
      void refreshProducts();
    });
    const unsubWorkSessions = subscribeToStaffWorkSessions(() => {
      if (!loadedRef.current.sessions) return;
      void refreshSessions();
    });
    // Reuse existing shared order realtime channels to keep server-side analytics fresh
    const unsubPayment = subscribeToPaymentSyncSignals(scheduleAnalyticsRefresh);
    const unsubShipping = subscribeToShippingSyncSignals(scheduleAnalyticsRefresh);
    const unsubRefund = subscribeToRefundSyncSignals(scheduleAnalyticsRefresh);
    const unsubLegacy = subscribeToStoreOrdersRealtime(scheduleAnalyticsRefresh);

    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      const loaded = loadedRef.current;
      const activeSection = sectionRef.current;
      if (loaded.products) void refreshProducts();
      if (loaded.employees) void refreshEmployees();
      if (loaded.sessions) void refreshSessions();
      if (loaded.settings) void refreshSettings();
      if (activeSection === 'overview') {
        void refreshAnalyticsSummary();
        void refreshOverviewSeries();
      } else if (activeSection === 'analytics') {
        void refreshAnalyticsSummary();
        void refreshAnalyticsSeries();
      } else if (activeSection === 'customers') {
        void refreshCustomers();
      }
    });

    return () => {
      if (analyticsDebounceTimer !== null) {
        window.clearTimeout(analyticsDebounceTimer);
      }
      unsubProducts();
      unsubWorkSessions();
      unsubPayment();
      unsubShipping();
      unsubRefund();
      unsubLegacy();
      unsubCatchUp();
    };
  }, [
    isAdmin,
    refreshProducts,
    refreshEmployees,
    refreshSessions,
    refreshSettings,
    refreshAnalyticsSummary,
    refreshOverviewSeries,
    refreshAnalyticsSeries,
    refreshCustomers,
  ]);

  // Lightweight visible-tab sync strictly for tables excluded from supabase_realtime in existing DB schema
  // (site_visits, profiles, store_settings)
  useEffect(() => {
    if (!isAdmin) return;
    const needsAnalyticsPoll = section === 'overview' || section === 'analytics';
    const needsEmployeesPoll = section === 'employees';
    const needsSettingsPoll =
      section === 'website_editor' ||
      section === 'checkout_form' ||
      section === 'settings';

    if (!needsAnalyticsPoll && !needsEmployeesPoll && !needsSettingsPoll) {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (needsAnalyticsPoll) {
        if (loadedRef.current.analyticsSummary) {
          void refreshAnalyticsSummary();
        }
        if (section === 'overview' && loadedRef.current.overviewSeries) {
          void refreshOverviewSeries();
        }
        if (section === 'overview' && loadedRef.current.signupStats) {
          void refreshSignupStats();
        }
        if (section === 'analytics' && loadedRef.current.analyticsSeries) {
          void refreshAnalyticsSeries();
        }
      }
      if (needsEmployeesPoll && loadedRef.current.employees) {
        void refreshEmployees();
      }
      if (needsSettingsPoll && loadedRef.current.settings) {
        void refreshSettings();
      }
    }, 20_000);

    return () => window.clearInterval(intervalId);
  }, [
    isAdmin,
    section,
    refreshAnalyticsSummary,
    refreshOverviewSeries,
    refreshSignupStats,
    refreshAnalyticsSeries,
    refreshEmployees,
    refreshSettings,
  ]);

  // Kept solely for AdminEmployeesPanel (operational staff performance)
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

  const isAnalyticsBusy =
    analyticsLoading.summary ||
    analyticsLoading.overviewSeries ||
    analyticsLoading.analyticsSeries ||
    analyticsLoading.customers;

  const customersTotal = completedCustomersPage?.identifiable_customers ?? 0;
  const customersRows = completedCustomersPage?.customers ?? [];
  const unknownIdentityCompletedOrders =
    completedCustomersPage?.unknown_identity_completed_orders ??
    analyticsSummary?.unknown_identity_completed_orders ??
    0;
  const customersFrom = customersRows.length > 0 ? customersOffset + 1 : 0;
  const customersTo = customersOffset + customersRows.length;
  const hasPrevCustomersPage = customersOffset > 0;
  const hasNextCustomersPage =
    customersOffset + CUSTOMERS_PAGE_SIZE < customersTotal;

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
        <div className="bg-white rounded-2xl border border-red-200 p-6 sm:p-8 text-center space-y-3.5 max-w-md mx-auto w-full">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <div className="space-y-1">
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
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {!user && onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold transition-colors"
              >
                {td('adminLogInBtn')}
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className={`min-h-[44px] px-5 rounded-xl text-xs font-bold transition-colors ${
                !user && onOpenAuth
                  ? 'border border-black/[0.12] bg-white text-[#111827] hover:bg-[#F3F4F6]'
                  : 'bg-[#D90429] hover:bg-[#B80322] text-white'
              }`}
            >
              {td('adminBackSomplayBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sidebarGroups: Array<{
    key: string;
    label: string;
    items: Array<{
      id: AdminSection;
      label: string;
      icon: typeof LayoutDashboard;
    }>;
  }> = [
    {
      key: 'operations',
      label: td('adminNavGroupOperations'),
      items: [
        {
          id: 'notifications',
          label: td('adminSectionNotifications'),
          icon: Inbox,
        },
        {
          id: 'payment_verification',
          label: td('adminSidebarPaymentQueue'),
          icon: ShieldCheck,
        },
        {
          id: 'shipping_orders',
          label: td('adminSidebarShippingQueue'),
          icon: Truck,
        },
        {
          id: 'refund_requests',
          label: td('adminSectionRefunds'),
          icon: RotateCcw,
        },
        {
          id: 'support_tickets',
          label: td('adminSectionSupport'),
          icon: MessageSquare,
        },
        {
          id: 'orders',
          label: td('adminSectionOrdersLegacy'),
          icon: ShoppingBag,
        },
      ],
    },
    {
      key: 'insights',
      label: td('adminNavGroupInsights'),
      items: [
        {
          id: 'overview',
          label: td('adminSectionOverview'),
          icon: LayoutDashboard,
        },
        {
          id: 'analytics',
          label: td('adminSectionAnalytics'),
          icon: BarChart3,
        },
        {
          id: 'customers',
          label: td('adminSectionCustomers'),
          icon: Users,
        },
        {
          id: 'feedback',
          label: td('adminSectionFeedback'),
          icon: MessageSquareHeart,
        },
      ],
    },
    {
      key: 'catalog',
      label: td('adminNavGroupCatalog'),
      items: [
        {
          id: 'products',
          label: td('adminSidebarProducts'),
          icon: Package,
        },
        {
          id: 'add_product',
          label: td('adminSidebarAddProduct'),
          icon: Plus,
        },
      ],
    },
    {
      key: 'team',
      label: td('adminNavGroupTeam'),
      items: [
        {
          id: 'employees',
          label: td('adminSectionEmployees'),
          icon: UserCheck,
        },
        {
          id: 'influencers',
          label: 'Influencers',
          icon: Megaphone,
        },
        {
          id: 'influencer_purchases',
          label: 'Influencer Purchases',
          icon: ReceiptText,
        },
        {
          id: 'verification',
          label: 'Verified Accounts',
          icon: BadgeCheck,
        },
        {
          id: 'audit_logs',
          label: td('adminSidebarAuditLogs'),
          icon: History,
        },
      ],
    },
    {
      key: 'system',
      label: td('adminNavGroupSystem'),
      items: [
        {
          id: 'website_editor',
          label: td('adminSectionWebsite'),
          icon: Globe,
        },
        {
          id: 'checkout_form',
          label: td('adminSidebarCheckoutForm'),
          icon: SlidersHorizontal,
        },
        {
          id: 'settings',
          label: td('adminSectionSettings'),
          icon: Settings,
        },
      ],
    },
  ];
  const sidebarItems = sidebarGroups.flatMap((g) => g.items);
  const mobileQuickIds: AdminSection[] = [
    'notifications',
    'payment_verification',
    'shipping_orders',
    'refund_requests',
    'influencer_purchases',
    'overview',
  ];
  const mobileQuickItems = mobileQuickIds
    .map((id) => sidebarItems.find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const activeGroupLabel =
    sidebarGroups.find((g) => g.items.some((i) => i.id === section))?.label ??
    '';

  const selectSection = (
    s: AdminSection,
    options?: { resetForm?: boolean }
  ) => {
    if (s === 'add_product' && options?.resetForm) {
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
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-white rounded-2xl border border-black/[0.08] p-3 h-fit sticky top-4">
        <div className="px-2.5 pb-3 mb-2 border-b border-black/[0.06]">
          <p className="font-display text-sm font-extrabold text-[#111827]">
            {td('adminBrandTitle')}
          </p>
          <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
            {profile?.full_name || profile?.username}
          </p>
        </div>

        <nav className="space-y-3" aria-label={td('adminBrandTitle')}>
          {sidebarGroups.map((group, groupIdx) => (
            <div
              key={group.key}
              className={
                groupIdx > 0 ? 'pt-2.5 border-t border-black/[0.05]' : ''
              }
            >
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  const badgeText = formatBadgeCount(
                    badgeCountBySection[item.id] ?? 0
                  );
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        selectSection(item.id, {
                          resetForm: item.id === 'add_product',
                        })
                      }
                      className={`w-full min-h-[38px] px-2.5 rounded-xl flex items-center justify-between gap-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#D90429] text-white font-bold'
                          : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827]'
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
              </div>
            </div>
          ))}
        </nav>

        <div className="pt-2.5 mt-3 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={onBack}
            className="w-full min-h-[38px] px-2.5 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            <span>{td('backToStore')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 space-y-3.5 sm:space-y-4">
        {/* Top Bar (Mobile Menu Trigger + Current Section Title) */}
        <div className="bg-white rounded-2xl border border-black/[0.08] px-3 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={td('adminOpenMenu')}
              className="lg:hidden min-h-[44px] min-w-[44px] rounded-xl border border-black/[0.1] bg-[#FAFAFB] hover:bg-[#F3F4F6] flex items-center justify-center text-[#111827] shrink-0 transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onBack}
              aria-label={td('backToStore')}
              className="hidden sm:flex lg:hidden min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#F3F4F6] items-center justify-center text-[#111827] shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
            </button>
            <div className="min-w-0 flex-1">
              {activeGroupLabel && (
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280] leading-none mb-0.5 truncate">
                  {activeGroupLabel}
                </p>
              )}
              <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate leading-tight">
                {sidebarItems.find((i) => i.id === section)?.label ??
                  td('adminTitle')}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadSectionDependencies(section, true)}
              aria-label={td('refresh')}
              className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-0 sm:px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${
                  loading || loadingQueues || isAnalyticsBusy
                    ? 'animate-spin'
                    : ''
                }`}
              />
              <span className="hidden sm:inline">{td('refresh')}</span>
            </button>
          </div>
        </div>

        {/* Mobile Priority Quick Access Strip (Core Daily Destinations + Full Drawer Trigger) */}
        <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {mobileQuickItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            const badgeText = formatBadgeCount(badgeCountBySection[item.id] ?? 0);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border shrink-0 transition-colors ${
                  active
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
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
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 border border-black/[0.1] bg-[#FAFAFB] text-[#111827] hover:bg-[#F3F4F6] shrink-0 transition-colors"
          >
            <Menu className="w-3.5 h-3.5 shrink-0" />
            <span>{td('adminMenuAllSections')}</span>
          </button>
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[#6B7280]">
                {td('adminAnalyticsTimezoneHint')}
              </p>
              {analyticsSummary &&
                analyticsSummary.completed_missing_timestamp_count > 0 && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                    {td('adminMissingCompletedAtNote', {
                      count: analyticsSummary.completed_missing_timestamp_count,
                    })}
                  </p>
                )}
            </div>

            {analyticsError.summary && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
              >
                <span>{analyticsError.summary}</span>
                <button
                  type="button"
                  onClick={() => void refreshAnalyticsSummary()}
                  className="min-h-[36px] sm:min-h-[32px] px-3 rounded-lg border border-red-300 bg-white text-xs font-bold text-[#B91C1C] hover:bg-red-50 shrink-0"
                >
                  {td('adminAnalyticsRetryBtn')}
                </button>
              </div>
            )}

            {/* Financial Summary */}
            <section className="space-y-2">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] px-0.5">
                {td('adminOverviewGroupFinancial')}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5">
                {(
                  [
                    {
                      label: td('adminTodaysRevenue'),
                      val: analyticsSummary
                        ? formatUsdPrice(
                            analyticsSummary.todays_completed_gross_sales
                          )
                        : null,
                      tone: 'text-[#16A34A]',
                    },
                    {
                      label: td('adminTotalRevenue'),
                      val: analyticsSummary
                        ? formatUsdPrice(analyticsSummary.completed_gross_sales)
                        : null,
                      tone: 'text-[#16A34A]',
                    },
                    {
                      label: td('adminHistoricalGrossSales'),
                      val: analyticsSummary
                        ? formatUsdPrice(
                            analyticsSummary.historical_completed_gross_sales
                          )
                        : null,
                      tone: 'text-[#111827]',
                    },
                    {
                      label: td('adminConfirmedRefundsAmount'),
                      val: analyticsSummary
                        ? formatUsdPrice(
                            analyticsSummary.confirmed_refunds_total_amount
                          )
                        : null,
                      tone: 'text-[#D90429]',
                    },
                    {
                      label: td('adminNetCompletedSales'),
                      val: analyticsSummary
                        ? formatUsdPrice(
                            analyticsSummary.net_completed_sales_after_post_completion_refunds
                          )
                        : null,
                      tone: 'text-[#111827]',
                    },
                  ] as Array<{ label: string; val: string | null; tone: string }>
                ).map((item) => (
                  <div
                    key={item.label}
                    className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0"
                  >
                    <p className="text-[11px] font-medium text-[#6B7280] truncate">
                      {item.label}
                    </p>
                    {item.val === null ? (
                      <div className="h-6 w-20 rounded-md bg-[#F3F4F6] animate-pulse mt-1.5" />
                    ) : (
                      <p
                        className={`font-display text-lg sm:text-xl font-extrabold mt-1 tabular-nums break-words ${item.tone}`}
                      >
                        {item.val}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Traffic & Orders */}
            <section className="space-y-2">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] px-0.5">
                {td('adminOverviewGroupTraffic')}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5">
                {(
                  [
                    [
                      td('adminVisitorsToday'),
                      analyticsSummary
                        ? String(analyticsSummary.visitors_today)
                        : null,
                    ],
                    [
                      td('adminTotalVisitors'),
                      analyticsSummary
                        ? String(analyticsSummary.total_visitors)
                        : null,
                    ],
                    [
                      td('adminTotalCustomers'),
                      analyticsSummary
                        ? String(analyticsSummary.identifiable_customers)
                        : null,
                    ],
                    [
                      td('adminTodaysOrders'),
                      analyticsSummary
                        ? String(analyticsSummary.todays_orders)
                        : null,
                    ],
                    [
                      td('adminTotalOrders'),
                      analyticsSummary
                        ? String(analyticsSummary.total_orders)
                        : null,
                    ],
                  ] as Array<[string, string | null]>
                ).map(([label, val]) => (
                  <div
                    key={label}
                    className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0"
                  >
                    <p className="text-[11px] font-medium text-[#6B7280] truncate">
                      {label}
                    </p>
                    {val === null ? (
                      <div className="h-6 w-14 rounded-md bg-[#F3F4F6] animate-pulse mt-1.5" />
                    ) : (
                      <p className="font-display text-lg sm:text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                        {val}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Sign-Up Statistics (Admin Only) */}
            {isAdmin && (
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Sign-Up Statistics
                  </h2>
                  <button
                    type="button"
                    disabled={analyticsLoading.signupStats}
                    onClick={() => void refreshSignupStats()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6B7280] hover:text-[#111827] disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${
                        analyticsLoading.signupStats ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Refresh</span>
                  </button>
                </div>

                {analyticsError.signupStats ? (
                  <div
                    role="alert"
                    className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>{analyticsError.signupStats}</span>
                    <button
                      type="button"
                      onClick={() => void refreshSignupStats()}
                      className="min-h-[36px] sm:min-h-[32px] px-3 rounded-lg border border-red-300 bg-white text-xs font-bold text-[#B91C1C] hover:bg-red-50 shrink-0"
                    >
                      {td('adminAnalyticsRetryBtn')}
                    </button>
                  </div>
                ) : loadedFlags.signupStats &&
                  !analyticsLoading.signupStats &&
                  !signupStats ? (
                  <div className="bg-white rounded-2xl border border-black/[0.08] px-4 py-5 text-center">
                    <p className="text-xs font-medium text-[#6B7280]">
                      No sign-up statistics returned yet.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        {
                          label: 'Total Sign Ups',
                          val: signupStats ? signupStats.total_signups : undefined,
                          tone: 'text-[#111827]',
                        },
                        {
                          label: 'Confirmed Sign Ups',
                          val: signupStats
                            ? signupStats.confirmed_signups
                            : undefined,
                          tone: 'text-[#16A34A]',
                        },
                        {
                          label: 'Unconfirmed Sign Ups',
                          val: signupStats
                            ? signupStats.unconfirmed_signups
                            : undefined,
                          tone: 'text-[#D97706]',
                        },
                        {
                          label: 'Sign Ups Today',
                          val: signupStats ? signupStats.signups_today : undefined,
                          tone: 'text-[#D90429]',
                        },
                      ] as Array<{
                        label: string;
                        val: number | null | undefined;
                        tone: string;
                      }>
                    ).map((item) => (
                      <div
                        key={item.label}
                        className="bg-white rounded-2xl border border-black/[0.08] p-3.5 min-w-0"
                      >
                        <p className="text-[11px] font-medium text-[#6B7280] truncate">
                          {item.label}
                        </p>
                        {item.val === undefined ? (
                          <div className="h-6 w-14 rounded-md bg-[#F3F4F6] animate-pulse mt-1.5" />
                        ) : (
                          <p
                            className={`font-display text-lg sm:text-xl font-extrabold mt-1 tabular-nums ${item.tone}`}
                          >
                            {item.val === null
                              ? '—'
                              : item.val.toLocaleString()}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Order Status Breakdown (8 mutually exclusive buckets) */}
            <section className="space-y-2">
              <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280] px-0.5">
                {td('adminOverviewGroupStatuses')}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(
                  [
                    {
                      label: td('adminCompletedOrders'),
                      val: analyticsSummary
                        ? String(analyticsSummary.completed_orders)
                        : null,
                      dot: '#16A34A',
                    },
                    {
                      label: td('adminPendingOrders'),
                      val: analyticsSummary
                        ? String(analyticsSummary.pending_orders)
                        : null,
                      dot: '#F59E0B',
                    },
                    {
                      label: td('adminRefundRequests'),
                      val: analyticsSummary
                        ? String(analyticsSummary.refund_requested_orders)
                        : null,
                      dot: '#EA580C',
                    },
                    {
                      label: td('adminConfirmedRefunds'),
                      val: analyticsSummary
                        ? String(analyticsSummary.refunded_orders)
                        : null,
                      dot: '#D90429',
                    },
                    {
                      label: td('adminRefundFailed'),
                      val: analyticsSummary
                        ? String(analyticsSummary.refund_failed_orders)
                        : null,
                      dot: '#9333EA',
                    },
                    {
                      label: td('adminRefundRejected'),
                      val: analyticsSummary
                        ? String(analyticsSummary.refund_rejected_orders)
                        : null,
                      dot: '#475569',
                    },
                    {
                      label: td('adminVerificationFailed'),
                      val: analyticsSummary
                        ? String(analyticsSummary.verification_failed_orders)
                        : null,
                      dot: '#DC2626',
                    },
                    {
                      label: td('adminCancelledOrders'),
                      val: analyticsSummary
                        ? String(analyticsSummary.cancelled_orders)
                        : null,
                      dot: '#6B7280',
                    },
                  ] as Array<{ label: string; val: string | null; dot: string }>
                ).map((item) => (
                  <div
                    key={item.label}
                    className="bg-white rounded-2xl border border-black/[0.08] p-3 min-w-0"
                  >
                    <p className="text-[11px] font-medium text-[#6B7280] flex items-center gap-1.5 min-w-0">
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: item.dot }}
                        className="w-2 h-2 rounded-full shrink-0"
                      />
                      <span className="truncate">{item.label}</span>
                    </p>
                    {item.val === null ? (
                      <div className="h-6 w-12 rounded-md bg-[#F3F4F6] animate-pulse mt-1" />
                    ) : (
                      <p className="font-display text-lg font-extrabold text-[#111827] mt-1 tabular-nums">
                        {item.val}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {analyticsSummary &&
              analyticsSummary.unknown_identity_completed_orders > 0 && (
                <p className="text-[11px] text-[#6B7280]">
                  {td('adminUnknownIdentityOrdersNote', {
                    count: analyticsSummary.unknown_identity_completed_orders,
                  })}
                </p>
              )}

            <DashboardCharts
              summary={analyticsSummary}
              timeseries={overviewTimeseries}
              loading={
                analyticsLoading.summary || analyticsLoading.overviewSeries
              }
              error={analyticsError.timeseries}
              rangeDays={7}
              onRetry={() => {
                void refreshAnalyticsSummary();
                void refreshOverviewSeries();
              }}
            />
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

        {/* 5. CUSTOMERS (Server-deduplicated identifiable completed buyers, paginated) */}
        {section === 'customers' && (
          <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
            <div className="p-4 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <h2 className="font-display text-sm sm:text-base font-bold text-[#111827]">
                  {td('adminVerifiedCustomersTitle', {
                    count: customersTotal,
                  })}
                </h2>
                <p className="text-[11px] text-[#6B7280]">
                  {td('adminVerifiedCustomersDescLive')}
                </p>
                {unknownIdentityCompletedOrders > 0 && (
                  <p className="text-[11px] text-amber-700">
                    {td('adminUnknownIdentityOrdersNote', {
                      count: unknownIdentityCompletedOrders,
                    })}
                  </p>
                )}
              </div>
              {customersTotal > 0 && (
                <p className="text-[11px] font-medium text-[#6B7280] tabular-nums shrink-0">
                  {td('adminCustomersPaginationSummary', {
                    from: customersFrom,
                    to: customersTo,
                    total: customersTotal,
                  })}
                </p>
              )}
            </div>

            {analyticsError.customers && (
              <div
                role="alert"
                className="m-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
              >
                <span>{analyticsError.customers}</span>
                <button
                  type="button"
                  onClick={() => void refreshCustomers()}
                  className="min-h-[36px] sm:min-h-[32px] px-3 rounded-lg border border-red-300 bg-white text-xs font-bold text-[#B91C1C] hover:bg-red-50 shrink-0"
                >
                  {td('adminAnalyticsRetryBtn')}
                </button>
              </div>
            )}

            {analyticsLoading.customers && !completedCustomersPage ? (
              <div className="p-4 space-y-2.5">
                <div className="h-10 rounded-xl bg-[#F3F4F6] animate-pulse" />
                <div className="h-10 rounded-xl bg-[#F3F4F6] animate-pulse" />
                <div className="h-10 rounded-xl bg-[#F3F4F6] animate-pulse" />
              </div>
            ) : customersRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B7280]">
                {td('adminNoCompletedPurchasesYet')}
              </div>
            ) : (
              <>
                {/* Mobile Stacked Cards (No Horizontal Scroll on iPhone) */}
                <div
                  className={`sm:hidden divide-y divide-black/[0.06] transition-opacity ${
                    analyticsLoading.customers ? 'opacity-70' : 'opacity-100'
                  }`}
                >
                  {customersRows.map((c) => (
                    <div key={c.key} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p
                            dir="ltr"
                            className="font-mono text-xs font-bold text-[#111827] truncate rtl:text-right"
                          >
                            {c.phone}
                          </p>
                          <p
                            dir="ltr"
                            className="text-[11px] text-[#6B7280] truncate mt-0.5 rtl:text-right"
                          >
                            {c.email}
                          </p>
                        </div>
                        <span className="font-display text-sm font-extrabold text-[#16A34A] tabular-nums shrink-0">
                          {formatUsdPrice(c.total_spent)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[#4B5563]">
                        <span dir="ltr" className="font-mono truncate max-w-[60%]">
                          {verificationLabels.playerIdLabel}: {c.player_id}
                        </span>
                        <span className="tabular-nums font-semibold text-[#111827]">
                          {c.orders_count} · {formatMogadishuDate(c.last_order_at, locale)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div
                  className={`hidden sm:block overflow-x-auto transition-opacity ${
                    analyticsLoading.customers ? 'opacity-70' : 'opacity-100'
                  }`}
                >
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
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {customersRows.map((c) => (
                        <tr key={c.key} className="hover:bg-[#FAFAFB]">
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
                            {c.player_id}
                          </td>
                          <td className="px-4 py-2.5 font-bold tabular-nums">
                            {c.orders_count}
                          </td>
                          <td className="px-4 py-2.5 font-bold text-[#16A34A] tabular-nums">
                            {formatUsdPrice(c.total_spent)}
                          </td>
                          <td className="px-4 py-2.5 text-[#6B7280] whitespace-nowrap">
                            {formatMogadishuDate(c.last_order_at, locale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {customersTotal > CUSTOMERS_PAGE_SIZE && (
                  <div className="p-3 sm:px-4 border-t border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[#6B7280] tabular-nums">
                      {td('adminCustomersPaginationSummary', {
                        from: customersFrom,
                        to: customersTo,
                        total: customersTotal,
                      })}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          !hasPrevCustomersPage || analyticsLoading.customers
                        }
                        onClick={() =>
                          setCustomersOffset((prev) =>
                            Math.max(0, prev - CUSTOMERS_PAGE_SIZE)
                          )
                        }
                        className="min-h-[40px] sm:min-h-[36px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-40 transition-colors"
                      >
                        {td('adminCustomersPrevBtn')}
                      </button>
                      <button
                        type="button"
                        disabled={
                          !hasNextCustomersPage || analyticsLoading.customers
                        }
                        onClick={() =>
                          setCustomersOffset(
                            (prev) => prev + CUSTOMERS_PAGE_SIZE
                          )
                        }
                        className="min-h-[40px] sm:min-h-[36px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-40 transition-colors"
                      >
                        {td('adminCustomersNextBtn')}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* 5B. CUSTOMER FEEDBACK (Admin Only) */}
        {section === 'feedback' && isAdmin && (
          <AdminFeedbackPanel isAdmin={isAdmin} />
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

        {/* 6B. INFLUENCERS (Admin Only) */}
        {section === 'influencers' && isAdmin && (
          <AdminInfluencersPanel
            onViewPurchases={(influencerId, scope = 'all') => {
              setSelectedPurchaseInfluencerId(influencerId);
              setSelectedPurchaseScope(scope);
              selectSection('influencer_purchases');
            }}
          />
        )}

        {/* 6B-2. INFLUENCER PURCHASE DETAILS (Admin Only) */}
        {section === 'influencer_purchases' && isAdmin && (
          <AdminInfluencerPurchasesPanel
            initialInfluencerId={selectedPurchaseInfluencerId}
            initialPeriodMode={selectedPurchaseScope}
          />
        )}

        {/* 6C. VERIFIED ACCOUNTS (Admin Only) */}
        {section === 'verification' && isAdmin && <AdminVerificationPanel />}

        {/* 7. ANALYTICS */}
        {section === 'analytics' && (
          <div className="space-y-4">
            {analyticsError.summary && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
              >
                <span>{analyticsError.summary}</span>
                <button
                  type="button"
                  onClick={() => void refreshAnalyticsSummary()}
                  className="min-h-[36px] sm:min-h-[32px] px-3 rounded-lg border border-red-300 bg-white text-xs font-bold text-[#B91C1C] hover:bg-red-50 shrink-0"
                >
                  {td('adminAnalyticsRetryBtn')}
                </button>
              </div>
            )}

            <DashboardCharts
              summary={analyticsSummary}
              timeseries={analyticsTimeseries}
              loading={
                analyticsLoading.summary || analyticsLoading.analyticsSeries
              }
              error={analyticsError.timeseries}
              rangeDays={timeseriesDays}
              showRangeSelector
              onRangeChange={setTimeseriesDays}
              onRetry={() => {
                void refreshAnalyticsSummary();
                void refreshAnalyticsSeries();
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-2.5 min-w-0">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  {td('adminRevenueByWalletTitle')}
                </h3>
                {analyticsLoading.summary && !analyticsSummary ? (
                  <div className="h-20 rounded-xl bg-[#F3F4F6] animate-pulse" />
                ) : !analyticsSummary ||
                  analyticsSummary.revenue_by_wallet.length === 0 ? (
                  <p className="text-xs text-[#6B7280]">
                    {td('adminNoCompletedWalletTxYet')}
                  </p>
                ) : (
                  analyticsSummary.revenue_by_wallet.map((row) => (
                    <div
                      key={row.wallet_name}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5 border-b border-black/[0.05] last:border-0"
                    >
                      <span className="font-medium text-[#374151] min-w-0 break-words">
                        {row.wallet_name || td('adminOtherWallet')} ({row.count}
                        )
                      </span>
                      <span className="font-bold text-[#111827] tabular-nums shrink-0">
                        {formatUsdPrice(row.total)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-2 min-w-0">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  {td('adminConversionTitle')}
                </h3>
                <p className="text-[11px] text-[#6B7280] leading-relaxed">
                  {td('adminConversionDesc')}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {td('adminUniqueVisitors')}:{' '}
                  <span className="font-bold text-[#111827] tabular-nums">
                    {analyticsSummary ? analyticsSummary.total_visitors : '—'}
                  </span>{' '}
                  · {td('adminCompletedCustomers')}:{' '}
                  <span className="font-bold text-[#16A34A] tabular-nums">
                    {analyticsSummary
                      ? analyticsSummary.identifiable_customers
                      : '—'}
                  </span>
                </p>
                <p className="font-display text-2xl font-extrabold text-[#D90429] tabular-nums">
                  {analyticsSummary
                    ? analyticsSummary.total_visitors > 0
                      ? `${(
                          (analyticsSummary.identifiable_customers /
                            analyticsSummary.total_visitors) *
                          100
                        ).toFixed(1)}%`
                      : '0.0%'
                    : '—'}
                </p>
                {analyticsSummary &&
                  analyticsSummary.unknown_identity_completed_orders > 0 && (
                    <p className="text-[11px] text-amber-700 leading-snug">
                      {td('adminConversionUnknownNote', {
                        count:
                          analyticsSummary.unknown_identity_completed_orders,
                      })}
                    </p>
                  )}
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
          className="fixed vv-overlay z-50 lg:hidden bg-black/45 backdrop-blur-[2px] flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-[min(18rem,86vw)] bg-white h-full px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-3 mb-2 border-b border-black/[0.06]">
              <div className="min-w-0">
                <p className="font-display text-sm font-extrabold text-[#111827] truncate">
                  {td('adminBrandTitle')}
                </p>
                <p className="text-[11px] text-[#6B7280] truncate">
                  {profile?.full_name || profile?.username}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={td('close')}
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#F3F4F6] flex items-center justify-center text-[#374151] shrink-0 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="space-y-3 flex-1" aria-label={td('adminBrandTitle')}>
              {sidebarGroups.map((group, groupIdx) => (
                <div
                  key={group.key}
                  className={
                    groupIdx > 0 ? 'pt-2.5 border-t border-black/[0.05]' : ''
                  }
                >
                  <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                    {group.label}
                  </p>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = section === item.id;
                      const badgeText = formatBadgeCount(
                        badgeCountBySection[item.id] ?? 0
                      );
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            selectSection(item.id, {
                              resetForm: item.id === 'add_product',
                            })
                          }
                          className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-2 text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-[#D90429] text-white font-bold'
                              : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827]'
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
                  </div>
                </div>
              ))}
            </nav>

            <div className="pt-3 mt-3 border-t border-black/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onBack();
                }}
                className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-2 text-xs font-semibold text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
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
