import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
} from '../../services/dashboardRealtime';
import { pingStaffPresence } from '../../services/paymentVerification';
import {
  getStaffSupportTicketDetail,
  getSupportCapabilities,
  listStaffSupportTickets,
  processStaffSupportTicket,
  subscribeToSupportSyncSignals,
  toReadableSupportError,
  type StaffSupportSenderType,
  type StaffSupportSettableStatus,
  type StaffSupportSourceContext,
  type StaffSupportTicketDetail,
  type StaffSupportTicketPriority,
  type StaffSupportTicketStatus,
  type StaffSupportTicketSummary,
} from '../../services/staffSupport';
import type { EmployeeAccount, StaffPermissions } from '../../types/database';

type FilterTab = 'open_queue' | StaffSupportTicketStatus | 'all';

interface SupportTicketsPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  onQueueMutated?: () => void | Promise<void>;
}

const STATUS_META: Record<
  StaffSupportTicketStatus,
  { label: string; badgeClass: string }
> = {
  queued: {
    label: 'Queued',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  assigned: {
    label: 'Assigned',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
  },
  waiting_on_customer: {
    label: 'Waiting on Customer',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  waiting_on_internal_team: {
    label: 'Waiting on Internal Team',
    badgeClass: 'bg-purple-50 border-purple-200 text-purple-800',
  },
  resolved: {
    label: 'Resolved',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  },
  closed: {
    label: 'Closed',
    badgeClass: 'bg-gray-100 border-gray-200 text-[#4B5563]',
  },
};

const PRIORITY_META: Record<
  StaffSupportTicketPriority,
  { label: string; textClass: string }
> = {
  urgent: { label: 'Urgent', textClass: 'text-[#B91C1C] font-extrabold' },
  high: { label: 'High', textClass: 'text-amber-700 font-bold' },
  normal: { label: 'Normal', textClass: 'text-[#4B5563] font-semibold' },
};

const SOURCE_CONTEXT_LABELS: Record<StaffSupportSourceContext, string> = {
  checkout_payment: 'Checkout Payment',
  shipping_queue_passed: 'Shipping Queue Pass',
  email_verification: 'Email Verification',
  code_verification: 'Code Verification',
  refund_dispute: 'Refund Dispute',
  general_store: 'General Store Support',
};

const SENDER_ROLE_LABELS: Record<StaffSupportSenderType, string> = {
  customer: 'Customer',
  support_staff: 'Support Staff',
  admin: 'Admin',
  system: 'System',
};

const SETTABLE_STATUS_OPTIONS: Array<{
  value: StaffSupportSettableStatus;
  label: string;
}> = [
  { value: 'assigned', label: 'Assigned' },
  { value: 'waiting_on_customer', label: 'Waiting on Customer' },
  { value: 'waiting_on_internal_team', label: 'Waiting on Internal Team' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'open_queue', label: 'Open Queue' },
  { id: 'queued', label: 'Queued' },
  { id: 'assigned', label: 'Assigned' },
  { id: 'waiting_on_customer', label: 'Waiting Customer' },
  { id: 'waiting_on_internal_team', label: 'Internal Team' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
];

export function SupportTicketsPanel({
  isAdmin = false,
  currentUserId,
  permissions,
  employees = [],
  onQueueMutated,
}: SupportTicketsPanelProps) {
  const caps = useMemo(
    () => getSupportCapabilities(isAdmin, permissions),
    [isAdmin, permissions]
  );

  const [tickets, setTickets] = useState<StaffSupportTicketSummary[]>([]);
  const [filterTab, setFilterTab] = useState<FilterTab>('open_queue');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StaffSupportTicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [replyText, setReplyText] = useState('');
  const [selectedStatus, setSelectedStatus] =
    useState<StaffSupportSettableStatus>('waiting_on_customer');
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  const inFlightRef = useRef<Set<string>>(new Set());
  const selectedTicketIdRef = useRef<string | null>(selectedTicketId);
  selectedTicketIdRef.current = selectedTicketId;

  const employeeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of employees) {
      map.set(emp.id, emp.full_name || emp.username);
    }
    return map;
  }, [employees]);

  const formatStaffRef = useCallback(
    (staffId: string | null) => {
      if (!staffId) return 'Unassigned';
      if (currentUserId && staffId === currentUserId) return 'You';
      return employeeNameById.get(staffId) ?? `Staff (${staffId.slice(0, 8)})`;
    },
    [currentUserId, employeeNameById]
  );

  const selectedStatusDirtyRef = useRef(false);

  const loadTicketsRaw = useCallback(
    async (silent = false) => {
      if (!caps.canHandleSupport) {
        setTickets([]);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const list = await listStaffSupportTickets({
          status: null,
          limit: 200,
        });
        setTickets(list);
      } catch (err) {
        setError(
          toReadableSupportError(err, 'Unable to load Support Tickets.')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [caps.canHandleSupport]
  );

  const loadTicketDetailRaw = useCallback(
    async (ticketId: string, silent = false) => {
      if (!silent) {
        setDetailLoading(true);
        setDetailError(null);
        selectedStatusDirtyRef.current = false;
      }
      try {
        const result = await getStaffSupportTicketDetail(ticketId);
        if (selectedTicketIdRef.current !== ticketId) return;
        setDetail(result);
        setDetailError(null);
        if (!silent || !selectedStatusDirtyRef.current) {
          if (result && result.ticket.status !== 'queued') {
            setSelectedStatus(
              result.ticket.status as StaffSupportSettableStatus
            );
          } else {
            setSelectedStatus('waiting_on_customer');
          }
        }
      } catch (err) {
        if (selectedTicketIdRef.current !== ticketId) return;
        if (!silent) {
          setDetail(null);
          setDetailError(
            toReadableSupportError(
              err,
              'Unable to load support ticket details.'
            )
          );
        }
      } finally {
        if (!silent && selectedTicketIdRef.current === ticketId) {
          setDetailLoading(false);
        }
      }
    },
    []
  );

  const loadTicketsRawRef = useRef(loadTicketsRaw);
  loadTicketsRawRef.current = loadTicketsRaw;
  const loadTicketDetailRawRef = useRef(loadTicketDetailRaw);
  loadTicketDetailRawRef.current = loadTicketDetailRaw;

  const silentTicketsRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);
  const silentDetailRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);

  if (!silentTicketsRunnerRef.current) {
    silentTicketsRunnerRef.current = createCoalescedAsyncRunner(() =>
      loadTicketsRawRef.current(true)
    );
  }
  if (!silentDetailRunnerRef.current) {
    silentDetailRunnerRef.current = createCoalescedAsyncRunner(async () => {
      const currentTicketId = selectedTicketIdRef.current;
      if (currentTicketId) {
        await loadTicketDetailRawRef.current(currentTicketId, true);
      }
    });
  }

  useEffect(() => {
    const tRunner = silentTicketsRunnerRef.current;
    const dRunner = silentDetailRunnerRef.current;
    return () => {
      tRunner?.cancel();
      dRunner?.cancel();
    };
  }, []);

  const loadTickets = useCallback((silent = false) => {
    if (silent && silentTicketsRunnerRef.current) {
      return silentTicketsRunnerRef.current.trigger();
    }
    return loadTicketsRawRef.current(false);
  }, []);

  const loadTicketDetail = useCallback(
    (ticketId: string, silent = false) => {
      if (silent && selectedTicketIdRef.current === ticketId) {
        return (
          silentDetailRunnerRef.current?.trigger() ??
          loadTicketDetailRawRef.current(ticketId, true)
        );
      }
      return loadTicketDetailRawRef.current(ticketId, false);
    },
    []
  );

  const loadTicketsRef = useRef(loadTickets);
  loadTicketsRef.current = loadTickets;
  const loadTicketDetailRef = useRef(loadTicketDetail);
  loadTicketDetailRef.current = loadTicketDetail;

  useEffect(() => {
    void loadTickets(false);
  }, [loadTickets, caps.canHandleSupport]);

  useEffect(() => {
    if (!caps.canHandleSupport) return;
    void pingStaffPresence();
    const heartbeatId = window.setInterval(() => {
      void pingStaffPresence();
    }, 15_000);
    const unsubscribe = subscribeToSupportSyncSignals(() => {
      void loadTicketsRef.current(true);
      const currentTicketId = selectedTicketIdRef.current;
      if (currentTicketId) {
        void loadTicketDetailRef.current(currentTicketId, true);
      }
    });
    const unsubCatchUp = subscribeToRealtimeCatchUp(() => {
      void loadTicketsRef.current(true);
      const currentTicketId = selectedTicketIdRef.current;
      if (currentTicketId) {
        void loadTicketDetailRef.current(currentTicketId, true);
      }
    });
    return () => {
      window.clearInterval(heartbeatId);
      unsubscribe();
      unsubCatchUp();
    };
  }, [caps.canHandleSupport]);

  const visibleMessages = useMemo(() => {
    if (!detail) return [];
    return caps.canViewInternalNotes
      ? detail.messages
      : detail.messages.filter((m) => !m.is_internal_note);
  }, [caps.canViewInternalNotes, detail]);

  const countsByTab = useMemo(() => {
    const counts: Record<FilterTab, number> = {
      open_queue: 0,
      queued: 0,
      assigned: 0,
      waiting_on_customer: 0,
      waiting_on_internal_team: 0,
      resolved: 0,
      closed: 0,
      all: tickets.length,
    };

    for (const t of tickets) {
      counts[t.status] += 1;
      if (t.status !== 'resolved' && t.status !== 'closed') {
        counts.open_queue += 1;
      }
    }
    return counts;
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (filterTab === 'open_queue') {
        if (t.status === 'resolved' || t.status === 'closed') return false;
      } else if (filterTab !== 'all' && t.status !== filterTab) {
        return false;
      }

      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        (t.payment_request_id ?? '').toLowerCase().includes(q) ||
        (t.shipping_order_id ?? '').toLowerCase().includes(q) ||
        (t.refund_request_id ?? '').toLowerCase().includes(q) ||
        t.source_context.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q)
      );
    });
  }, [filterTab, searchQuery, tickets]);

  const handleToggleTicket = (ticket: StaffSupportTicketSummary) => {
    if (selectedTicketId === ticket.id) {
      setSelectedTicketId(null);
      setDetail(null);
      setDetailError(null);
      setReplyText('');
      return;
    }
    setSelectedTicketId(ticket.id);
    setDetail(null);
    setDetailError(null);
    setReplyText('');
    void loadTicketDetail(ticket.id);
  };

  const runTicketMutation = async (
    ticketId: string,
    executor: () => Promise<string>,
    clearReply = false
  ) => {
    if (inFlightRef.current.has(ticketId)) return;
    inFlightRef.current.add(ticketId);
    setBusyTicketId(ticketId);
    setError(null);
    setNotice(null);
    try {
      const msg = await executor();
      setNotice(msg);
      if (clearReply) setReplyText('');
      await loadTickets(true);
      if (selectedTicketIdRef.current === ticketId) {
        selectedStatusDirtyRef.current = false;
        await loadTicketDetail(ticketId, true);
      }
      await onQueueMutated?.();
    } catch (err) {
      setError(
        toReadableSupportError(err, 'Unable to update support ticket.')
      );
    } finally {
      inFlightRef.current.delete(ticketId);
      setBusyTicketId(null);
    }
  };

  if (!caps.canHandleSupport) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          Support Permission Required
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Your staff account needs{' '}
          <span className="font-mono font-semibold text-[#111827]">
            can_handle_support
          </span>{' '}
          enabled by an administrator to view and process customer support
          tickets.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Filter Tabs */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              Support Tickets
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              Customer inquiries & escalated orders · {countsByTab.open_queue}{' '}
              open ticket{countsByTab.open_queue === 1 ? '' : 's'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadTickets(true)}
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

        <div className="relative">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by SUP ID, subject, PRQ ID, SHP ID, RFD ID, or status..."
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

      {/* Tickets List */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-4 divide-y divide-black/[0.06]">
            {[0, 1, 2].map((skeleton) => (
              <div key={skeleton} className="py-4 space-y-2.5 animate-pulse">
                <div className="h-4 w-48 bg-gray-200 rounded" />
                <div className="h-3.5 w-72 bg-gray-100 rounded" />
                <div className="h-3.5 w-56 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <MessageSquare className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              No support tickets in this view
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? 'Try clearing your search query or switching status tabs.'
                : 'Customer support tickets will appear here when submitted.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.08]">
            {filteredTickets.map((ticket) => {
              const statusMeta = STATUS_META[ticket.status];
              const priorityMeta = PRIORITY_META[ticket.priority];
              const isSelected = selectedTicketId === ticket.id;
              const isBusy = busyTicketId === ticket.id;
              const isAssignedToMe = Boolean(
                currentUserId && ticket.assigned_support_id === currentUserId
              );

              return (
                <div key={ticket.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-bold text-[#111827] tabular-nums">
                          {ticket.id}
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className={priorityMeta.textClass}>
                          {priorityMeta.label} Priority
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-[#6B7280]">
                          {SOURCE_CONTEXT_LABELS[ticket.source_context]}
                        </span>
                      </div>

                      <h3 className="font-display text-sm font-bold text-[#111827]">
                        {ticket.subject}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6B7280]">
                        <span>
                          Assigned:{' '}
                          <span className="font-semibold text-[#111827]">
                            {formatStaffRef(ticket.assigned_support_id)}
                          </span>
                        </span>
                        {ticket.payment_request_id && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {ticket.payment_request_id}
                            </span>
                          </>
                        )}
                        {ticket.shipping_order_id && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {ticket.shipping_order_id}
                            </span>
                          </>
                        )}
                        {ticket.refund_request_id && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {ticket.refund_request_id}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Updated{' '}
                          {new Date(ticket.updated_at).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>

                  {/* Action Row */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleTicket(ticket)}
                      className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                        isSelected
                          ? 'bg-[#111827] text-white border-[#111827]'
                          : 'bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[#111827] border-black/[0.1]'
                      }`}
                    >
                      <span>
                        {isSelected ? 'Hide Thread' : 'Open Ticket & Reply'}
                      </span>
                      {isSelected ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>

                    {!isAssignedToMe &&
                      ticket.status !== 'resolved' &&
                      ticket.status !== 'closed' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runTicketMutation(ticket.id, async () => {
                              const res = await processStaffSupportTicket({
                                ticketId: ticket.id,
                                action: 'claim',
                              });
                              return `Claimed ticket ${res.ticket_id} (status: ${res.status}).`;
                            })
                          }
                          className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Claim Ticket</span>
                        </button>
                      )}
                  </div>

                  {/* Expanded Detail & Conversation */}
                  {isSelected && (
                    <div className="pt-3.5 border-t border-black/[0.08] space-y-4">
                      {detailLoading ? (
                        <div className="py-4 text-xs text-[#6B7280] flex items-center gap-2">
                          <RefreshCw className="w-4 h-4 animate-spin text-[#D90429]" />
                          <span>Loading support ticket conversation...</span>
                        </div>
                      ) : detailError ? (
                        <div
                          role="alert"
                          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
                        >
                          {detailError}
                        </div>
                      ) : detail ? (
                        <div className="space-y-4">
                          {/* Ticket Metadata Grid */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-[#F9FAFB] rounded-xl border border-black/[0.06] p-3">
                            <div>
                              <p className="text-[11px] text-[#6B7280]">
                                Customer Reference
                              </p>
                              <p className="font-mono font-semibold text-[#111827] mt-0.5 break-all">
                                {detail.ticket.customer_user_id ??
                                  'Guest / Token Holder'}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] text-[#6B7280]">
                                Linked Payment / Order
                              </p>
                              <p className="font-mono font-semibold text-[#111827] mt-0.5">
                                {[
                                  detail.ticket.payment_request_id,
                                  detail.ticket.shipping_order_id,
                                  detail.ticket.refund_request_id,
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || 'General Store Inquiry'}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] text-[#6B7280]">
                                Queue Entered
                              </p>
                              <p className="text-[#111827] mt-0.5 tabular-nums">
                                {new Date(
                                  detail.ticket.queue_entered_at
                                ).toLocaleString()}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] text-[#6B7280]">
                                Resolution
                              </p>
                              <p className="text-[#111827] mt-0.5">
                                {detail.ticket.resolved_at
                                  ? `${formatStaffRef(detail.ticket.resolved_by)} · ${new Date(detail.ticket.resolved_at).toLocaleString()}`
                                  : 'Open'}
                              </p>
                            </div>
                          </div>

                          {/* Conversation Messages */}
                          <div className="space-y-2.5">
                            <p className="text-xs font-bold text-[#111827]">
                              Conversation ({visibleMessages.length})
                            </p>

                            {visibleMessages.length === 0 ? (
                              <p className="text-xs text-[#6B7280]">
                                No messages in this ticket yet.
                              </p>
                            ) : (
                              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                                {visibleMessages.map((msg) => {
                                  const isCustomer =
                                    msg.sender_type === 'customer';
                                  const isAdminSender =
                                    msg.sender_type === 'admin';
                                  const isSystem = msg.sender_type === 'system';

                                  return (
                                    <div
                                      key={msg.id}
                                      className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1 ${
                                        msg.is_internal_note
                                          ? 'bg-amber-50/70 border-amber-200'
                                          : isCustomer
                                            ? 'bg-white border-black/[0.08]'
                                            : isSystem
                                              ? 'bg-[#F3F4F6] border-black/[0.06]'
                                              : 'bg-blue-50/40 border-blue-200/80'
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="font-bold text-[#111827]">
                                            {msg.sender_display_name}
                                          </span>
                                          <span
                                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                              isCustomer
                                                ? 'bg-gray-100 border-gray-200 text-[#374151]'
                                                : isAdminSender
                                                  ? 'bg-red-50 border-red-200 text-[#B91C1C]'
                                                  : isSystem
                                                    ? 'bg-gray-100 border-gray-200 text-[#6B7280]'
                                                    : 'bg-blue-50 border-blue-200 text-blue-800'
                                            }`}
                                          >
                                            {
                                              SENDER_ROLE_LABELS[
                                                msg.sender_type
                                              ]
                                            }
                                          </span>
                                          {msg.is_internal_note && (
                                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 border border-amber-300 text-amber-900 inline-flex items-center gap-1">
                                              <Lock className="w-2.5 h-2.5" />
                                              <span>Internal Note</span>
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[11px] text-[#6B7280] tabular-nums">
                                          {new Date(
                                            msg.created_at
                                          ).toLocaleString()}
                                        </span>
                                      </div>
                                      <p className="text-[#111827] whitespace-pre-wrap leading-relaxed">
                                        {msg.body}
                                      </p>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* Reply / Internal Note Form */}
                          <div className="space-y-2.5 pt-2 border-t border-black/[0.06]">
                            <label className="block text-xs font-semibold text-[#374151]">
                              Message{' '}
                              {caps.canViewInternalNotes
                                ? '(Customer Reply or Internal Staff Note)'
                                : '(Reply to Customer)'}
                            </label>
                            <textarea
                              rows={3}
                              value={replyText}
                              onChange={(e) => setReplyText(e.target.value)}
                              placeholder="Write a helpful reply to the customer..."
                              className="w-full p-3 rounded-xl border border-black/[0.15] bg-white text-xs text-[#111827] outline-none focus:border-[#D90429]"
                            />

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy || !replyText.trim()}
                                onClick={() =>
                                  void runTicketMutation(
                                    ticket.id,
                                    async () => {
                                      const res =
                                        await processStaffSupportTicket({
                                          ticketId: ticket.id,
                                          action: 'reply_customer',
                                          message: replyText,
                                        });
                                      return `Sent reply on ${res.ticket_id} (status: ${res.status}).`;
                                    },
                                    true
                                  )
                                }
                                className="min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Reply to Customer</span>
                              </button>

                              {caps.canViewInternalNotes && (
                                <button
                                  type="button"
                                  disabled={isBusy || !replyText.trim()}
                                  onClick={() =>
                                    void runTicketMutation(
                                      ticket.id,
                                      async () => {
                                        const res =
                                          await processStaffSupportTicket({
                                            ticketId: ticket.id,
                                            action: 'internal_note',
                                            message: replyText,
                                          });
                                        return `Added internal note to ${res.ticket_id}.`;
                                      },
                                      true
                                    )
                                  }
                                  className="min-h-[42px] px-4 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  <Lock className="w-3.5 h-3.5" />
                                  <span>Add Internal Note</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Status & Lifecycle Controls */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.06]">
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label="Support ticket status"
                                value={selectedStatus}
                                disabled={isBusy}
                                onChange={(e) => {
                                  selectedStatusDirtyRef.current = true;
                                  setSelectedStatus(
                                    e.target
                                      .value as StaffSupportSettableStatus
                                  );
                                }}
                                className="min-h-[42px] px-3 rounded-xl border border-black/[0.15] bg-white text-xs text-[#111827] outline-none focus:border-[#D90429]"
                              >
                                {SETTABLE_STATUS_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void runTicketMutation(ticket.id, async () => {
                                    const res = await processStaffSupportTicket(
                                      {
                                        ticketId: ticket.id,
                                        action: 'set_status',
                                        status: selectedStatus,
                                      }
                                    );
                                    return `Updated ${res.ticket_id} status to ${res.status}.`;
                                  })
                                }
                                className="min-h-[42px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-50"
                              >
                                Update Status
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {ticket.status !== 'resolved' &&
                                ticket.status !== 'closed' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void runTicketMutation(
                                        ticket.id,
                                        async () => {
                                          const res =
                                            await processStaffSupportTicket({
                                              ticketId: ticket.id,
                                              action: 'resolve',
                                            });
                                          return `Marked ${res.ticket_id} as resolved.`;
                                        }
                                      )
                                    }
                                    className="min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="w-4 h-4" />
                                    <span>Resolve</span>
                                  </button>
                                )}

                              {ticket.status !== 'closed' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void runTicketMutation(
                                      ticket.id,
                                      async () => {
                                        const res =
                                          await processStaffSupportTicket({
                                            ticketId: ticket.id,
                                            action: 'close',
                                          });
                                        return `Closed ticket ${res.ticket_id}.`;
                                      }
                                    )
                                  }
                                  className="min-h-[42px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#374151] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  <XCircle className="w-4 h-4" />
                                  <span>Close Ticket</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#6B7280]">
                          Support ticket details unavailable.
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
