import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { CopyValueButton } from './CopyValueButton';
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
  onQueueMutated?: () => void | Promise<void>;
  onRequestsLoaded?: (rows: PaymentVerificationRequest[]) => void;
}

const STATUS_META: Record<
  PaymentRequestStatus,
  { label: string; textClass: string }
> = {
  pending_verification: {
    label: 'Pending Verification',
    textClass: 'text-amber-700',
  },
  resubmitted: {
    label: 'Resubmitted',
    textClass: 'text-blue-700',
  },
  approved: {
    label: 'Approved',
    textClass: 'text-emerald-700',
  },
  rejected: {
    label: 'Rejected',
    textClass: 'text-[#B91C1C]',
  },
  cancelled_by_customer: {
    label: 'Cancelled by Customer',
    textClass: 'text-[#6B7280]',
  },
};

const VERIFIED_SOURCE_LABELS: Record<VerifiedSenderSource, string> = {
  unverified: 'Unverified',
  employee_verified: 'Employee Verified',
  admin_corrected: 'Admin Corrected',
  legacy_unverified: 'Legacy Unverified (Needs Receipt Check)',
};

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'needs_review', label: 'Needs Review' },
  { id: 'pending_verification', label: 'Pending' },
  { id: 'resubmitted', label: 'Resubmitted' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'cancelled_by_customer', label: 'Cancelled' },
  { id: 'all', label: 'All' },
];

export function PaymentVerificationQueuePanel({
  isAdmin = false,
  permissions,
  employees = [],
  initialRequests,
  hasExternalInitialRequests = false,
  onQueueMutated,
  onRequestsLoaded,
}: PaymentVerificationQueuePanelProps) {
  const canVerifyPayment = Boolean(
    isAdmin || permissions?.can_verify_payment === true
  );
  const canCorrectSender = Boolean(
    isAdmin || permissions?.can_correct_verified_sender === true
  );

  const [requests, setRequests] = useState<PaymentVerificationRequest[]>(() =>
    hasExternalInitialRequests ? (initialRequests ?? []) : []
  );
  const [filterTab, setFilterTab] = useState<FilterTab>('needs_review');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialRequests);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeAction, setActiveAction] = useState<ActiveActionMode>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);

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
        const rows = await listPaymentVerificationRequests({
          status: null,
          limit: 200,
        });
        setRequests(rows);
        onRequestsLoadedRef.current?.(rows);
      } catch (err) {
        setError(
          toReadablePaymentError(
            err,
            'Unable to load Payment Verification Queue.'
          )
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [canVerifyPayment]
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

  useEffect(() => {
    if (!activeAction || submittingId === activeAction.id) return;
    const row = requests.find((r) => r.id === activeAction.id);
    if (!row) {
      setActiveAction(null);
      setPhoneInput('');
      setNoteInput('');
      return;
    }
    const isPending =
      row.status === 'pending_verification' || row.status === 'resubmitted';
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
        `${row.id} changed status to "${STATUS_META[row.status]?.label ?? row.status}" in real time.`
      );
    }
  }, [requests, activeAction, submittingId]);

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
      if (r.status === 'pending_verification' || r.status === 'resubmitted') {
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
      if (r.status === 'pending_verification' || r.status === 'resubmitted') {
        map.set(r.id, idx++);
      }
    }
    return map;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (filterTab === 'needs_review') {
        if (r.status !== 'pending_verification' && r.status !== 'resubmitted') {
          return false;
        }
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
            `${row.id} was already approved by another staff member and linked to ${res.shipping_order_id} (#${res.daily_order_number}).`
          );
        } else {
          setNotice(
            `Approved ${row.id}. Created Shipping Order ${res.shipping_order_id} (Daily #${res.daily_order_number}).`
          );
        }
      } else if (activeAction.type === 'reject') {
        await rejectPaymentVerificationRequest({
          paymentRequestId: row.id,
          reason: noteInput,
        });
        setNotice(`Rejected ${row.id}.`);
      } else if (activeAction.type === 'verify_legacy') {
        const res = await verifyLegacyPaymentSenderPhone({
          paymentRequestId: row.id,
          verifiedSenderPhone: phoneInput,
          note: noteInput,
        });
        setNotice(
          `Verified original sender (${res.verified_sender_phone_raw}) for legacy order ${row.id}.`
        );
      } else if (activeAction.type === 'correct_sender') {
        const res = await correctVerifiedSenderPhone({
          paymentRequestId: row.id,
          newVerifiedSenderPhone: phoneInput,
          reason: noteInput,
        });
        setNotice(
          `Updated verified sender for ${row.id} to ${res.verified_sender_phone_raw}.`
        );
      }

      closeAction();
      await loadQueue(true);
      await onQueueMutated?.();
    } catch (err) {
      setError(
        toReadablePaymentError(err, 'Unable to complete payment action.')
      );
    } finally {
      setSubmittingId(null);
    }
  };

  if (!canVerifyPayment) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          Payment Verification Permission Required
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Your staff account does not currently have the{' '}
          <span className="font-mono font-semibold text-[#111827]">
            can_verify_payment
          </span>{' '}
          permission enabled. Contact an administrator to review payment
          requests.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Search Container */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              Payment Verification Queue
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              FIFO order (oldest first) · {counts.needs_review} awaiting review ·{' '}
              {requests.length} total loaded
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

        {/* Status Segmented Tabs (Scrollable on Mobile) */}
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
                <span>{tab.label}</span>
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
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by PRQ ID, product, wallet, phone number, or transfer reference..."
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

      {/* Queue List */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-4 divide-y divide-black/[0.06]">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="py-4 space-y-2.5 animate-pulse">
                <div className="h-4 w-44 bg-gray-200 rounded" />
                <div className="h-3.5 w-72 bg-gray-100 rounded" />
                <div className="h-3.5 w-56 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              No payment requests in this view
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? 'Try clearing your search filter or switching status tabs.'
                : 'New customer payment verification requests will appear here in FIFO order.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.08]">
            {filteredRequests.map((row) => {
              const statusMeta = STATUS_META[row.status];
              const fifoPos = fifoPositionById.get(row.id);
              const isActionOpen = activeAction?.id === row.id;
              const isBusy = submittingId === row.id;
              const canReviewThis =
                row.status === 'pending_verification' ||
                row.status === 'resubmitted';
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
                    ? 'Unassigned (locked safely on decision)'
                    : row.verified_at
                      ? 'Recorded in System Audit Log'
                      : 'None';

              return (
                <div key={row.id} className="p-4 space-y-3">
                  {/* Top Summary Line (Clean Unboxed Metadata) */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        {fifoPos !== undefined && (
                          <span className="font-mono font-bold text-[#D90429] tabular-nums">
                            FIFO #{fifoPos}
                          </span>
                        )}
                        {fifoPos !== undefined && (
                          <span className="text-[#9CA3AF]" aria-hidden="true">
                            ·
                          </span>
                        )}
                        <span className="font-mono font-bold text-[#111827] tabular-nums">
                          {row.id}
                        </span>
                        {row.legacy_store_order_id && (
                          <>
                            <span className="text-[#9CA3AF]" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-[11px] text-[#6B7280]">
                              Legacy {row.legacy_store_order_id}
                            </span>
                          </>
                        )}
                      </div>

                      <h3 className="font-display text-sm font-bold text-[#111827]">
                        {row.product_name}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B7280]">
                        <span className="capitalize">{row.product_type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase">{row.platform}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Created {new Date(row.created_at).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0 space-y-0.5">
                      <p className="font-display text-base font-extrabold text-[#111827] tabular-nums">
                        {formatUsdPrice(row.expected_price)}
                      </p>
                      <p
                        className={`text-xs font-bold ${statusMeta.textClass}`}
                      >
                        {statusMeta.label}
                      </p>
                    </div>
                  </div>

                  {/* Structured Data Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2.5 pt-2 border-t border-black/[0.05] text-xs">
                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Payment Wallet &amp; Merchant Receiver
                      </p>
                      <p className="font-semibold text-[#111827] mt-0.5">
                        {row.wallet_name}
                      </p>
                      <p className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                        To Merchant: {row.receiving_number}
                      </p>
                    </div>

                    <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-bold text-violet-900">
                          Customer Claimed Sender
                        </p>
                        <CopyValueButton
                          value={row.sender_phone_raw}
                          label="Customer Claimed Sender"
                          className="!min-h-[26px] !px-2 !text-[10px]"
                        />
                      </div>
                      <p className="font-mono text-sm sm:text-base font-bold text-[#7C3AED] tabular-nums select-all">
                        {row.sender_phone_raw || '—'}
                      </p>
                      {row.transfer_reference && (
                        <p className="font-mono text-[11px] text-[#6B7280] truncate">
                          Ref: {row.transfer_reference}
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl border border-violet-200/70 bg-[#FAFAFB] p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-bold text-[#374151]">
                          Verified Original Sender
                        </p>
                        <CopyValueButton
                          value={row.verified_sender_phone_raw}
                          label="Verified Original Sender"
                          className="!min-h-[26px] !px-2 !text-[10px]"
                        />
                      </div>
                      <p
                        className={`font-mono text-sm sm:text-base font-bold tabular-nums select-all ${
                          row.verified_sender_phone_raw
                            ? 'text-[#7C3AED]'
                            : 'text-[#6B7280]'
                        }`}
                      >
                        {row.verified_sender_phone_raw ?? 'Not verified yet'}
                      </p>
                      <p className="text-[11px] text-[#6B7280]">
                        {VERIFIED_SOURCE_LABELS[row.verified_sender_source]}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Reviewer / Verification Time
                      </p>
                      <p className="font-semibold text-[#111827] mt-0.5">
                        {reviewerText}
                      </p>
                      {row.verified_at && (
                        <p className="text-[11px] text-[#6B7280] tabular-nums">
                          {new Date(row.verified_at).toLocaleString()}
                        </p>
                      )}
                    </div>
                  </div>

                  {row.customer_note && (
                    <p className="text-xs text-[#374151]">
                      <span className="font-semibold text-[#6B7280]">
                        Customer Note:{' '}
                      </span>
                      {row.customer_note}
                    </p>
                  )}

                  {row.rejection_reason && (
                    <p className="text-xs text-[#B91C1C]">
                      <span className="font-semibold">Rejection Reason: </span>
                      {row.rejection_reason}
                    </p>
                  )}

                  {/* Primary Action Buttons */}
                  {(canReviewThis || isLegacyUnverified || canCorrectThis) &&
                    !isActionOpen && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {canReviewThis && (
                          <>
                            <button
                              type="button"
                              onClick={() => openAction('approve', row)}
                              className="min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Approve Payment</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openAction('reject', row)}
                              className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                            >
                              <XCircle className="w-4 h-4" />
                              <span>Reject Payment</span>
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
                            <span>Verify Legacy Sender</span>
                          </button>
                        )}

                        {canCorrectThis && (
                          <button
                            type="button"
                            onClick={() => openAction('correct_sender', row)}
                            className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Correct Verified Sender</span>
                          </button>
                        )}
                      </div>
                    )}

                  {/* Inline Action Form */}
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
                          {activeAction.type === 'approve' &&
                            'Approve Payment & Create Shipping Order'}
                          {activeAction.type === 'reject' &&
                            'Reject Payment Claim'}
                          {activeAction.type === 'verify_legacy' &&
                            'Independently Verify Legacy Original Sender'}
                          {activeAction.type === 'correct_sender' &&
                            'Correct Locked Verified Sender Phone'}
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          {activeAction.type === 'approve' &&
                            'Review the order and customer payment details below, then confirm approval to create the Shipping Order.'}
                          {activeAction.type === 'reject' &&
                            'Enter a clear reason so the customer can correct and resubmit their payment claim.'}
                          {activeAction.type === 'verify_legacy' &&
                            'Confirm the original sender number from your wallet history before allowing refunds on this legacy order.'}
                          {activeAction.type === 'correct_sender' &&
                            'Corrections are permanently recorded in the System Audit Log.'}
                        </p>
                      </div>

                      {activeAction.type === 'approve' ? (
                        <div className="rounded-xl border border-black/[0.08] bg-[#FAFAFB] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <div>
                            <p className="text-[11px] text-[#6B7280]">
                              Order &amp; Product
                            </p>
                            <p className="font-semibold text-[#111827] mt-0.5 truncate">
                              {row.id} · {row.product_name}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-[#6B7280]">
                              Expected Amount
                            </p>
                            <p className="font-bold text-[#111827] mt-0.5 tabular-nums">
                              {formatUsdPrice(row.expected_price)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-[#6B7280]">
                              Payment Wallet
                            </p>
                            <p className="font-semibold text-[#111827] mt-0.5">
                              {row.wallet_name}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-[#6B7280]">
                              Customer Sender Phone
                            </p>
                            <p className="font-mono font-bold text-[#7C3AED] mt-0.5 tabular-nums">
                              {row.sender_phone_raw || '—'}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {activeAction.type !== 'reject' && (
                            <div className="space-y-1">
                              <label className="block text-[11px] font-semibold text-[#374151]">
                                Verified Sender Phone (from receipt)
                              </label>
                              <input
                                type="tel"
                                required
                                value={phoneInput}
                                onChange={(e) => setPhoneInput(e.target.value)}
                                placeholder="e.g. 0615XXXXXX"
                                className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.15] text-xs font-mono text-[#111827] outline-none focus:border-[#D90429]"
                              />
                            </div>
                          )}

                          <div
                            className={`space-y-1 ${
                              activeAction.type === 'reject'
                                ? 'sm:col-span-2'
                                : ''
                            }`}
                          >
                            <label className="block text-[11px] font-semibold text-[#374151]">
                              {activeAction.type === 'reject'
                                ? 'Rejection Reason (Required)'
                                : activeAction.type === 'correct_sender'
                                  ? 'Audit Reason (Required, min 5 chars)'
                                  : 'Review Note (Optional)'}
                            </label>
                            <input
                              type="text"
                              required={
                                activeAction.type === 'reject' ||
                                activeAction.type === 'correct_sender'
                              }
                              value={noteInput}
                              onChange={(e) => setNoteInput(e.target.value)}
                              placeholder={
                                activeAction.type === 'reject'
                                  ? 'e.g. Transfer not found or wrong amount'
                                  : activeAction.type === 'correct_sender'
                                    ? 'e.g. Receipt digit typo corrected after audit'
                                    : 'Optional receipt reference or staff note'
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.15] text-xs text-[#111827] outline-none focus:border-[#D90429]"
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
                          {isBusy && (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          )}
                          <span>
                            {activeAction.type === 'approve' &&
                              'Confirm Approval'}
                            {activeAction.type === 'reject' &&
                              'Confirm Rejection'}
                            {activeAction.type === 'verify_legacy' &&
                              'Save Verified Sender'}
                            {activeAction.type === 'correct_sender' &&
                              'Save Correction'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={closeAction}
                          className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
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
