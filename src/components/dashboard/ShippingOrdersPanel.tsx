import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  KeyRound,
  Loader2,
  Lock,
  MailCheck,
  Package,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Truck,
  Unlock,
  XCircle,
} from 'lucide-react';
import { CopyValueButton } from './CopyValueButton';
import { useDashboardI18n } from '../../context/LanguageContext';
import type { DashboardMessageKey } from '../../i18n/dashboard';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
} from '../../services/dashboardRealtime';
import {
  listPaymentVerificationRequests,
  pingStaffPresence,
  subscribeToPaymentSyncSignals,
  type PaymentVerificationRequest,
} from '../../services/paymentVerification';
import {
  claimOrExitShippingOrder,
  completeShippingOrder,
  computeCodeRoundsSummary,
  computeCorrectionTimerState,
  computeStaffVerificationFlowSummary,
  CORRECTION_CYCLE_STAGES,
  flagExpiredCorrectionTimer,
  getAvailableCorrectionWindowPhases,
  getNextCorrectionWindowPhase,
  getShippingCapabilities,
  getShippingOrderDetail,
  isCorrectionWaitingStatus,
  listShippingQueue,
  manageShippingQueue,
  openNextCodeRound,
  setCorrectionWindow,
  STAFF_MAX_CODE_ATTEMPTS,
  subscribeToShippingSyncSignals,
  toReadableShippingError,
  TOTAL_CORRECTION_CYCLE_SECONDS,
  TOTAL_MAX_CODE_ATTEMPTS,
  verifyCodeAttempt,
  verifyCustomerEmail,
  type CodeAttemptVerificationResult,
  type CorrectionPhase,
  type CorrectionWindowPhase,
  type EmailVerificationStatus,
  type QueuePassStatus,
  type ResumeTargetShippingStatus,
  type ShippingOrderDetail,
  type ShippingOrderStatus,
  type ShippingQueueBucket,
  type ShippingQueueItem,
} from '../../services/shippingOrders';
import {
  formatShortTimestamp,
  isShippingItemNeedsStaffAction,
  sortShippingItemsFifo,
} from '../../services/staffNotifications';
import { sanitizeSafeImageUrl } from '../../services/storeManagement';
import {
  formatUsdPrice,
  getStoreProducts,
  subscribeToStoreProducts,
} from '../../services/storeProducts';
import type {
  EmployeeAccount,
  StaffPermissions,
  StoreProduct,
  StoreProductType,
} from '../../types/database';

interface ShippingOrdersPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  externalProducts?: StoreProduct[];
  externalPaymentRequests?: PaymentVerificationRequest[];
  initialAllItems?: ShippingQueueItem[];
  hasExternalInitialItems?: boolean;
  selectedOrderId?: string | null;
  onSelectOrderId?: (id: string | null) => void;
  initialBucket?: ShippingQueueBucket;
  onBucketChange?: (bucket: ShippingQueueBucket) => void;
  focusTarget?: {
    id: string;
    targetBucket?: ShippingQueueBucket;
    nonce: number;
  } | null;
  onQueueMutated?: () => void | Promise<void>;
}

function synthesizeShippingRowFromDetail(
  detail: ShippingOrderDetail,
  fallbackRow?: ShippingQueueItem | null
): ShippingQueueItem {
  const so = detail.shipping_order;
  return {
    id: so.id,
    payment_request_id: so.payment_request_id,
    daily_order_date: so.daily_order_date,
    daily_order_number: so.daily_order_number,
    queue_bucket: so.queue_bucket,
    queue_position: so.queue_position,
    queue_pass_count: fallbackRow?.queue_pass_count ?? 0,
    queue_pass_status: fallbackRow?.queue_pass_status ?? 'none',
    status: so.status,
    product_name:
      detail.payment_summary.product_name ||
      fallbackRow?.product_name ||
      'Shipping Order',
    product_type:
      detail.payment_summary.product_type ?? fallbackRow?.product_type,
    platform: fallbackRow?.platform ?? 'android',
    expected_price:
      detail.payment_summary.expected_price ??
      fallbackRow?.expected_price ??
      null,
    email_verification_status: so.email_verification_status,
    active_code_round: so.active_code_round,
    total_code_attempts_used: so.total_code_attempts_used,
    assigned_employee_id: so.assigned_employee_id,
    correction_phase: so.correction_phase,
    correction_phase_expires_at: so.correction_phase_expires_at,
    timer_expired_flag: so.timer_expired_flag,
    queue_entered_at: fallbackRow?.queue_entered_at ?? so.daily_order_date,
    created_at: fallbackRow?.created_at ?? so.daily_order_date,
  };
}

const BUCKET_TABS: Array<{
  id: ShippingQueueBucket;
  labelKey: DashboardMessageKey;
  descriptionKey: DashboardMessageKey;
}> = [
  {
    id: 'active',
    labelKey: 'shipBucketActive',
    descriptionKey: 'shipBucketActiveShortDesc',
  },
  {
    id: 'frozen',
    labelKey: 'shipBucketFrozen',
    descriptionKey: 'shipBucketFrozenShortDesc',
  },
  {
    id: 'incomplete',
    labelKey: 'shipBucketIncomplete',
    descriptionKey: 'shipBucketIncompleteShortDesc',
  },
  {
    id: 'support',
    labelKey: 'shipBucketSupport',
    descriptionKey: 'shipBucketSupportShortDesc',
  },
  {
    id: 'closed',
    labelKey: 'shipBucketClosed',
    descriptionKey: 'shipBucketClosedShortDesc',
  },
];

const STATUS_META: Record<
  ShippingOrderStatus,
  { labelKey: DashboardMessageKey; textClass: string }
> = {
  queued_for_shipping: {
    labelKey: 'shpStatusQueued',
    textClass: 'text-[#111827]',
  },
  awaiting_account_email: {
    labelKey: 'shpStatusAwaitingEmail',
    textClass: 'text-amber-700',
  },
  verifying_account_email: {
    labelKey: 'shpStatusVerifyingEmail',
    textClass: 'text-blue-700',
  },
  email_not_verified: {
    labelKey: 'shpStatusEmailNotVerified',
    textClass: 'text-[#B91C1C]',
  },
  awaiting_verification_code: {
    labelKey: 'shpStatusAwaitingCode',
    textClass: 'text-amber-700',
  },
  verifying_code: {
    labelKey: 'shpStatusVerifyingCode',
    textClass: 'text-blue-700',
  },
  code_not_verified: {
    labelKey: 'shpStatusCodeNotVerified',
    textClass: 'text-[#B91C1C]',
  },
  topup_in_progress: {
    labelKey: 'shpStatusTopup',
    textClass: 'text-emerald-700',
  },
  completed: {
    labelKey: 'shpStatusCompleted',
    textClass: 'text-emerald-700',
  },
  frozen_by_staff: {
    labelKey: 'shpStatusFrozen',
    textClass: 'text-amber-700',
  },
  incomplete_order: {
    labelKey: 'shpStatusIncomplete',
    textClass: 'text-amber-700',
  },
  escalated_to_support: {
    labelKey: 'shpStatusEscalated',
    textClass: 'text-[#B91C1C]',
  },
  refund_pending: {
    labelKey: 'shpStatusRefundPending',
    textClass: 'text-amber-700',
  },
  refunded: {
    labelKey: 'shpStatusRefunded',
    textClass: 'text-[#6B7280]',
  },
  refund_rejected: {
    labelKey: 'shpStatusRefundRejected',
    textClass: 'text-[#B91C1C]',
  },
};

const EMAIL_STATUS_LABEL_KEYS: Record<
  EmailVerificationStatus,
  DashboardMessageKey
> = {
  not_submitted: 'shpEmailNotSubmitted',
  pending_employee_check: 'shipEmailPendingReview',
  verified_successfully: 'shipEmailVerified',
  not_verified: 'shpEmailNotVerified',
};

const PASS_STATUS_LABEL_KEYS: Record<QueuePassStatus, DashboardMessageKey> = {
  none: 'shpPassNormalFifo',
  passed_once: 'shipPassOnce',
  new_number_requested: 'shpPassNewNumReq',
  passed_again: 'shipPassAgain',
  resolved: 'shpPassRequeuedResolved',
};

const CORRECTION_PHASE_LABEL_KEYS: Record<CorrectionPhase, DashboardMessageKey> =
  {
    none: 'none',
    initial_hidden_20s: 'shpPhaseInitial20s',
    window_1_60s: 'shpPhaseWindow1',
    window_2_60s: 'shpPhaseWindow2',
    final_window_30s: 'shpPhaseFinal30s',
    expired_awaiting_staff: 'shpPhaseExpiredAwaiting',
  };

const CODE_RESULT_META: Record<
  CodeAttemptVerificationResult,
  { labelKey: DashboardMessageKey; textClass: string }
> = {
  pending_employee_review: {
    labelKey: 'shipCodeResultPending',
    textClass: 'text-blue-700',
  },
  verified_successfully: {
    labelKey: 'legBtnVerifiedSuccess',
    textClass: 'text-emerald-700',
  },
  not_verified: {
    labelKey: 'legBtnNotVerified',
    textClass: 'text-[#B91C1C]',
  },
  rejected_expired: {
    labelKey: 'shpCodeRejectedExpired',
    textClass: 'text-[#B91C1C]',
  },
};

const RESUME_STATUS_OPTIONS: Array<{
  value: '' | ResumeTargetShippingStatus;
  labelKey: DashboardMessageKey;
}> = [
  { value: '', labelKey: 'shpResumeAutoFull' },
  { value: 'queued_for_shipping', labelKey: 'shpStatusQueued' },
  { value: 'awaiting_account_email', labelKey: 'shpStatusAwaitingEmail' },
  { value: 'awaiting_verification_code', labelKey: 'shpStatusAwaitingCode' },
  { value: 'topup_in_progress', labelKey: 'shpStatusTopup' },
];

type QueueFocusFilter = 'all' | 'needs_staff' | 'waiting_customer' | 'mine';

const FOCUS_FILTERS: Array<{
  id: QueueFocusFilter;
  labelKey: DashboardMessageKey;
}> = [
  { id: 'all', labelKey: 'shpFilterAllBucket' },
  { id: 'needs_staff', labelKey: 'shpFilterNeedsStaff' },
  { id: 'waiting_customer', labelKey: 'shpFilterWaitingCustomer' },
  { id: 'mine', labelKey: 'shpFilterMine' },
];

interface StaffCorrectionTimerTextProps {
  status: ShippingOrderStatus;
  queueBucket: ShippingQueueBucket;
  correctionPhase: CorrectionPhase;
  correctionPhaseExpiresAt: string | null;
  timerExpiredFlag: boolean;
  variant: 'summary' | 'cycle';
}

const StaffCorrectionTimerText = memo(function StaffCorrectionTimerText({
  status,
  queueBucket,
  correctionPhase,
  correctionPhaseExpiresAt,
  timerExpiredFlag,
  variant,
}: StaffCorrectionTimerTextProps) {
  const { td } = useDashboardI18n();
  const [tickNowMs, setTickNowMs] = useState(() => Date.now());

  const expiresAtMs = correctionPhaseExpiresAt
    ? new Date(correctionPhaseExpiresAt).getTime()
    : NaN;
  const shouldTick =
    Number.isFinite(expiresAtMs) &&
    queueBucket === 'active' &&
    isCorrectionWaitingStatus(status) &&
    correctionPhase !== 'none' &&
    correctionPhase !== 'expired_awaiting_staff' &&
    !timerExpiredFlag;

  useEffect(() => {
    const now = Date.now();
    setTickNowMs(now);
    if (!shouldTick || now >= expiresAtMs) return;

    const ticker = window.setInterval(() => {
      const current = Date.now();
      setTickNowMs(current);
      if (current >= expiresAtMs) {
        window.clearInterval(ticker);
      }
    }, 1000);
    return () => window.clearInterval(ticker);
  }, [
    shouldTick,
    expiresAtMs,
    correctionPhase,
    correctionPhaseExpiresAt,
    status,
    queueBucket,
    timerExpiredFlag,
  ]);

  const timerState = computeCorrectionTimerState(
    {
      status,
      queue_bucket: queueBucket,
      correction_phase: correctionPhase,
      correction_phase_expires_at: correctionPhaseExpiresAt,
      timer_expired_flag: timerExpiredFlag,
    },
    tickNowMs
  );

  if (variant === 'summary') {
    if (!timerState.hasTimerContext) return null;
    return (
      <p
        className={`text-[11px] tabular-nums ${
          timerState.isExpired
            ? 'text-[#B91C1C] font-bold'
            : timerState.isWaitingForCustomer
              ? 'text-amber-700 font-semibold'
              : 'text-[#6B7280]'
        }`}
      >
        {td(CORRECTION_PHASE_LABEL_KEYS[timerState.phase])}
        {timerState.isWaitingForCustomer &&
          timerState.remainingSeconds !== null &&
          !timerState.isExpired &&
          td('shpTimerSecLeft', { sec: timerState.remainingSeconds })}
        {timerState.isExpired && td('shpTimerExpiredCap')}
      </p>
    );
  }

  return (
    <p className="text-[11px] text-[#6B7280] tabular-nums">
      {timerState.phase === 'none'
        ? td('shpNoActiveTimer')
        : td(CORRECTION_PHASE_LABEL_KEYS[timerState.phase])}
      {timerState.isWaitingForCustomer &&
        timerState.remainingSeconds !== null &&
        !timerState.isExpired &&
        td('shpTimerRemOfTotal', {
          rem: timerState.remainingSeconds,
          dur: timerState.phaseDurationSeconds ?? '',
        })}
      {timerState.isExpired && td('shpTimerSyncedExpired')}
    </p>
  );
});

export function ShippingOrdersPanel({
  isAdmin = false,
  currentUserId,
  permissions,
  employees = [],
  externalProducts,
  externalPaymentRequests,
  initialAllItems,
  hasExternalInitialItems = false,
  selectedOrderId: controlledSelectedOrderId,
  onSelectOrderId,
  initialBucket = 'active',
  onBucketChange,
  focusTarget = null,
  onQueueMutated,
}: ShippingOrdersPanelProps) {
  const { dir, locale, td } = useDashboardI18n();
  const tdRef = useRef(td);
  tdRef.current = td;

  const caps = useMemo(
    () => getShippingCapabilities(isAdmin, permissions),
    [isAdmin, permissions]
  );

  const [bucket, setBucket] = useState<ShippingQueueBucket>(initialBucket);
  const [focusFilter, setFocusFilter] = useState<QueueFocusFilter>('all');
  const [items, setItems] = useState<ShippingQueueItem[]>(() =>
    hasExternalInitialItems
      ? sortShippingItemsFifo(
          (initialAllItems ?? []).filter((r) => r.queue_bucket === initialBucket)
        ).slice(0, 150)
      : []
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialItems);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [internalSelectedOrderId, setInternalSelectedOrderId] = useState<
    string | null
  >(null);
  const effectiveSelectedOrderId =
    controlledSelectedOrderId !== undefined
      ? controlledSelectedOrderId
      : internalSelectedOrderId;

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ShippingOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [actionNote, setActionNote] = useState('');
  const [resumeTargetStatus, setResumeTargetStatus] = useState<
    '' | ResumeTargetShippingStatus
  >('');
  const [selectedWindowPhase, setSelectedWindowPhase] =
    useState<CorrectionWindowPhase>('window_1_60s');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [prqMetaById, setPrqMetaById] = useState<
    Record<
      string,
      {
        product_type: StoreProductType;
        wallet_name: string;
        sender_phone_raw: string;
        verified_sender_phone_raw: string | null;
      }
    >
  >({});
  const [productsByKey, setProductsByKey] = useState<
    Record<string, StoreProduct>
  >({});

  const inFlightOrdersRef = useRef<Set<string>>(new Set());
  const flaggedExpiryAttemptsRef = useRef<
    Map<string, { confirmed: boolean; lastAttemptAt: number; attempts: number }>
  >(new Map());
  const selectedOrderIdRef = useRef<string | null>(effectiveSelectedOrderId);
  selectedOrderIdRef.current = effectiveSelectedOrderId;
  const lastLoadedOrderIdRef = useRef<string | null>(null);
  const savedScrollYRef = useRef<number>(0);
  const handledFocusNonceRef = useRef<number | null>(null);
  const productsMetadataLoadedRef = useRef(false);
  const paymentsMetadataLoadedRef = useRef(false);
  const skipInitialQueueRpcRef = useRef(
    hasExternalInitialItems && initialBucket === 'active'
  );
  const hasExternalProducts = externalProducts !== undefined;
  const hasExternalPayments = externalPaymentRequests !== undefined;

  useEffect(() => {
    setBucket(initialBucket);
  }, [initialBucket]);

  useEffect(() => {
    if (!externalProducts) return;
    const nextProducts: Record<string, StoreProduct> = {};
    for (const product of externalProducts) {
      const key = `${product.name.trim().toLowerCase()}::${product.platform}`;
      nextProducts[key] = product;
    }
    setProductsByKey(nextProducts);
    productsMetadataLoadedRef.current = true;
  }, [externalProducts]);

  useEffect(() => {
    if (!externalPaymentRequests) return;
    const nextMeta: Record<
      string,
      {
        product_type: StoreProductType;
        wallet_name: string;
        sender_phone_raw: string;
        verified_sender_phone_raw: string | null;
      }
    > = {};
    for (const prq of externalPaymentRequests) {
      nextMeta[prq.id] = {
        product_type: prq.product_type,
        wallet_name: prq.wallet_name,
        sender_phone_raw: prq.sender_phone_raw,
        verified_sender_phone_raw: prq.verified_sender_phone_raw,
      };
    }
    setPrqMetaById(nextMeta);
    paymentsMetadataLoadedRef.current = true;
  }, [externalPaymentRequests]);

  const employeeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of employees) {
      map.set(emp.id, emp.full_name || emp.username);
    }
    return map;
  }, [employees]);

  const formatAssignedEmployee = useCallback(
    (assignedId: string | null) => {
      if (!assignedId) return td('unassigned');
      if (currentUserId && assignedId === currentUserId) {
        return td('shpYouLocked');
      }
      return (
        employeeNameById.get(assignedId) ??
        td('supportStaffId', { id: assignedId.slice(0, 8) })
      );
    },
    [currentUserId, employeeNameById, td]
  );

  const loadQueueRaw = useCallback(
    async (
      silent = false,
      options?: { refreshPayments?: boolean; refreshProducts?: boolean }
    ) => {
      if (!caps.canViewQueue) {
        setItems([]);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const skipQueueRpc =
          skipInitialQueueRpcRef.current && !silent && bucket === 'active';
        if (skipQueueRpc) {
          skipInitialQueueRpcRef.current = false;
        }
        const shouldFetchPayments =
          (caps.canViewPaymentPhone || isAdmin) &&
          !hasExternalPayments &&
          (options?.refreshPayments === true ||
            !silent ||
            !paymentsMetadataLoadedRef.current);
        const shouldFetchProducts =
          !hasExternalProducts &&
          (options?.refreshProducts === true ||
            !silent ||
            !productsMetadataLoadedRef.current);

        const [rows, prqs, storeProducts] = await Promise.all([
          skipQueueRpc
            ? Promise.resolve(null)
            : listShippingQueue({
                bucket,
                limit: 150,
              }),
          shouldFetchPayments
            ? listPaymentVerificationRequests({ limit: 300 }).catch(() => [])
            : Promise.resolve(null),
          shouldFetchProducts
            ? getStoreProducts({ includeInactive: true, force: options?.refreshProducts }).catch(() =>
                getStoreProducts().catch(() => [] as StoreProduct[])
              )
            : Promise.resolve(null),
        ]);
        if (prqs) {
          paymentsMetadataLoadedRef.current = true;
          if (prqs.length > 0) {
            const nextMeta: Record<
              string,
              {
                product_type: StoreProductType;
                wallet_name: string;
                sender_phone_raw: string;
                verified_sender_phone_raw: string | null;
              }
            > = {};
            for (const prq of prqs) {
              nextMeta[prq.id] = {
                product_type: prq.product_type,
                wallet_name: prq.wallet_name,
                sender_phone_raw: prq.sender_phone_raw,
                verified_sender_phone_raw: prq.verified_sender_phone_raw,
              };
            }
            setPrqMetaById(nextMeta);
          }
        }
        if (storeProducts) {
          productsMetadataLoadedRef.current = true;
          if (storeProducts.length > 0) {
            const nextProducts: Record<string, StoreProduct> = {};
            for (const product of storeProducts) {
              const key = `${product.name.trim().toLowerCase()}::${product.platform}`;
              nextProducts[key] = product;
            }
            setProductsByKey(nextProducts);
          }
        }
        if (rows) {
          const sortedRows = sortShippingItemsFifo(rows);
          setItems(sortedRows);
        }
      } catch (err) {
        setError(
          toReadableShippingError(err, tdRef.current('shpErrUnableLoad'))
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      bucket,
      caps.canViewPaymentPhone,
      caps.canViewQueue,
      hasExternalPayments,
      hasExternalProducts,
      isAdmin,
    ]
  );

  const loadOrderDetailRaw = useCallback(
    async (shippingOrderId: string, silent = false) => {
      if (!silent) {
        setDetailLoading(true);
        setDetailError(null);
      }
      try {
        const result = await getShippingOrderDetail(shippingOrderId);
        if (selectedOrderIdRef.current !== shippingOrderId) return;
        setDetail(result);
        setDetailError(null);
      } catch (err) {
        if (selectedOrderIdRef.current !== shippingOrderId) return;
        if (!silent) {
          setDetail(null);
          setDetailError(
            toReadableShippingError(
              err,
              tdRef.current('shpErrUnableLoadDetail')
            )
          );
        }
      } finally {
        if (!silent && selectedOrderIdRef.current === shippingOrderId) {
          setDetailLoading(false);
        }
      }
    },
    []
  );

  const loadQueueRawRef = useRef(loadQueueRaw);
  loadQueueRawRef.current = loadQueueRaw;
  const loadOrderDetailRawRef = useRef(loadOrderDetailRaw);
  loadOrderDetailRawRef.current = loadOrderDetailRaw;
  const pendingMetaFlagsRef = useRef({
    refreshPayments: false,
    refreshProducts: false,
  });

  const silentQueueRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);
  const silentDetailRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);

  if (!silentQueueRunnerRef.current) {
    silentQueueRunnerRef.current = createCoalescedAsyncRunner(async () => {
      const opts = {
        refreshPayments: pendingMetaFlagsRef.current.refreshPayments,
        refreshProducts: pendingMetaFlagsRef.current.refreshProducts,
      };
      pendingMetaFlagsRef.current = {
        refreshPayments: false,
        refreshProducts: false,
      };
      await loadQueueRawRef.current(true, opts);
    });
  }
  if (!silentDetailRunnerRef.current) {
    silentDetailRunnerRef.current = createCoalescedAsyncRunner(async () => {
      const currentOrderId = selectedOrderIdRef.current;
      if (currentOrderId) {
        await loadOrderDetailRawRef.current(currentOrderId, true);
      }
    });
  }

  useEffect(() => {
    const qRunner = silentQueueRunnerRef.current;
    const dRunner = silentDetailRunnerRef.current;
    return () => {
      qRunner?.cancel();
      dRunner?.cancel();
    };
  }, []);

  const loadQueue = useCallback(
    (
      silent = false,
      options?: { refreshPayments?: boolean; refreshProducts?: boolean }
    ) => {
      if (silent && silentQueueRunnerRef.current) {
        if (options?.refreshPayments) {
          pendingMetaFlagsRef.current.refreshPayments = true;
        }
        if (options?.refreshProducts) {
          pendingMetaFlagsRef.current.refreshProducts = true;
        }
        return silentQueueRunnerRef.current.trigger();
      }
      return loadQueueRawRef.current(false, options);
    },
    []
  );

  const loadOrderDetail = useCallback(
    (shippingOrderId: string, silent = false) => {
      if (silent && selectedOrderIdRef.current === shippingOrderId) {
        return (
          silentDetailRunnerRef.current?.trigger() ??
          loadOrderDetailRawRef.current(shippingOrderId, true)
        );
      }
      return loadOrderDetailRawRef.current(shippingOrderId, false);
    },
    []
  );

  useEffect(() => {
    void loadQueueRaw(false);
  }, [loadQueueRaw]);

  const loadQueueRef = useRef(loadQueue);
  loadQueueRef.current = loadQueue;
  const loadOrderDetailRef = useRef(loadOrderDetail);
  loadOrderDetailRef.current = loadOrderDetail;

  useEffect(() => {
    if (!caps.canViewQueue) return;
    void pingStaffPresence();
    const heartbeatId = window.setInterval(() => {
      void pingStaffPresence();
    }, 15_000);
    const unsubSignals = subscribeToShippingSyncSignals(() => {
      void loadQueueRef.current(true);
      const currentOrderId = selectedOrderIdRef.current;
      if (currentOrderId) {
        void loadOrderDetailRef.current(currentOrderId, true);
      }
    });
    const unsubPayments =
      !hasExternalPayments && (caps.canViewPaymentPhone || isAdmin)
        ? subscribeToPaymentSyncSignals(() => {
            void loadQueueRef.current(true, { refreshPayments: true });
          })
        : () => {};
    const unsubProducts = !hasExternalProducts
      ? subscribeToStoreProducts(() => {
          void loadQueueRef.current(true, { refreshProducts: true });
        })
      : () => {};
    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      void loadQueueRef.current(true, {
        refreshPayments:
          !hasExternalPayments && (caps.canViewPaymentPhone || isAdmin),
        refreshProducts: !hasExternalProducts,
      });
      const currentOrderId = selectedOrderIdRef.current;
      if (currentOrderId) {
        void loadOrderDetailRef.current(currentOrderId, true);
      }
    });
    return () => {
      window.clearInterval(heartbeatId);
      unsubSignals();
      unsubPayments();
      unsubProducts();
      unsubCatchUp();
    };
  }, [
    caps.canViewQueue,
    caps.canViewPaymentPhone,
    hasExternalPayments,
    hasExternalProducts,
    isAdmin,
  ]);

  // Exact-deadline wake-up so panel expiry flags/banners update once at the earliest deadline without 1s full-panel re-renders
  useEffect(() => {
    const now = Date.now();
    setNowMs(now);

    let earliestNextExpiryMs: number | null = null;
    for (const item of items) {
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
      setNowMs(Date.now());
    }, delayMs);

    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        earliestNextExpiryMs !== null &&
        Date.now() >= earliestNextExpiryMs
      ) {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [items]);

  // Non-autonomous DB timer expiry flagging: marks timer_expired_flag ONLY without moving status/queue
  useEffect(() => {
    if (!caps.canViewQueue) return;

    const expiredToFlag: ShippingQueueItem[] = [];
    let earliestCooldownMs: number | null = null;

    for (const item of items) {
      const timer = computeCorrectionTimerState(item, nowMs);
      if (!timer.needsServerExpiryFlag || !item.correction_phase_expires_at) {
        continue;
      }
      const key = `${item.id}:${item.correction_phase_expires_at}`;
      const attempt = flaggedExpiryAttemptsRef.current.get(key);
      if (attempt?.confirmed || (attempt?.attempts ?? 0) >= 10) {
        continue;
      }
      if (attempt && nowMs - attempt.lastAttemptAt < 3000) {
        const remainingWait = 3000 - (nowMs - attempt.lastAttemptAt);
        earliestCooldownMs =
          earliestCooldownMs === null
            ? remainingWait
            : Math.min(earliestCooldownMs, remainingWait);
        continue;
      }
      expiredToFlag.push(item);
    }

    let retryTimer: number | null = null;
    if (expiredToFlag.length === 0) {
      if (earliestCooldownMs !== null) {
        retryTimer = window.setTimeout(() => {
          setNowMs(Date.now());
        }, Math.max(50, earliestCooldownMs));
      }
      return () => {
        if (retryTimer !== null) window.clearTimeout(retryTimer);
      };
    }

    let cancelled = false;
    void (async () => {
      let flaggedAny = false;
      let shouldScheduleRetry = false;
      for (const item of expiredToFlag) {
        const key = `${item.id}:${item.correction_phase_expires_at}`;
        const prevAttempts =
          flaggedExpiryAttemptsRef.current.get(key)?.attempts ?? 0;
        const nextAttempts = prevAttempts + 1;
        flaggedExpiryAttemptsRef.current.set(key, {
          confirmed: false,
          lastAttemptAt: Date.now(),
          attempts: nextAttempts,
        });
        try {
          const res = await flagExpiredCorrectionTimer(item.id);
          if (res.timer_expired_flag) {
            flaggedExpiryAttemptsRef.current.set(key, {
              confirmed: true,
              lastAttemptAt: Date.now(),
              attempts: nextAttempts,
            });
            flaggedAny = true;
          } else if (nextAttempts < 10) {
            shouldScheduleRetry = true;
          }
        } catch {
          // Non-blocking: retry cooldown applies and manual Sync Expired Flag button remains available
          if (nextAttempts < 10) {
            shouldScheduleRetry = true;
          }
        }
      }
      if (cancelled) return;
      if (flaggedAny) {
        await loadQueueRef.current(true);
        const currentOrderId = selectedOrderIdRef.current;
        if (currentOrderId) {
          await loadOrderDetailRef.current(currentOrderId);
        }
      } else if (shouldScheduleRetry) {
        retryTimer = window.setTimeout(() => {
          setNowMs(Date.now());
        }, 3000);
      }
    })();

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [caps.canViewQueue, items, nowMs]);

  const selectedRowPhase = useMemo(
    () =>
      detail?.shipping_order.id === effectiveSelectedOrderId
        ? detail.shipping_order.correction_phase
        : items.find((i) => i.id === effectiveSelectedOrderId)
            ?.correction_phase ?? null,
    [detail, effectiveSelectedOrderId, items]
  );

  useEffect(() => {
    if (!selectedRowPhase) return;
    const nextPhase = getNextCorrectionWindowPhase(selectedRowPhase);
    if (nextPhase) {
      setSelectedWindowPhase(nextPhase);
    }
  }, [selectedRowPhase]);

  const openOrderDetail = useCallback(
    (orderId: string, rowHint?: ShippingQueueItem | null) => {
      if (effectiveSelectedOrderId === null && typeof window !== 'undefined') {
        savedScrollYRef.current = window.scrollY;
      }
      setError(null);
      setNotice(null);
      setActionNote('');
      setResumeTargetStatus('');
      if (rowHint) {
        setSelectedWindowPhase(
          getNextCorrectionWindowPhase(rowHint.correction_phase) ??
            'window_1_60s'
        );
      }
      if (controlledSelectedOrderId === undefined) {
        setInternalSelectedOrderId(orderId);
      }
      onSelectOrderId?.(orderId);
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'auto' });
        });
      }
    },
    [controlledSelectedOrderId, effectiveSelectedOrderId, onSelectOrderId]
  );

  const closeOrderDetail = useCallback(
    (skipScrollRestore = false) => {
      setDetail(null);
      setDetailError(null);
      setActionNote('');
      setResumeTargetStatus('');
      lastLoadedOrderIdRef.current = null;
      if (controlledSelectedOrderId === undefined) {
        setInternalSelectedOrderId(null);
      }
      onSelectOrderId?.(null);
      if (!skipScrollRestore && typeof window !== 'undefined') {
        const targetScroll = savedScrollYRef.current;
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetScroll, behavior: 'auto' });
        });
      }
    },
    [controlledSelectedOrderId, onSelectOrderId]
  );

  const selectBucketTab = useCallback(
    (nextBucket: ShippingQueueBucket) => {
      setBucket(nextBucket);
      onBucketChange?.(nextBucket);
      setFocusFilter('all');
      if (effectiveSelectedOrderId !== null) {
        closeOrderDetail(true);
      }
    },
    [closeOrderDetail, effectiveSelectedOrderId, onBucketChange]
  );

  // Auto-load shipping detail when selectedOrderId is set (row click, notification, or cold URL refresh)
  useEffect(() => {
    if (!caps.canViewQueue) return;
    if (!effectiveSelectedOrderId) {
      lastLoadedOrderIdRef.current = null;
      setDetail(null);
      setDetailError(null);
      setActionNote('');
      setResumeTargetStatus('');
      return;
    }
    if (lastLoadedOrderIdRef.current === effectiveSelectedOrderId) {
      return;
    }
    lastLoadedOrderIdRef.current = effectiveSelectedOrderId;
    setDetail(null);
    setDetailError(null);
    setActionNote('');
    setResumeTargetStatus('');
    void loadOrderDetail(effectiveSelectedOrderId);
  }, [caps.canViewQueue, effectiveSelectedOrderId, loadOrderDetail]);

  // Keep bucket aligned with deep-linked/cold-refreshed detail without closing detail view
  useEffect(() => {
    if (
      !detail ||
      !effectiveSelectedOrderId ||
      detail.shipping_order.id !== effectiveSelectedOrderId
    ) {
      return;
    }
    if (detail.shipping_order.queue_bucket !== bucket) {
      setBucket(detail.shipping_order.queue_bucket);
      onBucketChange?.(detail.shipping_order.queue_bucket);
    }
  }, [bucket, detail, effectiveSelectedOrderId, onBucketChange]);

  const runOrderMutation = async (
    orderId: string,
    executor: () => Promise<string>,
    movedBuckets = false
  ) => {
    // Synchronous double-tap / duplicate RPC protection
    if (inFlightOrdersRef.current.has(orderId)) return;
    inFlightOrdersRef.current.add(orderId);
    setBusyOrderId(orderId);
    setError(null);
    setNotice(null);
    try {
      const successMessage = await executor();
      setNotice(successMessage);
      setActionNote('');
      if (movedBuckets) {
        closeOrderDetail(true);
      }
      await loadQueue(true);
      if (!movedBuckets && selectedOrderIdRef.current === orderId) {
        await loadOrderDetail(orderId, true);
      }
      await onQueueMutated?.();
    } catch (err) {
      setError(toReadableShippingError(err, td('shpErrUnableAction')));
    } finally {
      inFlightOrdersRef.current.delete(orderId);
      setBusyOrderId(null);
    }
  };

  const focusCounts = useMemo(() => {
    let needsStaff = 0;
    let waitingCustomer = 0;
    let mine = 0;
    for (const item of items) {
      const timer = computeCorrectionTimerState(item, nowMs);
      const isWaiting =
        item.status === 'awaiting_account_email' ||
        item.status === 'awaiting_verification_code' ||
        (timer.isWaitingForCustomer && !timer.isExpired);
      if (isWaiting) {
        waitingCustomer += 1;
      } else if (item.queue_bucket !== 'closed') {
        needsStaff += 1;
      }
      if (currentUserId && item.assigned_employee_id === currentUserId) {
        mine += 1;
      }
    }
    return {
      all: items.length,
      needs_staff: needsStaff,
      waiting_customer: waitingCustomer,
      mine,
    };
  }, [currentUserId, items, nowMs]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortShippingItemsFifo(items).filter((item) => {
      if (focusFilter === 'mine') {
        if (!currentUserId || item.assigned_employee_id !== currentUserId) {
          return false;
        }
      } else if (focusFilter !== 'all') {
        const timer = computeCorrectionTimerState(item, nowMs);
        const isWaiting =
          item.status === 'awaiting_account_email' ||
          item.status === 'awaiting_verification_code' ||
          (timer.isWaitingForCustomer && !timer.isExpired);
        if (focusFilter === 'waiting_customer' && !isWaiting) return false;
        if (
          focusFilter === 'needs_staff' &&
          (isWaiting || item.queue_bucket === 'closed')
        ) {
          return false;
        }
      }

      if (!q) return true;
      const assignee = formatAssignedEmployee(item.assigned_employee_id);
      return (
        item.id.toLowerCase().includes(q) ||
        item.payment_request_id.toLowerCase().includes(q) ||
        String(item.daily_order_number).includes(q) ||
        item.daily_order_date.toLowerCase().includes(q) ||
        item.product_name.toLowerCase().includes(q) ||
        item.platform.toLowerCase().includes(q) ||
        item.status.toLowerCase().includes(q) ||
        assignee.toLowerCase().includes(q)
      );
    });
  }, [
    currentUserId,
    focusFilter,
    formatAssignedEmployee,
    items,
    nowMs,
    searchQuery,
  ]);

  useEffect(() => {
    if (!focusTarget) return;
    if (handledFocusNonceRef.current === focusTarget.nonce) return;

    const match =
      items.find((i) => i.id === focusTarget.id) ??
      initialAllItems?.find((i) => i.id === focusTarget.id) ??
      null;
    const desiredBucket = focusTarget.targetBucket ?? match?.queue_bucket;

    handledFocusNonceRef.current = focusTarget.nonce;
    setSearchQuery('');
    setFocusFilter('all');

    if (desiredBucket && desiredBucket !== bucket) {
      setBucket(desiredBucket);
      onBucketChange?.(desiredBucket);
    }

    openOrderDetail(focusTarget.id, match);
    setHighlightedId(focusTarget.id);
  }, [focusTarget, items, initialAllItems, bucket, onBucketChange, openOrderDetail]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = window.setTimeout(() => {
      setHighlightedId((prev) => (prev === highlightedId ? null : prev));
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [highlightedId]);

  const selectedRow = useMemo(() => {
    if (!effectiveSelectedOrderId) return null;
    const directMatch =
      items.find((r) => r.id === effectiveSelectedOrderId) ??
      initialAllItems?.find((r) => r.id === effectiveSelectedOrderId) ??
      null;
    if (detail && detail.shipping_order.id === effectiveSelectedOrderId) {
      return synthesizeShippingRowFromDetail(detail, directMatch);
    }
    return directMatch;
  }, [effectiveSelectedOrderId, items, initialAllItems, detail]);

  if (!caps.canViewQueue) {
    return (
      <div
        dir={dir}
        className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2"
      >
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          {td('shpPermReqTitle')}
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          {td('shpPermReqPart1')}
          <span dir="ltr" className="font-mono font-semibold text-[#111827]">
            can_handle_shipping
          </span>
          {td('shpPermReqPart2')}
          <span dir="ltr" className="font-mono font-semibold text-[#111827]">
            can_verify_email
          </span>
          {td('shpPermReqPart3')}
          <span dir="ltr" className="font-mono font-semibold text-[#111827]">
            can_verify_code
          </span>
          {td('shpPermReqPart4')}
        </p>
      </div>
    );
  }

  const currentBucketMeta =
    BUCKET_TABS.find((t) => t.id === bucket) ?? BUCKET_TABS[0];

  if (effectiveSelectedOrderId !== null) {
    if (!selectedRow) {
      return (
        <div dir={dir} className="space-y-4">
          <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => closeOrderDetail()}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{td('shpBackToQueueBtn')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void loadQueue(true);
                void loadOrderDetail(effectiveSelectedOrderId, false);
              }}
              disabled={loading || refreshing || detailLoading}
              className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  loading || refreshing || detailLoading ? 'animate-spin' : ''
                }`}
              />
              <span>{td('refresh')}</span>
            </button>
          </div>

          {(error || detailError) && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-[#B91C1C]"
            >
              {detailError || error}
            </div>
          )}

          {loading || detailLoading ? (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-2">
              <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
              <p className="text-xs text-[#6B7280]">
                {td('shpLoadingId', { id: effectiveSelectedOrderId })}
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
              <div className="space-y-1">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  {td('shpNotAvailableTitle')}
                </h2>
                <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                  {td('shpNotAvailablePrefix')}
                  <span
                    dir="ltr"
                    className="font-mono font-semibold text-[#111827]"
                  >
                    {effectiveSelectedOrderId}
                  </span>
                  {td('shpNotAvailableSuffix')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => closeOrderDetail()}
                className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                <span>{td('shpBackToQueueBtn')}</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    const row = selectedRow;
    const statusMeta = STATUS_META[row.status];
    const statusLabel = td(statusMeta.labelKey);
    const isBusy = busyOrderId === row.id;
    const isLockedByOther = Boolean(
      row.assigned_employee_id && row.assigned_employee_id !== currentUserId
    );
    const isAssignedToMe = Boolean(
      currentUserId && row.assigned_employee_id === currentUserId
    );
    const timerState = computeCorrectionTimerState(row, nowMs);
    const codeSummary = computeCodeRoundsSummary(row, detail?.code_attempts);
    const verifFlow = computeStaffVerificationFlowSummary(
      row,
      detail?.code_attempts
    );
    const rowBucketMeta =
      BUCKET_TABS.find((t) => t.id === row.queue_bucket) ?? currentBucketMeta;

    const currentWindowDisplay = verifFlow.isCodeVerified
      ? td('shipCodeResultVerified')
      : verifFlow.isThreeAttemptsExhausted
        ? td('shpExhaustedCount', {
            used: STAFF_MAX_CODE_ATTEMPTS,
            max: STAFF_MAX_CODE_ATTEMPTS,
          })
        : `${td('shpAttemptLabel', { num: verifFlow.activeAttempt })} · ${
            verifFlow.stages.find((s) => s.attempt === verifFlow.activeAttempt)
              ?.durationLabel ?? '5:00'
          }`;

    return (
      <div dir={dir} className="space-y-4">
        {/* Dedicated Full-Page Shipping Request Top Bar */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => closeOrderDetail()}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{td('shpBackToQueueBtn')}</span>
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {row.queue_bucket === 'active' && row.queue_position !== null && (
                  <span
                    dir="ltr"
                    className="font-mono text-[11px] font-bold text-[#D90429] tabular-nums"
                  >
                    {td('payFifoBadge', { pos: row.queue_position })}
                  </span>
                )}
                <span
                  dir="ltr"
                  className="font-mono text-xs font-bold text-[#111827] tabular-nums"
                >
                  {row.id}
                </span>
                <span className="font-mono text-[11px] font-semibold text-[#4B5563] tabular-nums">
                  {td('shpDailyNumberDate', {
                    num: row.daily_order_number,
                    date: row.daily_order_date,
                  })}
                </span>
                <span className={`text-xs font-bold ${statusMeta.textClass}`}>
                  {statusLabel}
                </span>
                <span className="px-2 py-0.5 rounded bg-[#F3F4F6] text-[10px] font-semibold text-[#374151]">
                  {td(rowBucketMeta.labelKey)}
                </span>
              </div>
              <h2 className="font-display text-base font-bold text-[#111827] truncate mt-0.5">
                {row.product_name}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {caps.canHandleShipping &&
              row.queue_bucket !== 'closed' &&
              isAssignedToMe && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    void runOrderMutation(row.id, async () => {
                      await claimOrExitShippingOrder({
                        shippingOrderId: row.id,
                        action: 'exit',
                      });
                      return td('shpNoticeExitedImmediate', { id: row.id });
                    })
                  }
                  className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{td('shipExitLock')}</span>
                </button>
              )}

            <button
              type="button"
              onClick={() => {
                void loadQueue(true);
                void loadOrderDetail(row.id, false);
              }}
              disabled={loading || refreshing || detailLoading}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  loading || refreshing || detailLoading ? 'animate-spin' : ''
                }`}
              />
              <span>{td('refresh')}</span>
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-[#B91C1C]"
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800"
          >
            {notice}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-4">
          {/* Operational Meta */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#6B7280]">
              <span className="font-mono font-semibold text-[#111827] tabular-nums">
                {td('shpDailyNumberDate', {
                  num: row.daily_order_number,
                  date: row.daily_order_date,
                })}
              </span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="font-mono">
                {row.payment_request_id}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {td('shipQueueEnteredLabel', {
                  dt: row.queue_entered_at
                    ? new Date(row.queue_entered_at).toLocaleString(locale)
                    : row.daily_order_date,
                })}
              </span>
            </div>
          </div>

          {/* Key Operational Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-[#FAFAFB] rounded-xl border border-black/[0.06] p-3">
            <div>
              <p className="text-[11px] text-[#6B7280]">
                {td('shipAssignedEmployeeLabel')}
              </p>
              <p className="font-semibold text-[#111827] mt-0.5 inline-flex items-center gap-1.5">
                {row.assigned_employee_id ? (
                  <Lock className="w-3.5 h-3.5 text-[#D90429]" />
                ) : (
                  <Unlock className="w-3.5 h-3.5 text-[#6B7280]" />
                )}
                <span>{formatAssignedEmployee(row.assigned_employee_id)}</span>
              </p>
            </div>

            <div>
              <p className="text-[11px] text-[#6B7280]">
                {td('shipEmailVerifLabel')}
              </p>
              <p className="font-semibold text-[#111827] mt-0.5">
                {td(EMAIL_STATUS_LABEL_KEYS[row.email_verification_status])}
              </p>
            </div>

            <div>
              <p className="text-[11px] text-[#6B7280]">
                {td('shipCodeSeqLabel')}
              </p>
              <p
                className={`font-semibold mt-0.5 tabular-nums ${
                  verifFlow.isThreeAttemptsExhausted
                    ? 'text-[#B91C1C]'
                    : verifFlow.isCodeVerified
                      ? 'text-emerald-700'
                      : 'text-[#111827]'
                }`}
              >
                {verifFlow.isThreeAttemptsExhausted
                  ? td('shpCodeSeqExhausted', { max: STAFF_MAX_CODE_ATTEMPTS })
                  : verifFlow.isCodeVerified
                    ? td('shpCodeSeqVerified', {
                        attempt: verifFlow.activeAttempt,
                        max: STAFF_MAX_CODE_ATTEMPTS,
                      })
                    : td('shpCodeSeqAttempt', {
                        attempt: verifFlow.activeAttempt,
                        max: STAFF_MAX_CODE_ATTEMPTS,
                        window: currentWindowDisplay,
                      })}
              </p>
              <p className="text-[11px] text-[#6B7280] tabular-nums">
                {td('shpDbRoundSummary', {
                  round: codeSummary.activeRound,
                  used: codeSummary.totalAttemptsUsed,
                })}
              </p>
            </div>

            <div>
              <p className="text-[11px] text-[#6B7280]">
                {td('shpQueuePassTimerLabel')}
              </p>
              <p className="font-semibold text-[#111827] mt-0.5 tabular-nums">
                {row.queue_pass_count > 0
                  ? `${td(PASS_STATUS_LABEL_KEYS[row.queue_pass_status])} (${row.queue_pass_count}x)`
                  : td('shpNoQueuePass')}
              </p>
              <StaffCorrectionTimerText
                status={row.status}
                queueBucket={row.queue_bucket}
                correctionPhase={row.correction_phase}
                correctionPhaseExpiresAt={row.correction_phase_expires_at}
                timerExpiredFlag={row.timer_expired_flag}
                variant="summary"
              />
            </div>
          </div>

          {/* Mobile-Visible Expiry Alert (Non-autonomous: awaits explicit employee decision) */}
          {timerState.isWaitingForCustomer && timerState.isExpired && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold">
                  {td('shipTimerExpiredHeadline', { status: statusLabel })}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {td('shipTimerExpiredDesc')}
                </p>
              </div>
            </div>
          )}

          {detailLoading ? (
            <div className="py-6 text-xs text-[#6B7280] flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#D90429]" />
              <span>{td('shpLoadingScopedDetail')}</span>
            </div>
          ) : detailError ? (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              {detailError}
            </div>
          ) : detail ? (() => {
            const prqMeta = prqMetaById[row.payment_request_id];
            const resolvedProductName =
              detail.payment_summary.product_name || row.product_name;
            const matchedProduct =
              productsByKey[
                `${resolvedProductName.trim().toLowerCase()}::${row.platform}`
              ] ?? null;
            const safeProductImage = sanitizeSafeImageUrl(
              matchedProduct?.image_url ?? ''
            );
            const resolvedProductType =
              detail.payment_summary.product_type ??
              row.product_type ??
              prqMeta?.product_type ??
              matchedProduct?.product_type;
            const resolvedWalletName =
              detail.payment_summary.wallet_name ||
              prqMeta?.wallet_name ||
              '—';
            const latestCodeAttempt = detail.code_attempts[0] ?? null;
            const verifiedSenderPhone =
              detail.payment_summary.verified_sender_phone_raw ||
              prqMeta?.verified_sender_phone_raw ||
              null;
            const claimedSenderPhone = prqMeta?.sender_phone_raw || null;
            const primarySenderPhone =
              verifiedSenderPhone || claimedSenderPhone;

            return (
            <div className="space-y-4">
              {/* Product Info Card */}
              <div className="rounded-2xl border border-black/[0.08] bg-[#FAFAFB] p-3.5 flex flex-col sm:flex-row sm:items-center gap-3.5">
                <div className="w-16 h-16 rounded-xl border border-black/[0.08] bg-white overflow-hidden flex items-center justify-center shrink-0">
                  {safeProductImage ? (
                    <img
                      src={safeProductImage}
                      alt={resolvedProductName}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Package className="w-6 h-6 text-[#9CA3AF]" />
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-display text-sm font-bold text-[#111827]">
                      {resolvedProductName}
                    </h4>
                    {resolvedProductType && (
                      <span className="px-2 py-0.5 rounded bg-white border border-black/[0.08] text-[10px] font-bold uppercase text-[#D90429]">
                        {resolvedProductType}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-white border border-black/[0.08] text-[10px] font-bold uppercase text-[#374151]">
                      {row.platform}
                    </span>
                    {matchedProduct?.coin_amount !== null &&
                      matchedProduct?.coin_amount !== undefined && (
                        <span className="px-2 py-0.5 rounded bg-white border border-black/[0.08] text-[10px] font-bold text-[#111827] tabular-nums">
                          {td('shpCoinsCountBadge', {
                            count: matchedProduct.coin_amount.toLocaleString(locale),
                          })}
                        </span>
                      )}
                  </div>
                  {matchedProduct?.description && (
                    <p className="text-xs text-[#4B5563] line-clamp-2">
                      {matchedProduct.description}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#6B7280]">
                    <span>
                      {td('shpPriceLabel')}{' '}
                      <strong dir="ltr" className="text-[#111827] tabular-nums">
                        {detail.payment_summary.expected_price !== null
                          ? formatUsdPrice(detail.payment_summary.expected_price)
                          : row.expected_price !== null
                            ? formatUsdPrice(row.expected_price)
                            : td('restricted')}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      {td('shpWalletLabel')}{' '}
                      <strong className="text-[#111827]">
                        {resolvedWalletName}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Highlighted Customer Email (Red), Player ID (Blue), Latest Code (Green), Payment Sender (Violet) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {/* Customer Email - RED */}
                <div className="rounded-xl border border-red-200 bg-red-50/40 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[#991B1B]">
                      {td('shpCustomerEmailTitle', {
                        status: td(
                          EMAIL_STATUS_LABEL_KEYS[
                            detail.shipping_order.email_verification_status
                          ]
                        ),
                      })}
                    </span>
                    <CopyValueButton
                      value={detail.shipping_order.customer_email}
                      label={td('shpCopyEmailLabel')}
                    />
                  </div>
                  <p
                    dir={detail.shipping_order.customer_email ? 'ltr' : undefined}
                    className="font-mono text-sm sm:text-base font-bold text-[#D90429] break-all select-all"
                  >
                    {detail.shipping_order.customer_email ??
                      td('shpEmailNotSubmittedYet')}
                  </p>
                </div>

                {/* Player ID - BLUE */}
                <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-blue-900">
                      {td('legPlayerIdLabel')}
                    </span>
                    <CopyValueButton
                      value={detail.shipping_order.player_id}
                      label={td('shpCopyPlayerIdLabel')}
                    />
                  </div>
                  <p
                    dir={detail.shipping_order.player_id ? 'ltr' : undefined}
                    className="font-mono text-sm sm:text-base font-bold text-[#2563EB] break-all select-all"
                  >
                    {detail.shipping_order.player_id ?? td('shpNotProvided')}
                  </p>
                </div>

                {/* Latest Submitted Verification Code - GREEN (Verification Code Staff / Admin only) */}
                {caps.canVerifyCode && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                        {td('shpLatestCodeCardLabel')}
                        {latestCodeAttempt
                          ? ` (#${latestCodeAttempt.global_attempt_number})`
                          : ''}
                      </span>
                      <CopyValueButton
                        value={latestCodeAttempt?.submitted_code}
                        label={td('shpCopyLatestCodeLabel')}
                      />
                    </div>
                    <p
                      dir={latestCodeAttempt ? 'ltr' : undefined}
                      className="font-mono text-base sm:text-lg font-extrabold tracking-wider text-[#16A34A] tabular-nums select-all"
                    >
                      {latestCodeAttempt
                        ? latestCodeAttempt.submitted_code
                        : td('shipNoCodeSubmitted')}
                    </p>
                    {latestCodeAttempt && (
                      <p
                        className={`text-[11px] font-semibold ${CODE_RESULT_META[latestCodeAttempt.verification_result].textClass}`}
                      >
                        {td(
                          CODE_RESULT_META[
                            latestCodeAttempt.verification_result
                          ].labelKey
                        )}
                      </p>
                    )}
                  </div>
                )}

                {/* Customer Payment Sender Number - VIOLET (Strictly Payment Role / Admin only) */}
                <div
                  className={`rounded-xl border p-3 space-y-1.5 ${
                    caps.canViewPaymentPhone
                      ? 'border-violet-200 bg-violet-50/50'
                      : 'border-black/[0.08] bg-[#F9FAFB]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wide ${
                        caps.canViewPaymentPhone
                          ? 'text-violet-900'
                          : 'text-[#6B7280]'
                      }`}
                    >
                      {td('shpCustomerPaySenderLabel')}
                    </span>
                    {caps.canViewPaymentPhone && (
                      <CopyValueButton
                        value={primarySenderPhone}
                        label={td('shpCopyPaySenderLabel')}
                      />
                    )}
                  </div>
                  {caps.canViewPaymentPhone ? (
                    <>
                      <p
                        dir={primarySenderPhone ? 'ltr' : undefined}
                        className="font-mono text-sm sm:text-base font-bold text-[#7C3AED] tabular-nums select-all"
                      >
                        {primarySenderPhone ?? td('refundNotRecorded')}
                      </p>
                      {claimedSenderPhone &&
                        verifiedSenderPhone &&
                        claimedSenderPhone !== verifiedSenderPhone && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#4B5563]">
                            <span className="font-mono">
                              {td('shpClaimedSenderPrefix')}
                              <span dir="ltr">{claimedSenderPhone}</span>
                            </span>
                            <CopyValueButton
                              value={claimedSenderPhone}
                              label={td('shpCopyClaimedSenderLabel')}
                              className="!min-h-[24px] !px-2 !text-[10px]"
                            />
                          </div>
                        )}
                    </>
                  ) : (
                    <p className="text-xs text-[#6B7280]">
                      {td('shpRestrictedPaySender')}
                    </p>
                  )}
                </div>
              </div>

              {caps.canViewInternalNotes &&
                detail.shipping_order.staff_internal_note && (
                  <p className="text-xs text-[#374151]">
                    <span className="font-semibold text-[#6B7280]">
                      {td('shpStaffInternalNotePrefix')}
                    </span>
                    {detail.shipping_order.staff_internal_note}
                  </p>
                )}

              {/* Correction Timer Cycle Overview (20s Hidden + 60s + 60s + 30s = 170s) */}
              {(timerState.hasTimerContext || row.queue_bucket === 'active') && (
                <div className="space-y-2.5 pt-2 border-t border-black/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#111827]">
                      {td('shpCorrectionCycleTitle', {
                        sec: TOTAL_CORRECTION_CYCLE_SECONDS,
                      })}
                    </p>
                    <StaffCorrectionTimerText
                      status={row.status}
                      queueBucket={row.queue_bucket}
                      correctionPhase={row.correction_phase}
                      correctionPhaseExpiresAt={row.correction_phase_expires_at}
                      timerExpiredFlag={row.timer_expired_flag}
                      variant="cycle"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    {CORRECTION_CYCLE_STAGES.map((stage, idx) => {
                      const activeStage = timerState.phase === stage.phase;
                      const stageShortLabel =
                        stage.phase === 'initial_hidden_20s'
                          ? td('shpStageInitLabel')
                          : stage.phase === 'window_1_60s'
                            ? td('shpStageWin1Label')
                            : stage.phase === 'window_2_60s'
                              ? td('shpStageWin2Label')
                              : td('shpStageFinalLabel');
                      return (
                        <div
                          key={stage.phase}
                          className={`rounded-xl border px-3 py-2 ${
                            activeStage
                              ? timerState.isExpired
                                ? 'border-red-300 bg-red-50 text-[#B91C1C]'
                                : 'border-[#D90429] bg-red-50/40 text-[#111827]'
                              : 'border-black/[0.08] bg-[#F9FAFB] text-[#6B7280]'
                          }`}
                        >
                          <p className="font-bold tabular-nums">
                            {idx + 1}. {stageShortLabel}
                          </p>
                          <p className="text-[10px] mt-0.5">
                            {stage.isHidden
                              ? td('shpStageHidden')
                              : td('shpStageVisible')}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Synced 3-Attempt Verification Flow (5m -> 5m -> 2m) + Legacy DB Rounds */}
              <div className="space-y-3 pt-2 border-t border-black/[0.06]">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#111827]">
                      {td('shpVerifSeqTitle')}
                    </p>
                    <p className="text-[11px] font-semibold text-[#374151] tabular-nums">
                      {currentWindowDisplay}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] tabular-nums">
                    {verifFlow.stages.map((stg) => (
                      <div
                        key={stg.attempt}
                        className={`rounded-xl border px-3 py-2 ${
                          stg.state === 'verified'
                            ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                            : stg.state === 'active_pending'
                              ? 'border-blue-300 bg-blue-50/70 text-blue-900'
                              : stg.state === 'active_waiting'
                                ? 'border-[#D90429] bg-red-50/40 text-[#111827]'
                                : stg.state === 'done_failed'
                                  ? 'border-red-200 bg-red-50/60 text-[#B91C1C]'
                                  : 'border-black/[0.06] bg-white text-[#6B7280]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold">
                            {td('shpAttemptLabel', { num: stg.attempt })}
                          </span>
                          <span dir="ltr" className="font-mono font-bold">
                            {stg.durationLabel}
                          </span>
                        </div>
                        <p className="text-[10.5px] mt-0.5">
                          {stg.state === 'verified'
                            ? td('legBtnVerifiedSuccess')
                            : stg.state === 'active_pending'
                              ? td('shpStagePendingReview')
                              : stg.state === 'active_waiting'
                                ? td('shpStageCurrentActive')
                                : stg.state === 'done_failed'
                                  ? td('legBtnNotVerified')
                                  : td('shpStageUpcoming')}
                        </p>
                      </div>
                    ))}
                  </div>

                  {verifFlow.isThreeAttemptsExhausted && (
                    <p className="text-xs font-bold text-[#B91C1C]">
                      {td('shpVerifExhaustedBanner')}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.05]">
                  <p className="text-xs font-bold text-[#111827]">
                    {td('shpLiveDbRoundsTitle')}
                  </p>
                  <p className="text-[11px] text-[#6B7280] tabular-nums">
                    {td('shpLiveDbRoundsSummary', {
                      round: codeSummary.activeRound,
                      used: codeSummary.roundAttemptsUsed,
                      max: codeSummary.roundMaxAttempts,
                      left: codeSummary.roundAttemptsRemaining,
                      totalUsed: codeSummary.totalAttemptsUsed,
                      totalMax: TOTAL_MAX_CODE_ATTEMPTS,
                      totalLeft: codeSummary.totalAttemptsRemaining,
                    })}
                  </p>
                </div>

                <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 text-[11px] tabular-nums">
                  {[1, 2, 3].map((rnd) => {
                    const rndMax = rnd === 3 ? 2 : 5;
                    const rndUsed =
                      rnd === 1
                        ? Math.min(5, codeSummary.totalAttemptsUsed)
                        : rnd === 2
                          ? Math.min(
                              5,
                              Math.max(0, codeSummary.totalAttemptsUsed - 5)
                            )
                          : Math.min(
                              2,
                              Math.max(0, codeSummary.totalAttemptsUsed - 10)
                            );
                    const isCurrent = codeSummary.activeRound === rnd;
                    const isDone =
                      codeSummary.activeRound > rnd ||
                      (isCurrent && rndUsed >= rndMax);
                    return (
                      <div
                        key={rnd}
                        className={`rounded-xl border px-3 py-2 ${
                          isCurrent
                            ? 'border-[#D90429] bg-red-50/30 text-[#111827]'
                            : isDone
                              ? 'border-black/[0.08] bg-[#F9FAFB] text-[#374151]'
                              : 'border-black/[0.06] bg-white text-[#6B7280]'
                        }`}
                      >
                        <p className="font-bold">
                          {td('shpRoundNum', { rnd })}
                        </p>
                        <p className="mt-0.5">
                          {td('shpRoundUsedLeft', {
                            used: rndUsed,
                            max: rndMax,
                            left: Math.max(0, rndMax - rndUsed),
                          })}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {codeSummary.all12AttemptsExhausted && (
                  <p className="text-xs font-bold text-[#B91C1C]">
                    {td('shpAll12Exhausted')}
                  </p>
                )}

                {caps.canVerifyCode &&
                  (detail.code_attempts.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">
                      {td('shpNoCodeSubmittedYet')}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-start text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-black/[0.08] text-[11px] text-[#6B7280]">
                            <th className="py-1.5 pe-3 font-semibold">#</th>
                            <th className="py-1.5 pe-3 font-semibold">
                              {td('shpColInRound')}
                            </th>
                            <th className="py-1.5 pe-3 font-semibold">
                              {td('shpColSubmittedCode')}
                            </th>
                            <th className="py-1.5 pe-3 font-semibold">
                              {td('shipColResult')}
                            </th>
                            <th className="py-1.5 font-semibold">
                              {td('shpColSubmittedAt')}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.05]">
                          {detail.code_attempts.map((attempt) => {
                            const resMeta =
                              CODE_RESULT_META[attempt.verification_result];
                            return (
                              <tr key={attempt.id}>
                                <td className="py-2 pe-3 font-mono font-bold text-[#111827] tabular-nums">
                                  #{attempt.global_attempt_number}
                                </td>
                                <td className="py-2 pe-3 font-mono text-[#374151] tabular-nums">
                                  {attempt.attempt_number_in_round}
                                </td>
                                <td className="py-2 pe-3">
                                  <div className="inline-flex items-center gap-2">
                                    <span
                                      dir="ltr"
                                      className="font-mono font-bold tabular-nums text-[#16A34A]"
                                    >
                                      {attempt.submitted_code}
                                    </span>
                                    <CopyValueButton
                                      value={attempt.submitted_code}
                                      label={td('shpCopyCodeNumberLabel', {
                                        num: attempt.global_attempt_number,
                                      })}
                                      className="!min-h-[24px] !px-2 !text-[10px]"
                                    />
                                  </div>
                                </td>
                                <td
                                  className={`py-2 pe-3 font-semibold ${resMeta.textClass}`}
                                >
                                  {td(resMeta.labelKey)}
                                </td>
                                <td className="py-2 text-[#6B7280] tabular-nums whitespace-nowrap">
                                  {new Date(
                                    attempt.submitted_at
                                  ).toLocaleString(locale)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}
              </div>

              {/* Action Note Input (shared for note/audit reason across shipping actions) */}
              {row.queue_bucket !== 'closed' && (
                <div className="space-y-1.5 pt-2 border-t border-black/[0.06]">
                  <label className="block text-[11px] font-semibold text-[#374151]">
                    {td('shpActionNoteLabel')}
                  </label>
                  <input
                    type="text"
                    enterKeyHint="done"
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder={td('shpActionNoteHintPlaceholder')}
                    className="w-full min-h-[42px] px-3.5 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                  />
                </div>
              )}

              {/* Action Controls */}
              {row.queue_bucket !== 'closed' && (
                <div className="space-y-3">
                  {/* Lock Warning if another employee holds the order */}
                  {isLockedByOther && !isAdmin && (
                    <p className="text-xs text-amber-700 font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        {td('shpLockedOtherWarn', {
                          name: formatAssignedEmployee(row.assigned_employee_id),
                        })}
                      </span>
                    </p>
                  )}

                  {/* Primary Workflow Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Claim / Exit */}
                    {caps.canHandleShipping &&
                      (!isAssignedToMe ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runOrderMutation(row.id, async () => {
                              await claimOrExitShippingOrder({
                                shippingOrderId: row.id,
                                action: 'claim',
                              });
                              return td('shpNoticeClaimedId', { id: row.id });
                            })
                          }
                          className="min-h-[44px] px-4 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Lock className="w-4 h-4" />
                          <span>
                            {row.assigned_employee_id
                              ? td('shpBtnReclaimLock')
                              : td('shpBtnClaimOrder')}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runOrderMutation(row.id, async () => {
                              await claimOrExitShippingOrder({
                                shippingOrderId: row.id,
                                action: 'exit',
                              });
                              return td('shpNoticeReleasedLockId', {
                                id: row.id,
                              });
                            })
                          }
                          className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Unlock className="w-4 h-4" />
                          <span>{td('shipExitLock')}</span>
                        </button>
                      ))}

                    {isAdmin && row.assigned_employee_id && !isAssignedToMe && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runOrderMutation(row.id, async () => {
                            await claimOrExitShippingOrder({
                              shippingOrderId: row.id,
                              action: 'exit',
                            });
                            return td('shpNoticeClearedLockId', { id: row.id });
                          })
                        }
                        className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Unlock className="w-4 h-4" />
                        <span>{td('shpBtnClearLock')}</span>
                      </button>
                    )}

                    {/* Email Verification */}
                    {caps.canVerifyEmail &&
                      row.queue_bucket === 'active' &&
                      row.status === 'verifying_account_email' &&
                      !timerState.isLateActionBlocked &&
                      (isAdmin || !isLockedByOther) && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runOrderMutation(row.id, async () => {
                                await verifyCustomerEmail({
                                  shippingOrderId: row.id,
                                  decision: 'verified_successfully',
                                  note: actionNote,
                                });
                                return td('shpNoticeEmailVerifiedRound1', {
                                  id: row.id,
                                });
                              })
                            }
                            className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <MailCheck className="w-4 h-4" />
                            <span>{td('shipEmailVerifyAction')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runOrderMutation(row.id, async () => {
                                await verifyCustomerEmail({
                                  shippingOrderId: row.id,
                                  decision: 'not_verified',
                                  note: actionNote,
                                });
                                return td('shpNoticeEmailNotVerified20s', {
                                  id: row.id,
                                });
                              })
                            }
                            className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>{td('shpBtnEmailNotVerified')}</span>
                          </button>
                        </>
                      )}

                    {/* Code Attempt Verification (UI guarded to max 3 attempts) */}
                    {caps.canVerifyCode &&
                      verifFlow.canReviewPendingCode &&
                      !timerState.isLateActionBlocked &&
                      (isAdmin || !isLockedByOther) && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runOrderMutation(row.id, async () => {
                                await verifyCodeAttempt({
                                  shippingOrderId: row.id,
                                  decision: 'verified_successfully',
                                  note: actionNote,
                                });
                                return td('shpNoticeCodeVerifiedReady', {
                                  id: row.id,
                                });
                              })
                            }
                            className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <KeyRound className="w-4 h-4" />
                            <span>{td('shipCodeVerifyAction')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runOrderMutation(row.id, async () => {
                                await verifyCodeAttempt({
                                  shippingOrderId: row.id,
                                  decision: 'not_verified',
                                  note: actionNote,
                                });
                                return td('shpNoticeCodeInvalid', {
                                  id: row.id,
                                });
                              })
                            }
                            className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>{td('shpBtnCodeNotVerified')}</span>
                          </button>
                        </>
                      )}

                    {caps.canVerifyCode &&
                      row.queue_bucket === 'active' &&
                      row.status === 'verifying_code' &&
                      !verifFlow.canReviewPendingCode && (
                        <span className="text-xs font-bold text-[#B91C1C]">
                          {td('shpBlocked3AttemptLimit')}
                        </span>
                      )}

                    {/* Open Next Code Round (5 + 5 + 2 — explicit employee decision only) */}
                    {caps.canVerifyCode &&
                      codeSummary.canOpenNextRound &&
                      codeSummary.nextRoundNumber !== null &&
                      (isAdmin || !isLockedByOther) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runOrderMutation(row.id, async () => {
                              const res = await openNextCodeRound({
                                shippingOrderId: row.id,
                                note: actionNote,
                              });
                              const hadExpiredWindow =
                                timerState.expiresAtMs !== null &&
                                Date.now() >= timerState.expiresAtMs;
                              return hadExpiredWindow
                                ? td('shpNoticeOpenedRoundTimer', {
                                    round: res.active_code_round,
                                    max: res.max_attempts,
                                    id: row.id,
                                  })
                                : td('shpNoticeOpenedRoundReady', {
                                    round: res.active_code_round,
                                    max: res.max_attempts,
                                    id: row.id,
                                  });
                            })
                          }
                          className="min-h-[44px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <KeyRound className="w-4 h-4" />
                          <span>
                            {td('shpBtnOpenRound', {
                              round: codeSummary.nextRoundNumber,
                              max: codeSummary.nextRoundMaxAttempts,
                            })}
                          </span>
                        </button>
                      )}

                    {/* Complete Top-Up */}
                    {caps.canHandleShipping &&
                      row.queue_bucket === 'active' &&
                      row.status === 'topup_in_progress' &&
                      (isAdmin || !isLockedByOther) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runOrderMutation(
                              row.id,
                              async () => {
                                await completeShippingOrder({
                                  shippingOrderId: row.id,
                                  note: actionNote,
                                });
                                return td('shpNoticeCompletedClosed', {
                                  id: row.id,
                                });
                              },
                              true
                            )
                          }
                          className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <PackageCheck className="w-4 h-4" />
                          <span>{td('shpBtnCompleteTopup')}</span>
                        </button>
                      )}

                    {/* Manual Flag Expired Timer Fallback */}
                    {timerState.needsServerExpiryFlag && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runOrderMutation(row.id, async () => {
                            await flagExpiredCorrectionTimer(row.id);
                            return td('shpNoticeFlaggedExpired', {
                              id: row.id,
                            });
                          })
                        }
                        className="min-h-[44px] px-4 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Clock className="w-4 h-4" />
                        <span>{td('shpBtnSyncExpired')}</span>
                      </button>
                    )}
                  </div>

                  {/* Correction Window Selector */}
                  {caps.canHandleShipping &&
                    row.queue_bucket === 'active' &&
                    (isAdmin || !isLockedByOther) &&
                    (row.status === 'email_not_verified' ||
                      row.status === 'code_not_verified' ||
                      row.correction_phase !== 'none') && (() => {
                      const availablePhases =
                        getAvailableCorrectionWindowPhases(row.correction_phase);
                      const activePhaseRunning =
                        row.correction_phase !== 'none' &&
                        timerState.isWaitingForCustomer &&
                        !timerState.isExpired;
                      const effectiveWindowPhase = availablePhases.includes(
                        selectedWindowPhase
                      )
                        ? selectedWindowPhase
                        : availablePhases[0] ?? null;

                      if (!effectiveWindowPhase) {
                        return (
                          <div className="pt-2 border-t border-black/[0.06] text-xs text-[#6B7280]">
                            {row.correction_phase === 'expired_awaiting_staff'
                              ? td('shpTimerEndedHint')
                              : td('shpFinalWindowHint')}
                          </div>
                        );
                      }

                      return (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
                          <select
                            aria-label={td('shpTimerPhaseAria')}
                            value={effectiveWindowPhase}
                            disabled={activePhaseRunning || isBusy}
                            onChange={(e) =>
                              setSelectedWindowPhase(
                                e.target.value as CorrectionWindowPhase
                              )
                            }
                            className="w-full sm:w-auto min-h-[44px] px-3 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429] disabled:opacity-50"
                          >
                            {availablePhases.map((phase) => (
                              <option key={phase} value={phase}>
                                {td(CORRECTION_PHASE_LABEL_KEYS[phase])}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={isBusy || activePhaseRunning}
                            onClick={() =>
                              void runOrderMutation(row.id, async () => {
                                await setCorrectionWindow({
                                  shippingOrderId: row.id,
                                  phase: effectiveWindowPhase,
                                });
                                return td('shpNoticeStartedPhase', {
                                  phase: td(
                                    CORRECTION_PHASE_LABEL_KEYS[
                                      effectiveWindowPhase
                                    ]
                                  ),
                                  id: row.id,
                                });
                              })
                            }
                            className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Clock className="w-4 h-4" />
                            <span>
                              {activePhaseRunning
                                ? td('shpBtnWaitTimer')
                                : td('shpBtnStartTimer')}
                            </span>
                          </button>
                        </div>
                      );
                    })()}

                  {/* Queue Transition Controls */}
                  {caps.canHandleShipping &&
                    row.status !== 'completed' &&
                    row.status !== 'refunded' &&
                    (isAdmin || !isLockedByOther) && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
                        {row.queue_bucket === 'active' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderMutation(row.id, async () => {
                                  await manageShippingQueue({
                                    shippingOrderId: row.id,
                                    action: 'mark_passed',
                                    note: actionNote,
                                  });
                                  return td('shipNoticeMarkedPassed', {
                                    id: row.id,
                                  });
                                })
                              }
                              className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{td('shipMarkPassedBtn')}</span>
                            </button>

                            {(row.queue_pass_status === 'passed_once' ||
                              row.queue_pass_status === 'new_number_requested' ||
                              row.queue_pass_status === 'passed_again') && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void runOrderMutation(row.id, async () => {
                                    await manageShippingQueue({
                                      shippingOrderId: row.id,
                                      action: 'requeue_passed_to_end',
                                      note: actionNote,
                                    });
                                    return td('shipNoticeRequeued', {
                                      id: row.id,
                                    });
                                  })
                                }
                                className="min-h-[44px] px-3.5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{td('shipRequeuePassedBtn')}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderMutation(
                                  row.id,
                                  async () => {
                                    await manageShippingQueue({
                                      shippingOrderId: row.id,
                                      action: 'move_to_frozen',
                                      note: actionNote,
                                    });
                                    return td('shipNoticeMovedFrozen', {
                                      id: row.id,
                                    });
                                  },
                                  true
                                )
                              }
                              className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                            >
                              {td('shipMoveFrozenBtn')}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderMutation(
                                  row.id,
                                  async () => {
                                    await manageShippingQueue({
                                      shippingOrderId: row.id,
                                      action: 'move_to_incomplete',
                                      note: actionNote,
                                    });
                                    return td('shipNoticeMovedIncomplete', {
                                      id: row.id,
                                    });
                                  },
                                  true
                                )
                              }
                              className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                            >
                              {td('shipMoveIncompleteBtn')}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderMutation(
                                  row.id,
                                  async () => {
                                    await manageShippingQueue({
                                      shippingOrderId: row.id,
                                      action: 'escalate_to_support',
                                      note: actionNote,
                                    });
                                    return td('shipNoticeEscalated', {
                                      id: row.id,
                                    });
                                  },
                                  true
                                )
                              }
                              className="min-h-[44px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-bold text-[#B91C1C] disabled:opacity-50"
                            >
                              {td('shipEscalateSupportBtn')}
                            </button>
                          </>
                        )}

                        {(row.queue_bucket === 'frozen' ||
                          row.queue_bucket === 'incomplete' ||
                          row.queue_bucket === 'support') && (() => {
                          const hasVerifiedCode =
                            row.email_verification_status ===
                              'verified_successfully' &&
                            (row.status === 'topup_in_progress' ||
                              detail.code_attempts.some(
                                (a) =>
                                  a.verification_result ===
                                  'verified_successfully'
                              ));

                          const allowedResumeOptions =
                            RESUME_STATUS_OPTIONS.filter((opt) => {
                              if (
                                opt.value === '' ||
                                opt.value === 'queued_for_shipping'
                              ) {
                                return true;
                              }
                              if (opt.value === 'awaiting_account_email') {
                                return (
                                  row.email_verification_status !==
                                  'verified_successfully'
                                );
                              }
                              if (opt.value === 'awaiting_verification_code') {
                                return (
                                  row.email_verification_status ===
                                    'verified_successfully' &&
                                  row.active_code_round >= 1
                                );
                              }
                              if (opt.value === 'topup_in_progress') {
                                return hasVerifiedCode;
                              }
                              return false;
                            });

                          const effectiveResumeStatus =
                            allowedResumeOptions.some(
                              (o) => o.value === resumeTargetStatus
                            )
                              ? resumeTargetStatus
                              : '';

                          return (
                            <div className="flex flex-wrap items-center gap-2 w-full">
                              <select
                                aria-label={td('shipResumeTargetAria')}
                                value={effectiveResumeStatus}
                                onChange={(e) =>
                                  setResumeTargetStatus(
                                    e.target.value as
                                      | ''
                                      | ResumeTargetShippingStatus
                                  )
                                }
                                className="w-full sm:w-auto min-h-[44px] px-3 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                              >
                                {allowedResumeOptions.map((opt) => (
                                  <option
                                    key={opt.value || 'auto'}
                                    value={opt.value}
                                  >
                                    {td(opt.labelKey)}
                                  </option>
                                ))}
                              </select>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void runOrderMutation(
                                    row.id,
                                    async () => {
                                      const res = await manageShippingQueue({
                                        shippingOrderId: row.id,
                                        action: 'resume_to_active',
                                        resumeToStatus:
                                          effectiveResumeStatus || null,
                                        note: actionNote,
                                      });
                                      const resumedStatusLabel =
                                        res.status in STATUS_META
                                          ? td(
                                              STATUS_META[
                                                res.status as ShippingOrderStatus
                                              ].labelKey
                                            )
                                          : res.status;
                                      return td('shipNoticeResumed', {
                                        id: res.shipping_order_id,
                                        dailyNumber: res.daily_order_number,
                                        status: resumedStatusLabel,
                                      });
                                    },
                                    true
                                  )
                                }
                                className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <Truck className="w-4 h-4" />
                                <span>{td('shipResumeActiveBtn')}</span>
                              </button>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                </div>
              )}
            </div>
            );
          })() : (
            <p className="text-xs text-[#6B7280]">
              {td('shipDetailsUnavailable')}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir={dir} className="space-y-4">
      {/* Header, Bucket Tabs & Search */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              {td('shipQueueTitle')}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              {td('shipInboxSubtitle', {
                bucketLabel: td(currentBucketMeta.labelKey),
                bucketDesc: td(currentBucketMeta.descriptionKey),
                count: items.length,
                orderWord:
                  items.length === 1
                    ? td('shipOrderWordSingular')
                    : td('shipOrderWordPlural'),
              })}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadQueue(true)}
            disabled={loading || refreshing}
            className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loading || refreshing ? 'animate-spin' : ''
              }`}
            />
            <span>{td('shipRefreshQueue')}</span>
          </button>
        </div>

        {/* Queue Bucket Tabs (Scrollable on Mobile) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {BUCKET_TABS.map((tab) => {
            const active = bucket === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => selectBucketTab(tab.id)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-[#F9FAFB] text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                <span>{td(tab.labelKey)}</span>
                {active && (
                  <span className="tabular-nums text-white/90">
                    ({items.length})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Quick Focus Filter Tabs (Move between ready & waiting orders cleanly) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {FOCUS_FILTERS.map((flt) => {
            const active = focusFilter === flt.id;
            return (
              <button
                key={flt.id}
                type="button"
                onClick={() => setFocusFilter(flt.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                <span>{td(flt.labelKey)}</span>
                <span
                  className={`tabular-nums ${
                    active ? 'text-white/85' : 'text-[#6B7280]'
                  }`}
                >
                  ({focusCounts[flt.id]})
                </span>
              </button>
            );
          })}
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#6B7280] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            enterKeyHint="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            placeholder={td('shipSearchPlaceholder')}
            className="w-full min-h-[42px] ps-10 pe-3.5 rounded-xl border border-black/[0.1] bg-[#F9FAFB] focus:bg-white text-base sm:text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#D90429]"
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800"
        >
          {notice}
        </div>
      )}

      {/* Shipping Orders List */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-4 divide-y divide-black/[0.06]">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="py-4 space-y-2.5 animate-pulse">
                <div className="h-4 w-48 bg-gray-200 rounded" />
                <div className="h-3.5 w-72 bg-gray-100 rounded" />
                <div className="h-3.5 w-60 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Truck className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              {td('shipEmptyTitle', {
                bucket: td(currentBucketMeta.labelKey),
              })}
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? td('shipEmptySearchHint')
                : td('shipEmptyDefaultHint')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.07]">
            {filteredItems.map((row, idx) => {
              const displayNumber = idx + 1;
              const statusMeta = STATUS_META[row.status];
              const isHighlighted = highlightedId === row.id;
              const needsStaff = isShippingItemNeedsStaffAction(row, nowMs);

              const timerState = computeCorrectionTimerState(row, nowMs);
              const verifFlow = computeStaffVerificationFlowSummary(row);
              const rowWindowLabel = `${td('shpAttemptLabel', {
                num: verifFlow.activeAttempt,
              })} · ${
                verifFlow.stages.find((s) => s.attempt === verifFlow.activeAttempt)
                  ?.durationLabel ?? '5:00'
              }`;

              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => openOrderDetail(row.id, row)}
                  className={`w-full min-h-[62px] px-3 sm:px-4 py-3 text-start flex items-center gap-2.5 sm:gap-3 transition-colors ${
                    isHighlighted
                      ? 'bg-red-50/40 ring-1 ring-inset ring-[#D90429]/30'
                      : 'bg-white hover:bg-[#FAFAFB]'
                  }`}
                >
                  {/* Sequential Number Identifier */}
                  <span className="w-7 h-7 rounded-lg border border-black/[0.08] bg-[#F9FAFB] text-xs font-mono font-bold text-[#111827] flex items-center justify-center shrink-0 tabular-nums">
                    {displayNumber}
                  </span>

                  {/* Summary */}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      {needsStaff && (
                        <span
                          aria-label={td('shipListNeedsStaffAria')}
                          className="w-2 h-2 rounded-full bg-[#D90429] shrink-0"
                        />
                      )}
                      {row.queue_bucket === 'active' &&
                        row.queue_position !== null && (
                          <span
                            dir="ltr"
                            className="font-mono text-[11px] font-bold text-[#D90429] tabular-nums"
                          >
                            {td('payFifoBadge', { pos: row.queue_position })}
                          </span>
                        )}
                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums ${
                          needsStaff
                            ? 'font-bold text-[#111827]'
                            : 'font-semibold text-[#374151]'
                        }`}
                      >
                        {row.id}
                      </span>
                      <span
                        dir="ltr"
                        className="font-mono text-[11px] font-semibold text-[#4B5563] tabular-nums"
                      >
                        #{row.daily_order_number}
                      </span>
                      <span
                        className={`truncate ${
                          needsStaff
                            ? 'font-display font-bold text-[#111827]'
                            : 'font-semibold text-[#374151]'
                        }`}
                      >
                        {row.product_name}
                      </span>
                      <span className="text-[11px] uppercase font-semibold text-[#6B7280]">
                        {row.platform}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7280] truncate">
                      <span>
                        {row.assigned_employee_id ? (
                          <span className="font-semibold text-[#111827]">
                            {formatAssignedEmployee(row.assigned_employee_id)}
                          </span>
                        ) : (
                          td('unassigned')
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {td('shipListEmailPrefix', {
                          status: td(
                            EMAIL_STATUS_LABEL_KEYS[
                              row.email_verification_status
                            ]
                          ),
                        })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {verifFlow.isThreeAttemptsExhausted
                          ? td('shipListCode3Failed')
                          : verifFlow.isCodeVerified
                            ? td('shipListCodeVerified')
                            : td('shipCodeAttemptLabel', {
                                attempt: verifFlow.activeAttempt,
                                max: STAFF_MAX_CODE_ATTEMPTS,
                                window: rowWindowLabel,
                              })}
                      </span>
                      {timerState.isWaitingForCustomer &&
                        timerState.isExpired && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-[#B91C1C]">
                              {td('shipListTimerExpired')}
                            </span>
                          </>
                        )}
                    </div>
                  </div>

                  {/* Right Price, Status & Timestamp */}
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-end space-y-0.5">
                      <div className="flex items-center justify-end gap-2">
                        <span
                          dir="ltr"
                          className="font-display text-xs sm:text-sm font-extrabold text-[#111827] tabular-nums"
                        >
                          {row.expected_price !== null
                            ? formatUsdPrice(row.expected_price)
                            : td('restricted')}
                        </span>
                        <span
                          className={`hidden sm:inline-block text-[11px] font-bold ${statusMeta.textClass}`}
                        >
                          {td(statusMeta.labelKey)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B7280] tabular-nums">
                        {formatShortTimestamp(
                          row.queue_entered_at || row.created_at,
                          locale
                        )}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#9CA3AF] rtl:rotate-180" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
