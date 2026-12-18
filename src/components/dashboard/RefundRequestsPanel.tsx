import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { CenteredOrderModal } from '../coins/CenteredOrderModal';
import { CopyValueButton } from './CopyValueButton';
import { useDashboardI18n } from '../../context/LanguageContext';
import type { DashboardMessageKey } from '../../i18n/dashboard';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
} from '../../services/dashboardRealtime';
import { pingStaffPresence } from '../../services/paymentVerification';
import {
  adminDecideRefundRequest,
  listStaffRefundRequests,
  subscribeToRefundSyncSignals,
  toReadableRefundError,
  type RefundRequestStatus,
  type RefundSourceTrigger,
  type StaffRefundRequest,
} from '../../services/staffRefunds';
import {
  formatShortTimestamp,
  isRefundPendingStatus as isPendingRefundStatus,
  sortRefundRequestsFifo,
} from '../../services/staffNotifications';
import { formatUsdPrice } from '../../services/storeProducts';
import { usePublicStoreSettings } from '../../hooks/usePublicStoreSettings';
import { getVerificationFieldLabels } from '../../lib/checkoutForm';
import type {
  EmployeeAccount,
  StaffPermissions,
  StoreSettingsBundle,
} from '../../types/database';

type FilterTab = 'pending' | 'completed' | 'rejected' | 'all';

type ModalDecisionState =
  | { type: 'completed'; id: string }
  | { type: 'rejected'; id: string }
  | null;

interface RefundRequestsPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  externalSettings?: StoreSettingsBundle;
  initialRequests?: StaffRefundRequest[];
  hasExternalInitialRequests?: boolean;
  selectedRefundId?: string | null;
  onSelectRefundId?: (id: string | null) => void;
  focusTarget?: { id: string; nonce: number } | null;
  onQueueMutated?: () => void | Promise<void>;
  onRequestsLoaded?: (rows: StaffRefundRequest[]) => void;
}

const SOURCE_TRIGGER_LABEL_KEYS: Record<
  RefundSourceTrigger,
  DashboardMessageKey
> = {
  customer_verification_failed: 'refSrcEmailCodeFailed',
  customer_queue_passed: 'refSrcQueueMissed',
  customer_after_payment: 'refSrcAfterPayment',
  customer_after_second_queue_pass: 'refSrcSecondQueuePass',
  employee_escalation: 'refSrcEmployeeEsc',
  support_escalation: 'refSrcSupportEsc',
  legacy_010_backfill: 'refSrcLegacyBackfill',
};

const FILTER_TABS: Array<{ id: FilterTab; labelKey: DashboardMessageKey }> = [
  { id: 'pending', labelKey: 'refTabPending' },
  { id: 'completed', labelKey: 'refTabCompleted' },
  { id: 'rejected', labelKey: 'refundFilterRejected' },
  { id: 'all', labelKey: 'refundFilterAll' },
];

function isRejectedRefundStatus(status: RefundRequestStatus): boolean {
  return status === 'rejected' || status === 'refund_failed';
}

function getStatusMeta(status: RefundRequestStatus): {
  labelKey: DashboardMessageKey;
  badgeClass: string;
} {
  if (status === 'refund_confirmed_completed') {
    return {
      labelKey: 'refStatusCompleted',
      badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    };
  }
  if (isRejectedRefundStatus(status)) {
    return {
      labelKey: status === 'refund_failed' ? 'refStatusFailed' : 'refundStatusRejected',
      badgeClass: 'bg-red-50 border-red-200 text-[#B91C1C]',
    };
  }
  return {
    labelKey: 'refTabPending',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  };
}

function getCustomerDisplay(
  row: StaffRefundRequest,
  guestFallback: string
): string {
  return (
    row.customer_full_name ||
    (row.customer_username ? `@${row.customer_username}` : null) ||
    row.customer_email ||
    guestFallback
  );
}

export function RefundRequestsPanel({
  isAdmin = false,
  currentUserId,
  employees = [],
  externalSettings,
  initialRequests,
  hasExternalInitialRequests = false,
  selectedRefundId: controlledSelectedRefundId,
  onSelectRefundId,
  focusTarget = null,
  onQueueMutated,
  onRequestsLoaded,
}: RefundRequestsPanelProps) {
  const { dir, locale, td } = useDashboardI18n();
  const storeSettings = usePublicStoreSettings({
    externalSettings,
    enabled: true,
    refreshOnFocus: true,
  });
  const verificationLabels = useMemo(
    () => getVerificationFieldLabels(storeSettings.website_content),
    [storeSettings.website_content]
  );
  const [requests, setRequests] = useState<StaffRefundRequest[]>(() =>
    hasExternalInitialRequests && isAdmin
      ? sortRefundRequestsFifo(initialRequests ?? [])
      : []
  );
  const [filterTab, setFilterTab] = useState<FilterTab>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialRequests && isAdmin);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [internalSelectedRefundId, setInternalSelectedRefundId] = useState<
    string | null
  >(null);
  const effectiveSelectedRefundId =
    controlledSelectedRefundId !== undefined
      ? controlledSelectedRefundId
      : internalSelectedRefundId;

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [modalDecision, setModalDecision] = useState<ModalDecisionState>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const inFlightRef = useRef<Set<string>>(new Set());
  const savedScrollYRef = useRef<number>(0);
  const handledFocusNonceRef = useRef<number | null>(null);

  const employeeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of employees) {
      map.set(emp.id, emp.full_name || emp.username);
    }
    return map;
  }, [employees]);

  const formatStaffRef = useCallback(
    (staffId: string | null) => {
      if (!staffId) return '—';
      if (currentUserId && staffId === currentUserId) {
        return td('refundActorYou');
      }
      return (
        employeeNameById.get(staffId) ??
        td('refundActorAdmin', { id: staffId.slice(0, 8) })
      );
    },
    [currentUserId, employeeNameById, td]
  );

  const onRequestsLoadedRef = useRef(onRequestsLoaded);
  onRequestsLoadedRef.current = onRequestsLoaded;

  const loadRefundsRaw = useCallback(
    async (silent = false) => {
      if (!isAdmin) {
        setRequests([]);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const rows = sortRefundRequestsFifo(
          await listStaffRefundRequests({
            status: null,
            limit: 300,
          })
        );
        setRequests(rows);
        onRequestsLoadedRef.current?.(rows);
      } catch (err) {
        setError(
          toReadableRefundError(err, td('refErrUnableLoad'))
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isAdmin, td]
  );

  const loadRefundsRawRef = useRef(loadRefundsRaw);
  loadRefundsRawRef.current = loadRefundsRaw;
  const silentRefundRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);
  if (!silentRefundRunnerRef.current) {
    silentRefundRunnerRef.current = createCoalescedAsyncRunner(() =>
      loadRefundsRawRef.current(true)
    );
  }

  useEffect(() => {
    const runner = silentRefundRunnerRef.current;
    return () => runner?.cancel();
  }, []);

  const loadRefunds = useCallback((silent = false) => {
    if (silent && silentRefundRunnerRef.current) {
      return silentRefundRunnerRef.current.trigger();
    }
    return loadRefundsRawRef.current(false);
  }, []);

  const skippedInitialFetchRef = useRef(hasExternalInitialRequests);

  useEffect(() => {
    if (skippedInitialFetchRef.current) {
      skippedInitialFetchRef.current = false;
      return;
    }
    void loadRefunds(false);
  }, [loadRefunds, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    void pingStaffPresence();
    const heartbeatId = window.setInterval(() => {
      void pingStaffPresence();
    }, 15_000);
    const unsubscribe = subscribeToRefundSyncSignals(() => {
      void loadRefunds(true);
    });
    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      void loadRefunds(true);
    });
    return () => {
      window.clearInterval(heartbeatId);
      unsubscribe();
      unsubCatchUp();
    };
  }, [isAdmin, loadRefunds]);

  const countsByTab = useMemo(() => {
    const counts: Record<FilterTab, number> = {
      pending: 0,
      completed: 0,
      rejected: 0,
      all: requests.length,
    };

    for (const row of requests) {
      if (row.status === 'refund_confirmed_completed') {
        counts.completed += 1;
      } else if (isRejectedRefundStatus(row.status)) {
        counts.rejected += 1;
      } else {
        counts.pending += 1;
      }
    }
    return counts;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortRefundRequestsFifo(requests).filter((row) => {
      if (filterTab === 'pending' && !isPendingRefundStatus(row.status)) {
        return false;
      }
      if (
        filterTab === 'completed' &&
        row.status !== 'refund_confirmed_completed'
      ) {
        return false;
      }
      if (filterTab === 'rejected' && !isRejectedRefundStatus(row.status)) {
        return false;
      }

      if (!q) return true;
      return (
        row.id.toLowerCase().includes(q) ||
        row.payment_request_id.toLowerCase().includes(q) ||
        (row.shipping_order_id ?? '').toLowerCase().includes(q) ||
        (row.product_name ?? '').toLowerCase().includes(q) ||
        (row.wallet_name ?? '').toLowerCase().includes(q) ||
        (row.customer_email ?? '').toLowerCase().includes(q) ||
        (row.player_id ?? '').toLowerCase().includes(q) ||
        (row.customer_username ?? '').toLowerCase().includes(q) ||
        (row.customer_full_name ?? '').toLowerCase().includes(q) ||
        (row.verified_original_sender_raw ?? '').toLowerCase().includes(q) ||
        row.customer_reason.toLowerCase().includes(q) ||
        row.review_note.toLowerCase().includes(q)
      );
    });
  }, [filterTab, requests, searchQuery]);

  const openDetailView = useCallback(
    (refundId: string) => {
      if (effectiveSelectedRefundId === null && typeof window !== 'undefined') {
        savedScrollYRef.current = window.scrollY;
      }
      setError(null);
      setNotice(null);
      if (controlledSelectedRefundId === undefined) {
        setInternalSelectedRefundId(refundId);
      }
      onSelectRefundId?.(refundId);
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'auto' });
        });
      }
    },
    [controlledSelectedRefundId, effectiveSelectedRefundId, onSelectRefundId]
  );

  const closeDetailView = useCallback(
    (force = false) => {
      if (!force && (submittingId || modalDecision)) return;
      if (controlledSelectedRefundId === undefined) {
        setInternalSelectedRefundId(null);
      }
      onSelectRefundId?.(null);
      if (typeof window !== 'undefined') {
        const targetScroll = savedScrollYRef.current;
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetScroll, behavior: 'auto' });
        });
      }
    },
    [controlledSelectedRefundId, modalDecision, onSelectRefundId, submittingId]
  );

  useEffect(() => {
    if (!focusTarget || loading) return;
    if (handledFocusNonceRef.current === focusTarget.nonce) return;

    const target = requests.find((r) => r.id === focusTarget.id);
    if (!target) return;

    handledFocusNonceRef.current = focusTarget.nonce;
    openDetailView(target.id);
    setHighlightedId(target.id);

    const timer = window.setTimeout(() => {
      setHighlightedId((prev) => (prev === target.id ? null : prev));
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [focusTarget, loading, requests, openDetailView]);

  const selectedRefund = useMemo(
    () =>
      effectiveSelectedRefundId
        ? requests.find((row) => row.id === effectiveSelectedRefundId) ?? null
        : null,
    [requests, effectiveSelectedRefundId]
  );

  const modalDecisionRow = useMemo(
    () =>
      modalDecision
        ? requests.find((row) => row.id === modalDecision.id) ?? null
        : null,
    [requests, modalDecision]
  );

  useEffect(() => {
    if (!modalDecision || submittingId) return;
    if (!modalDecisionRow || !isPendingRefundStatus(modalDecisionRow.status)) {
      setModalDecision(null);
      setDecisionNote('');
      setModalError(null);
      if (modalDecisionRow) {
        setNotice(
          td('refNoticeRealtimeUpdate', {
            id: modalDecisionRow.id,
            status: td(getStatusMeta(modalDecisionRow.status).labelKey),
          })
        );
      }
    }
  }, [modalDecision, modalDecisionRow, submittingId, td]);

  const openDecisionModal = (
    type: 'completed' | 'rejected',
    row: StaffRefundRequest
  ) => {
    setModalDecision({ type, id: row.id });
    setDecisionNote('');
    setModalError(null);
    setError(null);
    setNotice(null);
  };

  const closeDecisionModal = () => {
    if (submittingId) return;
    setModalDecision(null);
    setDecisionNote('');
    setModalError(null);
  };

  const handleConfirmModalDecision = async () => {
    if (!modalDecision || !modalDecisionRow) return;
    const { type } = modalDecision;
    const row = modalDecisionRow;
    if (inFlightRef.current.has(row.id)) return;

    inFlightRef.current.add(row.id);
    setSubmittingId(row.id);
    setModalError(null);
    setError(null);
    setNotice(null);

    try {
      const res = await adminDecideRefundRequest({
        refundId: row.id,
        decision: type,
        note: decisionNote,
      });
      setModalDecision(null);
      setDecisionNote('');
      closeDetailView(true);
      setNotice(
        type === 'completed'
          ? td('refNoticeMarkedCompleted', { id: res.refund_id })
          : td('refNoticeMarkedRejected', { id: res.refund_id })
      );
      await loadRefunds(true);
      await onQueueMutated?.();
    } catch (err) {
      setModalError(
        toReadableRefundError(err, td('refErrUnableUpdate'))
      );
    } finally {
      inFlightRef.current.delete(row.id);
      setSubmittingId(null);
    }
  };

  if (!isAdmin) {
    return (
      <div
        dir={dir}
        className="bg-white rounded-2xl border border-red-200 p-6 text-center space-y-2"
      >
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          {td('refAdminAccessTitle')}
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          {td('refAdminAccessBody')}
        </p>
      </div>
    );
  }

  if (effectiveSelectedRefundId === null) {
    return (
      <div dir={dir} className="space-y-4">
        {/* Header & Filter Bar */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[#111827]">
                {td('refInboxTitle')}
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                {td('refInboxFifoSubtitle', { count: countsByTab.pending })}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadRefunds(true)}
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

          {/* Status Tabs */}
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
                    ({countsByTab[tab.id]})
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
              placeholder={td('refSearchBoxPlaceholder')}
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

        {/* Refund List (Clean clickable rows opening Dedicated Full-Page Detail View) */}
        <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
          {loading ? (
            <div className="p-4 divide-y divide-black/[0.06]">
              {[0, 1, 2].map((skeleton) => (
                <div key={skeleton} className="py-4 space-y-2.5 animate-pulse">
                  <div className="h-4 w-44 bg-gray-200 rounded" />
                  <div className="h-3.5 w-72 bg-gray-100 rounded" />
                </div>
              ))}
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <RotateCcw className="w-8 h-8 text-[#9CA3AF] mx-auto" />
              <p className="font-display text-sm font-bold text-[#111827]">
                {td('refEmptyTabTitle')}
              </p>
              <p className="text-xs text-[#6B7280]">
                {searchQuery.trim()
                  ? td('refEmptySearchHint')
                  : td('refEmptyDefaultHint')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/[0.07]">
              {filteredRequests.map((row, idx) => {
                const displayNumber = idx + 1;
                const statusMeta = getStatusMeta(row.status);
                const isPending = isPendingRefundStatus(row.status);
                const isHighlighted = highlightedId === row.id;
                const customerDisplay = getCustomerDisplay(
                  row,
                  td('refundGuestCustomer')
                );
                const orderRef = row.shipping_order_id || row.payment_request_id;
                const hasVerifiedSender = Boolean(
                  row.verified_original_sender_raw?.trim()
                );
                const verifiedSender =
                  row.verified_original_sender_raw?.trim() ||
                  td('refundNotRecorded');

                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => openDetailView(row.id)}
                    className={`w-full min-h-[60px] px-3 sm:px-4 py-3 text-start transition-colors flex items-center gap-2.5 sm:gap-3 ${
                      isHighlighted
                        ? 'bg-red-50/40 ring-1 ring-inset ring-[#D90429]/30'
                        : 'hover:bg-[#FAFAFB]'
                    }`}
                  >
                    {/* Sequential Number Identifier */}
                    <span className="w-7 h-7 rounded-lg border border-black/[0.08] bg-[#F9FAFB] text-xs font-mono font-bold text-[#111827] flex items-center justify-center shrink-0 tabular-nums">
                      {displayNumber}
                    </span>

                    {/* Concise Summary */}
                    <div className="min-w-0 space-y-0.5 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        {isPending && (
                          <span
                            aria-label={td('refPendingActionAria')}
                            className="w-2 h-2 rounded-full bg-[#D90429] shrink-0"
                          />
                        )}
                        <span
                          dir="ltr"
                          className={`font-mono tabular-nums ${
                            isPending
                              ? 'font-bold text-[#111827]'
                              : 'font-semibold text-[#374151]'
                          }`}
                        >
                          {orderRef}
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span
                          dir="ltr"
                          className="font-mono text-[11px] text-[#6B7280] tabular-nums"
                        >
                          {row.id}
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-semibold text-[#111827] truncate">
                          {customerDisplay}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7280] truncate">
                        {row.product_name && (
                          <>
                            <span className="font-medium text-[#374151] truncate">
                              {row.product_name}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#D90429] tabular-nums">
                          <Phone className="w-3 h-3 shrink-0" />
                          <span dir={hasVerifiedSender ? 'ltr' : undefined}>
                            {verifiedSender}
                          </span>
                        </span>
                        {row.customer_reason && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{row.customer_reason}</span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Right Amount, Status & Timestamp */}
                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-end space-y-0.5">
                        <div className="flex items-center justify-end gap-2">
                          <span
                            dir="ltr"
                            className="font-display text-xs sm:text-sm font-extrabold text-[#111827] tabular-nums"
                          >
                            {row.refund_amount !== null
                              ? `${formatUsdPrice(row.refund_amount)} USD`
                              : '—'}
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

  return (
    <div dir={dir} className="space-y-4">
      {/* Top Bar with Back Button */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={Boolean(submittingId || modalDecision)}
          onClick={() => closeDetailView(false)}
          className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
          <span>{td('refBackToQueueBtn')}</span>
        </button>

        <button
          type="button"
          onClick={() => void loadRefunds(true)}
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

      {!selectedRefund ? (
        loading ? (
          <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-2">
            <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
            <p className="text-xs text-[#6B7280]">
              {td('refLoadingId', { id: effectiveSelectedRefundId })}
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-3">
            <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
            <div className="space-y-1">
              <h2 className="font-display text-sm font-bold text-[#111827]">
                {td('refNotAvailableTitle')}
              </h2>
              <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                {td('refNotAvailablePrefix')}
                <span
                  dir="ltr"
                  className="font-mono font-semibold text-[#111827]"
                >
                  {effectiveSelectedRefundId}
                </span>
                {td('refNotAvailableSuffix')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => closeDetailView(true)}
              className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{td('refBackToQueueBtn')}</span>
            </button>
          </div>
        )
      ) : (
        (() => {
          const statusMeta = getStatusMeta(selectedRefund.status);
          const isPending = isPendingRefundStatus(selectedRefund.status);
          const hasVerifiedSender = Boolean(
            selectedRefund.verified_original_sender_raw?.trim()
          );
          const verifiedSender =
            selectedRefund.verified_original_sender_raw?.trim() ||
            td('refundNotRecorded');
          const customerDisplay = getCustomerDisplay(
            selectedRefund,
            td('refundGuestCustomer')
          );

          return (
            <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
              <div className="bg-[#111827] text-white px-5 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-white/10">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#D90429] flex items-center justify-center shrink-0">
                    <RotateCcw className="w-4 h-4 text-white" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base sm:text-lg font-bold text-white truncate">
                        {td('refDetailHeaderTitle')}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {td(statusMeta.labelKey)}
                      </span>
                    </div>
                    <p
                      dir="ltr"
                      className="text-xs font-mono text-white/65 tabular-nums truncate rtl:text-right"
                    >
                      {selectedRefund.id} · {selectedRefund.payment_request_id}
                      {selectedRefund.shipping_order_id
                        ? ` · ${selectedRefund.shipping_order_id}`
                        : ''}
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-5 sm:p-6 space-y-4 bg-[#F8F9FA]">
                {/* Highlighted Verified Original Sender Payment Number */}
                <div className="rounded-2xl border-2 border-[#D90429]/30 bg-[#FEF2F2] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-[#991B1B]">
                      {td('refundCardOriginalSender')}
                      {selectedRefund.wallet_name
                        ? ` (${selectedRefund.wallet_name})`
                        : ''}
                    </p>
                    <p
                      dir={hasVerifiedSender ? 'ltr' : undefined}
                      className="font-mono text-lg sm:text-xl font-extrabold text-[#D90429] tracking-tight tabular-nums break-all rtl:text-right"
                    >
                      {verifiedSender}
                    </p>
                  </div>
                  {hasVerifiedSender && (
                    <CopyValueButton
                      value={verifiedSender}
                      label={td('refundCardOriginalSender')}
                    />
                  )}
                </div>

                {/* Structured Refund & Order Info */}
                <div className="rounded-2xl border border-black/[0.08] bg-white p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('refFieldOrderRef')}
                    </p>
                    <p
                      dir="ltr"
                      className="font-mono font-semibold text-[#111827] mt-0.5 tabular-nums rtl:text-right"
                    >
                      {selectedRefund.shipping_order_id ||
                        selectedRefund.payment_request_id}
                    </p>
                    {selectedRefund.shipping_order_id && (
                      <p className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                        {td('refPaymentPrefix')}
                        <span dir="ltr">{selectedRefund.payment_request_id}</span>
                      </p>
                    )}
                  </div>

                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('refFieldAmountCurrency')}
                    </p>
                    <p
                      dir="ltr"
                      className="font-display text-base font-extrabold text-[#111827] mt-0.5 tabular-nums rtl:text-right"
                    >
                      {selectedRefund.refund_amount !== null
                        ? `${formatUsdPrice(selectedRefund.refund_amount)} USD`
                        : '—'}
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('refFieldCustomerName')}
                    </p>
                    <p className="font-semibold text-[#111827] mt-0.5 break-words">
                      {customerDisplay}
                    </p>
                    {selectedRefund.customer_email &&
                      selectedRefund.customer_email !== customerDisplay && (
                        <p className="text-[11px] text-[#6B7280] break-all">
                          {verificationLabels.emailLabel}:{' '}
                          <span dir="ltr">{selectedRefund.customer_email}</span>
                        </p>
                      )}
                    {selectedRefund.player_id && (
                      <p className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                        {verificationLabels.playerIdLabel}:{' '}
                        <span dir="ltr">{selectedRefund.player_id}</span>
                      </p>
                    )}
                  </div>

                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('refFieldProductPackage')}
                    </p>
                    <p className="font-semibold text-[#111827] mt-0.5">
                      {selectedRefund.product_name || '—'}
                    </p>
                    {(selectedRefund.product_type ||
                      selectedRefund.platform) && (
                      <p className="text-[11px] uppercase font-medium text-[#6B7280]">
                        {[selectedRefund.product_type, selectedRefund.platform]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('refFieldRequestDateTime')}
                    </p>
                    <p className="font-semibold text-[#111827] mt-0.5 tabular-nums">
                      {new Date(selectedRefund.created_at).toLocaleString(locale)}
                    </p>
                  </div>

                  <div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('refFieldCurrentStatus')}
                    </p>
                    <p className="font-semibold text-[#111827] mt-0.5">
                      {td(statusMeta.labelKey)}
                    </p>
                    <p className="text-[11px] text-[#6B7280]">
                      {selectedRefund.confirmed_at
                        ? td('refCompletedByTime', {
                            actor: formatStaffRef(selectedRefund.confirmed_by),
                            dt: new Date(selectedRefund.confirmed_at).toLocaleString(
                              locale
                            ),
                          })
                        : selectedRefund.reviewed_at
                          ? td('refUpdatedByTime', {
                              actor: formatStaffRef(selectedRefund.reviewed_by),
                              dt: new Date(
                                selectedRefund.reviewed_at
                              ).toLocaleString(locale),
                            })
                          : td('refAwaitingDecision')}
                    </p>
                  </div>
                </div>

                {/* Refund Reason */}
                <div className="rounded-2xl border border-black/[0.08] bg-white px-4 py-3 text-xs space-y-1">
                  <p className="text-[11px] font-semibold text-[#6B7280]">
                    {td('refFieldRefundReason')}
                  </p>
                  <p className="font-semibold text-[#111827]">
                    {SOURCE_TRIGGER_LABEL_KEYS[selectedRefund.source_trigger]
                      ? td(
                          SOURCE_TRIGGER_LABEL_KEYS[
                            selectedRefund.source_trigger
                          ]
                        )
                      : selectedRefund.source_trigger}
                  </p>
                  {selectedRefund.customer_reason && (
                    <p className="text-[#374151] leading-relaxed">
                      {selectedRefund.customer_reason}
                    </p>
                  )}
                </div>

                {selectedRefund.status === 'rejected' && (
                  <div className="rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-[#991B1B]">
                    <span className="font-bold">
                      {td('payRejectionReasonColon')}
                    </span>
                    <span>
                      {selectedRefund.review_note.trim() ||
                        td('refNoRejectionReason')}
                    </span>
                  </div>
                )}

                {selectedRefund.status === 'refund_confirmed_completed' &&
                  selectedRefund.confirmation_note.trim() && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
                      <span className="font-bold">
                        {td('refCompletionNoteColon')}
                      </span>
                      <span>{selectedRefund.confirmation_note.trim()}</span>
                    </div>
                  )}
              </div>

              {/* Admin Actions Footer */}
              <div className="bg-white px-5 sm:px-6 py-3.5 flex flex-wrap items-center justify-end gap-2.5 border-t border-black/[0.08]">
                {isPending ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        openDecisionModal('rejected', selectedRefund)
                      }
                      className="flex-1 sm:flex-none min-h-[42px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>{td('refBtnRejectRequest')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        openDecisionModal('completed', selectedRefund)
                      }
                      className="flex-1 sm:flex-none min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{td('refBtnRefundCompleted')}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => closeDetailView(false)}
                    className="min-h-[40px] px-5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
                  >
                    {td('refBackToQueueBtn')}
                  </button>
                )}
              </div>
            </div>
          );
        })()
      )}

      {/* Confirmation / Rejection Dialog */}
      <CenteredOrderModal
        open={Boolean(modalDecision && modalDecisionRow)}
        onClose={submittingId ? undefined : closeDecisionModal}
        closeOnBackdrop={!submittingId}
        closeOnEscape={!submittingId}
        zIndexClass="z-[70]"
        maxWidthClass="max-w-md"
        backdropClassName="bg-black/65 backdrop-blur-[2px]"
        panelClassName="overflow-hidden"
        ariaLabel={
          modalDecision?.type === 'completed'
            ? td('refModalConfirmTitle')
            : td('refundRejectModalTitle')
        }
      >
        {modalDecision && modalDecisionRow && (
          <div dir={dir}>
            <div className="bg-[#111827] text-white px-5 py-4 flex items-center justify-between gap-3 border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    modalDecision.type === 'completed'
                      ? 'bg-[#16A34A]'
                      : 'bg-[#D90429]'
                  }`}
                >
                  {modalDecision.type === 'completed' ? (
                    <CheckCircle2 className="w-4 h-4 text-white" />
                  ) : (
                    <XCircle className="w-4 h-4 text-white" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-sm sm:text-base font-bold text-white truncate">
                    {modalDecision.type === 'completed'
                      ? td('refModalConfirmTitle')
                      : td('refundRejectModalTitle')}
                  </h3>
                  <p
                    dir="ltr"
                    className="text-[11px] font-mono text-white/65 tabular-nums truncate rtl:text-right"
                  >
                    {modalDecisionRow.shipping_order_id ||
                      modalDecisionRow.payment_request_id}{' '}
                    · {modalDecisionRow.id}
                    {modalDecisionRow.refund_amount !== null
                      ? ` · ${formatUsdPrice(modalDecisionRow.refund_amount)} USD`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(submittingId)}
                onClick={closeDecisionModal}
                aria-label={td('close')}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              {modalDecision.type === 'completed' ? (
                <div className="space-y-3">
                  <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">
                    {td('refModalConfirmDesc')}
                  </p>
                  <div className="rounded-xl border-2 border-[#D90429]/30 bg-[#FEF2F2] px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <span
                      dir={
                        modalDecisionRow.verified_original_sender_raw?.trim()
                          ? 'ltr'
                          : undefined
                      }
                      className="font-mono text-base sm:text-lg font-extrabold text-[#D90429] tabular-nums break-all"
                    >
                      {modalDecisionRow.verified_original_sender_raw?.trim() ||
                        td('refundNotRecorded')}
                    </span>
                    {modalDecisionRow.verified_original_sender_raw?.trim() && (
                      <CopyValueButton
                        value={modalDecisionRow.verified_original_sender_raw.trim()}
                        label={td('refundConfirmPayoutTargetLabel')}
                      />
                    )}
                  </div>
                  {!modalDecisionRow.verified_original_sender_raw?.trim() && (
                    <p
                      role="alert"
                      className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] font-medium"
                    >
                      {td('refModalMissingSenderWarn')}
                    </p>
                  )}
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[#374151]">
                      {td('refModalOptionalNoteLabel')}
                    </span>
                    <input
                      type="text"
                      enterKeyHint="done"
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          !submittingId &&
                          modalDecisionRow.verified_original_sender_raw?.trim()
                        ) {
                          e.preventDefault();
                          void handleConfirmModalDecision();
                        }
                      }}
                      placeholder={td('refundPayoutRefPlaceholder')}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                    />
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">
                    {td('refundRejectModalDesc')}
                  </p>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[#374151]">
                      {td('refModalRejectReasonOptLabel')}
                    </span>
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      placeholder={td('refundRejectReasonPlaceholder')}
                      className="w-full px-3 py-2 rounded-xl border border-black/[0.12] text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                    />
                  </label>
                </div>
              )}

              {modalError && (
                <p
                  role="alert"
                  className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] font-medium"
                >
                  {modalError}
                </p>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(submittingId)}
                  onClick={closeDecisionModal}
                  className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50"
                >
                  {td('cancel')}
                </button>
                <button
                  type="button"
                  disabled={
                    Boolean(submittingId) ||
                    (modalDecision.type === 'completed' &&
                      !modalDecisionRow.verified_original_sender_raw?.trim())
                  }
                  onClick={() => void handleConfirmModalDecision()}
                  className={`flex-[1.3] min-h-[42px] rounded-full text-white font-display font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60 ${
                    modalDecision.type === 'completed'
                      ? 'bg-[#16A34A] hover:bg-[#15803D]'
                      : 'bg-[#D90429] hover:bg-[#B80322]'
                  }`}
                >
                  {submittingId && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {modalDecision.type === 'completed'
                      ? td('refModalConfirmTitle')
                      : td('payBtnConfirmRejection')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </CenteredOrderModal>
    </div>
  );
}
