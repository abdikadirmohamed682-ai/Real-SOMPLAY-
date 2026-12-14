import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import type { DashboardMessageKey } from '../../i18n/dashboard';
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
import {
  formatShortTimestamp,
  isSupportTicketOpen,
  sortSupportTicketsFifo,
} from '../../services/staffNotifications';
import type { EmployeeAccount, StaffPermissions } from '../../types/database';

type FilterTab = 'open_queue' | StaffSupportTicketStatus | 'all';

interface SupportTicketsPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  initialTickets?: StaffSupportTicketSummary[];
  hasExternalInitialTickets?: boolean;
  selectedTicketId?: string | null;
  onSelectTicketId?: (id: string | null) => void;
  focusTarget?: { id: string; nonce: number } | null;
  onTicketsLoaded?: (rows: StaffSupportTicketSummary[]) => void;
  onQueueMutated?: () => void | Promise<void>;
}

const STATUS_META: Record<
  StaffSupportTicketStatus,
  { labelKey: DashboardMessageKey; badgeClass: string }
> = {
  queued: {
    labelKey: 'supStatusQueued',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  assigned: {
    labelKey: 'supStatusAssigned',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
  },
  waiting_on_customer: {
    labelKey: 'supStatusWaitCustomer',
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-800',
  },
  waiting_on_internal_team: {
    labelKey: 'supStatusWaitInternal',
    badgeClass: 'bg-purple-50 border-purple-200 text-purple-800',
  },
  resolved: {
    labelKey: 'supportStatusResolved',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  },
  closed: {
    labelKey: 'supportStatusClosed',
    badgeClass: 'bg-gray-100 border-gray-200 text-[#4B5563]',
  },
};

const PRIORITY_META: Record<
  StaffSupportTicketPriority,
  { labelKey: DashboardMessageKey; textClass: string }
> = {
  urgent: { labelKey: 'supportPriorityUrgent', textClass: 'text-[#B91C1C] font-extrabold' },
  high: { labelKey: 'supportPriorityHigh', textClass: 'text-amber-700 font-bold' },
  normal: { labelKey: 'supportPriorityNormal', textClass: 'text-[#4B5563] font-semibold' },
};

const SOURCE_CONTEXT_LABEL_KEYS: Record<
  StaffSupportSourceContext,
  DashboardMessageKey
> = {
  checkout_payment: 'supCtxCheckout',
  shipping_queue_passed: 'supCtxQueuePass',
  email_verification: 'supCtxEmail',
  code_verification: 'supCtxCode',
  refund_dispute: 'supCtxRefund',
  general_store: 'supCtxGeneral',
};

const SENDER_ROLE_LABEL_KEYS: Record<
  StaffSupportSenderType,
  DashboardMessageKey
> = {
  customer: 'supportRoleCustomer',
  support_staff: 'supRoleSupportStaff',
  admin: 'supportRoleAdmin',
  system: 'supportRoleSystem',
};

const SETTABLE_STATUS_OPTIONS: Array<{
  value: StaffSupportSettableStatus;
  labelKey: DashboardMessageKey;
}> = [
  { value: 'assigned', labelKey: 'supStatusAssigned' },
  { value: 'waiting_on_customer', labelKey: 'supStatusWaitCustomer' },
  { value: 'waiting_on_internal_team', labelKey: 'supStatusWaitInternal' },
  { value: 'resolved', labelKey: 'supportStatusResolved' },
  { value: 'closed', labelKey: 'supportStatusClosed' },
];

const FILTER_TABS: Array<{ id: FilterTab; labelKey: DashboardMessageKey }> = [
  { id: 'open_queue', labelKey: 'supTabOpenQueue' },
  { id: 'queued', labelKey: 'supStatusQueued' },
  { id: 'assigned', labelKey: 'supStatusAssigned' },
  { id: 'waiting_on_customer', labelKey: 'supportStatusWaitingCustomer' },
  { id: 'waiting_on_internal_team', labelKey: 'supTabInternalTeam' },
  { id: 'resolved', labelKey: 'supportStatusResolved' },
  { id: 'closed', labelKey: 'supportStatusClosed' },
  { id: 'all', labelKey: 'supportFilterAll' },
];

export function SupportTicketsPanel({
  isAdmin = false,
  currentUserId,
  permissions,
  employees = [],
  initialTickets,
  hasExternalInitialTickets = false,
  selectedTicketId: controlledSelectedTicketId,
  onSelectTicketId,
  focusTarget = null,
  onTicketsLoaded,
  onQueueMutated,
}: SupportTicketsPanelProps) {
  const { dir, locale, td } = useDashboardI18n();
  const caps = useMemo(
    () => getSupportCapabilities(isAdmin, permissions),
    [isAdmin, permissions]
  );

  const [tickets, setTickets] = useState<StaffSupportTicketSummary[]>(() =>
    hasExternalInitialTickets
      ? sortSupportTicketsFifo(initialTickets ?? [])
      : []
  );
  const [filterTab, setFilterTab] = useState<FilterTab>('open_queue');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialTickets);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [internalSelectedTicketId, setInternalSelectedTicketId] = useState<
    string | null
  >(null);
  const effectiveSelectedTicketId =
    controlledSelectedTicketId !== undefined
      ? controlledSelectedTicketId
      : internalSelectedTicketId;

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StaffSupportTicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [replyText, setReplyText] = useState('');
  const [selectedStatus, setSelectedStatus] =
    useState<StaffSupportSettableStatus>('waiting_on_customer');
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  const inFlightRef = useRef<Set<string>>(new Set());
  const selectedTicketIdRef = useRef<string | null>(effectiveSelectedTicketId);
  selectedTicketIdRef.current = effectiveSelectedTicketId;
  const lastLoadedTicketIdRef = useRef<string | null>(null);
  const savedScrollYRef = useRef<number>(0);
  const handledFocusNonceRef = useRef<number | null>(null);
  const onTicketsLoadedRef = useRef(onTicketsLoaded);
  onTicketsLoadedRef.current = onTicketsLoaded;

  const employeeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of employees) {
      map.set(emp.id, emp.full_name || emp.username);
    }
    return map;
  }, [employees]);

  const formatStaffRef = useCallback(
    (staffId: string | null) => {
      if (!staffId) return td('unassigned');
      if (currentUserId && staffId === currentUserId) {
        return td('refundActorYou');
      }
      return (
        employeeNameById.get(staffId) ??
        td('supportStaffId', { id: staffId.slice(0, 8) })
      );
    },
    [currentUserId, employeeNameById, td]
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
        const list = sortSupportTicketsFifo(
          await listStaffSupportTickets({
            status: null,
            limit: 300,
          })
        );
        setTickets(list);
        onTicketsLoadedRef.current?.(list);
      } catch (err) {
        setError(
          toReadableSupportError(err, td('supErrUnableLoad'))
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [caps.canHandleSupport, td]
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
              td('supErrUnableLoadDetail')
            )
          );
        }
      } finally {
        if (!silent && selectedTicketIdRef.current === ticketId) {
          setDetailLoading(false);
        }
      }
    },
    [td]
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

  const skippedInitialFetchRef = useRef(hasExternalInitialTickets);

  useEffect(() => {
    if (skippedInitialFetchRef.current) {
      skippedInitialFetchRef.current = false;
      return;
    }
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
    return sortSupportTicketsFifo(tickets).filter((t) => {
      if (filterTab === 'open_queue') {
        if (!isSupportTicketOpen(t.status)) return false;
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

  const openTicketDetail = useCallback(
    (ticketId: string) => {
      if (effectiveSelectedTicketId === null && typeof window !== 'undefined') {
        savedScrollYRef.current = window.scrollY;
      }
      setError(null);
      setNotice(null);
      setReplyText('');
      if (controlledSelectedTicketId === undefined) {
        setInternalSelectedTicketId(ticketId);
      }
      onSelectTicketId?.(ticketId);
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'auto' });
        });
      }
    },
    [controlledSelectedTicketId, effectiveSelectedTicketId, onSelectTicketId]
  );

  const closeTicketDetail = useCallback(() => {
    setDetail(null);
    setDetailError(null);
    setReplyText('');
    lastLoadedTicketIdRef.current = null;
    if (controlledSelectedTicketId === undefined) {
      setInternalSelectedTicketId(null);
    }
    onSelectTicketId?.(null);
    if (typeof window !== 'undefined') {
      const targetScroll = savedScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetScroll, behavior: 'auto' });
      });
    }
  }, [controlledSelectedTicketId, onSelectTicketId]);

  useEffect(() => {
    if (!caps.canHandleSupport) return;
    if (!effectiveSelectedTicketId) {
      lastLoadedTicketIdRef.current = null;
      setDetail(null);
      setDetailError(null);
      setReplyText('');
      return;
    }
    if (lastLoadedTicketIdRef.current === effectiveSelectedTicketId) {
      return;
    }
    lastLoadedTicketIdRef.current = effectiveSelectedTicketId;
    setDetail(null);
    setDetailError(null);
    setReplyText('');
    void loadTicketDetail(effectiveSelectedTicketId);
  }, [caps.canHandleSupport, effectiveSelectedTicketId, loadTicketDetail]);

  useEffect(() => {
    if (!focusTarget || loading) return;
    if (handledFocusNonceRef.current === focusTarget.nonce) return;

    const target = tickets.find((t) => t.id === focusTarget.id);
    if (!target) return;

    handledFocusNonceRef.current = focusTarget.nonce;
    openTicketDetail(target.id);
    setHighlightedId(target.id);

    const timer = window.setTimeout(() => {
      setHighlightedId((prev) => (prev === target.id ? null : prev));
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [focusTarget, loading, tickets, openTicketDetail]);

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
        toReadableSupportError(err, td('supErrUnableUpdate'))
      );
    } finally {
      inFlightRef.current.delete(ticketId);
      setBusyTicketId(null);
    }
  };

  const activeTicketMeta = useMemo(() => {
    if (!effectiveSelectedTicketId) return null;
    return (
      tickets.find((t) => t.id === effectiveSelectedTicketId) ??
      (detail?.ticket.id === effectiveSelectedTicketId ? detail.ticket : null)
    );
  }, [detail, effectiveSelectedTicketId, tickets]);

  if (!caps.canHandleSupport) {
    return (
      <div
        dir={dir}
        className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2"
      >
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          {td('supPermRequiredTitle')}
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          {td('supPermRequiredPrefix')}
          <span dir="ltr" className="font-mono font-semibold text-[#111827]">
            can_handle_support
          </span>
          {td('supPermRequiredSuffix')}
        </p>
      </div>
    );
  }

  if (effectiveSelectedTicketId !== null) {
    const ticketId = effectiveSelectedTicketId;
    const ticket = activeTicketMeta;
    const statusMeta = ticket ? STATUS_META[ticket.status] : null;
    const priorityMeta = ticket ? PRIORITY_META[ticket.priority] : null;
    const isBusy = busyTicketId === ticketId;
    const isAssignedToMe = Boolean(
      ticket && currentUserId && ticket.assigned_support_id === currentUserId
    );
    const linkedOrderRefs = detail
      ? [
          detail.ticket.payment_request_id,
          detail.ticket.shipping_order_id,
          detail.ticket.refund_request_id,
        ].filter(Boolean)
      : [];

    return (
      <div dir={dir} className="space-y-4">
        {/* Dedicated Full-Page Ticket Header */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={closeTicketDetail}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              <span>{td('supBackToTicketsBtn')}</span>
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  dir="ltr"
                  className="font-mono text-xs font-bold text-[#D90429] tabular-nums"
                >
                  {ticketId}
                </span>
                {statusMeta && (
                  <span
                    className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-bold ${statusMeta.badgeClass}`}
                  >
                    {td(statusMeta.labelKey)}
                  </span>
                )}
                {ticket && priorityMeta && ticket.priority !== 'normal' && (
                  <span className={`text-[11px] ${priorityMeta.textClass}`}>
                    · {td(priorityMeta.labelKey)}
                  </span>
                )}
              </div>
              <h2 className="font-display text-base font-bold text-[#111827] truncate mt-0.5">
                {ticket
                  ? ticket.subject
                  : td('supTicketTitleFallback', { id: ticketId })}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {ticket &&
              !isAssignedToMe &&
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
                      return td('supNoticeClaimedStatus', {
                        id: res.ticket_id,
                        status: td(STATUS_META[res.status].labelKey),
                      });
                    })
                  }
                  className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>{td('supportClaimAction')}</span>
                </button>
              )}

            <button
              type="button"
              onClick={() => {
                void loadTickets(true);
                void loadTicketDetail(ticketId, false);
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

        {/* Dedicated Detail Body */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-4">
          {detailLoading ? (
            <div className="py-8 text-xs text-[#6B7280] flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#D90429]" />
              <span>{td('supLoadingConv')}</span>
            </div>
          ) : detailError ? (
            <div className="py-6 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-[#B91C1C] max-w-lg mx-auto"
              >
                {detailError}
              </div>
              <button
                type="button"
                onClick={closeTicketDetail}
                className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                <span>{td('supBackToTicketsBtn')}</span>
              </button>
            </div>
          ) : detail ? (
            <div className="space-y-4">
              {/* Ticket Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-[#F9FAFB] rounded-xl border border-black/[0.06] p-3">
                <div>
                  <p className="text-[11px] text-[#6B7280]">
                    {td('supMetaCustomerRef')}
                  </p>
                  <p
                    dir={detail.ticket.customer_user_id ? 'ltr' : undefined}
                    className="font-mono font-semibold text-[#111827] mt-0.5 break-all"
                  >
                    {detail.ticket.customer_user_id ??
                      td('supGuestTokenHolder')}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#6B7280]">
                    {td('supMetaLinkedOrder')}
                  </p>
                  <p
                    dir={linkedOrderRefs.length > 0 ? 'ltr' : undefined}
                    className="font-mono font-semibold text-[#111827] mt-0.5"
                  >
                    {linkedOrderRefs.length > 0
                      ? linkedOrderRefs.join(' · ')
                      : td('supGeneralStoreInquiry')}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#6B7280]">
                    {td('supMetaQueueEntered')}
                  </p>
                  <p className="text-[#111827] mt-0.5 tabular-nums">
                    {new Date(detail.ticket.queue_entered_at).toLocaleString(
                      locale
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#6B7280]">
                    {td('supMetaAssignedResolution')}
                  </p>
                  <p className="text-[#111827] mt-0.5">
                    {detail.ticket.resolved_at
                      ? `${formatStaffRef(detail.ticket.resolved_by)} · ${new Date(detail.ticket.resolved_at).toLocaleString(locale)}`
                      : `${td('supportCardAssignedLabel')}${formatStaffRef(detail.ticket.assigned_support_id)}`}
                  </p>
                </div>
              </div>

              {/* Conversation Messages */}
              <div className="space-y-2.5">
                <p className="text-xs font-bold text-[#111827]">
                  {td('supportConversationTitle', {
                    count: visibleMessages.length,
                  })}
                </p>

                {visibleMessages.length === 0 ? (
                  <p className="text-xs text-[#6B7280]">
                    {td('supNoMessages')}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[420px] overflow-y-auto pe-1">
                    {visibleMessages.map((msg) => {
                      const isCustomer = msg.sender_type === 'customer';
                      const isAdminSender = msg.sender_type === 'admin';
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
                                {td(SENDER_ROLE_LABEL_KEYS[msg.sender_type])}
                              </span>
                              {msg.is_internal_note && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 border border-amber-300 text-amber-900 inline-flex items-center gap-1">
                                  <Lock className="w-2.5 h-2.5" />
                                  <span>{td('supportInternalNoteBadge')}</span>
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-[#6B7280] tabular-nums">
                              {new Date(msg.created_at).toLocaleString(locale)}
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
                  {td('supMessageLabel')}{' '}
                  {caps.canViewInternalNotes
                    ? td('supMessageHintBoth')
                    : td('supMessageHintReply')}
                </label>
                <textarea
                  rows={3}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={td('supReplyTextareaPlaceholder')}
                  className="w-full p-3 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy || !replyText.trim()}
                    onClick={() =>
                      void runTicketMutation(
                        ticketId,
                        async () => {
                          const res = await processStaffSupportTicket({
                            ticketId,
                            action: 'reply_customer',
                            message: replyText,
                          });
                          return td('supNoticeReplySentStatus', {
                            id: res.ticket_id,
                            status: td(STATUS_META[res.status].labelKey),
                          });
                        },
                        true
                      )
                    }
                    className="min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{td('supportReplyAction')}</span>
                  </button>

                  {caps.canViewInternalNotes && (
                    <button
                      type="button"
                      disabled={isBusy || !replyText.trim()}
                      onClick={() =>
                        void runTicketMutation(
                          ticketId,
                          async () => {
                            const res = await processStaffSupportTicket({
                              ticketId,
                              action: 'internal_note',
                              message: replyText,
                            });
                            return td('supNoticeInternalAdded', {
                              id: res.ticket_id,
                            });
                          },
                          true
                        )
                      }
                      className="min-h-[42px] px-4 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>{td('supportInternalNoteAction')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Status & Lifecycle Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.06]">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={td('supStatusSelectAria')}
                    value={selectedStatus}
                    disabled={isBusy}
                    onChange={(e) => {
                      selectedStatusDirtyRef.current = true;
                      setSelectedStatus(
                        e.target.value as StaffSupportSettableStatus
                      );
                    }}
                    className="w-full sm:w-auto min-h-[42px] px-3 rounded-xl border border-black/[0.15] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
                  >
                    {SETTABLE_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {td(opt.labelKey)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void runTicketMutation(ticketId, async () => {
                        const res = await processStaffSupportTicket({
                          ticketId,
                          action: 'set_status',
                          status: selectedStatus,
                        });
                        return td('supportNoticeStatusUpdated', {
                          id: res.ticket_id,
                          status: td(STATUS_META[res.status].labelKey),
                        });
                      })
                    }
                    className="min-h-[42px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-50"
                  >
                    {td('supUpdateStatusBtn')}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {detail.ticket.status !== 'resolved' &&
                    detail.ticket.status !== 'closed' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runTicketMutation(ticketId, async () => {
                            const res = await processStaffSupportTicket({
                              ticketId,
                              action: 'resolve',
                            });
                            return td('supNoticeResolved', {
                              id: res.ticket_id,
                            });
                          })
                        }
                        className="min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{td('supResolveBtn')}</span>
                      </button>
                    )}

                  {detail.ticket.status !== 'closed' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void runTicketMutation(ticketId, async () => {
                          const res = await processStaffSupportTicket({
                            ticketId,
                            action: 'close',
                          });
                          return td('supNoticeClosed', {
                            id: res.ticket_id,
                          });
                        })
                      }
                      className="min-h-[42px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#374151] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>{td('supportCloseAction')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="py-6 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
              <div className="space-y-1">
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  {td('supNotAvailableTitle')}
                </h3>
                <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                  {td('supNotAvailablePrefix')}
                  <span dir="ltr" className="font-mono font-semibold text-[#111827]">
                    {ticketId}
                  </span>
                  {td('supNotAvailableSuffix')}
                </p>
              </div>
              <button
                type="button"
                onClick={closeTicketDetail}
                className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                <span>{td('supBackToTicketsBtn')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir={dir} className="space-y-4">
      {/* Header & Filter Tabs */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              {td('supInboxTitle')}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              {td('supInboxFifoSubtitle', {
                count: countsByTab.open_queue,
                ticketWord:
                  countsByTab.open_queue === 1
                    ? td('supportTicketWordSingular')
                    : td('supportTicketWordPlural'),
              })}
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
            <span>{td('refresh')}</span>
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
            placeholder={td('supSearchBoxPlaceholder')}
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
              {td('supportEmptyTitle')}
            </p>
            <p className="text-xs text-[#6B7280]">
              {searchQuery.trim()
                ? td('supEmptySearchHint')
                : td('supEmptyDefaultHint')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.07]">
            {filteredTickets.map((ticket, idx) => {
              const displayNumber = idx + 1;
              const statusMeta = STATUS_META[ticket.status];
              const priorityMeta = PRIORITY_META[ticket.priority];
              const isHighlighted = highlightedId === ticket.id;
              const needsStaffAttention =
                isSupportTicketOpen(ticket.status) &&
                ticket.status !== 'waiting_on_customer';
              const linkedRefs = [
                ticket.shipping_order_id,
                ticket.payment_request_id,
                ticket.refund_request_id,
              ].filter(Boolean);

              return (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => openTicketDetail(ticket.id)}
                  className={`w-full min-h-[60px] px-3 sm:px-4 py-3 text-start flex items-center gap-2.5 sm:gap-3 transition-colors ${
                    isHighlighted
                      ? 'bg-red-50/40 ring-1 ring-inset ring-[#D90429]/30'
                      : 'bg-white hover:bg-[#FAFAFB]'
                  }`}
                >
                  <span className="w-7 h-7 rounded-lg border border-black/[0.08] bg-[#F9FAFB] text-xs font-mono font-bold text-[#111827] flex items-center justify-center shrink-0 tabular-nums">
                    {displayNumber}
                  </span>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      {needsStaffAttention && (
                        <span
                          aria-label={td('supNeedsAttentionAria')}
                          className="w-2 h-2 rounded-full bg-[#D90429] shrink-0"
                        />
                      )}
                      <span
                        dir="ltr"
                        className={`font-mono tabular-nums ${
                          needsStaffAttention
                            ? 'font-bold text-[#111827]'
                            : 'font-semibold text-[#374151]'
                        }`}
                      >
                        {ticket.id}
                      </span>
                      <span
                        className={`truncate ${
                          needsStaffAttention
                            ? 'font-display font-bold text-[#111827]'
                            : 'font-semibold text-[#374151]'
                        }`}
                      >
                        {ticket.subject}
                      </span>
                      {ticket.priority !== 'normal' && (
                        <span className={`text-[11px] ${priorityMeta.textClass}`}>
                          · {td(priorityMeta.labelKey)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7280] truncate">
                      <span>{td(SOURCE_CONTEXT_LABEL_KEYS[ticket.source_context])}</span>
                      {linkedRefs.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr" className="font-mono text-[#374151]">
                            {linkedRefs.join(' · ')}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        {td('supportCardAssignedLabel')}
                        <span className="font-semibold text-[#374151]">
                          {formatStaffRef(ticket.assigned_support_id)}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-end space-y-0.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {td(statusMeta.labelKey)}
                      </span>
                      <p className="text-[11px] text-[#6B7280] tabular-nums">
                        {formatShortTimestamp(
                          ticket.queue_entered_at || ticket.created_at,
                          locale
                        )}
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
