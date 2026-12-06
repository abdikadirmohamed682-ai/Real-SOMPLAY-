import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { CenteredOrderModal } from '../coins/CenteredOrderModal';
import { CopyValueButton } from './CopyValueButton';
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
import { formatUsdPrice } from '../../services/storeProducts';
import type { EmployeeAccount, StaffPermissions } from '../../types/database';

type FilterTab = 'pending' | 'completed' | 'rejected' | 'all';

type ModalDecisionState =
  | { type: 'completed'; row: StaffRefundRequest }
  | { type: 'rejected'; row: StaffRefundRequest }
  | null;

interface RefundRequestsPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  initialRequests?: StaffRefundRequest[];
  hasExternalInitialRequests?: boolean;
  onQueueMutated?: () => void | Promise<void>;
  onRequestsLoaded?: (rows: StaffRefundRequest[]) => void;
}

const SOURCE_TRIGGER_LABELS: Record<RefundSourceTrigger, string> = {
  customer_verification_failed: 'Email / Code Verification Failed',
  customer_queue_passed: 'Queue Number Missed',
  customer_after_payment: 'Customer (After Payment)',
  customer_after_second_queue_pass: 'Customer (Queue Missed)',
  employee_escalation: 'Employee Escalation',
  support_escalation: 'Support Escalation',
  legacy_010_backfill: 'Legacy Order Backfill',
};

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'pending', label: 'Pending' },
  { id: 'completed', label: 'Completed' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All' },
];

function isPendingRefundStatus(status: RefundRequestStatus): boolean {
  return (
    status === 'pending_review' ||
    status === 'escalated_mismatch_review' ||
    status === 'approved_for_manual_payout'
  );
}

function isRejectedRefundStatus(status: RefundRequestStatus): boolean {
  return status === 'rejected' || status === 'refund_failed';
}

function getStatusMeta(status: RefundRequestStatus): {
  label: string;
  badgeClass: string;
} {
  if (status === 'refund_confirmed_completed') {
    return {
      label: 'Completed',
      badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    };
  }
  if (isRejectedRefundStatus(status)) {
    return {
      label: status === 'refund_failed' ? 'Failed' : 'Rejected',
      badgeClass: 'bg-red-50 border-red-200 text-[#B91C1C]',
    };
  }
  return {
    label: 'Pending',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  };
}

export function RefundRequestsPanel({
  isAdmin = false,
  currentUserId,
  employees = [],
  initialRequests,
  hasExternalInitialRequests = false,
  onQueueMutated,
  onRequestsLoaded,
}: RefundRequestsPanelProps) {
  const [requests, setRequests] = useState<StaffRefundRequest[]>(() =>
    hasExternalInitialRequests && isAdmin ? (initialRequests ?? []) : []
  );
  const [filterTab, setFilterTab] = useState<FilterTab>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialRequests && isAdmin);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalDecision, setModalDecision] = useState<ModalDecisionState>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const inFlightRef = useRef<Set<string>>(new Set());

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
      if (currentUserId && staffId === currentUserId) return 'You';
      return employeeNameById.get(staffId) ?? `Admin (${staffId.slice(0, 8)})`;
    },
    [currentUserId, employeeNameById]
  );

  const onRequestsLoadedRef = useRef(onRequestsLoaded);
  onRequestsLoadedRef.current = onRequestsLoaded;

  const loadRefunds = useCallback(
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
        const rows = await listStaffRefundRequests({
          status: null,
          limit: 200,
        });
        setRequests(rows);
        onRequestsLoadedRef.current?.(rows);
      } catch (err) {
        setError(
          toReadableRefundError(err, 'Unable to load Refund Requests queue.')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isAdmin]
  );

  const skippedInitialFetchRef = useRef(hasExternalInitialRequests);

  useEffect(() => {
    if (skippedInitialFetchRef.current) {
      skippedInitialFetchRef.current = false;
      return;
    }
    void loadRefunds(false);
  }, [loadRefunds]);

  useEffect(() => {
    if (!isAdmin) return;
    void pingStaffPresence();
    const heartbeatId = window.setInterval(() => {
      void pingStaffPresence();
    }, 15_000);
    const unsubscribe = subscribeToRefundSyncSignals(() => {
      void loadRefunds(true);
    });
    return () => {
      window.clearInterval(heartbeatId);
      unsubscribe();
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
    return requests.filter((row) => {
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
        (row.claimed_sender_phone_raw ?? '').toLowerCase().includes(q) ||
        row.customer_reason.toLowerCase().includes(q) ||
        row.review_note.toLowerCase().includes(q)
      );
    });
  }, [filterTab, requests, searchQuery]);

  const openDecisionModal = (
    type: 'completed' | 'rejected',
    row: StaffRefundRequest
  ) => {
    setModalDecision({ type, row });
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
    if (!modalDecision) return;
    const { type, row } = modalDecision;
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
      setNotice(
        type === 'completed'
          ? `${res.refund_id} marked as Refund Completed.`
          : `${res.refund_id} marked as Refund Rejected.`
      );
      await loadRefunds(true);
      await onQueueMutated?.();
    } catch (err) {
      setModalError(
        toReadableRefundError(err, 'Unable to update refund request.')
      );
    } finally {
      inFlightRef.current.delete(row.id);
      setSubmittingId(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          Administrator Access Required
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Refund management and verified sender payment numbers are restricted
          exclusively to active SOMPLAY administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              Refund Requests (Admin Only)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              Send manual refunds only to the verified original payment sender
              number · {countsByTab.pending} pending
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
            <span>Refresh</span>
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
                <span>{tab.label}</span>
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
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by RFD, SHP, PRQ, product, email, player ID, or sender phone..."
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

      {/* Refund List */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-4 divide-y divide-black/[0.06]">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="py-4 space-y-2.5 animate-pulse">
                <div className="h-4 w-44 bg-gray-200 rounded" />
                <div className="h-10 w-72 bg-red-50 rounded-xl" />
                <div className="h-3.5 w-60 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <RotateCcw className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              No refund requests in this tab
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? 'Try clearing your search query or switching tabs.'
                : 'Customer refund requests will appear here as soon as they are submitted.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.08]">
            {filteredRequests.map((row) => {
              const statusMeta = getStatusMeta(row.status);
              const isPending = isPendingRefundStatus(row.status);
              const verifiedSender =
                row.verified_original_sender_raw ||
                row.claimed_sender_phone_raw ||
                'Not recorded';
              const customerDisplay =
                row.customer_full_name ||
                (row.customer_username ? `@${row.customer_username}` : null) ||
                row.customer_email ||
                'Guest customer';

              return (
                <div key={row.id} className="p-4 sm:p-5 space-y-3.5">
                  {/* Top Summary */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-bold text-[#111827] tabular-nums">
                          {row.id}
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono font-semibold text-[#374151] tabular-nums">
                          {row.payment_request_id}
                        </span>
                        {row.shipping_order_id && (
                          <>
                            <span className="text-[#9CA3AF]" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono font-semibold text-[#374151] tabular-nums">
                              {row.shipping_order_id}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6B7280]">
                        {row.product_name && (
                          <>
                            <span className="font-bold text-[#111827]">
                              {row.product_name}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="font-semibold text-[#374151]">
                          {SOURCE_TRIGGER_LABELS[row.source_trigger] ??
                            row.source_trigger}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Submitted {new Date(row.created_at).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0 space-y-1">
                      <p className="font-display text-lg font-extrabold text-[#111827] tabular-nums">
                        {row.refund_amount !== null
                          ? formatUsdPrice(row.refund_amount)
                          : '—'}
                      </p>
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>

                  {/* Highlighted Verified Original Sender Payment Number */}
                  <div className="rounded-xl border-2 border-[#D90429]/30 bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-[#991B1B]">
                        Verified Original Sender Payment Number
                        {row.wallet_name ? ` (${row.wallet_name})` : ''}
                      </p>
                      <p className="font-mono text-lg sm:text-xl font-extrabold text-[#D90429] tracking-tight tabular-nums break-all">
                        {verifiedSender}
                      </p>
                    </div>
                    {verifiedSender !== 'Not recorded' && (
                      <CopyValueButton
                        value={verifiedSender}
                        label="verified sender number"
                      />
                    )}
                  </div>

                  {/* Customer & Order Info Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2.5 pt-1 text-xs">
                    <div>
                      <p className="text-[11px] text-[#6B7280]">Customer</p>
                      <p className="font-semibold text-[#111827] mt-0.5 truncate">
                        {customerDisplay}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Account Email
                      </p>
                      <p className="font-semibold text-[#111827] mt-0.5 break-all">
                        {row.customer_email || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#6B7280]">Player ID</p>
                      <p className="font-mono font-semibold text-[#111827] mt-0.5 tabular-nums">
                        {row.player_id || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#6B7280]">Admin Audit</p>
                      <p className="text-[11px] text-[#374151] mt-0.5">
                        {row.confirmed_at
                          ? `Completed by ${formatStaffRef(row.confirmed_by)} · ${new Date(row.confirmed_at).toLocaleDateString()}`
                          : row.reviewed_at
                            ? `Updated by ${formatStaffRef(row.reviewed_by)} · ${new Date(row.reviewed_at).toLocaleDateString()}`
                            : 'Awaiting admin action'}
                      </p>
                    </div>
                  </div>

                  {row.customer_reason && (
                    <p className="text-xs text-[#374151] leading-relaxed">
                      <span className="font-semibold text-[#6B7280]">
                        Trigger Context:{' '}
                      </span>
                      {row.customer_reason}
                    </p>
                  )}

                  {row.status === 'rejected' && (
                    <div className="rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-[#991B1B]">
                      <span className="font-bold">Rejection Reason: </span>
                      <span>
                        {row.review_note.trim() || 'No rejection reason provided.'}
                      </span>
                    </div>
                  )}

                  {row.status === 'refund_confirmed_completed' &&
                    row.confirmation_note.trim() && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
                        <span className="font-bold">Completion Note: </span>
                        <span>{row.confirmation_note.trim()}</span>
                      </div>
                    )}

                  {/* Admin Action Buttons (Pending Only) */}
                  {isPending && (
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openDecisionModal('completed', row)}
                        className="min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Refund Completed</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openDecisionModal('rejected', row)}
                        className="min-h-[42px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reject Refund</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirmation / Rejection Dialog */}
      <CenteredOrderModal
        open={Boolean(modalDecision)}
        onClose={submittingId ? undefined : closeDecisionModal}
        closeOnBackdrop={!submittingId}
        closeOnEscape={!submittingId}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-md"
        backdropClassName="bg-black/55"
        panelClassName="p-5 sm:p-6 space-y-4"
        ariaLabel={
          modalDecision?.type === 'completed'
            ? 'Confirm Refund Completed'
            : 'Reject Refund Request'
        }
      >
        {modalDecision && (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="font-display text-base font-bold text-[#111827]">
                  {modalDecision.type === 'completed'
                    ? 'Confirm Refund Completed'
                    : 'Reject Refund Request'}
                </h3>
                <p className="text-xs font-mono text-[#6B7280] tabular-nums">
                  {modalDecision.row.id} ·{' '}
                  {modalDecision.row.refund_amount !== null
                    ? formatUsdPrice(modalDecision.row.refund_amount)
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(submittingId)}
                onClick={closeDecisionModal}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalDecision.type === 'completed' ? (
              <div className="space-y-3">
                <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">
                  Confirm that you have sent the manual refund to the
                  customer&rsquo;s verified original payment sender number:
                </p>
                <div className="rounded-xl border-2 border-[#D90429]/30 bg-[#FEF2F2] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-base sm:text-lg font-extrabold text-[#D90429] tabular-nums break-all">
                    {modalDecision.row.verified_original_sender_raw ||
                      modalDecision.row.claimed_sender_phone_raw ||
                      'Not recorded'}
                  </span>
                  <CopyValueButton
                    value={
                      modalDecision.row.verified_original_sender_raw ||
                      modalDecision.row.claimed_sender_phone_raw
                    }
                    label="sender number"
                  />
                </div>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#374151]">
                    Optional Note
                  </span>
                  <input
                    type="text"
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Optional payout note or reference..."
                    className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.12] text-xs text-[#111827] outline-none focus:border-[#D90429]"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">
                  Reject this refund request? You may optionally enter a reason
                  to display to the customer.
                </p>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#374151]">
                    Rejection Reason (Optional)
                  </span>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Optional reason shown to the customer (leave blank to use the standard message)..."
                    className="w-full px-3 py-2 rounded-xl border border-black/[0.12] text-xs text-[#111827] outline-none focus:border-[#D90429]"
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
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(submittingId)}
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
                    ? 'Confirm Refund Completed'
                    : 'Confirm Reject Refund'}
                </span>
              </button>
            </div>
          </>
        )}
      </CenteredOrderModal>
    </div>
  );
}
