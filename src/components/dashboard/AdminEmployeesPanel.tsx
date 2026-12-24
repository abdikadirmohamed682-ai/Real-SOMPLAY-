import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  ShieldAlert,
  UserCheck,
  UserMinus,
  UserPlus,
  UserX,
} from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  adminCreateOrGrantEmployee,
  adminUpdateEmployeeAccount,
  DEFAULT_STAFF_PERMISSIONS,
  formatDurationMs,
} from '../../services/storeManagement';
import type { StoreOrder } from '../../services/storeOrders';
import {
  buildUnifiedOrderMetrics,
  type UnifiedOrderMetricRow,
} from '../../services/unifiedOrderMetrics';
import type {
  EmployeeAccount,
  StaffPermissions,
  StaffWorkSession,
  StoreOrderEvent,
} from '../../types/database';

interface AdminEmployeesPanelProps {
  employees: EmployeeAccount[];
  orders: StoreOrder[];
  unifiedOrders?: UnifiedOrderMetricRow[];
  events: StoreOrderEvent[];
  sessions: StaffWorkSession[];
  onRefresh: () => Promise<void>;
}

const PERMISSION_LABELS: Array<{
  key: keyof StaffPermissions;
  label: string;
}> = [
  { key: 'can_verify_payment', label: 'Verify Payments' },
  {
    key: 'can_correct_verified_sender',
    label: 'Correct Verified Sender',
  },
  { key: 'can_handle_shipping', label: 'Handle Shipping Queue' },
  { key: 'can_verify_email', label: 'Verify Customer Email' },
  { key: 'can_verify_code', label: 'Verify Manual Codes' },
  { key: 'can_complete_order', label: 'Complete Orders' },
  { key: 'can_view_unassigned_orders', label: 'View Unassigned Queue' },
  { key: 'can_handle_support', label: 'Handle Support Tickets' },
  { key: 'can_manage_products', label: 'Manage Store Products' },
  { key: 'manage_product_images', label: 'Manage Product Images' },
  { key: 'can_view_audit_logs', label: 'View Audit Logs' },
];

export function AdminEmployeesPanel({
  employees,
  orders,
  unifiedOrders,
  events,
  sessions,
  onRefresh,
}: AdminEmployeesPanelProps) {
  const { td, locale } = useDashboardI18n('admin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [perms, setPerms] = useState<StaffPermissions>(
    DEFAULT_STAFF_PERMISSIONS
  );
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const todayIso = new Date().toISOString().slice(0, 10);
  const hasActiveShift = sessions.some((s) => s.clock_out === null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    if (!hasActiveShift) return;
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(intervalId);
  }, [hasActiveShift, sessions]);

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      await adminCreateOrGrantEmployee({
        email,
        password: password.trim() || undefined,
        fullName,
        permissions: perms,
      });
      setEmail('');
      setPassword('');
      setFullName('');
      setPerms(DEFAULT_STAFF_PERMISSIONS);
      setNotice(td('empMgmtNoticeEnabled'));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : td('empMgmtErrSave'));
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (emp: EmployeeAccount) => {
    if (emp.role === 'admin') return;
    setBusyId(emp.id);
    setError(null);
    setNotice(null);
    try {
      await adminUpdateEmployeeAccount({
        employeeId: emp.id,
        isActive: !emp.is_staff_active,
        permissions: emp.staff_permissions,
      });
      setNotice(
        emp.is_staff_active
          ? td('empMgmtNoticeDeactivatedFor', {
              name: emp.full_name || emp.username,
            })
          : td('empMgmtNoticeActivatedFor', {
              name: emp.full_name || emp.username,
            })
      );
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : td('empMgmtErrToggleActive')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePermission = async (
    emp: EmployeeAccount,
    key: keyof StaffPermissions
  ) => {
    if (emp.role === 'admin') return;
    setBusyId(emp.id);
    setError(null);
    try {
      const nextPerms: StaffPermissions = {
        ...emp.staff_permissions,
        [key]: !Boolean(emp.staff_permissions[key]),
      };
      await adminUpdateEmployeeAccount({
        employeeId: emp.id,
        isActive: emp.is_staff_active,
        permissions: nextPerms,
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : td('empMgmtErrSave'));
    } finally {
      setBusyId(null);
    }
  };

  const handleRevoke = async (emp: EmployeeAccount) => {
    if (emp.role === 'admin') return;
    setBusyId(emp.id);
    setError(null);
    setNotice(null);
    try {
      await adminUpdateEmployeeAccount({
        employeeId: emp.id,
        isActive: false,
        revokeRole: true,
      });
      setNotice(
        td('empMgmtNoticeRevokedFor', {
          name: emp.full_name || emp.username,
        })
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : td('empMgmtErrRevoke'));
    } finally {
      setBusyId(null);
    }
  };

  const selectedEmployee =
    employees.find((e) => e.id === selectedEmployeeId) ?? null;

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800"
        >
          {notice}
        </div>
      )}

      {/* Create / Grant Employee Form */}
      <form
        onSubmit={(e) => void handleCreateEmployee(e)}
        className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5"
      >
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-[#D90429]" />
          <h2 className="font-display text-sm font-bold text-[#111827]">
            {td('empMgmtAddCardTitle')}
          </h2>
        </div>

        <p className="text-[11px] text-[#6B7280] leading-relaxed">
          {td('empMgmtAddCardInstruction')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="email"
            inputMode="email"
            enterKeyHint="next"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) =>
              handleSequentialFieldKeyDown(e, {
                scopeEl: e.currentTarget.form,
              })
            }
            placeholder={td('empMgmtEmailLabel')}
            className="min-h-[42px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
          />
          <input
            type="password"
            enterKeyHint="next"
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) =>
              handleSequentialFieldKeyDown(e, {
                scopeEl: e.currentTarget.form,
              })
            }
            placeholder={td('empMgmtPasswordOptionalPlaceholder')}
            className="min-h-[42px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
          />
          <input
            type="text"
            enterKeyHint="done"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            onKeyDown={(e) =>
              handleSequentialFieldKeyDown(e, {
                scopeEl: e.currentTarget.form,
                onSubmitLast: () => e.currentTarget.form?.requestSubmit(),
              })
            }
            placeholder={td('empMgmtFullNamePlaceholder')}
            className="min-h-[42px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#D90429]"
          />
        </div>

        <div className="flex flex-wrap gap-x-3 gap-y-1.5 pt-1">
          {PERMISSION_LABELS.map((p) => (
            <label
              key={p.key}
              className="min-h-[40px] sm:min-h-[32px] inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(perms[p.key])}
                onChange={(e) =>
                  setPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))
                }
                className="accent-[#D90429]"
              />
              <span>{p.label}</span>
            </label>
          ))}
        </div>

        <button
          type="submit"
          disabled={creating}
          className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {creating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Plus className="w-3.5 h-3.5" />
          )}
          <span>{creating ? td('saving') : td('empMgmtSaveEmployeeBtn')}</span>
        </button>
      </form>

      {/* Employees List & Per-Employee Metrics */}
      <div className="space-y-2.5">
        {employees.length === 0 ? (
          <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center text-xs text-[#6B7280]">
            {td('empMgmtNoRecordsYet')}
          </div>
        ) : (
          employees.map((emp) => {
            const metricSource =
              unifiedOrders ?? buildUnifiedOrderMetrics({ storeOrders: orders });
            const empOrders = metricSource.filter(
              (o) =>
                o.assigned_employee_id === emp.id || o.handled_by === emp.id
            );
            const completedToday = empOrders.filter(
              (o) =>
                o.bucket === 'completed' &&
                (o.completed_at ?? o.created_at).slice(0, 10) === todayIso
            ).length;
            const pendingCount = empOrders.filter(
              (o) => o.bucket === 'pending'
            ).length;
            const unsuccessfulCount = empOrders.filter(
              (o) =>
                o.bucket === 'failed' ||
                o.bucket === 'cancelled' ||
                o.bucket === 'refund_completed'
            ).length;

            const empSessions = sessions.filter((s) => s.staff_id === emp.id);
            const workedMs = empSessions.reduce((acc, s) => {
              const start = new Date(s.clock_in).getTime();
              const end = s.clock_out ? new Date(s.clock_out).getTime() : nowMs;
              return acc + Math.max(0, end - start);
            }, 0);
            const isClockedIn = empSessions.some((s) => s.clock_out === null);
            const isSelfAdmin = emp.role === 'admin';
            const busy = busyId === emp.id;

            return (
              <div
                key={emp.id}
                className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-sm font-bold text-[#111827] truncate">
                        {emp.full_name || emp.username}
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          isSelfAdmin
                            ? 'bg-[#D90429] text-white'
                            : emp.is_staff_active
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-gray-100 text-gray-600 border border-gray-200'
                        }`}
                      >
                        {isSelfAdmin
                          ? 'Admin'
                          : emp.is_staff_active
                            ? 'Active Employee'
                            : 'Deactivated'}
                      </span>
                      {isClockedIn && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                          Clocked In
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B7280] truncate">
                      {emp.email || `@${emp.username}`}
                    </p>
                  </div>

                  {!isSelfAdmin && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleActive(emp)}
                        className={`min-h-[40px] sm:min-h-[34px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          emp.is_staff_active
                            ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        {emp.is_staff_active ? (
                          <>
                            <UserX className="w-3.5 h-3.5" />
                            <span>Deactivate</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Activate</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRevoke(emp)}
                        className="min-h-[40px] sm:min-h-[34px] px-3 rounded-xl border border-red-200 bg-red-50 text-[#B91C1C] hover:bg-red-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Revoke</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Performance Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-center bg-[#F9FAFB] rounded-xl border border-black/[0.05] p-2.5 text-xs">
                  <div>
                    <p className="text-[10px] text-[#6B7280]">Assigned</p>
                    <p className="font-bold text-[#111827] tabular-nums">
                      {empOrders.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#6B7280]">Done Today</p>
                    <p className="font-bold text-[#16A34A] tabular-nums">
                      {completedToday}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#6B7280]">Pending</p>
                    <p className="font-bold text-amber-700 tabular-nums">
                      {pendingCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#6B7280]">Unsuccessful</p>
                    <p className="font-bold text-[#D90429] tabular-nums">
                      {unsuccessfulCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#6B7280]">Hours Worked</p>
                    <p className="font-bold text-[#111827] tabular-nums">
                      {formatDurationMs(workedMs)}
                    </p>
                  </div>
                </div>

                {/* Granular Permissions Checkboxes (Employees Only) */}
                {!isSelfAdmin && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#374151]">
                    {PERMISSION_LABELS.map((p) => (
                      <label
                        key={p.key}
                        className="min-h-[40px] sm:min-h-[32px] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={Boolean(emp.staff_permissions[p.key])}
                          onChange={() => void handleTogglePermission(emp, p.key)}
                          className="accent-[#D90429]"
                        />
                        <span>{p.label}</span>
                      </label>
                    ))}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedEmployeeId(
                        selectedEmployeeId === emp.id ? null : emp.id
                      )
                    }
                    className="text-xs font-semibold text-[#D90429] hover:underline"
                  >
                    {selectedEmployeeId === emp.id
                      ? td('empMgmtHideActivityBtn')
                      : td('empMgmtViewActivityBtn')}
                  </button>
                </div>

                {selectedEmployee?.id === emp.id && (
                  <div className="pt-2 border-t border-black/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#111827] flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-[#D90429]" />
                        <span>{td('empMgmtRecentShiftsTitle')}</span>
                      </p>
                      {empSessions.length === 0 ? (
                        <p className="text-[11px] text-[#6B7280]">
                          {td('empMgmtNoShiftsDetail')}
                        </p>
                      ) : (
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {empSessions.slice(0, 10).map((s) => {
                            const start = new Date(s.clock_in).getTime();
                            const end = s.clock_out
                              ? new Date(s.clock_out).getTime()
                              : nowMs;
                            return (
                              <div
                                key={s.id}
                                className="flex justify-between gap-2 text-[11px] bg-[#F8F9FA] px-2.5 py-1.5 rounded-lg"
                              >
                                <span>
                                  {new Date(s.clock_in).toLocaleDateString(
                                    locale
                                  )}{' '}
                                  {new Date(s.clock_in).toLocaleTimeString(
                                    locale,
                                    {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    }
                                  )}{' '}
                                  –{' '}
                                  {s.clock_out
                                    ? new Date(s.clock_out).toLocaleTimeString(
                                        locale,
                                        { hour: '2-digit', minute: '2-digit' }
                                      )
                                    : td('empMgmtShiftActive')}
                                </span>
                                <span className="font-mono font-bold">
                                  {formatDurationMs(end - start)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-bold text-[#111827] flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                        <span>{td('empMgmtRecentActionsTitle')}</span>
                      </p>
                      {events.filter((ev) => ev.actor_id === emp.id).length ===
                      0 ? (
                        <p className="text-[11px] text-[#6B7280]">
                          {td('empMgmtNoActionsDetail')}
                        </p>
                      ) : (
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {events
                            .filter((ev) => ev.actor_id === emp.id)
                            .slice(0, 12)
                            .map((ev) => (
                              <div
                                key={ev.id}
                                className="flex justify-between gap-2 text-[11px] bg-[#F8F9FA] px-2.5 py-1.5 rounded-lg"
                              >
                                <span className="truncate">
                                  <span className="font-mono font-bold">
                                    {ev.order_id}
                                  </span>{' '}
                                  · {ev.action.replace(/_/g, ' ')}
                                </span>
                                <span className="text-[#6B7280] shrink-0">
                                  {new Date(ev.created_at).toLocaleTimeString(
                                    locale,
                                    { hour: '2-digit', minute: '2-digit' }
                                  )}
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
          })
        )}
      </div>

      <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3 flex items-start gap-2 text-[11px] text-[#6B7280]">
        <ShieldAlert className="w-4 h-4 text-[#D90429] shrink-0 mt-0.5" />
        <span>{td('empMgmtFooterWorkHours')}</span>
      </div>
    </div>
  );
}
