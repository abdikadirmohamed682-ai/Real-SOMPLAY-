import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { pingStaffPresence } from '../../services/paymentVerification';
import {
  confirmStaffRefundPayout,
  getRefundCapabilities,
  listStaffRefundRequests,
  reviewStaffRefundRequest,
  subscribeToRefundSyncSignals,
  toReadableRefundError,
  type RefundPhoneMatchStatus,
  type RefundRequestStatus,
  type RefundSourceTrigger,
  type StaffRefundRequest,
} from '../../services/staffRefunds';
import { formatUsdPrice } from '../../services/storeProducts';
import type { EmployeeAccount, StaffPermissions } from '../../types/database';

type FilterTab = 'needs_action' | RefundRequestStatus | 'all';

type ActiveActionMode =
  | { type: 'approve'; id: string }
  | { type: 'admin_override'; id: string }
  | { type: 'reject'; id: string }
  | { type: 'confirm_payout'; id: string }
  | { type: 'mark_failed'; id: string }
  | null;

interface RefundRequestsPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  onQueueMutated?: () => void | Promise<void>;
}

const STATUS_META: Record<
  RefundRequestStatus,
  { label: string; textClass: string; badgeClass: string }
> = {
  pending_review: {
    label: 'Pending Review',
    textClass: 'text-amber-700',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  escalated_mismatch_review: {
    label: 'Escalated · Sender Mismatch',
    textClass: 'text-[#B91C1C]',
    badgeClass: 'bg-red-50 border-red-200 text-[#B91C1C]',
  },
  approved_for_manual_payout: {
    label: 'Approved for Payout (Not Paid Yet)',
    textClass: 'text-blue-700',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
  },
  rejected: {
    label: 'Rejected',
    textClass: 'text-[#B91C1C]',
    badgeClass: 'bg-red-50 border-red-200 text-[#B91C1C]',
  },
  refund_confirmed_completed: {
    label: 'Completed (Payout Confirmed)',
    textClass: 'text-emerald-700',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  },
  refund_failed: {
    label: 'Refund Failed',
    textClass: 'text-[#B91C1C]',
    badgeClass: 'bg-red-50 border-red-200 text-[#B91C1C]',
  },
};

const MATCH_STATUS_LABELS: Record<
  RefundPhoneMatchStatus,
  { label: string; textClass: string }
> = {
  matched: { label: 'Matched', textClass: 'text-emerald-700' },
  mismatch: { label: 'Mismatch', textClass: 'text-[#B91C1C]' },
  unverified_original_sender: {
    label: 'Unverified Original Sender',
    textClass: 'text-amber-700',
  },
};

const SOURCE_TRIGGER_LABELS: Record<RefundSourceTrigger, string> = {
  customer_after_payment: 'Customer (Before Top-Up)',
  customer_after_second_queue_pass: 'Customer (After 2nd Queue Pass)',
  employee_escalation: 'Employee Escalation',
  support_escalation: 'Support Escalation',
  legacy_010_backfill: 'Legacy Order Backfill',
};

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'needs_action', label: 'Needs Action' },
  { id: 'pending_review', label: 'Pending Review' },
  { id: 'escalated_mismatch_review', label: 'Mismatch Escalations' },
  { id: 'approved_for_manual_payout', label: 'Approved · Awaiting Payout' },
  { id: 'refund_confirmed_completed', label: 'Completed' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'refund_failed', label: 'Failed' },
  { id: 'all', label: 'All' },
];

export function RefundRequestsPanel({
  isAdmin = false,
  currentUserId,
  permissions,
  employees = [],
  onQueueMutated,
}: RefundRequestsPanelProps) {
  const caps = useMemo(
    () => getRefundCapabilities(isAdmin, permissions),
    [isAdmin, permissions]
  );

  const [requests, setRequests] = useState<StaffRefundRequest[]>([]);
  const [filterTab, setFilterTab] = useState<FilterTab>('needs_action');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeAction, setActiveAction] = useState<ActiveActionMode>(null);
  const [payoutRefInput, setPayoutRefInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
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
      return employeeNameById.get(staffId) ?? `Staff (${staffId.slice(0, 8)})`;
    },
    [currentUserId, employeeNameById]
  );

  const loadRefunds = useCallback(
    async (silent = false) => {
      if (!caps.canViewRefunds) {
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
      } catch (err) {
        setError(
          toReadableRefundError(err, 'Unable to load Refund Requests queue.')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [caps.canViewRefunds]
  );

  useEffect(() => {
    void loadRefunds(false);
  }, [loadRefunds]);

  useEffect(() => {
    if (!caps.canViewRefunds) return;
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
  }, [caps.canViewRefunds, loadRefunds]);

  const countsByTab = useMemo(() => {
    const counts: Record<FilterTab, number> = {
      needs_action: 0,
      pending_review: 0,
      escalated_mismatch_review: 0,
      approved_for_manual_payout: 0,
      refund_confirmed_completed: 0,
      rejected: 0,
      refund_failed: 0,
      all: requests.length,
    };

    for (const row of requests) {
      counts[row.status] += 1;
      if (
        row.status === 'pending_review' ||
        row.status === 'escalated_mismatch_review' ||
        row.status === 'approved_for_manual_payout'
      ) {
        counts.needs_action += 1;
      }
    }
    return counts;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((row) => {
      if (filterTab === 'needs_action') {
        if (
          row.status !== 'pending_review' &&
          row.status !== 'escalated_mismatch_review' &&
          row.status !== 'approved_for_manual_payout'
        ) {
          return false;
        }
      } else if (filterTab !== 'all' && row.status !== filterTab) {
        return false;
      }

      if (!q) return true;
      const matchesBase =
        row.id.toLowerCase().includes(q) ||
        row.payment_request_id.toLowerCase().includes(q) ||
        (row.shipping_order_id ?? '').toLowerCase().includes(q) ||
        row.status.toLowerCase().includes(q) ||
        row.phone_match_status.toLowerCase().includes(q) ||
        row.customer_reason.toLowerCase().includes(q);

      if (matchesBase) return true;
      if (!caps.canViewPaymentDetails) return false;

      return (
        (row.verified_original_sender_raw ?? '').toLowerCase().includes(q) ||
        (row.claimed_sender_phone_raw ?? '').toLowerCase().includes(q) ||
        (row.payout_reference ?? '').toLowerCase().includes(q)
      );
    });
  }, [caps.canViewPaymentDetails, filterTab, requests, searchQuery]);

  const openActionPanel = (mode: NonNullable<ActiveActionMode>) => {
    setActiveAction(mode);
    setPayoutRefInput('');
    setNoteInput('');
    setError(null);
    setNotice(null);
  };

  const closeActionPanel = () => {
    setActiveAction(null);
    setPayoutRefInput('');
    setNoteInput('');
  };

  const handleSubmitAction = async (row: StaffRefundRequest) => {
    if (!activeAction || activeAction.id !== row.id) return;
    if (inFlightRef.current.has(row.id)) return;

    inFlightRef.current.add(row.id);
    setSubmittingId(row.id);
    setError(null);
    setNotice(null);

    try {
      if (activeAction.type === 'approve') {
        const res = await reviewStaffRefundRequest({
          refundId: row.id,
          action: 'approve_for_manual_payout',
          note: noteInput,
        });
        setNotice(
          `${res.refund_id} approved for manual payout (status: ${res.status}). Payout confirmation is still required.`
        );
      } else if (activeAction.type === 'admin_override') {
        const res = await reviewStaffRefundRequest({
          refundId: row.id,
          action: 'admin_override_mismatch_approve',
          note: noteInput,
        });
        setNotice(
          `${res.refund_id} approved via Admin mismatch override (status: ${res.status}).`
        );
      } else if (activeAction.type === 'reject') {
        const res = await reviewStaffRefundRequest({
          refundId: row.id,
          action: 'reject',
          note: noteInput,
        });
        setNotice(`${res.refund_id} rejected (status: ${res.status}).`);
      } else if (activeAction.type === 'confirm_payout') {
        const res = await confirmStaffRefundPayout({
          refundId: row.id,
          action: 'confirm_completed',
          payoutReference: payoutRefInput,
          note: noteInput,
        });
        setNotice(
          `${res.refund_id} payout confirmed and marked completed (status: ${res.status}).`
        );
      } else if (activeAction.type === 'mark_failed') {
        const res = await confirmStaffRefundPayout({
          refundId: row.id,
          action: 'mark_failed',
          payoutReference: payoutRefInput,
          note: noteInput,
        });
        setNotice(
          `${res.refund_id} marked as payout failed (status: ${res.status}).`
        );
      }

      closeActionPanel();
      await loadRefunds(true);
      await onQueueMutated?.();
    } catch (err) {
      setError(toReadableRefundError(err, 'Unable to process refund request.'));
    } finally {
      inFlightRef.current.delete(row.id);
      setSubmittingId(null);
    }
  };

  if (!caps.canViewRefunds) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          Refund Permission Required
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Your staff account needs refund review (
          <span className="font-mono font-semibold text-[#111827]">
            can_handle_refund
          </span>{' '}
          /{' '}
          <span className="font-mono font-semibold text-[#111827]">
            can_review_refund
          </span>
          ) or refund confirmation (
          <span className="font-mono font-semibold text-[#111827]">
            can_confirm_refund
          </span>
          ) permission enabled by an administrator.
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
              Refund Requests
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              Two-stage workflow: Review approval → Separate manual payout
              confirmation · {countsByTab.needs_action} needing action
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
            placeholder={
              caps.canViewPaymentDetails
                ? 'Search by RFD ID, PRQ ID, SHP ID, phone, reference, or reason...'
                : 'Search by RFD ID, PRQ ID, SHP ID, status, or reason...'
            }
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
                <div className="h-3.5 w-72 bg-gray-100 rounded" />
                <div className="h-3.5 w-60 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <RotateCcw className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              No refund requests in this view
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? 'Try clearing your search query or switching status tabs.'
                : 'Refund requests submitted by customers or escalated by staff will appear here.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.08]">
            {filteredRequests.map((row) => {
              const statusMeta = STATUS_META[row.status];
              const matchMeta = MATCH_STATUS_LABELS[row.phone_match_status];
              const isActionOpen = activeAction?.id === row.id;
              const isSubmitting = submittingId === row.id;

              const awaitingReview =
                row.status === 'pending_review' ||
                row.status === 'escalated_mismatch_review';
              const awaitingPayoutConfirmation =
                row.status === 'approved_for_manual_payout';

              const canNormalApprove =
                caps.canReviewRefund &&
                row.status === 'pending_review' &&
                row.phone_match_status === 'matched' &&
                (!caps.canViewPaymentDetails ||
                  row.verified_original_sender_raw !== null);

              const canAdminOverride =
                caps.canOverrideMismatch &&
                awaitingReview &&
                (row.status === 'escalated_mismatch_review' ||
                  row.phone_match_status === 'mismatch');

              const isDualControlBlocked =
                !isAdmin &&
                Boolean(currentUserId && row.reviewed_by === currentUserId);

              return (
                <div key={row.id} className="p-4 space-y-3">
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
                        <span className="font-semibold text-[#374151]">
                          {SOURCE_TRIGGER_LABELS[row.source_trigger]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Requested {new Date(row.created_at).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0 space-y-1">
                      <p className="font-display text-base font-extrabold text-[#111827] tabular-nums">
                        {row.refund_amount !== null
                          ? formatUsdPrice(row.refund_amount)
                          : 'Restricted'}
                      </p>
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>

                  {/* Operational Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2.5 pt-2 border-t border-black/[0.05] text-xs">
                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Phone Verification Match
                      </p>
                      <p className={`font-bold mt-0.5 ${matchMeta.textClass}`}>
                        {matchMeta.label}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Verified Original Sender
                      </p>
                      {caps.canViewPaymentDetails ? (
                        <p className="font-mono font-bold text-[#111827] mt-0.5 tabular-nums">
                          {row.verified_original_sender_raw ?? 'Not verified'}
                        </p>
                      ) : (
                        <p className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                          Restricted (Payment / Payout role)
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Customer Claimed Phone
                      </p>
                      {caps.canViewPaymentDetails ? (
                        <p className="font-mono font-semibold text-[#374151] mt-0.5 tabular-nums">
                          {row.claimed_sender_phone_raw ?? '—'}
                        </p>
                      ) : (
                        <p className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                          Restricted (Payment / Payout role)
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="text-[11px] text-[#6B7280]">
                        Review & Payout Audit
                      </p>
                      <p className="text-[11px] text-[#374151] mt-0.5">
                        Reviewed: {formatStaffRef(row.reviewed_by)}
                        {row.reviewed_at
                          ? ` (${new Date(row.reviewed_at).toLocaleDateString()})`
                          : ''}
                      </p>
                      <p className="text-[11px] text-[#374151]">
                        Confirmed: {formatStaffRef(row.confirmed_by)}
                        {row.confirmed_at
                          ? ` (${new Date(row.confirmed_at).toLocaleDateString()})`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {row.customer_reason && (
                    <p className="text-xs text-[#374151] leading-relaxed">
                      <span className="font-semibold text-[#6B7280]">
                        Customer Reason:{' '}
                      </span>
                      {row.customer_reason}
                    </p>
                  )}

                  {caps.canViewPaymentDetails && row.payout_reference && (
                    <p className="text-xs text-emerald-800 font-mono">
                      <span className="font-sans font-semibold text-[#6B7280]">
                        Wallet Payout Reference:{' '}
                      </span>
                      {row.payout_reference}
                    </p>
                  )}

                  {/* Explicit Status Guidance for Approved vs Completed */}
                  {awaitingPayoutConfirmation && (
                    <div className="rounded-xl bg-blue-50 border border-blue-200 px-3.5 py-2.5 text-xs text-blue-900 flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-700" />
                      <div className="space-y-0.5">
                        <p className="font-bold">
                          Approved for Manual Payout — Awaiting Financial
                          Confirmation
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          This refund is NOT completed yet. An authorized payout
                          confirmer must send the refund to the verified
                          original sender and confirm with the wallet transfer
                          reference.
                        </p>
                      </div>
                    </div>
                  )}

                  {row.phone_match_status === 'mismatch' && awaitingReview && (
                    <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-bold">
                          Sender Phone Mismatch Escalation
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          Normal refund approval is blocked. Either correct the
                          verified sender in Payment Queue or use Administrator
                          Mismatch Override with an audit reason.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Review Action Buttons */}
                  {awaitingReview && caps.canReviewRefund && !isActionOpen && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {canNormalApprove && (
                        <button
                          type="button"
                          onClick={() =>
                            openActionPanel({ type: 'approve', id: row.id })
                          }
                          className="min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Approve for Manual Payout</span>
                        </button>
                      )}

                      {canAdminOverride && (
                        <button
                          type="button"
                          onClick={() =>
                            openActionPanel({
                              type: 'admin_override',
                              id: row.id,
                            })
                          }
                          className="min-h-[42px] px-4 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>Admin Override & Approve</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          openActionPanel({ type: 'reject', id: row.id })
                        }
                        className="min-h-[42px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reject Refund</span>
                      </button>
                    </div>
                  )}

                  {/* Payout Confirmation Buttons */}
                  {awaitingPayoutConfirmation &&
                    caps.canConfirmRefund &&
                    !isActionOpen && (
                      <div className="space-y-2 pt-1">
                        {isDualControlBlocked ? (
                          <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                            Dual-control rule: You reviewed this refund, so
                            another staff member with Confirm Refund Payout
                            permission (or Administrator) must confirm the
                            manual payout.
                          </p>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                openActionPanel({
                                  type: 'confirm_payout',
                                  id: row.id,
                                })
                              }
                              className="min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Confirm Payout Completed</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                openActionPanel({
                                  type: 'mark_failed',
                                  id: row.id,
                                })
                              }
                              className="min-h-[42px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <XCircle className="w-4 h-4" />
                              <span>Mark Payout Failed</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                  {/* Inline Action Form */}
                  {isActionOpen && activeAction && (
                    <div className="pt-3 border-t border-black/[0.08] space-y-3">
                      {activeAction.type === 'confirm_payout' && (
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold text-[#111827]">
                            Manual Wallet Transfer Reference (Required)
                          </label>
                          <input
                            type="text"
                            value={payoutRefInput}
                            onChange={(e) => setPayoutRefInput(e.target.value)}
                            placeholder="Enter wallet transaction / transfer reference..."
                            className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.15] bg-white font-mono text-xs font-bold text-[#111827] outline-none focus:border-[#D90429]"
                          />
                        </div>
                      )}

                      {activeAction.type === 'mark_failed' && (
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold text-[#111827]">
                            Transfer Reference (Optional)
                          </label>
                          <input
                            type="text"
                            value={payoutRefInput}
                            onChange={(e) => setPayoutRefInput(e.target.value)}
                            placeholder="Optional failed transaction reference..."
                            className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.15] bg-white font-mono text-xs text-[#111827] outline-none focus:border-[#D90429]"
                          />
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-[#374151]">
                          {activeAction.type === 'reject'
                            ? 'Rejection Reason (Required)'
                            : activeAction.type === 'admin_override'
                              ? 'Administrator Override Audit Reason (Required, min 5 chars)'
                              : 'Review / Confirmation Note (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={noteInput}
                          onChange={(e) => setNoteInput(e.target.value)}
                          placeholder={
                            activeAction.type === 'reject'
                              ? 'Explain why this refund request was rejected...'
                              : activeAction.type === 'admin_override'
                                ? 'Explain why mismatch override is justified...'
                                : 'Optional internal audit note...'
                          }
                          className="w-full min-h-[42px] px-3.5 rounded-xl border border-black/[0.15] bg-white text-xs text-[#111827] outline-none focus:border-[#D90429]"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => void handleSubmitAction(row)}
                          className={`min-h-[44px] px-5 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-50 ${
                            activeAction.type === 'reject' ||
                            activeAction.type === 'mark_failed'
                              ? 'bg-[#D90429] hover:bg-[#B80322]'
                              : activeAction.type === 'admin_override'
                                ? 'bg-[#111827] hover:bg-black'
                                : 'bg-[#16A34A] hover:bg-[#15803D]'
                          }`}
                        >
                          {isSubmitting && (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          )}
                          <span>
                            {activeAction.type === 'approve'
                              ? 'Confirm Approval for Payout'
                              : activeAction.type === 'admin_override'
                                ? 'Confirm Admin Override Approval'
                                : activeAction.type === 'reject'
                                  ? 'Confirm Rejection'
                                  : activeAction.type === 'confirm_payout'
                                    ? 'Confirm Refund Payout Completed'
                                    : 'Confirm Payout Failed'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={closeActionPanel}
                          className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
                        >
                          Cancel
                        </button>
                      </div>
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
