import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Briefcase,
  CheckCircle2,
  Clock,
  ClipboardList,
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
import type { StaffWorkSession, StoreOrderEvent } from '../types/database';

type EmployeeTab =
  | 'my_orders'
  | 'payment_queue'
  | 'shipping_queue'
  | 'new_assigned'
  | 'pending'
  | 'completed'
  | 'refunds'
  | 'support'
  | 'performance';

interface EmployeeDashboardPageProps {
  onBack: () => void;
}

export function EmployeeDashboardPage({ onBack }: EmployeeDashboardPageProps) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();
  const [activeTab, setActiveTab] = useState<EmployeeTab>('my_orders');
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [events, setEvents] = useState<StoreOrderEvent[]>([]);
  const [sessions, setSessions] = useState<StaffWorkSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [clockBusy, setClockBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasAccess = Boolean(user) && (isEmployee || isAdmin) && isStaffActive;
  const permissions = isAdmin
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
        can_view_internal_notes: true,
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
        can_view_internal_notes: false,
      });

  const loadEmployeeData = useCallback(async () => {
    if (!user || !hasAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [ordList, evList, shiftList] = await Promise.all([
        listStoreOrdersForStaff(),
        listStoreOrderEvents().catch(() => [] as StoreOrderEvent[]),
        listWorkSessions(user.id).catch(() => [] as StaffWorkSession[]),
      ]);
      setOrders(ordList);
      setEvents(evList);
      setSessions(shiftList);
    } catch (err) {
      setError(
        toReadableOrderError(err, 'Unable to load employee dashboard data.')
      );
    } finally {
      setLoading(false);
    }
  }, [user, hasAccess]);

  useEffect(() => {
    void loadEmployeeData();
  }, [loadEmployeeData]);

  useEffect(() => {
    if (!hasAccess) return;
    return subscribeToStoreOrdersRealtime(() => {
      void loadEmployeeData();
    });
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
  const myOrders = orders.filter(
    (o) => o.assigned_to === user?.id || o.handled_by === user?.id
  );
  const completedToday = myOrders.filter(
    (o) =>
      o.status === 'completed' &&
      (o.completed_at ?? o.updated_at).slice(0, 10) === todayIso
  ).length;
  const myPendingCount = myOrders.filter(
    (o) =>
      o.status === 'verifying_payment' ||
      o.status === 'payment_confirmed' ||
      o.status === 'awaiting_code' ||
      o.status === 'verifying_code' ||
      o.status === 'processing'
  ).length;
  const myUnsuccessfulCount = myOrders.filter(
    (o) =>
      o.status === 'payment_not_verified' ||
      o.status === 'code_not_verified' ||
      o.status === 'refund_completed'
  ).length;

  const totalWorkedMs = sessions.reduce((acc, s) => {
    const start = new Date(s.clock_in).getTime();
    const end = s.clock_out ? new Date(s.clock_out).getTime() : nowMs;
    return acc + Math.max(0, end - start);
  }, 0);

  const myEvents = events.filter((e) => e.actor_id === user?.id);

  const canAccessRefunds = Boolean(
    isAdmin ||
      permissions.can_review_refund === true ||
      permissions.can_handle_refund === true ||
      permissions.can_confirm_refund === true
  );
  const canAccessSupport = Boolean(
    isAdmin || permissions.can_handle_support === true
  );

  const tabs: Array<{
    id: EmployeeTab;
    label: string;
    icon: typeof ClipboardList;
  }> = [
    { id: 'my_orders', label: 'My Orders', icon: ClipboardList },
    { id: 'payment_queue', label: 'Payment Queue', icon: ShieldCheck },
    { id: 'shipping_queue', label: 'Shipping Queue', icon: Truck },
    { id: 'new_assigned', label: 'New Assigned', icon: Briefcase },
    { id: 'pending', label: 'Pending Orders', icon: Clock },
    { id: 'completed', label: 'Completed', icon: CheckCircle2 },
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

      {activeTab === 'my_orders' && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="all"
          assignedOnly={false}
          onOrdersChanged={setOrders}
        />
      )}

      {activeTab === 'payment_queue' && (
        <PaymentVerificationQueuePanel
          isAdmin={isAdmin}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'shipping_queue' && (
        <ShippingOrdersPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'new_assigned' && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="new_payment"
          onOrdersChanged={setOrders}
        />
      )}

      {activeTab === 'pending' && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="pending"
          onOrdersChanged={setOrders}
        />
      )}

      {activeTab === 'completed' && (
        <StoreOrdersStaffPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          initialFilter="completed"
          onOrdersChanged={setOrders}
        />
      )}

      {activeTab === 'refunds' && (
        <RefundRequestsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
        />
      )}

      {activeTab === 'support' && (
        <SupportTicketsPanel
          isAdmin={isAdmin}
          currentUserId={user?.id}
          permissions={permissions}
          onQueueMutated={loadEmployeeData}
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
                Cancelled / Unverified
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
