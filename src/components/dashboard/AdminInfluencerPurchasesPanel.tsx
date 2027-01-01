import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  Coins,
  Gamepad2,
  Link2,
  Loader2,
  Mail,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShoppingBag,
  Tag,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  adminListInfluencerPurchases,
  adminListInfluencersWithCurrentStats,
  type AdminInfluencerPurchaseRow,
  type InfluencerWithStats,
} from '../../services/influencers';

function getReadableError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  try {
    return parsed.toLocaleString(undefined, {
      timeZone: 'Africa/Mogadishu',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return parsed.toLocaleString();
  }
}

function formatCompactUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  if (Number.isInteger(safe)) {
    return `$${safe.toLocaleString('en-US')}`;
  }
  return `$${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function toMogadishuRangeIso(
  dateStr: string,
  boundary: 'start' | 'end'
): string | null {
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return boundary === 'start'
    ? `${trimmed}T00:00:00+03:00`
    : `${trimmed}T23:59:59.999+03:00`;
}

function getOrderNumberLabel(row: AdminInfluencerPurchaseRow): string {
  if (
    row.shipping_order_id &&
    row.payment_request_id &&
    row.shipping_order_id !== row.payment_request_id
  ) {
    return `${row.shipping_order_id} · ${row.payment_request_id}`;
  }
  if (row.shipping_order_id) return row.shipping_order_id;
  if (row.payment_request_id) return row.payment_request_id;
  if (row.daily_order_number !== null) return `#${row.daily_order_number}`;
  return '—';
}

function formatProductTypeLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[_-]+/g, ' ');
  if (!cleaned) return null;
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatOrderPrice(amount: number, currency: string): string {
  const formatted = formatCompactUsd(amount);
  if (!currency || currency.toUpperCase() === 'USD') return formatted;
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  return `${safe.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(safe) ? 0 : 2,
    maximumFractionDigits: 2,
  })} ${currency.toUpperCase()}`;
}

type PeriodMode = 'all' | 'current' | 'custom';

interface BuyerPurchaseGroup {
  groupKey: string;
  displayName: string;
  totalPaidUsd: number;
  latestCompletedMs: number;
  orders: AdminInfluencerPurchaseRow[];
}

interface AdminInfluencerPurchasesPanelProps {
  initialInfluencerId?: string | null;
  initialPeriodMode?: 'all' | 'current';
}

export function AdminInfluencerPurchasesPanel({
  initialInfluencerId = null,
  initialPeriodMode = 'all',
}: AdminInfluencerPurchasesPanelProps = {}) {
  const { user, isAdmin } = useAuth();

  const [influencers, setInfluencers] = useState<InfluencerWithStats[]>([]);
  const [selectedInfluencerId, setSelectedInfluencerId] = useState<
    string | null
  >(null);
  const [loadingInfluencers, setLoadingInfluencers] = useState(true);
  const [influencersError, setInfluencersError] = useState<string | null>(null);

  // Period mode & date filter inputs (defaults to All Time unless opened from Current Period count)
  const [periodMode, setPeriodMode] = useState<PeriodMode>(initialPeriodMode);
  const [fromDateInput, setFromDateInput] = useState('');
  const [toDateInput, setToDateInput] = useState('');
  const [appliedFromDate, setAppliedFromDate] = useState('');
  const [appliedToDate, setAppliedToDate] = useState('');
  const [filterError, setFilterError] = useState<string | null>(null);

  const [purchases, setPurchases] = useState<AdminInfluencerPurchaseRow[]>([]);
  const [expandedBuyerKey, setExpandedBuyerKey] = useState<string | null>(null);
  const [loadingPurchases, setLoadingPurchases] = useState(false);
  const [purchasesError, setPurchasesError] = useState<string | null>(null);

  const purchaseSeqRef = useRef(0);

  const loadInfluencers = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoadingInfluencers(true);
    setInfluencersError(null);
    try {
      const rows = await adminListInfluencersWithCurrentStats();
      setInfluencers(rows);
      setSelectedInfluencerId((prev) => {
        if (
          initialInfluencerId &&
          rows.some((row) => row.id === initialInfluencerId)
        ) {
          return initialInfluencerId;
        }
        if (prev && rows.some((row) => row.id === prev)) return prev;
        return rows[0]?.id ?? null;
      });
    } catch (err) {
      setInfluencersError(
        getReadableError(err, 'Failed to load influencers list.')
      );
    } finally {
      setLoadingInfluencers(false);
    }
  }, [user, isAdmin, initialInfluencerId]);

  const selectedInfluencer = useMemo(
    () => influencers.find((inf) => inf.id === selectedInfluencerId) ?? null,
    [influencers, selectedInfluencerId]
  );

  const loadPurchases = useCallback(
    async (
      influencerId: string,
      mode: PeriodMode,
      fromDate: string,
      toDate: string,
      currentPeriodStartedAt?: string | null
    ) => {
      if (!user || !isAdmin || !influencerId) return;
      const seq = ++purchaseSeqRef.current;
      setLoadingPurchases(true);
      setPurchasesError(null);

      const resolvedFrom =
        mode === 'current'
          ? currentPeriodStartedAt || null
          : mode === 'custom'
            ? toMogadishuRangeIso(fromDate, 'start')
            : null;
      const resolvedTo =
        mode === 'custom' ? toMogadishuRangeIso(toDate, 'end') : null;

      try {
        const rows = await adminListInfluencerPurchases({
          influencerId,
          from: resolvedFrom,
          to: resolvedTo,
        });
        if (seq !== purchaseSeqRef.current) return;
        setPurchases(rows);
      } catch (err) {
        if (seq !== purchaseSeqRef.current) return;
        setPurchases([]);
        setPurchasesError(
          getReadableError(
            err,
            'Failed to load purchase details for this influencer.'
          )
        );
      } finally {
        if (seq === purchaseSeqRef.current) {
          setLoadingPurchases(false);
        }
      }
    },
    [user, isAdmin]
  );

  useEffect(() => {
    if (!user || !isAdmin) return;
    void loadInfluencers();
  }, [user, isAdmin, loadInfluencers]);

  useEffect(() => {
    if (!user || !isAdmin) return;
    setPeriodMode(initialPeriodMode);
    setFromDateInput('');
    setToDateInput('');
    setAppliedFromDate('');
    setAppliedToDate('');
    setFilterError(null);
  }, [user, isAdmin, initialInfluencerId, initialPeriodMode]);

  useEffect(() => {
    if (!user || !isAdmin) return;
    if (
      initialInfluencerId &&
      influencers.some((row) => row.id === initialInfluencerId)
    ) {
      setSelectedInfluencerId(initialInfluencerId);
    }
  }, [user, isAdmin, initialInfluencerId, influencers]);

  useEffect(() => {
    if (!user || !isAdmin) return;
    setExpandedBuyerKey(null);
    if (!selectedInfluencerId) {
      setPurchases([]);
      setPurchasesError(null);
      return;
    }
    void loadPurchases(
      selectedInfluencerId,
      periodMode,
      appliedFromDate,
      appliedToDate,
      selectedInfluencer?.current_period_started_at ?? null
    );
  }, [
    user,
    isAdmin,
    selectedInfluencerId,
    periodMode,
    appliedFromDate,
    appliedToDate,
    selectedInfluencer?.current_period_started_at,
    loadPurchases,
  ]);

  // Group successful purchases by buyer_key (never merge rows lacking buyer_key)
  const buyerGroups = useMemo<BuyerPurchaseGroup[]>(() => {
    const map = new Map<string, BuyerPurchaseGroup>();

    for (const row of purchases) {
      const groupKey = row.buyer_key || `order:${row.row_id}`;
      const candidateName =
        row.buyer_full_name ||
        (row.buyer_username ? `@${row.buyer_username}` : null);
      const completedMs = row.completed_at
        ? new Date(row.completed_at).getTime()
        : 0;
      const safeMs = Number.isFinite(completedMs) ? completedMs : 0;

      const existing = map.get(groupKey);
      if (existing) {
        existing.orders.push(row);
        existing.totalPaidUsd =
          Math.round(
            (existing.totalPaidUsd +
              (Number.isFinite(row.price_usd) ? row.price_usd : 0)) *
              100
          ) / 100;
        if (existing.displayName === 'Guest' && candidateName) {
          existing.displayName = candidateName;
        }
        if (safeMs > existing.latestCompletedMs) {
          existing.latestCompletedMs = safeMs;
        }
      } else {
        map.set(groupKey, {
          groupKey,
          displayName: candidateName || 'Guest',
          totalPaidUsd: Number.isFinite(row.price_usd)
            ? Math.round(row.price_usd * 100) / 100
            : 0,
          latestCompletedMs: safeMs,
          orders: [row],
        });
      }
    }

    const groups = Array.from(map.values());
    for (const group of groups) {
      group.orders.sort((a, b) => {
        const aMs = a.completed_at ? new Date(a.completed_at).getTime() : 0;
        const bMs = b.completed_at ? new Date(b.completed_at).getTime() : 0;
        return (Number.isFinite(bMs) ? bMs : 0) - (Number.isFinite(aMs) ? aMs : 0);
      });
    }

    groups.sort((a, b) => b.latestCompletedMs - a.latestCompletedMs);
    return groups;
  }, [purchases]);

  // Pure factual summary computed strictly from returned RPC rows (no commission/payout estimation)
  const summary = useMemo(() => {
    const ordersCount = purchases.length;
    const buyerKeys = new Set<string>();
    let totalSalesUsd = 0;

    for (const row of purchases) {
      if (row.buyer_key) {
        buyerKeys.add(row.buyer_key);
      }
      if (Number.isFinite(row.price_usd)) {
        totalSalesUsd += row.price_usd;
      }
    }

    return {
      ordersCount,
      hasBuyerKeys: ordersCount === 0 || buyerKeys.size > 0,
      distinctBuyersCount: buyerKeys.size,
      totalSalesUsd: Math.round(totalSalesUsd * 100) / 100,
    };
  }, [purchases]);

  const handleApplyDateFilter = (e: React.FormEvent) => {
    e.preventDefault();
    setFilterError(null);

    if (fromDateInput && toDateInput && fromDateInput > toDateInput) {
      setFilterError('Start date cannot be after end date.');
      return;
    }

    if (!fromDateInput && !toDateInput) {
      handleResetAllTime();
      return;
    }

    const unchanged =
      periodMode === 'custom' &&
      fromDateInput === appliedFromDate &&
      toDateInput === appliedToDate;
    setPeriodMode('custom');
    setAppliedFromDate(fromDateInput);
    setAppliedToDate(toDateInput);

    if (unchanged && selectedInfluencerId) {
      void loadPurchases(
        selectedInfluencerId,
        'custom',
        fromDateInput,
        toDateInput,
        selectedInfluencer?.current_period_started_at ?? null
      );
    }
  };

  const handleResetAllTime = () => {
    setFilterError(null);
    setFromDateInput('');
    setToDateInput('');
    const unchanged =
      periodMode === 'all' && !appliedFromDate && !appliedToDate;
    setPeriodMode('all');
    setAppliedFromDate('');
    setAppliedToDate('');
    if (unchanged && selectedInfluencerId) {
      void loadPurchases(
        selectedInfluencerId,
        'all',
        '',
        '',
        selectedInfluencer?.current_period_started_at ?? null
      );
    }
  };

  const handleSwitchToCurrentPeriod = () => {
    setFilterError(null);
    setFromDateInput('');
    setToDateInput('');
    setAppliedFromDate('');
    setAppliedToDate('');
    const unchanged = periodMode === 'current';
    setPeriodMode('current');
    if (unchanged && selectedInfluencerId) {
      void loadPurchases(
        selectedInfluencerId,
        'current',
        '',
        '',
        selectedInfluencer?.current_period_started_at ?? null
      );
    }
  };

  const isDateFiltered = periodMode === 'custom' && Boolean(appliedFromDate || appliedToDate);

  if (!user || !isAdmin) {
    return (
      <div className="bg-[#0F172A] rounded-2xl border border-white/10 p-6 text-center space-y-2 text-white">
        <div className="w-11 h-11 rounded-full bg-[#D90429]/15 text-[#D90429] flex items-center justify-center mx-auto">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h2 className="font-display text-base font-bold">
          Admin access required
        </h2>
        <p className="text-sm text-white/70">
          Only active administrators can view influencer purchase details.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Dark Gaming Header */}
      <section className="bg-[#0B0F19] text-white rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4 shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#D90429]/20 border border-[#D90429]/40 text-[#FF4D6A] flex items-center justify-center shrink-0">
              <ReceiptText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-extrabold tracking-tight text-white leading-tight">
                Influencer Purchase Details
              </h2>
              <p className="text-xs sm:text-sm text-white/65 mt-0.5">
                Review every completed purchase attributed via Referral Link or Promo Code. Commissions and payouts are calculated manually.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingInfluencers || loadingPurchases}
            onClick={() => {
              void loadInfluencers();
              if (selectedInfluencerId) {
                void loadPurchases(
                  selectedInfluencerId,
                  periodMode,
                  appliedFromDate,
                  appliedToDate,
                  selectedInfluencer?.current_period_started_at ?? null
                );
              }
            }}
            className="min-h-[40px] px-3.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loadingInfluencers || loadingPurchases ? 'animate-spin' : ''
              }`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Influencer Selector */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-white/55">
              Select Influencer
            </p>
            {!loadingInfluencers && influencers.length > 0 && (
              <span className="text-[11px] text-white/50 tabular-nums">
                {influencers.length} total
              </span>
            )}
          </div>

          {loadingInfluencers ? (
            <div className="py-6 flex items-center justify-center gap-2 text-white/60 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-[#D90429]" />
              <span>Loading influencers...</span>
            </div>
          ) : influencersError ? (
            <div
              role="alert"
              className="rounded-xl bg-[#D90429]/15 border border-[#D90429]/40 px-3.5 py-2.5 text-xs text-[#FF8FA3] flex items-center justify-between gap-2"
            >
              <span className="break-words">{influencersError}</span>
              <button
                type="button"
                onClick={() => void loadInfluencers()}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white text-[11px] font-bold shrink-0"
              >
                Retry
              </button>
            </div>
          ) : influencers.length === 0 ? (
            <div className="rounded-xl bg-white/[0.04] border border-white/10 px-4 py-6 text-center text-xs text-white/65">
              No influencers found yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {influencers.map((inf) => {
                const isSelected = inf.id === selectedInfluencerId;
                return (
                  <button
                    key={inf.id}
                    type="button"
                    onClick={() => {
                      if (inf.id !== selectedInfluencerId) {
                        setSelectedInfluencerId(inf.id);
                      }
                    }}
                    className={`w-full text-left rounded-xl p-3 border transition-colors ${
                      isSelected
                        ? 'bg-[#D90429]/15 border-[#D90429] ring-1 ring-[#D90429]/50'
                        : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="font-display text-sm font-bold text-white truncate">
                        {inf.display_name}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                          inf.is_active
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                            : 'bg-white/10 text-white/55 border border-white/15'
                        }`}
                      >
                        {inf.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono text-white/65">
                      <span className="inline-flex items-center gap-1 min-w-0 truncate">
                        <Link2 className="w-3 h-3 text-[#D90429] shrink-0" />
                        <span className="truncate">{inf.referral_code}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 min-w-0 truncate">
                        <Tag className="w-3 h-3 text-white/45 shrink-0" />
                        <span className="truncate">{inf.promo_code}</span>
                      </span>
                    </div>
                    <div className="mt-2 pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-white/55">
                        Current successful sales
                      </span>
                      <span className="font-display font-extrabold text-emerald-400 tabular-nums">
                        {inf.current_successful_orders_count.toLocaleString()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Selected Influencer Purchases View */}
      {selectedInfluencer && (
        <div className="space-y-4">
          {/* Date Range Filter Bar */}
          <section className="bg-[#111827] text-white rounded-2xl border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Calendar className="w-4 h-4 text-[#D90429] shrink-0" />
                <p className="text-xs font-bold text-white truncate">
                  {selectedInfluencer.display_name}
                  <span className="text-white/50 font-medium">
                    {' '}
                    &middot;{' '}
                    {periodMode === 'current'
                      ? `Current Period (since ${formatDateTime(selectedInfluencer.current_period_started_at)})`
                      : isDateFiltered
                        ? `${appliedFromDate || 'Beginning'} → ${appliedToDate || 'Now'}`
                        : 'All Historical Purchases'}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleSwitchToCurrentPeriod}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    periodMode === 'current'
                      ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-300'
                      : 'bg-white/10 border border-white/10 hover:bg-white/15 text-white'
                  }`}
                >
                  <span>Current Period</span>
                  <span className="tabular-nums opacity-85">
                    ({selectedInfluencer.current_successful_orders_count.toLocaleString()})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleResetAllTime}
                  className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    periodMode === 'all'
                      ? 'bg-[#D90429]/25 border border-[#D90429]/60 text-[#FF8FA3]'
                      : 'bg-white/10 border border-white/10 hover:bg-white/15 text-white'
                  }`}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>All Time</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={handleApplyDateFilter}
              className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2.5 items-end"
            >
              <label className="space-y-1 min-w-0">
                <span className="block text-[11px] font-semibold text-white/65">
                  From Date (EAT)
                </span>
                <input
                  type="date"
                  value={fromDateInput}
                  onChange={(e) => setFromDateInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0F19] border border-white/15 text-xs text-white focus:outline-none focus:border-[#D90429] [color-scheme:dark]"
                />
              </label>

              <label className="space-y-1 min-w-0">
                <span className="block text-[11px] font-semibold text-white/65">
                  To Date (EAT)
                </span>
                <input
                  type="date"
                  value={toDateInput}
                  onChange={(e) => setToDateInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B0F19] border border-white/15 text-xs text-white focus:outline-none focus:border-[#D90429] [color-scheme:dark]"
                />
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={loadingPurchases}
                  className="flex-1 sm:flex-none min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold disabled:opacity-50 transition-colors"
                >
                  Apply Filter
                </button>
              </div>
            </form>

            {filterError && (
              <div
                role="alert"
                className="rounded-xl bg-[#D90429]/15 border border-[#D90429]/40 px-3 py-2 text-xs text-[#FF8FA3] flex items-center justify-between gap-2"
              >
                <span>{filterError}</span>
                <button
                  type="button"
                  onClick={() => setFilterError(null)}
                  aria-label="Dismiss filter error"
                  className="p-0.5 hover:bg-white/10 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </section>

          {/* Compact Summary Strip */}
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <div className="bg-[#0B0F19] text-white rounded-xl border border-white/10 px-3 py-2.5 sm:px-4 sm:py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-white/55 truncate">
                Buyers
              </p>
              <p className="font-display text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
                {loadingPurchases
                  ? '—'
                  : summary.hasBuyerKeys
                    ? summary.distinctBuyersCount.toLocaleString()
                    : '—'}
              </p>
            </div>

            <div className="bg-[#0B0F19] text-white rounded-xl border border-white/10 px-3 py-2.5 sm:px-4 sm:py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-white/55 truncate">
                Successful Purchases
              </p>
              <p className="font-display text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
                {loadingPurchases ? '—' : summary.ordersCount.toLocaleString()}
              </p>
            </div>

            <div className="bg-[#0B0F19] text-white rounded-xl border border-[#D90429]/50 px-3 py-2.5 sm:px-4 sm:py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#FF8FA3] truncate">
                Total Sales
              </p>
              <p className="font-display text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
                {loadingPurchases ? '—' : formatCompactUsd(summary.totalSalesUsd)}
              </p>
            </div>
          </div>

          {/* Factual Reconciliation Note (Stats RPC vs Purchases RPC) */}
          {!loadingPurchases && !purchasesError && (
            <div className="rounded-xl bg-[#111827] border border-white/10 px-3.5 py-2.5 text-[11px] text-white/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Current period summary count:{' '}
                  <strong className="text-emerald-400 tabular-nums">
                    {selectedInfluencer.current_successful_orders_count.toLocaleString()}
                  </strong>
                </span>
                <span>
                  Purchases shown ({periodMode === 'current' ? 'current period' : isDateFiltered ? 'date filter' : 'all time'}):{' '}
                  <strong className="text-white tabular-nums">
                    {summary.ordersCount.toLocaleString()}
                  </strong>
                </span>
              </div>
              {summary.ordersCount !==
                selectedInfluencer.current_successful_orders_count &&
                (periodMode === 'current' ? (
                  <span className="text-amber-300 font-medium">
                    Count mismatch between stats RPC and purchases RPC.
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleSwitchToCurrentPeriod}
                    className="text-emerald-300 hover:underline font-semibold"
                  >
                    Match current period
                  </button>
                ))}
            </div>
          )}

          {/* Purchases Error Banner */}
          {purchasesError && (
            <div
              role="alert"
              className="rounded-xl bg-[#D90429]/10 border border-[#D90429]/30 px-4 py-3 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
            >
              <span className="break-words font-medium">{purchasesError}</span>
              <button
                type="button"
                onClick={() =>
                  void loadPurchases(
                    selectedInfluencer.id,
                    periodMode,
                    appliedFromDate,
                    appliedToDate,
                    selectedInfluencer.current_period_started_at
                  )
                }
                className="min-h-[34px] px-3 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Compact Expandable Buyers Accordion */}
          <section className="bg-[#0B0F19] text-white rounded-2xl border border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-white flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#D90429]" />
                <span>Buyers</span>
                {!loadingPurchases && !purchasesError && (
                  <span className="text-white/50 font-semibold tabular-nums">
                    ({buyerGroups.length})
                  </span>
                )}
              </p>
              <p className="text-[11px] text-white/50">
                Click a buyer to view purchase details
              </p>
            </div>

            {loadingPurchases ? (
              <div className="py-12 px-4 flex flex-col items-center justify-center gap-2 text-white/65">
                <Loader2 className="w-6 h-6 animate-spin text-[#D90429]" />
                <p className="text-xs font-medium">Loading purchases...</p>
              </div>
            ) : purchasesError ? (
              <div className="py-12 px-4 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-2xl bg-[#D90429]/15 border border-[#D90429]/30 text-[#FF6B81] flex items-center justify-center mx-auto">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <p className="text-sm font-bold text-white">
                  Unable to load purchases
                </p>
                <p className="text-xs text-white/65 max-w-md mx-auto break-words">
                  {purchasesError}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void loadPurchases(
                      selectedInfluencer.id,
                      periodMode,
                      appliedFromDate,
                      appliedToDate,
                      selectedInfluencer.current_period_started_at
                    )
                  }
                  className="min-h-[38px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Try Again</span>
                </button>
              </div>
            ) : buyerGroups.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 text-white/50 flex items-center justify-center mx-auto">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <p className="text-sm font-bold text-white">
                  No successful purchases found
                </p>
                <p className="text-xs text-white/60 max-w-md mx-auto">
                  {periodMode === 'current'
                    ? 'There are no completed attributed purchases for this influencer in the current open period yet.'
                    : isDateFiltered
                      ? 'There are no completed attributed purchases for this influencer within the selected date range.'
                      : 'There are no completed purchases attributed to this influencer via Referral Link or Promo Code yet.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.08]">
                {buyerGroups.map((group) => {
                  const isExpanded = expandedBuyerKey === group.groupKey;

                  return (
                    <div key={group.groupKey}>
                      {/* Collapsed Buyer Row: Name + Total Amount Paid */}
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-controls={`buyer-orders-${group.groupKey}`}
                        onClick={() =>
                          setExpandedBuyerKey((prev) =>
                            prev === group.groupKey ? null : group.groupKey
                          )
                        }
                        className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
                          isExpanded
                            ? 'bg-white/[0.06]'
                            : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-display text-sm font-bold text-white truncate">
                            {group.displayName}
                          </span>
                          {group.orders.length > 1 && (
                            <span className="text-[11px] font-medium text-white/50 shrink-0 tabular-nums">
                              ({group.orders.length} orders)
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-display text-sm sm:text-base font-extrabold text-white tabular-nums">
                            {formatCompactUsd(group.totalPaidUsd)}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 text-white/60 transition-transform duration-200 ${
                              isExpanded ? 'rotate-180 text-[#FF4D6A]' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                      </button>

                      {/* Expanded Buyer Orders: Strictly This Buyer's Purchases */}
                      {isExpanded && (
                        <div
                          id={`buyer-orders-${group.groupKey}`}
                          className="px-3 sm:px-4 pb-3 pt-2 bg-[#111827]/75 space-y-2 border-t border-white/[0.06]"
                        >
                          {group.orders.map((order) => {
                            const productTypeLabel = formatProductTypeLabel(
                              order.product_type
                            );
                            return (
                              <div
                                key={order.row_id}
                                className="rounded-xl bg-[#0B0F19] border border-white/10 p-3 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="text-xs sm:text-sm font-bold text-white break-words">
                                        {order.product_name}
                                      </p>
                                      {productTypeLabel && (
                                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/10 text-white/75 shrink-0">
                                          {productTypeLabel}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                      {order.coin_amount !== null && (
                                        <p className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FF8FA3] tabular-nums">
                                          <Coins className="w-3 h-3 shrink-0" />
                                          <span>
                                            {order.coin_amount.toLocaleString()} Coins
                                          </span>
                                        </p>
                                      )}
                                      {order.attribution_source && (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-white/60">
                                          {order.attribution_source === 'referral_link' ? (
                                            <>
                                              <Link2 className="w-3 h-3 text-[#D90429]" />
                                              <span>Referral Link</span>
                                            </>
                                          ) : (
                                            <>
                                              <Tag className="w-3 h-3 text-white/50" />
                                              <span>Promo Code</span>
                                            </>
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <span className="font-display text-sm font-extrabold text-white tabular-nums shrink-0">
                                    {formatOrderPrice(order.price_usd, order.currency)}
                                  </span>
                                </div>

                                {(order.buyer_username ||
                                  order.buyer_email ||
                                  order.player_id) && (
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-white/60">
                                    {order.buyer_username && (
                                      <span className="font-mono">
                                        @{order.buyer_username}
                                      </span>
                                    )}
                                    {order.buyer_email && (
                                      <span className="inline-flex items-center gap-1 break-all">
                                        <Mail className="w-3 h-3 shrink-0 text-white/40" />
                                        <span>{order.buyer_email}</span>
                                      </span>
                                    )}
                                    {order.player_id && (
                                      <span className="inline-flex items-center gap-1 font-mono">
                                        <Gamepad2 className="w-3 h-3 shrink-0 text-white/40" />
                                        <span>{order.player_id}</span>
                                      </span>
                                    )}
                                  </div>
                                )}

                                <div className="pt-2 border-t border-white/[0.07] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[11px]">
                                  <span className="font-mono text-white/75 break-all">
                                    Order: {getOrderNumberLabel(order)}
                                  </span>
                                  <span className="text-white/55 tabular-nums shrink-0">
                                    {formatDateTime(order.completed_at)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
