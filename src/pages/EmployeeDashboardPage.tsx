import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Award,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Truck,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { PaymentVerificationQueuePanel } from '../components/dashboard/PaymentVerificationQueuePanel';
import { RefundRequestsPanel } from '../components/dashboard/RefundRequestsPanel';
import { ShippingOrdersPanel } from '../components/dashboard/ShippingOrdersPanel';
import { SupportTicketsPanel } from '../components/dashboard/SupportTicketsPanel';
import { useAuth } from '../context/AuthContext';
import {
  listPaymentVerificationRequests,
  subscribeToPaymentSyncSignals,
  type PaymentVerificationRequest,
} from '../services/paymentVerification';
import {
  listShippingQueue,
  subscribeToShippingSyncSignals,
  type ShippingQueueItem,
} from '../services/shippingOrders';
import {
  listStaffRefundRequests,
  subscribeToRefundSyncSignals,
  type StaffRefundRequest,
} from '../services/staffRefunds';
import {
  clockInStaff,
  clockOutStaff,
  formatDurationMs,
  listWorkSessions,
} from '../services/storeManagement';
import {
  listStoreOrderEvents,
  listStoreOrdersForStaff,
  subscribeToStoreOrdersRealtime,
  toReadableOrderError,
  type StoreOrder,
} from '../services/storeOrders';
import { buildUnifiedOrderMetrics } from '../services/unifiedOrderMetrics';
import type { StaffWorkSession, StoreOrderEvent } from '../types/database';

type EmployeeTab =
  | 'payment_queue'
  | 'shipping_queue'
  | 'refunds'
  | 'support'
  | 'performance'
  | 'legacy_orders';

interface EmployeeDashboardPageProps {
  onBack: () => void;
}

export function EmployeeDashboardPage({ onBack }: EmployeeDashboardPageProps) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();
  const [activeTab, setActiveTab] = useState<EmployeeTab>('performance');
  const initializedTabRef = useRef(false);

  const [paymentRequests, setPaymentRequests] = useState<
    PaymentVerificationRequest[]
  >([]);
  const [shippingOrders, setShippingOrders] = useState<ShippingQueueItem[]>([]);
  const [refundRequests, setRefundRequests] = useState<StaffRefundRequest[]>(
    []
  );
  const [legacyOrders, setLegacyOrders] = useState<StoreOrder[]>([]);
  const [events, setEvents] = useState<StoreOrderEvent[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [clockBusy, setClockBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasAccess = Boolean(user) && (isEmployee || isAdmin) && isStaffActive;
  const permissions = useMemo(
    () =>
      isAdmin
        ? {
            can_verify_payment: true,
            can_verify_code: true,
            can_complete_order: true,
            can_handle_refund: true,
            can_view_unassigned_orders: true,
            manage_product_images: true,
            can_handle_shipping: true,
            can_verify_email: true,
            can_review_refund: true,
            can_confirm_refund: true,
            can_correct_verified_sender: true,
            can_handle_support: true,
            can_manage_products: true,
            can_view_audit_logs: true,
          }
        : (profile?.staff_permissions ?? {
            can_verify_payment: false,
            can_verify_code: false,
            can_complete_order: false,
            can_handle_refund: false,
            can_view_unassigned_orders: false,
            manage_product_images: false,
            can_handle_shipping: false,
            can_verify_email: false,
            can_review_refund: false,
            can_confirm_refund: false,
            can_correct_verified_sender: false,
            can_handle_support: false,
            can_manage_products: false,
            can_view_audit_logs: false,
          }),
    [isAdmin, profile?.staff_permissions]
  );

  const canAccessPayment = Boolean(
    isAdmin || permissions.can_verify_payment === true
  );
  const canAccessShipping = Boolean(
    isAdmin ||
      permissions.can_handle_shipping === true ||
      permissions.can_complete_order === true ||
      permissions.can_verify_email === true ||
      permissions.can_verify_code === true
  );
  const canAccessRefunds = Boolean(
    isAdmin ||
      permissions.can_review_refund === true ||
      permissions.can_handle_refund === true ||
      permissions.can_confirm_refund === true
  );
  const canAccessSupport = Boolean(
    isAdmin || permissions.can_handle_support === true
  );

  useEffect(() => {
    if (!hasAccess || initializedTabRef.current) return;
    initializedTabRef.current = true;
    if (canAccessPayment) {
      setActiveTab('payment_queue');
    } else if (canAccessShipping) {
      setActiveTab('shipping_queue');
    } else if (canAccessRefunds) {
      setActiveTab('refunds');
    } else if (canAccessSupport) {
      setActiveTab('support');
    } else {
      setActiveTab('performance');
    }
  }, [
    canAccessPayment,
    canAccessRefunds,
    canAccessShipping,
    canAccessSupport,
    hasAccess,
  ]);

  const loadEmployeeData = useCallback(async () => {
    if (!user || !hasAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [
        prqList,
        shpList,
        rfdList,
        ordList,
        evList,
        shiftList,
      ] = await Promise.all([
        canAccessPayment
          ? listPaymentVerificationRequests({ limit: 300 }).catch(
              () => [] as PaymentVerificationRequest[]
            )
          : Promise.resolve([] as PaymentVerificationRequest[]),
        canAccessShipping
          ? listShippingQueue({ bucket: null, limit: 300 }).catch(
              () => [] as ShippingQueueItem[]
            )
          : Promise.resolve([] as ShippingQueueItem[]),
        canAccessRefunds
          ? listStaffRefundRequests({ limit: 300 }).catch(
              () => [] as StaffRefundRequest[]
            )
          : Promise.resolve([] as StaffRefundRequest[]),
        listStoreOrdersForStaff().catch(() => [] as StoreOrder[]),
        listStoreOrderEvents().catch(() => [] as StoreOrderEvent[]),
        listWorkSessions(user.id).catch(() => [] as StaffWorkSession[]),
      ]);
      setPaymentRequests(prqList);
      setShippingOrders(shpList);
      setRefundRequests(rfdList);
      setLegacyOrders(ordList);
      setEvents(evList);
      setSessions(shiftList);
    } catch (err) {
      setError(
        toReadableOrderError(err, 'Unable to load employee dashboard data.')
      );
    } finally {
      setLoading(false);
    }
  }, [
    user,
    hasAccess,
    canAccessPayment,
    canAccessShipping,
    canAccessRefunds,
  ]);

  useEffect(() => {
    void loadEmployeeData();
  }, [loadEmployeeData]);

  useEffect(() => {
    if (!hasAccess) return;
    let refreshTimer: number | null = null;
    const scheduleRefresh = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        void loadEmployeeData();
      }, 350);
    };
    const unsubPayment = subscribeToPaymentSyncSignals(scheduleRefresh);
    const unsubShipping = subscribeToShippingSyncSignals(scheduleRefresh);
    const unsubRefund = subscribeToRefundSyncSignals(scheduleRefresh);
    const unsubLegacy = subscribeToStoreOrdersRealtime(scheduleRefresh);
    return () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      unsubPayment();
      unsubShipping();
      unsubRefund();
      unsubLegacy();
    };
  }, [hasAccess, loadEmployeeData]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.clock_out === null) ?? null,
    [sessions]
  );

  // Live timer ticker while clocked in
  useEffect(() => {
    if (!activeSession) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  const unifiedOrders = useMemo(
    () =>
      buildUnifiedOrderMetrics({
        paymentRequests,
        shippingOrders,
        refundRequests,
        storeOrders: legacyOrders,
      }),
    [paymentRequests, shippingOrders, refundRequests, legacyOrders]
  );

  if (!hasAccess) {
    return (
      <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-8">
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3 max-w-md mx-auto">
          <ShieldAlert className="w-10 h-10 text-[#D90429] mx-auto" />
          <h1 className="font-display text-lg font-bold text-[#111827]">
            Employee Access Denied
          </h1>
          <p className="text-xs text-[#6B7280] leading-relaxed">
            {!user
              ? 'Please sign in with an active staff account to access the Employee Dashboard.'
              : !isStaffActive
                ? 'Your staff account is currently deactivated by the administrator.'
                : 'Your account does not have Employee permissions.'}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-5 rounded-full bg-[#D90429] text-white text-xs font-bold"
          >
            Back to SOMPLAY
          </button>
        </div>
      </div>
    );
  }

  const handleClockIn = async () => {
    setClockBusy(true);
    setError(null);
    try {
      await clockInStaff();
      await loadEmployeeData();
    } catch (err) {
      setError(toReadableOrderError(err, 'Unable to clock in.'));
    } finally {
      setClockBusy(false);
    }
  };

  const handleClockOut = async () => {
    setClockBusy(true);
    setError(null);
    try {
      await clockOutStaff();
      await loadEmployeeData();
    } catch (err) {
      setError(toReadableOrderError(err, 'Unable to clock out.'));
    } finally {
      setClockBusy(false);
    }
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const myUnifiedOrders = unifiedOrders.filter(
    (o) => o.assigned_employee_id === user?.id || o.handled_by === user?.id
  );
  const completedToday = myUnifiedOrders.filter(
    (o) =>
      o.bucket === 'completed' &&
      (o.completed_at ?? o.created_at).slice(0, 10) === todayIso
  ).length;
  const myPendingCount = myUnifiedOrders.filter(
    (o) => o.bucket === 'pending'
  ).length;
  const myUnsuccessfulCount = myUnifiedOrders.filter(
    (o) =>
      o.bucket === 'failed' ||
      o.bucket === 'cancelled' ||
      o.bucket === 'refund_completed'
  ).length;

  const totalWorkedMs = sessions.reduce((acc, s) => {
    const start = new Date(s.clock_in).getTime();
    const end = s.clock_out ? new Date(s.clock_out).getTime() : nowMs;
    return acc + Math.max(0, end - start);
  }, 0);

  const myEvents = events.filter((e) => e.actor_id === user?.id);

  const tabs: Array<{
    id: EmployeeTab;
    label: string;
    icon: typeof ShieldCheck;
  }> = [
    ...(canAccessPayment
      ? [
          {
            id: 'payment_queue' as const,
            label: 'Payment Queue',
            icon: ShieldCheck,
          },
        ]
      : []),
    ...(canAccessShipping
      ? [
          {
            id: 'shipping_queue' as const,
            label: 'Shipping Queue',
            icon: Truck,
          },
        ]
      : []),
    ...(canAccessRefunds
      ? [
          {
            id: 'refunds' as const,
            label: 'Refund Requests',
            icon: RotateCcw,
          },
        ]
      : []),
    ...(canAccessSupport
      ? [
          {
            id: 'support' as const,
            label: 'Support Tickets',
            icon: MessageSquare,
          },
        ]
      : []),
    { id: 'performance', label: 'My Performance', icon: Award },
    { id: 'legacy_orders', label: 'Legacy Archive', icon: Archive },
  ];

  return (
    <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-4">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to store"
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate">
              Employee Dashboard
            </h1>
            <p className="text-[11px] text-[#6B7280] truncate">
              {profile?.full_name || profile?.username} ·{' '}
              {activeSession ? 'On Shift (Clocked In)' : 'Off Shift'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {activeSession ? (
            <button
              type="button"
              disabled={clockBusy}
              onClick={() => void handleClockOut()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {clockBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-current" />
              )}
              <span>
                Clock Out (
                {formatDurationMs(
                  nowMs - new Date(activeSession.clock_in).getTime()
                )}
                )
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={clockBusy}
              onClick={() => void handleClockIn()}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {clockBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>Clock In</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadEmployeeData()}
            aria-label="Refresh"
            className="min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] bg-white hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {/* Horizontal Scrollable Section Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 border transition-colors shrink-0 ${
                active
                  ? 'bg-[#D90429] text-white border-[#D90429]'
                  : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'payment_queue' && canAccessPayment && (
        <PaymentVerificationQueuePanel
          isAdmin={isAdmin}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'shipping_queue' && canAccessShipping && (
        <ShippingOrdersPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'refunds' && canAccessRefunds && (
        <RefundRequestsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'support' && canAccessSupport && (
        <SupportTicketsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'legacy_orders' && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="all"
          assignedOnly={false}
          onOrdersChanged={setLegacyOrders}
        />
      )}

      {activeTab === 'performance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">Completed Today</p>
              <p className="font-display text-xl font-extrabold text-[#16A34A] mt-1 tabular-nums">
                {completedToday}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">Pending Assigned</p>
              <p className="font-display text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                {myPendingCount}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">
                Failed / Refunded
              </p>
              <p className="font-display text-xl font-extrabold text-[#D90429] mt-1 tabular-nums">
                {myUnsuccessfulCount}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-black/[0.06] p-3.5">
              <p className="text-[11px] text-[#6B7280]">Recorded Hours</p>
              <p className="font-display text-xl font-extrabold text-[#111827] mt-1 tabular-nums">
                {formatDurationMs(totalWorkedMs)}
              </p>
            </div>
          </div>

          {/* Shift History */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              Recorded Work Shifts
            </h2>
            {sessions.length === 0 ? (
              <p className="text-xs text-[#6B7280]">
                No shifts recorded yet. Press Clock In when you begin your
                shift.
              </p>
            ) : (
              <div className="space-y-2">
                {sessions.slice(0, 15).map((s) => {
                  const start = new Date(s.clock_in).getTime();
                  const end = s.clock_out
                    ? new Date(s.clock_out).getTime()
                    : nowMs;
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 text-xs rounded-xl bg-[#F9FAFB] border border-black/[0.05] px-3 py-2"
                    >
                      <div>
                        <p className="font-semibold text-[#111827]">
                          {new Date(s.clock_in).toLocaleDateString()} ·{' '}
                          {new Date(s.clock_in).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          –{' '}
                          {s.clock_out
                            ? new Date(s.clock_out).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : 'Active'}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-[#111827]">
                        {formatDurationMs(end - start)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Activity Log */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-2.5">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              My Activity History
            </h2>
            {myEvents.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No order actions yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {myEvents.slice(0, 30).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-black/[0.05] last:border-0"
                  >
                    <span>
                      <span className="font-mono font-bold text-[#111827]">
                        {ev.order_id}
                      </span>{' '}
                      · {ev.action.replace(/_/g, ' ')}
                      {ev.to_status ? ` (${ev.to_status})` : ''}
                    </span>
                    <span className="text-[11px] text-[#6B7280] shrink-0">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
