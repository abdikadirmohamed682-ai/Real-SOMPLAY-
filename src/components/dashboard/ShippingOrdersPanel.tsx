import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  KeyRound,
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
  onQueueMutated?: () => void | Promise<void>;
}

const BUCKET_TABS: Array<{
  id: ShippingQueueBucket;
  label: string;
  description: string;
}> = [
  { id: 'active', label: 'Active Queue', description: 'FIFO oldest first' },
  { id: 'frozen', label: 'Frozen', description: 'Held by staff' },
  {
    id: 'incomplete',
    label: 'Incomplete',
    description: 'Pending customer info',
  },
  { id: 'support', label: 'Support', description: 'Escalated cases' },
  { id: 'closed', label: 'Closed', description: 'Completed & refunded' },
];

const STATUS_META: Record<
  ShippingOrderStatus,
  { label: string; textClass: string }
> = {
  queued_for_shipping: {
    label: 'Queued for Shipping',
    textClass: 'text-[#111827]',
  },
  awaiting_account_email: {
    label: 'Awaiting Account Email',
    textClass: 'text-amber-700',
  },
  verifying_account_email: {
    label: 'Verifying Account Email',
    textClass: 'text-blue-700',
  },
  email_not_verified: {
    label: 'Email Not Verified',
    textClass: 'text-[#B91C1C]',
  },
  awaiting_verification_code: {
    label: 'Awaiting Verification Code',
    textClass: 'text-amber-700',
  },
  verifying_code: {
    label: 'Verifying Code',
    textClass: 'text-blue-700',
  },
  code_not_verified: {
    label: 'Code Not Verified',
    textClass: 'text-[#B91C1C]',
  },
  topup_in_progress: {
    label: 'Top-Up in Progress',
    textClass: 'text-emerald-700',
  },
  completed: {
    label: 'Completed',
    textClass: 'text-emerald-700',
  },
  frozen_by_staff: {
    label: 'Frozen by Staff',
    textClass: 'text-amber-700',
  },
  incomplete_order: {
    label: 'Incomplete Order',
    textClass: 'text-amber-700',
  },
  escalated_to_support: {
    label: 'Escalated to Support',
    textClass: 'text-[#B91C1C]',
  },
  refund_pending: {
    label: 'Refund Pending',
    textClass: 'text-amber-700',
  },
  refunded: {
    label: 'Refunded',
    textClass: 'text-[#6B7280]',
  },
  refund_rejected: {
    label: 'Refund Rejected',
    textClass: 'text-[#B91C1C]',
  },
};

const EMAIL_STATUS_LABELS: Record<EmailVerificationStatus, string> = {
  not_submitted: 'Not Submitted',
  pending_employee_check: 'Pending Review',
  verified_successfully: 'Verified',
  not_verified: 'Not Verified',
};

const PASS_STATUS_LABELS: Record<QueuePassStatus, string> = {
  none: 'Normal FIFO',
  passed_once: 'Passed Once',
  new_number_requested: 'New Number Requested',
  passed_again: 'Passed Again',
  resolved: 'Requeued & Resolved',
};

const CORRECTION_PHASE_LABELS: Record<CorrectionPhase, string> = {
  none: 'None',
  initial_hidden_20s: 'Initial Delay (20s)',
  window_1_60s: 'Correction Window 1 (60s)',
  window_2_60s: 'Correction Window 2 (60s)',
  final_window_30s: 'Final Correction Window (30s)',
  expired_awaiting_staff: 'Timer Expired · Awaiting Staff Decision',
};

const CODE_RESULT_META: Record<
  CodeAttemptVerificationResult,
  { label: string; textClass: string }
> = {
  pending_employee_review: {
    label: 'Pending Review',
    textClass: 'text-blue-700',
  },
  verified_successfully: {
    label: 'Verified Successfully',
    textClass: 'text-emerald-700',
  },
  not_verified: {
    label: 'Not Verified',
    textClass: 'text-[#B91C1C]',
  },
  rejected_expired: {
    label: 'Rejected (Expired)',
    textClass: 'text-[#B91C1C]',
  },
};

const RESUME_STATUS_OPTIONS: Array<{
  value: '' | ResumeTargetShippingStatus;
  label: string;
}> = [
  { value: '', label: 'Auto (Based on verification progress)' },
  { value: 'queued_for_shipping', label: 'Queued for Shipping' },
  { value: 'awaiting_account_email', label: 'Awaiting Account Email' },
  { value: 'awaiting_verification_code', label: 'Awaiting Verification Code' },
  { value: 'topup_in_progress', label: 'Top-Up in Progress' },
];

type QueueFocusFilter = 'all' | 'needs_staff' | 'waiting_customer' | 'mine';

const FOCUS_FILTERS: Array<{ id: QueueFocusFilter; label: string }> = [
  { id: 'all', label: 'All in Bucket' },
  { id: 'needs_staff', label: 'Needs Staff Action' },
  { id: 'waiting_customer', label: 'Waiting Customer / Timer' },
  { id: 'mine', label: 'Locked by Me' },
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
        {CORRECTION_PHASE_LABELS[timerState.phase]}
        {timerState.isWaitingForCustomer &&
          timerState.remainingSeconds !== null &&
          !timerState.isExpired &&
          ` · ${timerState.remainingSeconds}s left`}
        {timerState.isExpired && ' · EXPIRED'}
      </p>
    );
  }

  return (
    <p className="text-[11px] text-[#6B7280] tabular-nums">
      {timerState.phase === 'none'
        ? 'No active correction timer'
        : CORRECTION_PHASE_LABELS[timerState.phase]}
      {timerState.isWaitingForCustomer &&
        timerState.remainingSeconds !== null &&
        !timerState.isExpired &&
        ` · ${timerState.remainingSeconds}s / ${timerState.phaseDurationSeconds ?? ''}s left`}
      {timerState.isExpired && ' · Synced Expired'}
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
  onQueueMutated,
}: ShippingOrdersPanelProps) {
  const caps = useMemo(
    () => getShippingCapabilities(isAdmin, permissions),
    [isAdmin, permissions]
  );

  const [bucket, setBucket] = useState<ShippingQueueBucket>('active');
  const [focusFilter, setFocusFilter] = useState<QueueFocusFilter>('all');
  const [items, setItems] = useState<ShippingQueueItem[]>(() =>
    hasExternalInitialItems
      ? (initialAllItems ?? [])
          .filter((r) => r.queue_bucket === 'active')
          .slice(0, 150)
      : []
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialItems);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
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
  const selectedOrderIdRef = useRef<string | null>(selectedOrderId);
  selectedOrderIdRef.current = selectedOrderId;
  const productsMetadataLoadedRef = useRef(false);
  const paymentsMetadataLoadedRef = useRef(false);
  const skipInitialQueueRpcRef = useRef(hasExternalInitialItems);
  const hasExternalProducts = externalProducts !== undefined;
  const hasExternalPayments = externalPaymentRequests !== undefined;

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
      if (!assignedId) return 'Unassigned';
      if (currentUserId && assignedId === currentUserId) {
        return 'You (Locked)';
      }
      return (
        employeeNameById.get(assignedId) ?? `Staff (${assignedId.slice(0, 8)})`
      );
    },
    [currentUserId, employeeNameById]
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
          setItems(rows);
          const openId = selectedOrderIdRef.current;
          if (openId && !rows.some((r) => r.id === openId)) {
            setSelectedOrderId(null);
            setDetail(null);
            setDetailError(null);
            setNotice((prev) =>
              prev ?? `Order ${openId} moved out of the current queue view.`
            );
          }
        }
      } catch (err) {
        setError(
          toReadableShippingError(err, 'Unable to load Shipping Orders queue.')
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
              'Unable to load shipping order details.'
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
    setSelectedOrderId(null);
    setDetail(null);
    setDetailError(null);
    setActionNote('');
    setResumeTargetStatus('');
    setFocusFilter('all');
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
    () => items.find((i) => i.id === selectedOrderId)?.correction_phase ?? null,
    [items, selectedOrderId]
  );

  useEffect(() => {
    if (!selectedRowPhase) return;
    const nextPhase = getNextCorrectionWindowPhase(selectedRowPhase);
    if (nextPhase) {
      setSelectedWindowPhase(nextPhase);
    }
  }, [selectedRowPhase]);

  const handleToggleSelectOrder = (row: ShippingQueueItem) => {
    if (selectedOrderId === row.id) {
      setSelectedOrderId(null);
      setDetail(null);
      setDetailError(null);
      return;
    }
    setSelectedOrderId(row.id);
    setDetail(null);
    setDetailError(null);
    setActionNote('');
    setResumeTargetStatus('');
    setSelectedWindowPhase(
      getNextCorrectionWindowPhase(row.correction_phase) ?? 'window_1_60s'
    );
    void loadOrderDetail(row.id);
  };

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
        setSelectedOrderId(null);
        setDetail(null);
      }
      await loadQueue(true);
      if (!movedBuckets && selectedOrderIdRef.current === orderId) {
        await loadOrderDetail(orderId, true);
      }
      await onQueueMutated?.();
    } catch (err) {
      setError(
        toReadableShippingError(err, 'Unable to complete shipping action.')
      );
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
    return items.filter((item) => {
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

  if (!caps.canViewQueue) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          Shipping Queue Permission Required
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Your staff account needs at least one of{' '}
          <span className="font-mono font-semibold text-[#111827]">
            can_handle_shipping
          </span>
          ,{' '}
          <span className="font-mono font-semibold text-[#111827]">
            can_verify_email
          </span>
          , or{' '}
          <span className="font-mono font-semibold text-[#111827]">
            can_verify_code
          </span>{' '}
          enabled by an administrator.
        </p>
      </div>
    );
  }

  const currentBucketMeta =
    BUCKET_TABS.find((t) => t.id === bucket) ?? BUCKET_TABS[0];

  return (
    <div className="space-y-4">
      {/* Header, Bucket Tabs & Search */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              Shipping Orders Queue
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              {currentBucketMeta.label} · {currentBucketMeta.description} ·{' '}
              {items.length} order{items.length === 1 ? '' : 's'} loaded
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
            <span>Refresh Queue</span>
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
                onClick={() => setBucket(tab.id)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-[#F9FAFB] text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                <span>{tab.label}</span>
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
                <span>{flt.label}</span>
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
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by SHP ID, PRQ ID, Daily Order #, product, platform, status, or employee..."
            className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl border border-black/[0.1] bg-[#F9FAFB] focus:bg-white text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#D90429]"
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
              No shipping orders in {currentBucketMeta.label}
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? 'Try clearing your search query or switching queue tabs.'
                : 'Approved payment requests enter the Active Queue automatically in FIFO order.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.08]">
            {filteredItems.map((row) => {
              const statusMeta = STATUS_META[row.status];
              const isSelected = selectedOrderId === row.id;
              const isBusy = busyOrderId === row.id;
              const isLockedByOther = Boolean(
                row.assigned_employee_id &&
                  row.assigned_employee_id !== currentUserId
              );
              const isAssignedToMe = Boolean(
                currentUserId && row.assigned_employee_id === currentUserId
              );

              const timerState = computeCorrectionTimerState(row, nowMs);
              const codeSummary = computeCodeRoundsSummary(
                row,
                isSelected ? detail?.code_attempts : undefined
              );
              const verifFlow = computeStaffVerificationFlowSummary(
                row,
                isSelected ? detail?.code_attempts : undefined
              );

              return (
                <div key={row.id} className="p-4 space-y-3">
                  {/* Top Summary Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        {row.queue_bucket === 'active' &&
                          row.queue_position !== null && (
                            <>
                              <span className="font-mono font-bold text-[#D90429] tabular-nums">
                                FIFO #{row.queue_position}
                              </span>
                              <span className="text-[#9CA3AF]" aria-hidden="true">
                                ·
                              </span>
                            </>
                          )}
                        <span className="font-mono font-bold text-[#111827] tabular-nums">
                          {row.id}
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono font-semibold text-[#111827] tabular-nums">
                          Daily #{row.daily_order_number} (
                          {row.daily_order_date})
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-[#6B7280]">
                          {row.payment_request_id}
                        </span>
                      </div>

                      <h3 className="font-display text-sm font-bold text-[#111827]">
                        {row.product_name}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B7280]">
                        {(row.product_type ??
                          prqMetaById[row.payment_request_id]?.product_type) && (
                          <>
                            <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[10.5px] font-bold uppercase text-[#111827]">
                              {row.product_type ??
                                prqMetaById[row.payment_request_id]?.product_type}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="uppercase font-semibold text-[#374151]">
                          {row.platform}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Created {new Date(row.created_at).toLocaleString()}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Queue Entered{' '}
                          {new Date(row.queue_entered_at).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0 space-y-0.5">
                      <p className="font-display text-base font-extrabold text-[#111827] tabular-nums">
                        {row.expected_price !== null
                          ? formatUsdPrice(row.expected_price)
                          : 'Restricted'}
                      </p>
                      <p className={`text-xs font-bold ${statusMeta.textClass}`}>
                        {statusMeta.label}
                      </p>
                    </div>
                  </div>

                  {/* Key Operational Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2.5 pt-2 border-t border-black/[0.05] text-xs">
                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Assigned Employee
                      </p>
                      <p className="font-semibold text-[#111827] mt-0.5 inline-flex items-center gap-1.5">
                        {row.assigned_employee_id ? (
                          <Lock className="w-3.5 h-3.5 text-[#D90429]" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5 text-[#6B7280]" />
                        )}
                        <span>
                          {formatAssignedEmployee(row.assigned_employee_id)}
                        </span>
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Email Verification
                      </p>
                      <p className="font-semibold text-[#111827] mt-0.5">
                        {EMAIL_STATUS_LABELS[row.email_verification_status]}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Code Sequence (5m · 5m · 2m)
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
                          ? `3/${STAFF_MAX_CODE_ATTEMPTS} Failed · Exhausted`
                          : verifFlow.isCodeVerified
                            ? `Verified · Attempt ${verifFlow.activeAttempt}/${STAFF_MAX_CODE_ATTEMPTS}`
                            : `Attempt ${verifFlow.activeAttempt}/${STAFF_MAX_CODE_ATTEMPTS} · ${verifFlow.currentWindowLabel}`}
                      </p>
                      <p className="text-[11px] text-[#6B7280] tabular-nums">
                        DB Round {codeSummary.activeRound}/3 ·{' '}
                        {codeSummary.totalAttemptsUsed} total logged
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Queue Pass & Correction Timer
                      </p>
                      <p className="font-semibold text-[#111827] mt-0.5 tabular-nums">
                        {row.queue_pass_count > 0
                          ? `${PASS_STATUS_LABELS[row.queue_pass_status]} (${row.queue_pass_count}x)`
                          : 'No Queue Pass'}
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
                          Correction Timer Expired (170s cycle · Status held at{' '}
                          {statusMeta.label})
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          Order will NOT auto-move. Late verification actions
                          are blocked. Open the next correction window or choose
                          Move to Incomplete / Frozen / Support / Exit Lock.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Row Expand / Quick Non-Blocking Exit Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleSelectOrder(row)}
                        className={`min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                          isSelected
                            ? 'bg-[#111827] text-white border-[#111827]'
                            : 'bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[#111827] border-black/[0.1]'
                        }`}
                      >
                        <span>
                          {isSelected
                            ? 'Hide Details & Actions'
                            : 'Inspect & Manage'}
                        </span>
                        {isSelected ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>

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
                                return `Exited ${row.id}. You can claim any other order immediately.`;
                              })
                            }
                            className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Exit Lock</span>
                          </button>
                        )}
                    </div>

                    {row.queue_bucket === 'active' &&
                      row.queue_position !== null && (
                        <span className="text-[11px] text-[#6B7280] tabular-nums">
                          Global Active FIFO Position #{row.queue_position}
                        </span>
                      )}
                  </div>

                  {/* Expanded Detail & Lifecycle Controls */}
                  {isSelected && (
                    <div className="pt-3.5 border-t border-black/[0.08] space-y-4">
                      {detailLoading ? (
                        <div className="py-4 text-xs text-[#6B7280] flex items-center gap-2">
                          <RefreshCw className="w-4 h-4 animate-spin text-[#D90429]" />
                          <span>
                            Loading scoped customer & verification details...
                          </span>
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
                        const latestCodeAttempt =
                          detail.code_attempts[0] ?? null;
                        const verifiedSenderPhone =
                          detail.payment_summary.verified_sender_phone_raw ||
                          prqMeta?.verified_sender_phone_raw ||
                          null;
                        const claimedSenderPhone =
                          prqMeta?.sender_phone_raw || null;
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
                                      {matchedProduct.coin_amount.toLocaleString()}{' '}
                                      Coins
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
                                  Price:{' '}
                                  <strong className="text-[#111827] tabular-nums">
                                    {detail.payment_summary.expected_price !== null
                                      ? formatUsdPrice(
                                          detail.payment_summary.expected_price
                                        )
                                      : row.expected_price !== null
                                        ? formatUsdPrice(row.expected_price)
                                        : 'Restricted'}
                                  </strong>
                                </span>
                                <span>·</span>
                                <span>
                                  Wallet:{' '}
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
                                  Customer Email ({EMAIL_STATUS_LABELS[detail.shipping_order.email_verification_status]})
                                </span>
                                <CopyValueButton
                                  value={detail.shipping_order.customer_email}
                                  label="Customer Email"
                                />
                              </div>
                              <p className="font-mono text-sm sm:text-base font-bold text-[#D90429] break-all select-all">
                                {detail.shipping_order.customer_email ??
                                  'Not submitted by customer yet'}
                              </p>
                            </div>

                            {/* Player ID - BLUE */}
                            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold uppercase tracking-wide text-blue-900">
                                  Player ID
                                </span>
                                <CopyValueButton
                                  value={detail.shipping_order.player_id}
                                  label="Player ID"
                                />
                              </div>
                              <p className="font-mono text-sm sm:text-base font-bold text-[#2563EB] break-all select-all">
                                {detail.shipping_order.player_id ??
                                  'Not provided'}
                              </p>
                            </div>

                            {/* Latest Submitted Verification Code - GREEN (Verification Code Staff / Admin only) */}
                            {caps.canVerifyCode && (
                              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                                    Latest Verification Code
                                    {latestCodeAttempt
                                      ? ` (#${latestCodeAttempt.global_attempt_number})`
                                      : ''}
                                  </span>
                                  <CopyValueButton
                                    value={latestCodeAttempt?.submitted_code}
                                    label="Latest Verification Code"
                                  />
                                </div>
                                <p className="font-mono text-base sm:text-lg font-extrabold tracking-wider text-[#16A34A] tabular-nums select-all">
                                  {latestCodeAttempt
                                    ? latestCodeAttempt.submitted_code
                                    : 'No code submitted yet'}
                                </p>
                                {latestCodeAttempt && (
                                  <p
                                    className={`text-[11px] font-semibold ${CODE_RESULT_META[latestCodeAttempt.verification_result].textClass}`}
                                  >
                                    {
                                      CODE_RESULT_META[
                                        latestCodeAttempt.verification_result
                                      ].label
                                    }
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
                                  Customer Payment Sender Number
                                </span>
                                {caps.canViewPaymentPhone && (
                                  <CopyValueButton
                                    value={primarySenderPhone}
                                    label="Payment Sender Number"
                                  />
                                )}
                              </div>
                              {caps.canViewPaymentPhone ? (
                                <>
                                  <p className="font-mono text-sm sm:text-base font-bold text-[#7C3AED] tabular-nums select-all">
                                    {primarySenderPhone ?? 'Not recorded'}
                                  </p>
                                  {claimedSenderPhone &&
                                    verifiedSenderPhone &&
                                    claimedSenderPhone !== verifiedSenderPhone && (
                                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#4B5563]">
                                        <span className="font-mono">
                                          Claimed: {claimedSenderPhone}
                                        </span>
                                        <CopyValueButton
                                          value={claimedSenderPhone}
                                          label="Claimed Sender Number"
                                          className="!min-h-[24px] !px-2 !text-[10px]"
                                        />
                                      </div>
                                    )}
                                </>
                              ) : (
                                <p className="text-xs text-[#6B7280]">
                                  Restricted to Admin &amp; Payment Verification
                                  role
                                </p>
                              )}
                            </div>
                          </div>

                          {caps.canViewInternalNotes &&
                            detail.shipping_order.staff_internal_note && (
                              <p className="text-xs text-[#374151]">
                                <span className="font-semibold text-[#6B7280]">
                                  Staff Internal Note:{' '}
                                </span>
                                {detail.shipping_order.staff_internal_note}
                              </p>
                            )}

                          {/* Correction Timer Cycle Overview (20s Hidden + 60s + 60s + 30s = 170s) */}
                          {(timerState.hasTimerContext ||
                            row.queue_bucket === 'active') && (
                            <div className="space-y-2.5 pt-2 border-t border-black/[0.06]">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-bold text-[#111827]">
                                  Correction Cycle ({TOTAL_CORRECTION_CYCLE_SECONDS}s Total)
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
                                  const activeStage =
                                    timerState.phase === stage.phase;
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
                                        {idx + 1}. {stage.shortLabel}
                                      </p>
                                      <p className="text-[10px] mt-0.5">
                                        {stage.isHidden
                                          ? 'Hidden pre-window'
                                          : 'Customer visible'}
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
                                  Customer Verification Sequence (3 Attempts · 5m → 5m → 2m)
                                </p>
                                <p className="text-[11px] font-semibold text-[#374151] tabular-nums">
                                  {verifFlow.currentWindowLabel}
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
                                        {stg.label}
                                      </span>
                                      <span className="font-mono font-bold">
                                        {stg.durationLabel}
                                      </span>
                                    </div>
                                    <p className="text-[10.5px] mt-0.5">
                                      {stg.state === 'verified'
                                        ? 'Verified Successfully'
                                        : stg.state === 'active_pending'
                                          ? 'Pending Staff Review'
                                          : stg.state === 'active_waiting'
                                            ? 'Current Active Stage'
                                            : stg.state === 'done_failed'
                                              ? 'Not Verified'
                                              : 'Upcoming Stage'}
                                    </p>
                                  </div>
                                ))}
                              </div>

                              {verifFlow.isThreeAttemptsExhausted && (
                                <p className="text-xs font-bold text-[#B91C1C]">
                                  Verification Failed (3/3 attempts exhausted). Further code reviews are blocked in this cycle — awaiting customer recovery (New Queue / Refund / Help) or staff move to Incomplete / Frozen / Support.
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.05]">
                              <p className="text-xs font-bold text-[#111827]">
                                Live DB Code Rounds (5 + 5 + 2 = 12)
                              </p>
                              <p className="text-[11px] text-[#6B7280] tabular-nums">
                                Round {codeSummary.activeRound}/3 ·{' '}
                                {codeSummary.roundAttemptsUsed}/
                                {codeSummary.roundMaxAttempts} used in round (
                                {codeSummary.roundAttemptsRemaining} left) ·{' '}
                                {codeSummary.totalAttemptsUsed}/
                                {TOTAL_MAX_CODE_ATTEMPTS} total (
                                {codeSummary.totalAttemptsRemaining} left)
                              </p>
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                              {[1, 2, 3].map((rnd) => {
                                const rndMax = rnd === 3 ? 2 : 5;
                                const rndUsed =
                                  rnd === 1
                                    ? Math.min(5, codeSummary.totalAttemptsUsed)
                                    : rnd === 2
                                      ? Math.min(
                                          5,
                                          Math.max(
                                            0,
                                            codeSummary.totalAttemptsUsed - 5
                                          )
                                        )
                                      : Math.min(
                                          2,
                                          Math.max(
                                            0,
                                            codeSummary.totalAttemptsUsed - 10
                                          )
                                        );
                                const isCurrent =
                                  codeSummary.activeRound === rnd;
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
                                    <p className="font-bold">Round {rnd}</p>
                                    <p className="mt-0.5">
                                      {rndUsed}/{rndMax} used ·{' '}
                                      {Math.max(0, rndMax - rndUsed)} left
                                    </p>
                                  </div>
                                );
                              })}
                            </div>

                            {codeSummary.all12AttemptsExhausted && (
                              <p className="text-xs font-bold text-[#B91C1C]">
                                All 12 legacy DB verification code attempts (5 + 5 + 2)
                                are exhausted. Move to Incomplete, Frozen, or
                                Escalate to Support.
                              </p>
                            )}

                            {caps.canVerifyCode && (
                              detail.code_attempts.length === 0 ? (
                                <p className="text-xs text-[#6B7280]">
                                  No verification code submitted by customer yet.
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-xs border-collapse">
                                    <thead>
                                      <tr className="border-b border-black/[0.08] text-[11px] text-[#6B7280]">
                                        <th className="py-1.5 pr-3 font-semibold">
                                          #
                                        </th>
                                        <th className="py-1.5 pr-3 font-semibold">
                                          In Round
                                        </th>
                                        <th className="py-1.5 pr-3 font-semibold">
                                          Submitted Code
                                        </th>
                                        <th className="py-1.5 pr-3 font-semibold">
                                          Result
                                        </th>
                                        <th className="py-1.5 font-semibold">
                                          Submitted At
                                        </th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-black/[0.05]">
                                      {detail.code_attempts.map((attempt) => {
                                        const resMeta =
                                          CODE_RESULT_META[
                                            attempt.verification_result
                                          ];
                                        return (
                                          <tr key={attempt.id}>
                                            <td className="py-2 pr-3 font-mono font-bold text-[#111827] tabular-nums">
                                              #{attempt.global_attempt_number}
                                            </td>
                                            <td className="py-2 pr-3 font-mono text-[#374151] tabular-nums">
                                              {attempt.attempt_number_in_round}
                                            </td>
                                            <td className="py-2 pr-3">
                                              <div className="inline-flex items-center gap-2">
                                                <span className="font-mono font-bold tabular-nums text-[#16A34A]">
                                                  {attempt.submitted_code}
                                                </span>
                                                <CopyValueButton
                                                  value={attempt.submitted_code}
                                                  label={`Code #${attempt.global_attempt_number}`}
                                                  className="!min-h-[24px] !px-2 !text-[10px]"
                                                />
                                              </div>
                                            </td>
                                            <td
                                              className={`py-2 pr-3 font-semibold ${resMeta.textClass}`}
                                            >
                                              {resMeta.label}
                                            </td>
                                            <td className="py-2 text-[#6B7280] tabular-nums whitespace-nowrap">
                                              {new Date(
                                                attempt.submitted_at
                                              ).toLocaleString()}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              )
                            )}
                          </div>

                          {/* Action Note Input (shared for note/audit reason across shipping actions) */}
                          {row.queue_bucket !== 'closed' && (
                            <div className="space-y-1.5 pt-2 border-t border-black/[0.06]">
                              <label className="block text-[11px] font-semibold text-[#374151]">
                                Staff Action Note (recorded in audit / internal
                                note when applicable)
                              </label>
                              <input
                                type="text"
                                value={actionNote}
                                onChange={(e) => setActionNote(e.target.value)}
                                placeholder="Optional note for verification, queue transition, or completion..."
                                className="w-full min-h-[42px] px-3.5 rounded-xl border border-black/[0.15] bg-white text-xs text-[#111827] outline-none focus:border-[#D90429]"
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
                                    Locked by{' '}
                                    {formatAssignedEmployee(
                                      row.assigned_employee_id
                                    )}
                                    . You can only reclaim it if that staff
                                    member is offline (&gt;45s heartbeat) or the
                                    15m lock expired.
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
                                          return `Claimed ${row.id}.`;
                                        })
                                      }
                                      className="min-h-[44px] px-4 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      <Lock className="w-4 h-4" />
                                      <span>
                                        {row.assigned_employee_id
                                          ? 'Reclaim Lock'
                                          : 'Claim Order'}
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
                                          return `Released lock on ${row.id}.`;
                                        })
                                      }
                                      className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      <Unlock className="w-4 h-4" />
                                      <span>Exit Lock</span>
                                    </button>
                                  ))}

                                {isAdmin &&
                                  row.assigned_employee_id &&
                                  !isAssignedToMe && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void runOrderMutation(row.id, async () => {
                                          await claimOrExitShippingOrder({
                                            shippingOrderId: row.id,
                                            action: 'exit',
                                          });
                                          return `Cleared lock on ${row.id}.`;
                                        })
                                      }
                                      className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      <Unlock className="w-4 h-4" />
                                      <span>Clear Employee Lock</span>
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
                                          void runOrderMutation(
                                            row.id,
                                            async () => {
                                              await verifyCustomerEmail({
                                                shippingOrderId: row.id,
                                                decision:
                                                  'verified_successfully',
                                                note: actionNote,
                                              });
                                              return `Email verified for ${row.id} (Round 1 of 3 opened with 5 code attempts).`;
                                            }
                                          )
                                        }
                                        className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <MailCheck className="w-4 h-4" />
                                        <span>Verify Email</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void runOrderMutation(
                                            row.id,
                                            async () => {
                                              await verifyCustomerEmail({
                                                shippingOrderId: row.id,
                                                decision: 'not_verified',
                                                note: actionNote,
                                              });
                                              return `Marked email not verified for ${row.id} (20s hidden correction delay started).`;
                                            }
                                          )
                                        }
                                        className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <XCircle className="w-4 h-4" />
                                        <span>Email Not Verified</span>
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
                                          void runOrderMutation(
                                            row.id,
                                            async () => {
                                              await verifyCodeAttempt({
                                                shippingOrderId: row.id,
                                                decision:
                                                  'verified_successfully',
                                                note: actionNote,
                                              });
                                              return `Code verified for ${row.id}. Ready for top-up completion.`;
                                            }
                                          )
                                        }
                                        className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <KeyRound className="w-4 h-4" />
                                        <span>Verify Code</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void runOrderMutation(
                                            row.id,
                                            async () => {
                                              await verifyCodeAttempt({
                                                shippingOrderId: row.id,
                                                decision: 'not_verified',
                                                note: actionNote,
                                              });
                                              return `Marked verification code invalid for ${row.id}.`;
                                            }
                                          )
                                        }
                                        className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <XCircle className="w-4 h-4" />
                                        <span>Code Not Verified</span>
                                      </button>
                                    </>
                                  )}

                                {caps.canVerifyCode &&
                                  row.queue_bucket === 'active' &&
                                  row.status === 'verifying_code' &&
                                  !verifFlow.canReviewPendingCode && (
                                    <span className="text-xs font-bold text-[#B91C1C]">
                                      Blocked: 3-attempt code review limit reached in updated UI flow.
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
                                        void runOrderMutation(
                                          row.id,
                                          async () => {
                                            const res =
                                              await openNextCodeRound({
                                                shippingOrderId: row.id,
                                                note: actionNote,
                                              });
                                            const hadExpiredWindow =
                                              timerState.expiresAtMs !== null &&
                                              Date.now() >=
                                                timerState.expiresAtMs;
                                            return hadExpiredWindow
                                              ? `Opened Code Round ${res.active_code_round} (${res.max_attempts} attempts) for ${row.id}. Start a new Correction Timer window so the customer can submit the new code.`
                                              : `Opened Code Round ${res.active_code_round} (${res.max_attempts} attempts) for ${row.id}. Customer can now submit a new code.`;
                                          }
                                        )
                                      }
                                      className="min-h-[44px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      <KeyRound className="w-4 h-4" />
                                      <span>
                                        Open Round {codeSummary.nextRoundNumber}{' '}
                                        ({codeSummary.nextRoundMaxAttempts}{' '}
                                        attempts · New Code)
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
                                            return `Completed shipping order ${row.id} (moved to Closed).`;
                                          },
                                          true
                                        )
                                      }
                                      className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                    >
                                      <PackageCheck className="w-4 h-4" />
                                      <span>Complete Top-Up Order</span>
                                    </button>
                                  )}

                                {/* Manual Flag Expired Timer Fallback */}
                                {timerState.needsServerExpiryFlag && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void runOrderMutation(
                                        row.id,
                                        async () => {
                                          await flagExpiredCorrectionTimer(
                                            row.id
                                          );
                                          return `Flagged expired correction timer on ${row.id}.`;
                                        }
                                      )
                                    }
                                    className="min-h-[44px] px-4 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                  >
                                    <Clock className="w-4 h-4" />
                                    <span>Sync Expired Flag</span>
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
                                    getAvailableCorrectionWindowPhases(
                                      row.correction_phase
                                    );
                                  const activePhaseRunning =
                                    row.correction_phase !== 'none' &&
                                    timerState.isWaitingForCustomer &&
                                    !timerState.isExpired;
                                  const effectiveWindowPhase =
                                    availablePhases.includes(selectedWindowPhase)
                                      ? selectedWindowPhase
                                      : availablePhases[0] ?? null;

                                  if (!effectiveWindowPhase) {
                                    return (
                                      <div className="pt-2 border-t border-black/[0.06] text-xs text-[#6B7280]">
                                        {row.correction_phase ===
                                        'expired_awaiting_staff'
                                          ? 'Correction timer ended (expired awaiting staff). Use Move to Incomplete, Move to Frozen, Escalate to Support, Open Next Round (if eligible), or Exit Lock.'
                                          : 'Final correction window (30s) reached. No further timer stages remain — wait for customer submission/expiry or move to Incomplete / Frozen / Support.'}
                                      </div>
                                    );
                                  }

                                  return (
                                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
                                      <select
                                        aria-label="Correction timer phase"
                                        value={effectiveWindowPhase}
                                        disabled={activePhaseRunning || isBusy}
                                        onChange={(e) =>
                                          setSelectedWindowPhase(
                                            e.target
                                              .value as CorrectionWindowPhase
                                          )
                                        }
                                        className="min-h-[44px] px-3 rounded-xl border border-black/[0.15] bg-white text-xs text-[#111827] outline-none focus:border-[#D90429] disabled:opacity-50"
                                      >
                                        {availablePhases.map((phase) => (
                                          <option key={phase} value={phase}>
                                            {CORRECTION_PHASE_LABELS[phase]}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        disabled={isBusy || activePhaseRunning}
                                        onClick={() =>
                                          void runOrderMutation(
                                            row.id,
                                            async () => {
                                              await setCorrectionWindow({
                                                shippingOrderId: row.id,
                                                phase: effectiveWindowPhase,
                                              });
                                              return `Started ${CORRECTION_PHASE_LABELS[effectiveWindowPhase]} on ${row.id}.`;
                                            }
                                          )
                                        }
                                        className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <Clock className="w-4 h-4" />
                                        <span>
                                          {activePhaseRunning
                                            ? 'Wait for Current Timer to Finish'
                                            : 'Start Correction Timer'}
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
                                            void runOrderMutation(
                                              row.id,
                                              async () => {
                                                await manageShippingQueue({
                                                  shippingOrderId: row.id,
                                                  action: 'mark_passed',
                                                  note: actionNote,
                                                });
                                                return `Marked ${row.id} as queue-passed.`;
                                              }
                                            )
                                          }
                                          className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                                        >
                                          <RotateCcw className="w-3.5 h-3.5" />
                                          <span>Mark Passed</span>
                                        </button>

                                        {(row.queue_pass_status ===
                                          'passed_once' ||
                                          row.queue_pass_status ===
                                            'new_number_requested' ||
                                          row.queue_pass_status ===
                                            'passed_again') && (
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void runOrderMutation(
                                                row.id,
                                                async () => {
                                                  await manageShippingQueue({
                                                    shippingOrderId: row.id,
                                                    action:
                                                      'requeue_passed_to_end',
                                                    note: actionNote,
                                                  });
                                                  return `Requeued ${row.id} to end of Active FIFO.`;
                                                }
                                              )
                                            }
                                            className="min-h-[44px] px-3.5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                          >
                                            <CheckCircle2 className="w-3.5 h-3.5" />
                                            <span>Requeue Passed to End</span>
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
                                                return `Moved ${row.id} to Frozen queue (SHP ID & Daily # preserved).`;
                                              },
                                              true
                                            )
                                          }
                                          className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                                        >
                                          Move to Frozen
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
                                                return `Moved ${row.id} to Incomplete queue (SHP ID & Daily # preserved).`;
                                              },
                                              true
                                            )
                                          }
                                          className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                                        >
                                          Move to Incomplete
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
                                                return `Escalated ${row.id} to Support queue.`;
                                              },
                                              true
                                            )
                                          }
                                          className="min-h-[44px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-bold text-[#B91C1C] disabled:opacity-50"
                                        >
                                          Escalate to Support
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
                                          detail?.code_attempts.some(
                                            (a) =>
                                              a.verification_result ===
                                              'verified_successfully'
                                          ) === true);

                                      const allowedResumeOptions =
                                        RESUME_STATUS_OPTIONS.filter((opt) => {
                                          if (
                                            opt.value === '' ||
                                            opt.value === 'queued_for_shipping'
                                          ) {
                                            return true;
                                          }
                                          if (
                                            opt.value === 'awaiting_account_email'
                                          ) {
                                            return (
                                              row.email_verification_status !==
                                              'verified_successfully'
                                            );
                                          }
                                          if (
                                            opt.value ===
                                            'awaiting_verification_code'
                                          ) {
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
                                            aria-label="Resume target status"
                                            value={effectiveResumeStatus}
                                            onChange={(e) =>
                                              setResumeTargetStatus(
                                                e.target.value as
                                                  | ''
                                                  | ResumeTargetShippingStatus
                                              )
                                            }
                                            className="min-h-[44px] px-3 rounded-xl border border-black/[0.15] bg-white text-xs text-[#111827] outline-none focus:border-[#D90429]"
                                          >
                                            {allowedResumeOptions.map((opt) => (
                                              <option
                                                key={opt.value || 'auto'}
                                                value={opt.value}
                                              >
                                                {opt.label}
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
                                                  const res =
                                                    await manageShippingQueue({
                                                      shippingOrderId: row.id,
                                                      action: 'resume_to_active',
                                                      resumeToStatus:
                                                        effectiveResumeStatus ||
                                                        null,
                                                      note: actionNote,
                                                    });
                                                  return `Resumed ${res.shipping_order_id} (#${res.daily_order_number}) to end of Active FIFO Queue (${res.status}).`;
                                                },
                                                true
                                              )
                                            }
                                            className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                          >
                                            <Truck className="w-4 h-4" />
                                            <span>
                                              Resume to End of Active FIFO
                                            </span>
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
                          Shipping order details unavailable.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
