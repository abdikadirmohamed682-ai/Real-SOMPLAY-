import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  History,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  User,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
  type CoalescedAsyncRunner,
} from '../../services/dashboardRealtime';
import {
  formatShortTimestamp,
  isLegacyOrderActionRequired,
  sortStoreOrdersFifo,
} from '../../services/staffNotifications';
import {
  adminAssignStoreOrder,
  listStoreOrderEvents,
  listStoreOrdersForStaff,
  staffProcessStoreOrder,
  subscribeToStoreOrdersRealtime,
  toReadableOrderError,
  type StaffOrderAction,
  type StoreOrder,
  type StoreOrderStatus,
} from '../../services/storeOrders';
import { formatUsdPrice } from '../../services/storeProducts';
import type {
  EmployeeAccount,
  StaffPermissions,
  StoreOrderEvent,
} from '../../types/database';

export const ORDER_STATUS_META: Record<
  StoreOrderStatus,
  { label: string; badgeClass: string }
> = {
  verifying_payment: {
    label: 'Verifying Payment',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  payment_not_verified: {
    label: 'Payment Not Verified',
    badgeClass: 'bg-red-50 text-[#B91C1C] border-red-200',
  },
  payment_confirmed: {
    label: 'Payment Confirmed',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  refund_requested: {
    label: 'Refund Request',
    badgeClass: 'bg-[#D90429] text-white border-[#D90429]',
  },
  refund_completed: {
    label: 'Refund Completed',
    badgeClass: 'bg-gray-100 text-[#374151] border-gray-200',
  },
  refund_not_completed: {
    label: 'Refund Not Completed',
    badgeClass: 'bg-red-50 text-[#B91C1C] border-red-200',
  },
  awaiting_code: {
    label: 'Awaiting Verification Code',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  verifying_code: {
    label: 'Verifying Code',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  code_not_verified: {
    label: 'Code Not Verified',
    badgeClass: 'bg-red-50 text-[#B91C1C] border-red-200',
  },
  processing: {
    label: 'Processing',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  completed: {
    label: 'Completed Successfully',
    badgeClass: 'bg-emerald-600 text-white border-emerald-600',
  },
};

export type OrderFilterBucket =
  | 'all'
  | 'new_payment'
  | 'pending'
  | 'refunds'
  | 'completed'
  | 'cancelled';

export function matchesOrderFilter(
  status: StoreOrderStatus,
  bucket: OrderFilterBucket
): boolean {
  if (bucket === 'all') return true;
  if (bucket === 'new_payment') return status === 'verifying_payment';
  if (bucket === 'pending') {
    return (
      status === 'payment_confirmed' ||
      status === 'awaiting_code' ||
      status === 'verifying_code' ||
      status === 'processing'
    );
  }
  if (bucket === 'refunds') {
    return (
      status === 'refund_requested' ||
      status === 'refund_not_completed' ||
      status === 'refund_completed'
    );
  }
  if (bucket === 'completed') return status === 'completed';
  if (bucket === 'cancelled') {
    return (
      status === 'payment_not_verified' ||
      status === 'code_not_verified' ||
      status === 'refund_completed'
    );
  }
  return true;
}

function groupOrderEvents(
  events: StoreOrderEvent[]
): Record<string, StoreOrderEvent[]> {
  const grouped: Record<string, StoreOrderEvent[]> = {};
  for (const ev of events) {
    if (!grouped[ev.order_id]) grouped[ev.order_id] = [];
    grouped[ev.order_id].push(ev);
  }
  return grouped;
}

interface StoreOrdersStaffPanelProps {
  isAdmin?: boolean;
  currentUserId?: string;
  permissions?: StaffPermissions;
  employees?: EmployeeAccount[];
  initialFilter?: OrderFilterBucket;
  assignedOnly?: boolean;
  initialOrders?: StoreOrder[];
  hasExternalInitialOrders?: boolean;
  initialEvents?: StoreOrderEvent[];
  hasExternalInitialEvents?: boolean;
  selectedOrderId?: string | null;
  onSelectOrderId?: (id: string | null) => void;
  focusTarget?: { id: string; nonce: number } | null;
  onOrdersChanged?: (orders: StoreOrder[]) => void;
  onEventsChanged?: (events: StoreOrderEvent[]) => void;
}

export function StoreOrdersStaffPanel({
  isAdmin = false,
  currentUserId,
  permissions,
  employees = [],
  initialFilter = 'all',
  assignedOnly = false,
  initialOrders,
  hasExternalInitialOrders = false,
  initialEvents,
  hasExternalInitialEvents = false,
  selectedOrderId: controlledSelectedOrderId,
  onSelectOrderId,
  focusTarget = null,
  onOrdersChanged,
  onEventsChanged,
}: StoreOrdersStaffPanelProps) {
  const [orders, setOrders] = useState<StoreOrder[]>(() =>
    hasExternalInitialOrders ? sortStoreOrdersFifo(initialOrders ?? []) : []
  );
  const [eventsByOrder, setEventsByOrder] = useState<
    Record<string, StoreOrderEvent[]>
  >(() =>
    hasExternalInitialEvents && initialEvents
      ? groupOrderEvents(initialEvents)
      : {}
  );
  const [internalSelectedOrderId, setInternalSelectedOrderId] = useState<
    string | null
  >(null);
  const effectiveSelectedOrderId =
    controlledSelectedOrderId !== undefined
      ? controlledSelectedOrderId
      : internalSelectedOrderId;

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [expandedEventsOrderId, setExpandedEventsOrderId] = useState<
    string | null
  >(null);
  const [filter, setFilter] = useState<OrderFilterBucket>(initialFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(!hasExternalInitialOrders);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const savedScrollYRef = useRef<number>(0);
  const handledFocusNonceRef = useRef<number | null>(null);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  const onOrdersChangedRef = useRef(onOrdersChanged);
  onOrdersChangedRef.current = onOrdersChanged;
  const onEventsChangedRef = useRef(onEventsChanged);
  onEventsChangedRef.current = onEventsChanged;

  const loadOrdersRaw = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [data, events] = await Promise.all([
        listStoreOrdersForStaff(),
        listStoreOrderEvents().catch(() => [] as StoreOrderEvent[]),
      ]);
      const sorted = sortStoreOrdersFifo(data);
      setOrders(sorted);
      onOrdersChangedRef.current?.(sorted);

      setEventsByOrder(groupOrderEvents(events));
      onEventsChangedRef.current?.(events);
    } catch (err) {
      setError(
        toReadableOrderError(err, 'Unable to load customer orders.')
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadOrdersRawRef = useRef(loadOrdersRaw);
  loadOrdersRawRef.current = loadOrdersRaw;

  const silentRunnerRef = useRef<CoalescedAsyncRunner | null>(null);

  useEffect(() => {
    const runner = createCoalescedAsyncRunner(() =>
      loadOrdersRawRef.current(true)
    );
    silentRunnerRef.current = runner;
    return () => {
      runner.cancel();
      if (silentRunnerRef.current === runner) {
        silentRunnerRef.current = null;
      }
    };
  }, []);

  const loadOrders = useCallback((silent = false) => {
    if (silent && silentRunnerRef.current) {
      return silentRunnerRef.current.trigger();
    }
    return loadOrdersRawRef.current(false);
  }, []);

  const skippedInitialFetchRef = useRef(hasExternalInitialOrders);

  useEffect(() => {
    if (skippedInitialFetchRef.current) {
      skippedInitialFetchRef.current = false;
      if (!hasExternalInitialEvents) {
        void listStoreOrderEvents()
          .then((events) => {
            setEventsByOrder(groupOrderEvents(events));
            onEventsChangedRef.current?.(events);
          })
          .catch(() => {});
      }
      return;
    }
    void loadOrders(false);
  }, [hasExternalInitialEvents, loadOrders]);

  useEffect(() => {
    const triggerSilent = () => {
      void loadOrders(true);
    };
    const unsubOrders = subscribeToStoreOrdersRealtime(triggerSilent);
    const unsubCatchUp = subscribeToRealtimeCatchUp(triggerSilent);
    return () => {
      unsubOrders();
      unsubCatchUp();
    };
  }, [loadOrders]);

  const openOrderDetail = useCallback(
    (orderId: string) => {
      if (effectiveSelectedOrderId === null && typeof window !== 'undefined') {
        savedScrollYRef.current = window.scrollY;
      }
      setError(null);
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

  const closeOrderDetail = useCallback(() => {
    if (controlledSelectedOrderId === undefined) {
      setInternalSelectedOrderId(null);
    }
    onSelectOrderId?.(null);
    if (typeof window !== 'undefined') {
      const targetScroll = savedScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetScroll, behavior: 'auto' });
      });
    }
  }, [controlledSelectedOrderId, onSelectOrderId]);

  useEffect(() => {
    if (!focusTarget || loading) return;
    if (handledFocusNonceRef.current === focusTarget.nonce) return;

    const target = orders.find((o) => o.id === focusTarget.id);
    if (!target) return;

    handledFocusNonceRef.current = focusTarget.nonce;
    openOrderDetail(target.id);
    setHighlightedId(target.id);

    const timer = window.setTimeout(() => {
      setHighlightedId((prev) => (prev === target.id ? null : prev));
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [focusTarget, loading, orders, openOrderDetail]);

  const handleAction = async (orderId: string, action: StaffOrderAction) => {
    setBusyOrderId(orderId);
    setError(null);
    try {
      await staffProcessStoreOrder(orderId, action);
      await loadOrders(true);
    } catch (err) {
      setError(toReadableOrderError(err, 'Unable to update order status.'));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleAssign = async (orderId: string, employeeId: string) => {
    setBusyOrderId(orderId);
    setError(null);
    try {
      await adminAssignStoreOrder(orderId, employeeId || null);
      await loadOrders(true);
    } catch (err) {
      setError(toReadableOrderError(err, 'Unable to assign order.'));
    } finally {
      setBusyOrderId(null);
    }
  };

  const employeeLookup = useMemo(() => {
    const map = new Map<string, EmployeeAccount>();
    for (const emp of employees) map.set(emp.id, emp);
    return map;
  }, [employees]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortStoreOrdersFifo(orders).filter((order) => {
      if (
        assignedOnly &&
        currentUserId &&
        order.assigned_to !== currentUserId &&
        order.handled_by !== currentUserId
      ) {
        return false;
      }
      if (!matchesOrderFilter(order.status, filter)) return false;
      if (!q) return true;
      return (
        order.id.toLowerCase().includes(q) ||
        order.product_name.toLowerCase().includes(q) ||
        (order.sender_phone ?? '').toLowerCase().includes(q) ||
        (order.customer_email ?? '').toLowerCase().includes(q) ||
        (order.player_id ?? '').toLowerCase().includes(q)
      );
    });
  }, [orders, assignedOnly, currentUserId, filter, searchQuery]);

  const canVerifyPayment = isAdmin || Boolean(permissions?.can_verify_payment);
  const canVerifyCode = isAdmin || Boolean(permissions?.can_verify_code);
  const canCompleteOrder = isAdmin || Boolean(permissions?.can_complete_order);
  const canHandleRefund = isAdmin || Boolean(permissions?.can_handle_refund);

  const selectedOrder = useMemo(
    () =>
      effectiveSelectedOrderId
        ? orders.find((o) => o.id === effectiveSelectedOrderId) ?? null
        : null,
    [effectiveSelectedOrderId, orders]
  );

  if (effectiveSelectedOrderId !== null) {
    if (!selectedOrder) {
      return (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={closeOrderDetail}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Legacy Orders</span>
            </button>

            <button
              type="button"
              onClick={() => void loadOrders(false)}
              className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-2"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}

          {loading && orders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center">
              <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
              <p className="text-xs text-[#6B7280] mt-2">
                Loading order {effectiveSelectedOrderId}...
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center space-y-3">
              <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
              <div className="space-y-1">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  Legacy Order Not Available
                </h2>
                <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                  Order{' '}
                  <span className="font-mono font-semibold text-[#111827]">
                    {effectiveSelectedOrderId}
                  </span>{' '}
                  was not found or is no longer accessible.
                </p>
              </div>
              <button
                type="button"
                onClick={closeOrderDetail}
                className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Legacy Orders</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    const order = selectedOrder;
    const meta = ORDER_STATUS_META[order.status];
    const busy = busyOrderId === order.id;
    const orderEvents = eventsByOrder[order.id] ?? [];
    const showHistory = expandedEventsOrderId === order.id;

    return (
      <div className="space-y-4">
        {/* Top Bar with Back Button */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={closeOrderDetail}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-bold text-[#111827] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Legacy Orders</span>
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-[#D90429] tabular-nums">
                  {order.id}
                </span>
                <span
                  className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-bold ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
              </div>
              <h2 className="font-display text-base font-bold text-[#111827] truncate mt-0.5">
                {order.product_name} · {formatUsdPrice(order.expected_price)}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadOrders(false)}
            className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-2"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
          >
            {error}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B7280]">
            <span className="tabular-nums">
              Created {new Date(order.created_at).toLocaleString()}
            </span>
            <span className="font-display text-base font-extrabold text-[#111827] tabular-nums">
              {formatUsdPrice(order.expected_price)}
            </span>
          </div>

          {/* Product & Payment Details Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#FAFAFB] rounded-xl border border-black/[0.06] p-3.5">
            <div>
              <p className="text-[11px] text-[#6B7280]">
                Product &amp; Package
              </p>
              <p className="font-display font-bold text-[#111827] mt-0.5">
                {order.product_name}{' '}
                <span className="text-[#D90429]">
                  ({formatUsdPrice(order.expected_price)})
                </span>
              </p>
            </div>

            <div>
              <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                <Wallet className="w-3 h-3" /> Wallet &amp; Receiving Number
              </p>
              <p className="font-semibold text-[#111827] mt-0.5">
                {order.wallet_name} ·{' '}
                <span className="font-mono">{order.receiving_number}</span>
              </p>
            </div>

            {order.sender_phone && (
              <div>
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Phone className="w-3 h-3" /> Original Sender Number
                </p>
                <p className="font-mono font-bold text-[#111827] mt-0.5">
                  {order.sender_phone}
                </p>
              </div>
            )}

            {order.refund_phone && (
              <div>
                <p className="text-[11px] font-bold text-[#D90429] inline-flex items-center gap-1">
                  <RotateCcw className="w-3 h-3" /> Requested Refund Number
                </p>
                <p className="font-mono font-extrabold text-[#D90429] mt-0.5">
                  {order.refund_phone}
                </p>
              </div>
            )}

            {order.customer_email && (
              <div>
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <Mail className="w-3 h-3" /> Customer Email
                </p>
                <p className="font-semibold text-[#111827] break-all mt-0.5">
                  {order.customer_email}
                </p>
              </div>
            )}

            {order.player_id && (
              <div>
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <User className="w-3 h-3" /> Player ID
                </p>
                <p className="font-mono font-bold text-[#111827] mt-0.5">
                  {order.player_id}
                </p>
              </div>
            )}

            {order.submitted_code && (
              <div className="sm:col-span-2 pt-2 border-t border-black/[0.06]">
                <p className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
                  <KeyRound className="w-3 h-3" /> Customer Submitted Code
                  (Compare Manually)
                </p>
                <p className="font-mono text-sm font-extrabold text-[#111827] mt-0.5 select-all">
                  {order.submitted_code}
                </p>
              </div>
            )}
          </div>

          {/* Admin Assignment & History Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {isAdmin ? (
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[11px] text-[#6B7280]">Assign:</span>
                <select
                  value={order.assigned_to ?? ''}
                  disabled={busy}
                  onChange={(e) => void handleAssign(order.id, e.target.value)}
                  className="min-h-[36px] max-w-full px-2.5 rounded-lg border border-black/[0.1] bg-white text-base sm:text-xs text-[#111827]"
                >
                  <option value="">Unassigned</option>
                  {employees
                    .filter((e) => e.is_staff_active)
                    .map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name || emp.username} ({emp.role})
                      </option>
                    ))}
                </select>
              </div>
            ) : !order.assigned_to ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'claim_order')}
                className="min-h-[36px] px-3 rounded-lg border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5"
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Claim Order</span>
              </button>
            ) : (
              <span />
            )}

            {orderEvents.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedEventsOrderId(showHistory ? null : order.id)
                }
                className="text-xs font-semibold text-[#6B7280] hover:text-[#111827] inline-flex items-center gap-1"
              >
                <History className="w-3.5 h-3.5" />
                <span>
                  {showHistory
                    ? 'Hide History'
                    : `History (${orderEvents.length})`}
                </span>
              </button>
            )}
          </div>

          {showHistory && orderEvents.length > 0 && (
            <div className="rounded-xl bg-[#FAFAFB] border border-black/[0.06] p-3 space-y-1.5 max-h-60 overflow-y-auto">
              {orderEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563]"
                >
                  <span>
                    <span className="font-semibold text-[#111827]">
                      {ev.actor_name}
                    </span>{' '}
                    ({ev.actor_role}): {ev.action.replace(/_/g, ' ')}
                    {ev.to_status ? ` -> ${ev.to_status}` : ''}
                  </span>
                  <span className="text-[11px] text-[#9CA3AF] shrink-0">
                    {new Date(ev.created_at).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Stage-Specific Staff Controls ONLY */}
          {order.status === 'verifying_payment' && canVerifyPayment && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'confirm_payment')}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Confirm Payment</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'reject_payment')}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold disabled:opacity-50"
              >
                Payment Not Verified
              </button>
            </div>
          )}

          {order.status === 'refund_requested' && canHandleRefund && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'confirm_refund')}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold disabled:opacity-50"
              >
                Confirm Refund Completed
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'reject_refund')}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold disabled:opacity-50"
              >
                Refund Not Completed
              </button>
            </div>
          )}

          {order.status === 'verifying_code' && canVerifyCode && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06]">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'verify_code')}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold disabled:opacity-50"
              >
                Verified Successfully
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'reject_code')}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold disabled:opacity-50"
              >
                Not Verified
              </button>
            </div>
          )}

          {order.status === 'processing' && canCompleteOrder && (
            <div className="pt-2 border-t border-black/[0.06]">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAction(order.id, 'complete_order')}
                className="w-full min-h-[42px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>Completed Successfully</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
        <span className="font-bold">Legacy Order Archive (ORD-...):</span>{' '}
        Chronological archive inbox (oldest #1 at top). All new Discount, Coins,
        and Player orders flow through{' '}
        <span className="font-semibold">Payment Queue (PRQ)</span> and{' '}
        <span className="font-semibold">Shipping Queue (SHP)</span>.
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All'],
                ['new_payment', 'New Payment'],
                ['pending', 'Pending'],
                ['refunds', 'Refunds'],
                ['completed', 'Completed'],
                ['cancelled', 'Unsuccessful'],
              ] as Array<[OrderFilterBucket, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  filter === key
                    ? 'bg-[#D90429] text-white'
                    : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadOrders(false)}
            className="min-h-[32px] px-2.5 rounded-lg border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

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
          placeholder="Search by Order ID, product, phone, email, or Player ID..."
          className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-[#F9FAFB] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {loading && orders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center">
          <Loader2 className="w-6 h-6 text-[#D90429] animate-spin mx-auto" />
          <p className="text-xs text-[#6B7280] mt-2">Loading orders...</p>
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-1.5">
          <p className="font-display text-sm font-bold text-[#111827]">
            No Matching Orders
          </p>
          <p className="text-xs text-[#6B7280]">
            Orders appear here automatically when customers submit their sender
            phone number.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden divide-y divide-black/[0.07]">
          {filteredOrders.map((order, idx) => {
            const displayNumber = idx + 1;
            const meta = ORDER_STATUS_META[order.status];
            const isRefund =
              order.status === 'refund_requested' ||
              order.status === 'refund_not_completed';
            const needsAttention = isLegacyOrderActionRequired(order.status);
            const isHighlighted = highlightedId === order.id;
            const assignedEmp = order.assigned_to
              ? employeeLookup.get(order.assigned_to)
              : null;

            const customerMeta = [
              order.sender_phone ? `Sender: ${order.sender_phone}` : null,
              order.customer_email,
              order.player_id ? `Player: ${order.player_id}` : null,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <button
                key={order.id}
                type="button"
                onClick={() => openOrderDetail(order.id)}
                className={`w-full min-h-[60px] px-3 sm:px-4 py-3 text-left flex items-center gap-2.5 sm:gap-3 transition-colors ${
                  isHighlighted
                    ? 'bg-red-50/40 ring-1 ring-inset ring-[#D90429]/30'
                    : isRefund
                      ? 'bg-red-50/35 hover:bg-red-50/55'
                      : 'bg-white hover:bg-[#FAFAFB]'
                }`}
              >
                <span className="w-7 h-7 rounded-lg border border-black/[0.08] bg-[#F9FAFB] text-xs font-mono font-bold text-[#111827] flex items-center justify-center shrink-0 tabular-nums">
                  {displayNumber}
                </span>

                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    {needsAttention && (
                      <span
                        aria-label="Needs attention"
                        className="w-2 h-2 rounded-full bg-[#D90429] shrink-0"
                      />
                    )}
                    {isRefund && (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#D90429] shrink-0" />
                    )}
                    <span
                      className={`font-mono tabular-nums ${
                        needsAttention
                          ? 'font-bold text-[#111827]'
                          : 'font-semibold text-[#374151]'
                      }`}
                    >
                      {order.id}
                    </span>
                    <span
                      className={`truncate ${
                        needsAttention
                          ? 'font-display font-bold text-[#111827]'
                          : 'font-semibold text-[#374151]'
                      }`}
                    >
                      {order.product_name}
                    </span>
                    <span className="text-[#9CA3AF]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#4B5563] truncate">
                      {order.wallet_name}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7280] truncate">
                    <span>{customerMeta || 'No customer details'}</span>
                    {assignedEmp && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#374151]">
                          {assignedEmp.full_name || assignedEmp.username}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right space-y-0.5">
                    <div className="flex items-center justify-end gap-2">
                      <span className="font-display text-xs sm:text-sm font-extrabold text-[#111827] tabular-nums">
                        {formatUsdPrice(order.expected_price)}
                      </span>
                      <span
                        className={`hidden sm:inline-block px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6B7280] tabular-nums">
                      {formatShortTimestamp(order.created_at)}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
