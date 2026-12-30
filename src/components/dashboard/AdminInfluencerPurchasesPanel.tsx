import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Coins,
  DollarSign,
  Gamepad2,
  Link2,
  Loader2,
  Mail,
  PackageCheck,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShoppingBag,
  Tag,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  adminListInfluencerPurchases,
  adminListInfluencersWithCurrentStats,
  type AdminInfluencerPurchaseRow,
  type InfluencerWithStats,
} from '../../services/influencers';
import { formatUsdPrice } from '../../services/storeProducts';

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

function formatProductTypeLabel(productType: string | null): string {
  if (!productType) return '';
  switch (productType.toLowerCase()) {
    case 'coins':
      return 'Coins';
    case 'packs':
      return 'Packs';
    case 'discount':
      return 'Discount';
    case 'player':
      return 'Player';
    default:
      return productType;
  }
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

function getOrderNumberParts(row: AdminInfluencerPurchaseRow): {
  primary: string;
  secondary: string | null;
  dailyLabel: string | null;
} {
  const primary =
    row.shipping_order_id || row.payment_request_id || '—';
  const secondary =
    row.shipping_order_id &&
    row.payment_request_id &&
    row.shipping_order_id !== row.payment_request_id
      ? row.payment_request_id
      : null;
  const dailyLabel =
    row.daily_order_number !== null ? `#${row.daily_order_number}` : null;

  return { primary, secondary, dailyLabel };
}

function AttributionBadge({
  source,
}: {
  source: AdminInfluencerPurchaseRow['attribution_source'];
}) {
  if (source === 'referral_link') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-[11px] font-semibold text-white whitespace-nowrap">
        <Link2 className="w-3 h-3 text-[#D90429]" aria-hidden="true" />
        <span>Referral Link</span>
      </span>
    );
  }
  if (source === 'promo_code') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#D90429]/15 border border-[#D90429]/40 text-[11px] font-semibold text-[#FF6B81] whitespace-nowrap">
        <Tag className="w-3 h-3 text-[#FF6B81]" aria-hidden="true" />
        <span>Promo Code</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-1 rounded-md bg-white/5 border border-white/10 text-[11px] font-medium text-white/60">
      —
    </span>
  );
}

interface AdminInfluencerPurchasesPanelProps {
  initialInfluencerId?: string | null;
}

export function AdminInfluencerPurchasesPanel({
  initialInfluencerId = null,
}: AdminInfluencerPurchasesPanelProps = {}) {
  const { user, isAdmin } = useAuth();

  const [influencers, setInfluencers] = useState<InfluencerWithStats[]>([]);
  const [selectedInfluencerId, setSelectedInfluencerId] = useState<
    string | null
  >(null);
  const [loadingInfluencers, setLoadingInfluencers] = useState(true);
  const [influencersError, setInfluencersError] = useState<string | null>(null);

  // Date filter inputs vs currently applied filter (defaults to All Time = null/null)
  const [fromDateInput, setFromDateInput] = useState('');
  const [toDateInput, setToDateInput] = useState('');
  const [appliedFromDate, setAppliedFromDate] = useState('');
  const [appliedToDate, setAppliedToDate] = useState('');
  const [filterError, setFilterError] = useState<string | null>(null);

  const [purchases, setPurchases] = useState<AdminInfluencerPurchaseRow[]>([]);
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

  const loadPurchases = useCallback(
    async (influencerId: string, fromDate: string, toDate: string) => {
      if (!user || !isAdmin || !influencerId) return;
      const seq = ++purchaseSeqRef.current;
      setLoadingPurchases(true);
      setPurchasesError(null);

      try {
        const rows = await adminListInfluencerPurchases({
          influencerId,
          from: toMogadishuRangeIso(fromDate, 'start'),
          to: toMogadishuRangeIso(toDate, 'end'),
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
    if (
      initialInfluencerId &&
      influencers.some((row) => row.id === initialInfluencerId)
    ) {
      setSelectedInfluencerId(initialInfluencerId);
    }
  }, [user, isAdmin, initialInfluencerId, influencers]);

  useEffect(() => {
    if (!user || !isAdmin) return;
    if (!selectedInfluencerId) {
      setPurchases([]);
      setPurchasesError(null);
      return;
    }
    void loadPurchases(selectedInfluencerId, appliedFromDate, appliedToDate);
  }, [user, isAdmin, selectedInfluencerId, appliedFromDate, appliedToDate, loadPurchases]);

  const selectedInfluencer = useMemo(
    () => influencers.find((inf) => inf.id === selectedInfluencerId) ?? null,
    [influencers, selectedInfluencerId]
  );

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

    const unchanged =
      fromDateInput === appliedFromDate && toDateInput === appliedToDate;
    setAppliedFromDate(fromDateInput);
    setAppliedToDate(toDateInput);

    if (unchanged && selectedInfluencerId) {
      void loadPurchases(selectedInfluencerId, fromDateInput, toDateInput);
    }
  };

  const handleResetAllTime = () => {
    setFilterError(null);
    setFromDateInput('');
    setToDateInput('');
    const wasFiltered = Boolean(appliedFromDate || appliedToDate);
    setAppliedFromDate('');
    setAppliedToDate('');
    if (!wasFiltered && selectedInfluencerId) {
      void loadPurchases(selectedInfluencerId, '', '');
    }
  };

  const isDateFiltered = Boolean(appliedFromDate || appliedToDate);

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
                  appliedFromDate,
                  appliedToDate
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
                    {isDateFiltered
                      ? `${appliedFromDate || 'Beginning'} → ${appliedToDate || 'Now'}`
                      : 'All Historical Purchases'}
                  </span>
                </p>
              </div>
              {isDateFiltered && (
                <button
                  type="button"
                  onClick={handleResetAllTime}
                  className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white inline-flex items-center gap-1 shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>All Time</span>
                </button>
              )}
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

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-[#0B0F19] text-white rounded-2xl border border-white/10 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-white/55">
                  Successful Orders
                </p>
                <p className="font-display text-2xl font-extrabold text-white tabular-nums mt-1">
                  {loadingPurchases ? '—' : summary.ordersCount.toLocaleString()}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                <PackageCheck className="w-5 h-5 text-white" />
              </div>
            </div>

            <div className="bg-[#0B0F19] text-white rounded-2xl border border-white/10 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-white/55">
                  Distinct Buyers
                </p>
                <p className="font-display text-2xl font-extrabold text-white tabular-nums mt-1">
                  {loadingPurchases
                    ? '—'
                    : summary.hasBuyerKeys
                      ? summary.distinctBuyersCount.toLocaleString()
                      : '—'}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                <Users className="w-5 h-5 text-white" />
              </div>
            </div>

            <div className="bg-[#0B0F19] text-white rounded-2xl border border-[#D90429]/50 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#FF8FA3]">
                  Total Sales (USD)
                </p>
                <p className="font-display text-2xl font-extrabold text-white tabular-nums mt-1">
                  {loadingPurchases ? '—' : formatUsdPrice(summary.totalSalesUsd)}
                </p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-[#D90429]/20 border border-[#D90429]/40 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5 text-[#FF4D6A]" />
              </div>
            </div>
          </div>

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
                    appliedFromDate,
                    appliedToDate
                  )
                }
                className="min-h-[34px] px-3 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {/* Purchases List / Table */}
          <section className="bg-[#0B0F19] text-white rounded-2xl border border-white/10 overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-white flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#D90429]" />
                <span>Attributed Successful Purchases</span>
                {!loadingPurchases && (
                  <span className="text-white/50 font-semibold tabular-nums">
                    ({purchases.length})
                  </span>
                )}
              </p>
              <p className="text-[11px] text-white/50">
                Manual payout calculation &middot; No automatic commission
              </p>
            </div>

            {loadingPurchases ? (
              <div className="py-14 px-4 flex flex-col items-center justify-center gap-2 text-white/65">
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
                      appliedFromDate,
                      appliedToDate
                    )
                  }
                  className="min-h-[38px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Try Again</span>
                </button>
              </div>
            ) : purchases.length === 0 ? (
              <div className="py-14 px-4 text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 text-white/50 flex items-center justify-center mx-auto mb-2">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <p className="text-sm font-bold text-white">
                  No successful purchases found
                </p>
                <p className="text-xs text-white/60 max-w-md mx-auto">
                  {isDateFiltered
                    ? 'There are no completed attributed purchases for this influencer within the selected date range.'
                    : 'There are no completed purchases attributed to this influencer via Referral Link or Promo Code yet.'}
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#111827] border-b border-white/10 text-[11px] font-bold uppercase tracking-wider text-white/55">
                        <th className="px-4 py-3">Order #</th>
                        <th className="px-4 py-3">Buyer</th>
                        <th className="px-4 py-3">Product / Coins</th>
                        <th className="px-4 py-3">Source</th>
                        <th className="px-4 py-3 text-right">Price (USD)</th>
                        <th className="px-4 py-3 text-right">Completed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {purchases.map((row) => {
                        const orderInfo = getOrderNumberParts(row);
                        const typeLabel = formatProductTypeLabel(row.product_type);
                        const buyerTitle =
                          row.buyer_full_name ||
                          (row.buyer_username ? `@${row.buyer_username}` : 'Guest');

                        return (
                          <tr
                            key={row.row_id}
                            className="hover:bg-white/[0.03] transition-colors align-top"
                          >
                            <td className="px-4 py-3.5">
                              <div className="space-y-0.5">
                                <p className="font-mono text-xs font-bold text-white whitespace-nowrap">
                                  {orderInfo.primary}
                                </p>
                                {orderInfo.secondary && (
                                  <p className="font-mono text-[11px] text-white/50 whitespace-nowrap">
                                    {orderInfo.secondary}
                                  </p>
                                )}
                                {orderInfo.dailyLabel && (
                                  <p className="text-[11px] font-semibold text-[#FF6B81]">
                                    Daily {orderInfo.dailyLabel}
                                  </p>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="space-y-0.5 max-w-[240px]">
                                <p className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                                  <UserCheck className="w-3.5 h-3.5 text-white/50 shrink-0" />
                                  <span className="truncate">{buyerTitle}</span>
                                </p>
                                {row.buyer_full_name && row.buyer_username && (
                                  <p className="text-[11px] text-white/60 truncate">
                                    @{row.buyer_username}
                                  </p>
                                )}
                                {row.buyer_email && (
                                  <p className="text-[11px] text-white/55 flex items-center gap-1 truncate">
                                    <Mail className="w-3 h-3 shrink-0" />
                                    <span className="truncate">
                                      {row.buyer_email}
                                    </span>
                                  </p>
                                )}
                                {row.player_id && (
                                  <p className="text-[11px] font-mono text-white/55 flex items-center gap-1 truncate">
                                    <Gamepad2 className="w-3 h-3 shrink-0" />
                                    <span className="truncate">
                                      {row.player_id}
                                    </span>
                                  </p>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="space-y-1 max-w-[240px]">
                                <p className="text-xs font-semibold text-white">
                                  {row.product_name}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {typeLabel && (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold uppercase tracking-wide text-white/80">
                                      {typeLabel}
                                    </span>
                                  )}
                                  {row.coin_amount !== null && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#D90429]/15 border border-[#D90429]/30 text-[10px] font-bold text-[#FF8FA3] tabular-nums">
                                      <Coins className="w-3 h-3" />
                                      <span>
                                        {row.coin_amount.toLocaleString()} Coins
                                      </span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <AttributionBadge source={row.attribution_source} />
                            </td>

                            <td className="px-4 py-3.5 text-right whitespace-nowrap">
                              <p className="font-display text-sm font-extrabold text-white tabular-nums">
                                {formatUsdPrice(row.price_usd)}
                              </p>
                              <p className="text-[10px] font-semibold text-white/50">
                                {row.currency}
                              </p>
                            </td>

                            <td className="px-4 py-3.5 text-right whitespace-nowrap">
                              <p className="text-xs text-white/80 tabular-nums">
                                {formatDateTime(row.completed_at)}
                              </p>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile / Tablet Stacked Cards */}
                <div className="lg:hidden divide-y divide-white/[0.08]">
                  {purchases.map((row) => {
                    const orderInfo = getOrderNumberParts(row);
                    const typeLabel = formatProductTypeLabel(row.product_type);
                    const buyerTitle =
                      row.buyer_full_name ||
                      (row.buyer_username ? `@${row.buyer_username}` : 'Guest');

                    return (
                      <article key={row.row_id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-mono text-xs font-bold text-white truncate">
                              {orderInfo.primary}
                            </p>
                            {orderInfo.secondary && (
                              <p className="font-mono text-[11px] text-white/50 truncate">
                                {orderInfo.secondary}
                              </p>
                            )}
                            {orderInfo.dailyLabel && (
                              <p className="text-[11px] font-semibold text-[#FF6B81]">
                                Daily {orderInfo.dailyLabel}
                              </p>
                            )}
                          </div>

                          <div className="text-right shrink-0">
                            <p className="font-display text-base font-extrabold text-white tabular-nums">
                              {formatUsdPrice(row.price_usd)}
                            </p>
                            <p className="text-[10px] font-semibold text-white/50">
                              {row.currency}
                            </p>
                          </div>
                        </div>

                        <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-white truncate">
                              {row.product_name}
                            </p>
                            <AttributionBadge source={row.attribution_source} />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {typeLabel && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold uppercase text-white/80">
                                {typeLabel}
                              </span>
                            )}
                            {row.coin_amount !== null && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#D90429]/15 border border-[#D90429]/30 text-[10px] font-bold text-[#FF8FA3] tabular-nums">
                                <Coins className="w-3 h-3" />
                                <span>
                                  {row.coin_amount.toLocaleString()} Coins
                                </span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1 text-xs">
                          <p className="font-semibold text-white flex items-center gap-1.5 truncate">
                            <UserCheck className="w-3.5 h-3.5 text-white/50 shrink-0" />
                            <span className="truncate">{buyerTitle}</span>
                            {row.buyer_full_name && row.buyer_username && (
                              <span className="text-white/55 font-normal truncate">
                                @{row.buyer_username}
                              </span>
                            )}
                          </p>
                          {row.buyer_email && (
                            <p className="text-[11px] text-white/60 flex items-center gap-1.5 truncate">
                              <Mail className="w-3 h-3 shrink-0" />
                              <span className="truncate">{row.buyer_email}</span>
                            </p>
                          )}
                          {row.player_id && (
                            <p className="text-[11px] font-mono text-white/60 flex items-center gap-1.5 truncate">
                              <Gamepad2 className="w-3 h-3 shrink-0" />
                              <span className="truncate">{row.player_id}</span>
                            </p>
                          )}
                          <p className="text-[11px] text-white/50 pt-1 tabular-nums">
                            Completed: {formatDateTime(row.completed_at)}
                          </p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
