import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { CopyValueButton } from './CopyValueButton';
import { useDashboardI18n } from '../../context/LanguageContext';
import type { DashboardMessageKey } from '../../i18n/dashboard';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
} from '../../services/dashboardRealtime';
import {
  approvePaymentVerificationRequest,
  correctVerifiedSenderPhone,
  listPaymentVerificationRequests,
  pingStaffPresence,
  rejectPaymentVerificationRequest,
  subscribeToPaymentSyncSignals,
  toReadablePaymentError,
  verifyLegacyPaymentSenderPhone,
  type PaymentRequestStatus,
  type PaymentVerificationRequest,
  type VerifiedSenderSource,
} from '../../services/paymentVerification';
import {
  formatShortTimestamp,
  isPaymentActionRequired,
  sortPaymentRequestsFifo,
} from '../../services/staffNotifications';
import { formatUsdPrice } from '../../services/storeProducts';
import type { EmployeeAccount, StaffPermissions } from '../../types/database';

type FilterTab = 'needs_review' | PaymentRequestStatus | 'all';

type ActiveActionMode =
  | { type: 'approve'; id: string }
  | { type: 'reject'; id: string }
  | { type: 'verify_legacy'; id: string }
  | { type: 'correct_sender'; id: string }
  | null;

interface PaymentVerificationQueuePanelProps {
  isAdmin?: boolean;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  initialRequests?: PaymentVerificationRequest[];
  hasExternalInitialRequests?: boolean;
  selectedRequestId?: string | null;
  onSelectRequestId?: (id: string | null) => void;
  focusTarget?: { id: string; nonce: number } | null;
  onQueueMutated?: () => void | Promise<void>;
  onRequestsLoaded?: (rows: PaymentVerificationRequest[]) => void;
}

const STATUS_META: Record<
  PaymentRequestStatus,
  { labelKey: DashboardMessageKey; badgeClass: string }
> = {
  pending_verification: {
    labelKey: 'payStatusPendingReview',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  resubmitted: {
    labelKey: 'payStatusResubmitted',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
  },
  approved: {
    labelKey: 'payFilterApproved',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  },
  rejected: {
    labelKey: 'payStatusRejected',
    badgeClass: 'bg-red-50 border-red-200 text-[#B91C1C]',
  },
  cancelled_by_customer: {
    labelKey: 'payStatusCancelled',
    badgeClass: 'bg-gray-100 border-gray-200 text-[#4B5563]',
  },
};

const VERIFIED_SOURCE_LABEL_KEYS: Record<
  VerifiedSenderSource,
  DashboardMessageKey
> = {
  unverified: 'paySrcUnverified',
  employee_verified: 'paySrcEmployeeVerified',
  admin_corrected: 'paySrcAdminCorrected',
  legacy_unverified: 'paySrcLegacyUnverified',
};

const FILTER_TABS: Array<{ id: FilterTab; labelKey: DashboardMessageKey }> = [
  { id: 'needs_review', labelKey: 'payFilterNeedsReview' },
  { id: 'pending_verification', labelKey: 'payFilterPending' },
  { id: 'resubmitted', labelKey: 'payStatusResubmitted' },
  { id: 'approved', labelKey: 'payFilterApproved' },
  { id: 'rejected', labelKey: 'payFilterRejected' },
  { id: 'cancelled_by_customer', labelKey: 'payStatusCancelled' },
  { id: 'all', labelKey: 'payFilterAll' },
];

export function PaymentVerificationQueuePanel({
  isAdmin = false,
  permissions,
  employees = [],
  initialRequests,
  hasExternalInitialRequests = false,
  selectedRequestId: controlledSelectedRequestId,
  onSelectRequestId,
  focusTarget = null,
  onQueueMutated,
  onRequestsLoaded,
}: PaymentVerificationQueuePanelProps) {
  const { dir, locale, td } = useDashboardI18n();
  const canVerifyPayment = Boolean(
    isAdmin || permissions?.can_verify_payment === true
  );
  const canCorrectSender = Boolean(
    isAdmin || permissions?.can_correct_verified_sender === true
  );

  const [requests, setRequests] = useState<PaymentVerificationRequest[]>(() =>
    hasExternalInitialRequests
      ? sortPaymentRequestsFifo(initialRequests ?? [])
      : []
  );
  const [filterTab, setFilterTab] = useState<FilterTab>('needs_review');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialRequests);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [internalSelectedRequestId, setInternalSelectedRequestId] = useState<
    string | null
  >(null);
  const effectiveSelectedRequestId =
    controlledSelectedRequestId !== undefined
      ? controlledSelectedRequestId
      : internalSelectedRequestId;

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<ActiveActionMode>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const savedScrollYRef = useRef<number>(0);
  const handledFocusNonceRef = useRef<number | null>(null);

  const employeeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of employees) {
      map.set(emp.id, emp.full_name || emp.username);
    }
    return map;
  }, [employees]);

  const onRequestsLoadedRef = useRef(onRequestsLoaded);
  onRequestsLoadedRef.current = onRequestsLoaded;

  const loadQueueRaw = useCallback(
    async (silent = false) => {
      if (!canVerifyPayment) {
        setRequests([]);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const rows = sortPaymentRequestsFifo(
          await listPaymentVerificationRequests({
            status: null,
            limit: 300,
          })
        );
        setRequests(rows);
        onRequestsLoadedRef.current?.(rows);
      } catch (err) {
        setError(
          toReadablePaymentError(err, td('payErrUnableLoadQueue'))
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [canVerifyPayment, td]
  );

  const loadQueueRawRef = useRef(loadQueueRaw);
  loadQueueRawRef.current = loadQueueRaw;
  const silentQueueRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);
  if (!silentQueueRunnerRef.current) {
    silentQueueRunnerRef.current = createCoalescedAsyncRunner(() =>
      loadQueueRawRef.current(true)
    );
  }

  useEffect(() => {
    const runner = silentQueueRunnerRef.current;
    return () => runner?.cancel();
  }, []);

  const loadQueue = useCallback(
    (silent = false) => {
      if (silent && silentQueueRunnerRef.current) {
        return silentQueueRunnerRef.current.trigger();
      }
      return loadQueueRawRef.current(false);
    },
    []
  );

  const skippedInitialFetchRef = useRef(hasExternalInitialRequests);

  useEffect(() => {
    if (skippedInitialFetchRef.current) {
      skippedInitialFetchRef.current = false;
      return;
    }
    void loadQueue(false);
  }, [loadQueue, canVerifyPayment]);

  useEffect(() => {
    if (!canVerifyPayment) return;
    void pingStaffPresence();
    const heartbeatId = window.setInterval(() => {
      void pingStaffPresence();
    }, 15_000);
    const unsubSignals = subscribeToPaymentSyncSignals(() => {
      void loadQueue(true);
    });
    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      void loadQueue(true);
    });
    return () => {
      window.clearInterval(heartbeatId);
      unsubSignals();
      unsubCatchUp();
    };
  }, [canVerifyPayment, loadQueue]);

  const openRequestDetail = useCallback(
    (requestId: string) => {
      if (effectiveSelectedRequestId === null && typeof window !== 'undefined') {
        savedScrollYRef.current = window.scrollY;
      }
      setError(null);
      setNotice(null);
      setActiveAction(null);
      setPhoneInput('');
      setNoteInput('');
      if (controlledSelectedRequestId === undefined) {
        setInternalSelectedRequestId(requestId);
      }
      onSelectRequestId?.(requestId);
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'auto' });
        });
      }
    },
    [controlledSelectedRequestId, effectiveSelectedRequestId, onSelectRequestId]
  );

  const closeRequestDetail = useCallback(() => {
    setActiveAction(null);
    setPhoneInput('');
    setNoteInput('');
    if (controlledSelectedRequestId === undefined) {
      setInternalSelectedRequestId(null);
    }
    onSelectRequestId?.(null);
    if (typeof window !== 'undefined') {
      const targetScroll = savedScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetScroll, behavior: 'auto' });
      });
    }
  }, [controlledSelectedRequestId, onSelectRequestId]);

  useEffect(() => {
    setActiveAction(null);
    setPhoneInput('');
    setNoteInput('');
  }, [effectiveSelectedRequestId]);

  useEffect(() => {
    if (!focusTarget || loading) return;
    if (handledFocusNonceRef.current === focusTarget.nonce) return;

    const target = requests.find((r) => r.id === focusTarget.id);
    if (!target) return;

    handledFocusNonceRef.current = focusTarget.nonce;
    openRequestDetail(target.id);
    setHighlightedId(target.id);

    const timer = window.setTimeout(() => {
      setHighlightedId((prev) => (prev === target.id ? null : prev));
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [focusTarget, loading, requests, openRequestDetail]);

  useEffect(() => {
    if (!activeAction || submittingId === activeAction.id) return;
    const row = requests.find((r) => r.id === activeAction.id);
    if (!row) {
      setActiveAction(null);
      setPhoneInput('');
      setNoteInput('');
      return;
    }
    const isPending = isPaymentActionRequired(row);
    if (
      (activeAction.type === 'approve' ||
        activeAction.type === 'reject' ||
        activeAction.type === 'verify_legacy') &&
      !isPending
    ) {
      setActiveAction(null);
      setPhoneInput('');
      setNoteInput('');
      setNotice(
        td('payNoticeRealtimeStatus', {
          id: row.id,
          status: STATUS_META[row.status]
            ? td(STATUS_META[row.status].labelKey)
            : row.status,
        })
      );
    }
  }, [requests, activeAction, submittingId, td]);

  const counts = useMemo(() => {
    const c: Record<FilterTab, number> = {
      needs_review: 0,
      pending_verification: 0,
      resubmitted: 0,
      approved: 0,
      rejected: 0,
      cancelled_by_customer: 0,
      all: requests.length,
    };
    for (const r of requests) {
      c[r.status] = (c[r.status] ?? 0) + 1;
      if (isPaymentActionRequired(r)) {
        c.needs_review += 1;
      }
    }
    return c;
  }, [requests]);

  // Global FIFO queue index for items waiting for payment verification
  const fifoPositionById = useMemo(() => {
    const map = new Map<string, number>();
    let idx = 1;
    for (const r of requests) {
      if (isPaymentActionRequired(r)) {
        map.set(r.id, idx++);
      }
    }
    return map;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortPaymentRequestsFifo(requests).filter((r) => {
      if (filterTab === 'needs_review') {
        if (!isPaymentActionRequired(r)) return false;
      } else if (filterTab !== 'all' && r.status !== filterTab) {
        return false;
      }

      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        (r.legacy_store_order_id ?? '').toLowerCase().includes(q) ||
        r.product_name.toLowerCase().includes(q) ||
        r.wallet_name.toLowerCase().includes(q) ||
        r.sender_phone_raw.toLowerCase().includes(q) ||
        (r.verified_sender_phone_raw ?? '').toLowerCase().includes(q) ||
        (r.transfer_reference ?? '').toLowerCase().includes(q)
      );
    });
  }, [requests, filterTab, searchQuery]);

  const selectedRow = useMemo(
    () =>
      effectiveSelectedRequestId
        ? requests.find((r) => r.id === effectiveSelectedRequestId) ?? null
        : null,
    [effectiveSelectedRequestId, requests]
  );

  const openAction = (
    type: NonNullable<ActiveActionMode>['type'],
    row: PaymentVerificationRequest
  ) => {
    setError(null);
    setNotice(null);
    setActiveAction({ type, id: row.id });
    // Strictly never prefill verified sender phone from untrusted customer claim on approve/legacy verify
    setPhoneInput(
      type === 'correct_sender' ? row.verified_sender_phone_raw ?? '' : ''
    );
    setNoteInput('');
  };

  const closeAction = () => {
    setActiveAction(null);
    setPhoneInput('');
    setNoteInput('');
  };

  const handleSubmitAction = async (row: PaymentVerificationRequest) => {
    if (!activeAction || activeAction.id !== row.id) return;
    setSubmittingId(row.id);
    setError(null);
    setNotice(null);
    try {
      if (activeAction.type === 'approve') {
        const res = await approvePaymentVerificationRequest({
          paymentRequestId: row.id,
          verifiedSenderPhone:
            row.verified_sender_phone_raw || row.sender_phone_raw,
        });
        if (res.idempotent_replay) {
          setNotice(
            td('payNoticeAlreadyApproved', {
              id: row.id,
              shipId: res.shipping_order_id,
              dailyNumber: res.daily_order_number,
            })
          );
        } else {
          setNotice(
            td('payNoticeApprovedCreated', {
              id: row.id,
              shipId: res.shipping_order_id,
              dailyNumber: res.daily_order_number,
            })
          );
        }
      } else if (activeAction.type === 'reject') {
        await rejectPaymentVerificationRequest({
          paymentRequestId: row.id,
          reason: noteInput,
        });
        setNotice(td('payNoticeRejectedId', { id: row.id }));
      } else if (activeAction.type === 'verify_legacy') {
        const res = await verifyLegacyPaymentSenderPhone({
          paymentRequestId: row.id,
          verifiedSenderPhone: phoneInput,
          note: noteInput,
        });
        setNotice(
          td('payNoticeVerifiedLegacySender', {
            phone: res.verified_sender_phone_raw,
            id: row.id,
          })
        );
      } else if (activeAction.type === 'correct_sender') {
        const res = await correctVerifiedSenderPhone({
          paymentRequestId: row.id,
          newVerifiedSenderPhone: phoneInput,
          reason: noteInput,
        });
        setNotice(
          td('payNoticeUpdatedSender', {
            id: row.id,
            phone: res.verified_sender_phone_raw,
          })
        );
      }

      closeAction();
      await loadQueue(true);
      await onQueueMutated?.();
    } catch (err) {
      setError(
        toReadablePaymentError(err, td('payErrUnableCompleteAction'))
      );
    } finally {
      setSubmittingId(null);
    }
  };

  if (!canVerifyPayment) {
    return (
      <div
        dir={dir}
        className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2"
      >
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          {td('payPermRequiredTitle')}
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          {td('payPermRequiredDescPrefix')}
          <span dir="ltr" className="font-mono font-semibold text-[#111827]">
            can_verify_payment
          </span>
          {td('payPermRequiredDescSuffix')}
        </p>
      </div>
    );
  }

  if (effectiveSelectedRequestId !== null) {
    if (!selectedRow) {
      return (
        <div dir={dir} className="space-y-4">
          <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={closeRequestDetail}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{td('payBackToQueueBtn')}</span>
            </button>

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
              <span>{td('refresh')}</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-2">
              <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
              <p className="text-xs text-[#6B7280]">
                {td('payLoadingId', { id: effectiveSelectedRequestId })}
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
              <div className="space-y-1">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  {td('payNotAvailableTitle')}
                </h2>
                <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                  {td('payNotAvailablePrefix')}
                  <span
                    dir="ltr"
                    className="font-mono font-semibold text-[#111827]"
                  >
                    {effectiveSelectedRequestId}
                  </span>
                  {td('payNotAvailableSuffix')}
                </p>
              </div>
              <button
                type="button"
                onClick={closeRequestDetail}
                className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                <span>{td('payBackToQueueBtn')}</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    const row = selectedRow;
    const statusMeta = STATUS_META[row.status];
    const fifoPos = fifoPositionById.get(row.id);
    const isActionOpen = activeAction?.id === row.id;
    const isBusy = submittingId === row.id;
    const canReviewThis = isPaymentActionRequired(row);
    const isLegacyUnverified =
      row.status === 'approved' &&
      row.verified_sender_source === 'legacy_unverified';
    const canCorrectThis =
      canCorrectSender &&
      row.status === 'approved' &&
      row.verified_sender_source !== 'legacy_unverified' &&
      Boolean(row.verified_sender_phone_raw);

    const reviewerText = row.verified_by_name
      ? row.verified_by_name
      : row.verified_by
        ? employeeNameById.get(row.verified_by) ?? row.verified_by
        : canReviewThis
          ? td('payReviewerUnassignedSafe')
          : row.verified_at
            ? td('payReviewerRecordedAudit')
            : td('none');

    return (
      <div dir={dir} className="space-y-4">
        {/* Dedicated Full-Page Request Top Bar */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={closeRequestDetail}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{td('payBackToQueueBtn')}</span>
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  dir="ltr"
                  className="font-mono text-xs font-bold text-[#D90429] tabular-nums"
                >
                  {row.id}
                </span>
                {fifoPos !== undefined && (
                  <span
                    dir="ltr"
                    className="font-mono text-[11px] font-bold text-[#D90429] tabular-nums"
                  >
                    {td('payFifoBadge', { pos: fifoPos })}
                  </span>
                )}
                <span
                  className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-bold ${statusMeta.badgeClass}`}
                >
                  {td(statusMeta.labelKey)}
                </span>
              </div>
              <h2 className="font-display text-base font-bold text-[#111827] truncate mt-0.5">
                {row.product_name} · {formatUsdPrice(row.expected_price)}
              </h2>
            </div>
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
            <span>{td('refresh')}</span>
          </button>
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

        {/* Full-Page Payment Verification Detail Body */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#6B7280]">
              <span className="capitalize font-medium text-[#374151]">
                {row.product_type}
              </span>
              <span aria-hidden="true">·</span>
              <span className="uppercase font-medium text-[#374151]">
                {row.platform}
              </span>
              {row.legacy_store_order_id && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono text-[#374151]">
                    {td('payLegacyPrefix', { id: row.legacy_store_order_id })}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {td('payCreatedAt', {
                  dt: new Date(row.created_at).toLocaleString(locale),
                })}
              </span>
            </div>
            <span className="font-display text-base font-extrabold text-[#111827] tabular-nums">
              {formatUsdPrice(row.expected_price)}
            </span>
          </div>

          {/* Structured Data Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-black/[0.06] bg-[#FAFAFB] p-3">
              <p className="text-[11px] text-[#6B7280]">
                {td('payWalletMerchantLabel')}
              </p>
              <p className="font-semibold text-[#111827] mt-0.5">
                {row.wallet_name}
              </p>
              <p className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                {td('payToMerchantPrefix')}
                <span dir="ltr">{row.receiving_number}</span>
              </p>
            </div>

            <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-violet-900">
                  {td('paySenderClaimedLabel')}
                </p>
                <CopyValueButton
                  value={row.sender_phone_raw}
                  label={td('paySenderClaimedLabel')}
                  className="!min-h-[26px] !px-2 !text-[10px]"
                />
              </div>
              <p
                dir="ltr"
                className="font-mono text-sm sm:text-base font-bold text-[#7C3AED] tabular-nums select-all rtl:text-right"
              >
                {row.sender_phone_raw || '—'}
              </p>
              {row.transfer_reference && (
                <p className="font-mono text-[11px] text-[#6B7280] truncate">
                  {td('payRefPrefix')}
                  <span dir="ltr">{row.transfer_reference}</span>
                </p>
              )}
            </div>

            <div className="rounded-xl border border-violet-200/70 bg-white p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-[#374151]">
                  {td('payVerifiedOriginalSenderLabel')}
                </p>
                <CopyValueButton
                  value={row.verified_sender_phone_raw}
                  label={td('payVerifiedOriginalSenderLabel')}
                  className="!min-h-[26px] !px-2 !text-[10px]"
                />
              </div>
              <p
                dir={row.verified_sender_phone_raw ? 'ltr' : undefined}
                className={`font-mono text-sm sm:text-base font-bold tabular-nums select-all ${
                  row.verified_sender_phone_raw
                    ? 'text-[#7C3AED] rtl:text-right'
                    : 'text-[#6B7280]'
                }`}
              >
                {row.verified_sender_phone_raw ?? td('payNotVerifiedYet')}
              </p>
              <p className="text-[11px] text-[#6B7280]">
                {td(VERIFIED_SOURCE_LABEL_KEYS[row.verified_sender_source])}
              </p>
            </div>

            <div className="rounded-xl border border-black/[0.06] bg-[#FAFAFB] p-3">
              <p className="text-[11px] text-[#6B7280]">
                {td('payReviewerTimeLabel')}
              </p>
              <p className="font-semibold text-[#111827] mt-0.5">
                {reviewerText}
              </p>
              {row.verified_at && (
                <p className="text-[11px] text-[#6B7280] tabular-nums">
                  {new Date(row.verified_at).toLocaleString(locale)}
                </p>
              )}
            </div>
          </div>

          {row.customer_note && (
            <div className="rounded-xl border border-black/[0.06] bg-[#FAFAFB] px-3.5 py-2.5 text-xs text-[#374151]">
              <span className="font-semibold text-[#6B7280]">
                {td('payCustomerNoteLabel')}
              </span>
              {row.customer_note}
            </div>
          )}

          {row.rejection_reason && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-[#B91C1C]">
              <span className="font-semibold">
                {td('payRejectionReasonColon')}
              </span>
              {row.rejection_reason}
            </div>
          )}

          {/* Primary Action Buttons */}
          {(canReviewThis || isLegacyUnverified || canCorrectThis) &&
            !isActionOpen && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
                {canReviewThis && (
                  <>
                    <button
                      type="button"
                      onClick={() => openAction('approve', row)}
                      className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{td('payApproveBtn')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openAction('reject', row)}
                      className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>{td('payRejectAction')}</span>
                    </button>
                  </>
                )}

                {isLegacyUnverified && (
                  <button
                    type="button"
                    onClick={() => openAction('verify_legacy', row)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{td('payLegacyVerifyAction')}</span>
                  </button>
                )}

                {canCorrectThis && (
                  <button
                    type="button"
                    onClick={() => openAction('correct_sender', row)}
                    className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{td('payCorrectSenderAction')}</span>
                  </button>
                )}
              </div>
            )}

          {/* Action Form */}
          {isActionOpen && activeAction && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSubmitAction(row);
              }}
              className="pt-3 border-t border-black/[0.08] space-y-3"
            >
              <div className="space-y-1">
                <p className="text-xs font-bold text-[#111827]">
                  {activeAction.type === 'approve' && td('payFormApproveTitle')}
                  {activeAction.type === 'reject' && td('payFormRejectTitle')}
                  {activeAction.type === 'verify_legacy' &&
                    td('payFormLegacyTitle')}
                  {activeAction.type === 'correct_sender' &&
                    td('payFormCorrectTitle')}
                </p>
                <p className="text-[11px] text-[#6B7280]">
                  {activeAction.type === 'approve' && td('payFormApproveDesc')}
                  {activeAction.type === 'reject' && td('payFormRejectDesc')}
                  {activeAction.type === 'verify_legacy' &&
                    td('payFormLegacyDesc')}
                  {activeAction.type === 'correct_sender' &&
                    td('payFormCorrectDesc')}
                </p>
              </div>

              {activeAction.type === 'approve' ? (
                <div className="rounded-xl border border-black/[0.08] bg-[#FAFAFB] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('payFieldOrderProduct')}
                    </p>
                    <p className="font-semibold text-[#111827] mt-0.5 truncate">
                      <span dir="ltr">{row.id}</span> · {row.product_name}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('payFieldExpectedAmount')}
                    </p>
                    <p className="font-bold text-[#111827] mt-0.5 tabular-nums">
                      {formatUsdPrice(row.expected_price)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('payFieldPaymentWallet')}
                    </p>
                    <p className="font-semibold text-[#111827] mt-0.5">
                      {row.wallet_name}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('payFieldCustomerSenderPhone')}
                    </p>
                    <p
                      dir="ltr"
                      className="font-mono font-bold text-[#7C3AED] mt-0.5 tabular-nums rtl:text-right"
                    >
                      {row.sender_phone_raw || '—'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeAction.type !== 'reject' && (
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-[#374151]">
                        {td('payInputVerifiedSenderLabel')}
                      </label>
                      <input
                        type="tel"
                        dir="ltr"
                        inputMode="tel"
                        enterKeyHint="next"
                        required
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        onKeyDown={(e) =>
                          handleSequentialFieldKeyDown(e, {
                            scopeEl: e.currentTarget.form,
                          })
                        }
                        placeholder={td('payInputPhonePlaceholder')}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs font-mono text-[#111827] outline-none focus:border-[#D90429]"
                      />
                    </div>
                  )}

                  <div
                    className={`space-y-1 ${
                      activeAction.type === 'reject' ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <label className="block text-[11px] font-semibold text-[#374151]">
                      {activeAction.type === 'reject'
                        ? td('payInputRejectReasonReq')
                        : activeAction.type === 'correct_sender'
                          ? td('payInputAuditReasonReq')
                          : td('payInputReviewNoteOpt')}
                    </label>
                    <input
                      type="text"
                      enterKeyHint="done"
                      required={
                        activeAction.type === 'reject' ||
                        activeAction.type === 'correct_sender'
                      }
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      onKeyDown={(e) =>
                        handleSequentialFieldKeyDown(e, {
                          scopeEl: e.currentTarget.form,
                          onSubmitLast: () => e.currentTarget.form?.requestSubmit(),
                        })
                      }
                      placeholder={
                        activeAction.type === 'reject'
                          ? td('payPlaceholderRejectReasonEx')
                          : activeAction.type === 'correct_sender'
                            ? td('payPlaceholderCorrectReasonEx')
                            : td('payPlaceholderLegacyNoteEx')
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={isBusy}
                  className={`min-h-[44px] px-5 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    activeAction.type === 'reject'
                      ? 'bg-[#D90429] hover:bg-[#B80322]'
                      : 'bg-[#16A34A] hover:bg-[#15803D]'
                  }`}
                >
                  {isBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {activeAction.type === 'approve' &&
                      td('payBtnConfirmApproval')}
                    {activeAction.type === 'reject' &&
                      td('payBtnConfirmRejection')}
                    {activeAction.type === 'verify_legacy' &&
                      td('payBtnSaveVerifiedSender')}
                    {activeAction.type === 'correct_sender' &&
                      td('paySaveCorrectionBtn')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={closeAction}
                  className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] whitespace-nowrap shrink-0"
                >
                  {td('cancel')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir={dir} className="space-y-4">
      {/* Header & Search Container */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              {td('payInboxTitle')}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              {td('payInboxFifoSummary', {
                pending: counts.needs_review,
                total: requests.length,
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

        {/* Status Segmented Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {FILTER_TABS.map((tab) => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border transition-colors ${
                  active
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-[#F9FAFB] text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                <span>{td(tab.labelKey)}</span>
                <span
                  className={`tabular-nums ${
                    active ? 'text-white/90' : 'text-[#6B7280]'
                  }`}
                >
                  ({counts[tab.id]})
                </span>
              </button>
            );
          })}
        </div>

        {/* Search Input */}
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
            placeholder={td('paySearchBoxPlaceholder')}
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

      {/* Inbox List */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-4 divide-y divide-black/[0.06]">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="py-3.5 space-y-2 animate-pulse">
                <div className="h-4 w-48 bg-gray-200 rounded" />
                <div className="h-3.5 w-72 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              {td('payEmptyTitle')}
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? td('payEmptySearchHint')
                : td('payEmptyFifoHint')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.07]">
            {filteredRequests.map((row, idx) => {
              const displayNumber = idx + 1;
              const statusMeta = STATUS_META[row.status];
              const fifoPos = fifoPositionById.get(row.id);
              const isHighlighted = highlightedId === row.id;
              const canReviewThis = isPaymentActionRequired(row);

              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => openRequestDetail(row.id)}
                  className={`w-full min-h-[60px] px-3 sm:px-4 py-3 text-start flex items-center gap-2.5 sm:gap-3 transition-colors ${
                    isHighlighted
                      ? 'bg-red-50/40 ring-1 ring-inset ring-[#D90429]/30'
                      : 'bg-white hover:bg-[#FAFAFB]'
                  }`}
                >
                  {/* Sequential Display Number */}
                  <span className="w-7 h-7 rounded-lg border border-black/[0.08] bg-[#F9FAFB] text-xs font-mono font-bold text-[#111827] flex items-center justify-center shrink-0 tabular-nums">
                    {displayNumber}
                  </span>

                  {/* Row Summary */}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      {canReviewThis && (
                        <span
                          aria-label={td('payNeedsReviewAria')}
                          className="w-2 h-2 rounded-full bg-[#D90429] shrink-0"
                        />
                      )}
                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums ${
                          canReviewThis
                            ? 'font-bold text-[#111827]'
                            : 'font-semibold text-[#374151]'
                        }`}
                      >
                        {row.id}
                      </span>
                      <span
                        className={`truncate ${
                          canReviewThis
                            ? 'font-display font-bold text-[#111827]'
                            : 'font-semibold text-[#374151]'
                        }`}
                      >
                        {row.product_name}
                      </span>
                      <span className="text-[#9CA3AF]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[#4B5563] truncate">
                        {row.wallet_name}
                      </span>
                      {fifoPos !== undefined && (
                        <span
                          dir="ltr"
                          className="font-mono text-[11px] font-bold text-[#D90429] tabular-nums"
                        >
                          {td('payFifoBadge', { pos: fifoPos })}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7280] truncate">
                      <span className="font-mono font-semibold text-[#374151] tabular-nums">
                        {td('payClaimedPrefix')}
                        <span dir="ltr">{row.sender_phone_raw || '—'}</span>
                      </span>
                      {row.transfer_reference && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono truncate">
                            {td('payRefPrefix')}
                            <span dir="ltr">{row.transfer_reference}</span>
                          </span>
                        </>
                      )}
                      {row.legacy_store_order_id && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr" className="font-mono">
                            {td('payLegacyPrefix', {
                              id: row.legacy_store_order_id,
                            })}
                          </span>
                        </>
                      )}
                      {row.customer_note && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{row.customer_note}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Right Amount, Status & Timestamp */}
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-end space-y-0.5">
                      <div className="flex items-center justify-end gap-2">
                        <span className="font-display text-xs sm:text-sm font-extrabold text-[#111827] tabular-nums">
                          {formatUsdPrice(row.expected_price)}
                        </span>
                        <span
                          className={`hidden sm:inline-block px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${statusMeta.badgeClass}`}
                        >
                          {td(statusMeta.labelKey)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B7280] tabular-nums">
                        {formatShortTimestamp(row.created_at, locale)}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0 rtl:rotate-180" />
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
