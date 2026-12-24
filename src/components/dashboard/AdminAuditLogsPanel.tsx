import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  History,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import {
  AUDIT_ENTITY_TYPE_OPTIONS,
  listSystemAuditLogs,
  toReadableAuditError,
  type SystemAuditEntityType,
  type SystemAuditLogRecord,
} from '../../services/auditLogs';
import {
  createCoalescedAsyncRunner,
  subscribeToAllOrderSyncSignals,
  subscribeToRealtimeCatchUp,
  type CoalescedAsyncRunner,
} from '../../services/dashboardRealtime';
import { subscribeToStaffWorkSessions } from '../../services/storeManagement';
import { subscribeToStoreOrdersRealtime } from '../../services/storeOrders';
import { subscribeToStoreProducts } from '../../services/storeProducts';

interface AdminAuditLogsPanelProps {
  isAdmin?: boolean;
}

const LIMIT_OPTIONS = [50, 100, 250, 500] as const;

export function AdminAuditLogsPanel({
  isAdmin = false,
}: AdminAuditLogsPanelProps) {
  const { td, locale } = useDashboardI18n('admin');
  const [logs, setLogs] = useState<SystemAuditLogRecord[]>([]);
  const [entityType, setEntityType] = useState<'' | SystemAuditEntityType>('');
  const [entityIdInput, setEntityIdInput] = useState('');
  const [appliedEntityId, setAppliedEntityId] = useState('');
  const [limit, setLimit] = useState<number>(100);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogsRaw = useCallback(
    async (silent = false) => {
      if (!isAdmin) {
        setLogs([]);
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const rows = await listSystemAuditLogs({
          entityType: entityType || null,
          entityId: appliedEntityId || null,
          limit,
        });
        setLogs(rows);
      } catch (err) {
        setError(toReadableAuditError(err, td('auditErrLoad')));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [appliedEntityId, entityType, isAdmin, limit, td]
  );

  const loadLogsRawRef = useRef(loadLogsRaw);
  loadLogsRawRef.current = loadLogsRaw;

  const silentRunnerRef = useRef<CoalescedAsyncRunner | null>(null);

  useEffect(() => {
    const runner = createCoalescedAsyncRunner(() =>
      loadLogsRawRef.current(true)
    );
    silentRunnerRef.current = runner;
    return () => {
      runner.cancel();
      if (silentRunnerRef.current === runner) {
        silentRunnerRef.current = null;
      }
    };
  }, []);

  const loadLogs = useCallback((silent = false) => {
    if (silent && silentRunnerRef.current) {
      return silentRunnerRef.current.trigger();
    }
    return loadLogsRawRef.current(false);
  }, []);

  useEffect(() => {
    void loadLogsRaw(false);
  }, [loadLogsRaw]);

  useEffect(() => {
    if (!isAdmin) return;
    const triggerSilent = () => {
      void loadLogs(true);
    };
    const unsubSignals = subscribeToAllOrderSyncSignals(triggerSilent);
    const unsubOrders = subscribeToStoreOrdersRealtime(triggerSilent);
    const unsubProducts = subscribeToStoreProducts(triggerSilent);
    const unsubSessions = subscribeToStaffWorkSessions(triggerSilent);
    const unsubCatchUp = subscribeToRealtimeCatchUp(triggerSilent);

    const fallbackIntervalId = window.setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      triggerSilent();
    }, 20_000);

    return () => {
      unsubSignals();
      unsubOrders();
      unsubProducts();
      unsubSessions();
      unsubCatchUp();
      window.clearInterval(fallbackIntervalId);
    };
  }, [isAdmin, loadLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (row) =>
        row.entity_type.toLowerCase().includes(q) ||
        row.entity_id.toLowerCase().includes(q) ||
        row.actor_name.toLowerCase().includes(q) ||
        row.actor_role.toLowerCase().includes(q) ||
        row.action.toLowerCase().includes(q) ||
        (row.previous_status ?? '').toLowerCase().includes(q) ||
        (row.new_status ?? '').toLowerCase().includes(q) ||
        row.reason_note.toLowerCase().includes(q)
    );
  }, [logs, searchQuery]);

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.08] p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          {td('auditAdminOnlyTitle')}
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          {td('auditAdminOnlyBody')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Read-Only Query Filters */}
      <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827]">
              {td('auditSystemTitle')}
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
              {td('auditReadOnlyLedgerSubtitle', {
                shown: filteredLogs.length,
                total: logs.length,
                recWord:
                  logs.length === 1
                    ? td('auditRecSingular')
                    : td('auditRecPlural'),
              })}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadLogs(true)}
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

        {/* RPC-Supported Server Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <select
            aria-label={td('auditEntityTypeAria')}
            value={entityType}
            onChange={(e) =>
              setEntityType(e.target.value as '' | SystemAuditEntityType)
            }
            className="min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
          >
            {AUDIT_ENTITY_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedEntityId(entityIdInput.trim());
            }}
            className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 lg:col-span-2"
          >
            <input
              type="text"
              enterKeyHint="search"
              value={entityIdInput}
              onChange={(e) => setEntityIdInput(e.target.value)}
              placeholder={td('auditExactEntityIdPlaceholder')}
              className="flex-1 min-w-[160px] min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-[#F9FAFB] focus:bg-white font-mono text-base sm:text-xs text-[#111827] placeholder:font-sans placeholder:text-[#6B7280] outline-none focus:border-[#D90429]"
            />
            <button
              type="submit"
              className="min-h-[42px] px-3.5 rounded-xl bg-[#111827] hover:bg-black text-white text-xs font-bold shrink-0"
            >
              {td('auditFilterIdBtn')}
            </button>
            {appliedEntityId && (
              <button
                type="button"
                onClick={() => {
                  setEntityIdInput('');
                  setAppliedEntityId('');
                }}
                className="min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] shrink-0"
              >
                {td('auditClearBtn')}
              </button>
            )}
          </form>

          <select
            aria-label={td('auditLimitAria')}
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827] outline-none focus:border-[#D90429]"
          >
            {LIMIT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {td('auditLatestLogsOption', { limit: n })}
              </option>
            ))}
          </select>
        </div>

        {/* Client Search Within Loaded Rows */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
            placeholder={td('auditFilterLoadedPlaceholder')}
            className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl border border-black/[0.1] bg-[#F9FAFB] focus:bg-white text-base sm:text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#D90429]"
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

      {/* Audit Records */}
      <div className="bg-white rounded-2xl border border-black/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-4 divide-y divide-black/[0.06]">
            {[0, 1, 2, 3].map((skeleton) => (
              <div key={skeleton} className="py-3.5 space-y-2 animate-pulse">
                <div className="h-4 w-56 bg-gray-200 rounded" />
                <div className="h-3.5 w-80 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <History className="w-8 h-8 text-[#9CA3AF] mx-auto" />
            <p className="font-display text-sm font-bold text-[#111827]">
              {td('auditNoLogsTitle')}
            </p>
            <p className="text-xs text-[#6B7280]">
              {appliedEntityId || entityType || searchQuery.trim()
                ? td('auditEmptyFilterHint')
                : td('auditEmptyAutoHint')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.07]">
            {filteredLogs.map((log) => {
              const hasMetadata = Object.keys(log.metadata).length > 0;
              const isExpanded = expandedId === log.id;

              return (
                <div key={log.id} className="p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono font-bold text-[#111827]">
                          {log.action}
                        </span>
                        <span className="text-[#9CA3AF]" aria-hidden="true">
                          ·
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#F3F4F6] border border-black/[0.06] font-mono text-[11px] text-[#374151]">
                          {log.entity_type}
                        </span>
                        <span className="font-mono font-semibold text-[#D90429] break-all">
                          {log.entity_id}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6B7280]">
                        <span>
                          {td('auditActorLabel')}{' '}
                          <span className="font-semibold text-[#111827]">
                            {log.actor_name}
                          </span>{' '}
                          ({log.actor_role})
                        </span>
                        {(log.previous_status || log.new_status) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#374151]">
                              {log.previous_status ?? '—'} →{' '}
                              {log.new_status ?? '—'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="text-[11px] text-[#6B7280] tabular-nums">
                        {new Date(log.created_at).toLocaleString(locale)}
                      </span>
                      {hasMetadata && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedId(isExpanded ? null : log.id)
                          }
                          className="min-h-[38px] sm:min-h-[32px] px-3 rounded-lg border border-black/[0.1] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[11px] font-semibold text-[#374151] inline-flex items-center gap-1 transition-colors"
                        >
                          <span>{td('auditMetadataSummary')}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {log.reason_note && (
                    <p className="text-xs text-[#374151]">
                      <span className="font-semibold text-[#6B7280]">
                        {td('auditNoteLabel')}{' '}
                      </span>
                      {log.reason_note}
                    </p>
                  )}

                  {isExpanded && hasMetadata && (
                    <pre className="rounded-xl bg-[#F9FAFB] border border-black/[0.08] p-3 text-[11px] font-mono text-[#111827] overflow-x-auto">
                      {JSON.stringify(log.metadata, null, 2)}
                    </pre>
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
