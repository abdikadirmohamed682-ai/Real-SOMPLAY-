import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  DatabaseZap,
  MessageSquare,
  MessageSquareHeart,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import {
  classifyAdminFeedbackError,
  listAdminOrderFeedback,
  type AdminFeedbackErrorKind,
  type AdminOrderFeedbackPage,
  type AdminOrderFeedbackRecord,
  type OrderFeedbackRating,
} from '../../services/adminFeedback';

interface AdminFeedbackPanelProps {
  isAdmin: boolean;
}

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

const RATING_META: Record<
  OrderFeedbackRating,
  {
    emoji: string;
    label: string;
    badgeClass: string;
    barClass: string;
    accentTextClass: string;
  }
> = {
  very_happy: {
    emoji: '😍',
    label: 'Very Happy',
    badgeClass:
      'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
    barClass: 'bg-emerald-400',
    accentTextClass: 'text-emerald-300',
  },
  happy: {
    emoji: '😊',
    label: 'Happy',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-400/30',
    barClass: 'bg-sky-400',
    accentTextClass: 'text-sky-300',
  },
  neutral: {
    emoji: '😐',
    label: 'Neutral',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
    barClass: 'bg-amber-400',
    accentTextClass: 'text-amber-300',
  },
  unhappy: {
    emoji: '😞',
    label: 'Unhappy',
    badgeClass: 'bg-red-500/15 text-red-300 border-[#FF2E4D]/40',
    barClass: 'bg-[#D90429]',
    accentTextClass: 'text-[#FF5A72]',
  },
};

const RATING_ORDER: OrderFeedbackRating[] = [
  'very_happy',
  'happy',
  'neutral',
  'unhappy',
];

function formatFeedbackDate(iso: string, locale: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  const loc = locale === 'so' ? 'so-SO' : 'en-US';
  return parsed.toLocaleString(loc, {
    timeZone: 'Africa/Mogadishu',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatProductTypeLabel(productType: string): string {
  switch (productType.toLowerCase()) {
    case 'coins':
      return 'Coins';
    case 'discount':
      return 'Discount';
    case 'player':
      return 'Player';
    case 'packs':
      return 'Packs';
    default:
      return productType ? productType : '—';
  }
}

function formatCustomerDisplay(row: AdminOrderFeedbackRecord): {
  primary: string;
  secondary: string | null;
  isGuest: boolean;
} {
  const fullName = row.customer_full_name?.trim() || '';
  const username = row.customer_username?.trim() || '';
  const isGuest =
    !row.customer_user_id || row.submitted_via === 'guest_token';

  if (fullName && username) {
    return {
      primary: fullName,
      secondary: `@${username}`,
      isGuest: false,
    };
  }
  if (fullName) {
    return { primary: fullName, secondary: null, isGuest: false };
  }
  if (username) {
    return { primary: `@${username}`, secondary: null, isGuest: false };
  }
  return {
    primary: 'Guest Customer',
    secondary: null,
    isGuest,
  };
}

function percentShare(count: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((count / total) * 100)}%`;
}

export function AdminFeedbackPanel({ isAdmin }: AdminFeedbackPanelProps) {
  const { td, locale } = useDashboardI18n('admin');
  const [pageData, setPageData] = useState<AdminOrderFeedbackPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorKind, setErrorKind] = useState<AdminFeedbackErrorKind | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Server-side filters & pagination (mapped directly to admin_list_order_feedback)
  const [ratingFilter, setRatingFilter] = useState<'all' | OrderFeedbackRating>('all');
  const [pageSize, setPageSize] = useState<number>(20);
  const [offset, setOffset] = useState<number>(0);

  // Local filters scoped explicitly to the currently loaded page
  const [productTypeFilter, setProductTypeFilter] = useState<string>('all');
  const [onlyWithComments, setOnlyWithComments] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const loadFeedback = useCallback(
    async (silent = false) => {
      if (!isAdmin) {
        setPageData(null);
        setLoading(false);
        setErrorKind('forbidden');
        setErrorMessage(td('adminFeedbackAccessDeniedBody'));
        return;
      }

      if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setErrorKind(null);
      setErrorMessage(null);

      try {
        const res = await listAdminOrderFeedback({
          rating: ratingFilter === 'all' ? null : ratingFilter,
          limit: pageSize,
          offset,
        });
        setPageData(res);
      } catch (err) {
        const classified = classifyAdminFeedbackError(
          err,
          td('adminFeedbackErrLoad')
        );
        setPageData(null);
        setErrorKind(classified.kind);
        setErrorMessage(classified.message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isAdmin, offset, pageSize, ratingFilter, td]
  );

  useEffect(() => {
    void loadFeedback(false);
  }, [loadFeedback]);

  const handleSelectRating = (next: 'all' | OrderFeedbackRating) => {
    if (next === ratingFilter) return;
    setRatingFilter(next);
    setOffset(0);
  };

  const handleChangePageSize = (nextSize: number) => {
    setPageSize(nextSize);
    setOffset(0);
  };

  const hasLocalFilters =
    productTypeFilter !== 'all' ||
    onlyWithComments ||
    searchQuery.trim().length > 0;

  const filteredItems = useMemo(() => {
    const rows = pageData?.items ?? [];
    const q = searchQuery.trim().toLowerCase();

    return rows.filter((row) => {
      if (
        productTypeFilter !== 'all' &&
        row.product_type !== productTypeFilter
      ) {
        return false;
      }
      if (onlyWithComments && !row.comment.trim()) {
        return false;
      }
      if (q) {
        const haystack = [
          row.shipping_order_id,
          row.payment_request_id,
          row.customer_full_name ?? '',
          row.customer_username ?? '',
          row.product_name,
          row.product_type,
          row.comment,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [onlyWithComments, pageData?.items, productTypeFilter, searchQuery]);

  if (!isAdmin) {
    return (
      <div className="rounded-3xl bg-[#0B0F17] border border-[#D90429]/30 p-8 text-center text-white space-y-3">
        <ShieldAlert className="w-10 h-10 text-[#FF2E4D] mx-auto" />
        <h2 className="font-display text-lg font-bold">
          {td('adminFeedbackAccessDeniedTitle')}
        </h2>
        <p className="text-xs text-[#CBD5E1] max-w-md mx-auto leading-relaxed">
          {td('adminFeedbackAccessDeniedBody')}
        </p>
      </div>
    );
  }

  const summary = pageData?.summary ?? null;
  const filteredTotal = pageData?.filtered_total ?? 0;
  const rangeStart = filteredTotal === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(offset + (pageData?.items.length ?? 0), filteredTotal);
  const canPrev = offset > 0;
  const canNext = offset + pageSize < filteredTotal;
  const hasAnyStats = summary !== null;

  return (
    <section
      aria-labelledby="admin-feedback-heading"
      className="relative overflow-hidden rounded-3xl bg-[#0B0F17] border border-white/[0.1] text-white shadow-[0_24px_64px_rgba(0,0,0,0.42)]"
    >
      {/* Top SOMPLAY red edge accent & subtle radial aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#FF2E4D] to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 right-8 w-80 h-60 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(217,4,41,0.22)_0%,transparent_70%)]"
      />

      <div className="relative z-10 p-4 sm:p-6 space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#D90429]/20 border border-[#FF2E4D]/35 flex items-center justify-center shrink-0">
              <MessageSquareHeart className="w-5 h-5 text-[#FF2E4D]" />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-feedback-heading"
                className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-white"
              >
                {td('adminFeedbackTitle')}
              </h2>
              <p className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                {td('adminFeedbackSubtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadFeedback(Boolean(pageData))}
            disabled={loading || refreshing}
            className="min-h-[38px] px-3.5 rounded-xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loading || refreshing ? 'animate-spin' : ''
              }`}
            />
            <span>{td('adminFeedbackRefreshBtn')}</span>
          </button>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          <div className="rounded-2xl bg-[#111827]/90 border border-white/[0.08] p-3.5">
            <p className="text-[11px] font-semibold text-[#94A3B8]">
              {td('adminFeedbackStatTotal')}
            </p>
            <p className="mt-1.5 font-display text-2xl font-extrabold text-white tabular-nums">
              {hasAnyStats ? summary.total.toLocaleString() : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-[#64748B]">
              {hasAnyStats
                ? td('adminFeedbackStatTotalSub')
                : td('adminFeedbackStatAwaitingDb')}
            </p>
          </div>

          {RATING_ORDER.map((ratingKey) => {
            const meta = RATING_META[ratingKey];
            const count = summary ? summary[ratingKey] : 0;
            const isSelected = ratingFilter === ratingKey;
            return (
              <button
                key={ratingKey}
                type="button"
                onClick={() =>
                  handleSelectRating(isSelected ? 'all' : ratingKey)
                }
                className={`text-left rounded-2xl border p-3.5 transition-all ${
                  isSelected
                    ? 'bg-[#D90429]/15 border-[#FF2E4D]/60 shadow-[0_0_24px_rgba(217,4,41,0.18)]'
                    : 'bg-[#111827]/90 border-white/[0.08] hover:border-white/[0.18] hover:bg-[#151E30]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-semibold text-[#CBD5E1] truncate">
                    {meta.label}
                  </span>
                  <span className="text-base leading-none" aria-hidden="true">
                    {meta.emoji}
                  </span>
                </div>
                <p
                  className={`mt-1.5 font-display text-2xl font-extrabold tabular-nums ${
                    hasAnyStats ? meta.accentTextClass : 'text-white/40'
                  }`}
                >
                  {hasAnyStats ? count.toLocaleString() : '—'}
                </p>
                <p className="mt-0.5 text-[11px] text-[#64748B] tabular-nums">
                  {hasAnyStats && summary.total > 0
                    ? percentShare(count, summary.total)
                    : '—'}
                </p>
              </button>
            );
          })}
        </div>

        {/* Distribution Bar */}
        {summary && summary.total > 0 && (
          <div className="space-y-1.5">
            <div className="h-2 w-full rounded-full overflow-hidden bg-white/[0.06] flex">
              {RATING_ORDER.map((ratingKey) => {
                const count = summary[ratingKey];
                if (count <= 0) return null;
                const widthPct = (count / summary.total) * 100;
                return (
                  <div
                    key={ratingKey}
                    style={{ width: `${widthPct}%` }}
                    title={`${RATING_META[ratingKey].label}: ${count}`}
                    className={`${RATING_META[ratingKey].barClass} transition-all duration-300`}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Missing RPC / Error Banners */}
        {errorKind === 'rpc_missing' && (
          <div
            role="status"
            className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center shrink-0">
                <DatabaseZap className="w-4.5 h-4.5 text-amber-300" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="font-display text-sm font-bold text-amber-200">
                  {td('adminFeedbackMigrationPendingTitle')}
                </h3>
                <p className="text-xs text-amber-100/80 leading-relaxed">
                  {td('adminFeedbackMigrationPendingBody')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadFeedback(false)}
              className="min-h-[38px] px-4 rounded-xl bg-white text-[#111827] hover:bg-[#F3F4F6] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{td('adminFeedbackRetryBtn')}</span>
            </button>
          </div>
        )}

        {errorKind === 'forbidden' && (
          <div
            role="alert"
            className="rounded-2xl border border-[#FF2E4D]/40 bg-[#D90429]/15 p-4 flex items-start gap-3 text-xs text-red-100"
          >
            <ShieldAlert className="w-4.5 h-4.5 text-[#FF2E4D] shrink-0 mt-0.5" />
            <span>{errorMessage || td('adminFeedbackAccessDeniedBody')}</span>
          </div>
        )}

        {errorKind === 'other' && errorMessage && (
          <div
            role="alert"
            className="rounded-2xl border border-[#FF2E4D]/35 bg-[#D90429]/15 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-red-100"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-[#FF2E4D] shrink-0 mt-0.5" />
              <span className="break-words">{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadFeedback(false)}
              className="min-h-[36px] px-3.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-bold text-white shrink-0"
            >
              {td('adminFeedbackRetryBtn')}
            </button>
          </div>
        )}

        {/* Filters Toolbar */}
        <div className="rounded-2xl bg-[#111827]/85 border border-white/[0.08] p-3.5 space-y-3">
          {/* Rating filter pills (Server-side via p_rating) */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => handleSelectRating('all')}
              className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 border transition-colors ${
                ratingFilter === 'all'
                  ? 'bg-[#D90429] text-white border-[#FF2E4D] shadow-[0_4px_14px_rgba(217,4,41,0.35)]'
                  : 'bg-white/[0.04] text-[#CBD5E1] border-white/[0.1] hover:bg-white/[0.1]'
              }`}
            >
              {td('adminFeedbackFilterAll')}
            </button>
            {RATING_ORDER.map((ratingKey) => {
              const meta = RATING_META[ratingKey];
              const active = ratingFilter === ratingKey;
              return (
                <button
                  key={ratingKey}
                  type="button"
                  onClick={() => handleSelectRating(ratingKey)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[#D90429] text-white border-[#FF2E4D] shadow-[0_4px_14px_rgba(217,4,41,0.35)]'
                      : 'bg-white/[0.04] text-[#CBD5E1] border-white/[0.1] hover:bg-white/[0.1]'
                  }`}
                >
                  <span aria-hidden="true">{meta.emoji}</span>
                  <span>{meta.label}</span>
                </button>
              );
            })}
          </div>

          {/* Current-page secondary filters */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto_auto] gap-2">
            <div className="relative min-w-0">
              <Search className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={td('adminFeedbackSearchPlaceholder')}
                className="w-full min-h-[38px] pl-9 pr-8 rounded-xl bg-[#0B0F17] border border-white/[0.12] text-xs text-white placeholder:text-[#64748B] focus:outline-none focus:border-[#FF2E4D]/70"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={productTypeFilter}
              onChange={(e) => setProductTypeFilter(e.target.value)}
              aria-label="Filter by product type"
              className="min-h-[38px] px-3 rounded-xl bg-[#0B0F17] border border-white/[0.12] text-xs text-white focus:outline-none focus:border-[#FF2E4D]/70"
            >
              <option value="all">{td('adminFeedbackTypeAll')}</option>
              <option value="coins">Coins</option>
              <option value="discount">Discount</option>
              <option value="player">Player</option>
              <option value="packs">Packs</option>
            </select>

            <button
              type="button"
              onClick={() => setOnlyWithComments((prev) => !prev)}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                onlyWithComments
                  ? 'bg-[#D90429]/20 border-[#FF2E4D]/60 text-white'
                  : 'bg-[#0B0F17] border-white/[0.12] text-[#CBD5E1] hover:bg-white/[0.06]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{td('adminFeedbackWithCommentsBtn')}</span>
            </button>

            <select
              value={pageSize}
              onChange={(e) => handleChangePageSize(Number(e.target.value))}
              aria-label="Rows per page"
              className="min-h-[38px] px-3 rounded-xl bg-[#0B0F17] border border-white/[0.12] text-xs text-white tabular-nums focus:outline-none focus:border-[#FF2E4D]/70"
            >
              {PAGE_SIZE_OPTIONS.map((sz) => (
                <option key={sz} value={sz}>
                  {td('adminFeedbackPerPage', { count: sz })}
                </option>
              ))}
            </select>
          </div>

          {hasLocalFilters && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
              <span>{td('adminFeedbackLocalFilterHint')}</span>
              <button
                type="button"
                onClick={() => {
                  setProductTypeFilter('all');
                  setOnlyWithComments(false);
                  setSearchQuery('');
                }}
                className="font-semibold text-[#FF5A72] hover:underline"
              >
                {td('adminFeedbackClearFiltersBtn')}
              </button>
            </div>
          )}
        </div>

        {/* Records Area */}
        {loading && !pageData ? (
          <div className="space-y-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-16 rounded-2xl bg-white/[0.04] border border-white/[0.06] animate-pulse"
              />
            ))}
          </div>
        ) : errorKind ? null : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.14] bg-[#111827]/50 py-12 px-6 text-center space-y-2">
            <MessageSquareHeart className="w-8 h-8 text-white/25 mx-auto" />
            <p className="font-display text-sm font-bold text-white">
              {pageData && pageData.items.length > 0 && hasLocalFilters
                ? td('adminFeedbackNoMatchesTitle')
                : td('adminFeedbackEmptyTitle')}
            </p>
            <p className="text-xs text-[#94A3B8] max-w-sm mx-auto leading-relaxed">
              {pageData && pageData.items.length > 0 && hasLocalFilters
                ? td('adminFeedbackNoMatchesBody')
                : td('adminFeedbackEmptyBody')}
            </p>
          </div>
        ) : (
          <div
            className={`rounded-2xl border border-white/[0.08] bg-[#111827]/85 overflow-hidden transition-opacity ${
              refreshing ? 'opacity-70' : 'opacity-100'
            }`}
          >
            {/* Mobile Stacked Cards */}
            <div className="md:hidden divide-y divide-white/[0.07]">
              {filteredItems.map((row) => {
                const customer = formatCustomerDisplay(row);
                const meta = RATING_META[row.rating];
                return (
                  <article key={row.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">
                          {customer.primary}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-[#94A3B8]">
                          {customer.secondary && (
                            <span className="truncate">{customer.secondary}</span>
                          )}
                          {customer.isGuest && (
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.1] text-[10px] font-semibold text-[#CBD5E1]">
                              Guest
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full border text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${meta.badgeClass}`}
                      >
                        <span aria-hidden="true">{meta.emoji}</span>
                        <span>{meta.label}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-white/95 truncate">
                          {row.product_name || '—'}
                        </p>
                        <p className="text-[11px] text-[#94A3B8]">
                          {formatProductTypeLabel(row.product_type)}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-[11px] font-bold text-white tabular-nums">
                          {row.shipping_order_id || '—'}
                        </p>
                        <p className="text-[10px] text-[#64748B] tabular-nums">
                          {formatFeedbackDate(row.created_at, locale)}
                        </p>
                      </div>
                    </div>

                    <p
                      className={`rounded-xl px-3 py-2 text-xs leading-relaxed border ${
                        row.comment.trim()
                          ? 'bg-[#0B0F17] border-white/[0.08] text-[#E2E8F0] whitespace-pre-wrap break-words'
                          : 'bg-white/[0.02] border-white/[0.05] text-[#64748B] italic'
                      }`}
                    >
                      {row.comment.trim()
                        ? row.comment
                        : td('adminFeedbackNoComment')}
                    </p>
                  </article>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-[#0B0F17]/90 text-[#94A3B8] border-b border-white/[0.08]">
                  <tr>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">
                      {td('adminFeedbackColCustomer')}
                    </th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">
                      {td('adminFeedbackColOrderId')}
                    </th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">
                      {td('adminFeedbackColProduct')}
                    </th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">
                      {td('adminFeedbackColRating')}
                    </th>
                    <th className="px-4 py-3 font-semibold">
                      {td('adminFeedbackColComment')}
                    </th>
                    <th className="px-4 py-3 font-semibold whitespace-nowrap">
                      {td('adminFeedbackColDate')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredItems.map((row) => {
                    const customer = formatCustomerDisplay(row);
                    const meta = RATING_META[row.rating];
                    return (
                      <tr
                        key={row.id}
                        className="hover:bg-white/[0.03] transition-colors align-top"
                      >
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-semibold text-white">
                            {customer.primary}
                          </p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {customer.secondary && (
                              <span className="text-[11px] text-[#94A3B8]">
                                {customer.secondary}
                              </span>
                            )}
                            {customer.isGuest && (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.1] text-[10px] font-semibold text-[#CBD5E1]">
                                Guest
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-mono font-bold text-white tabular-nums">
                            {row.shipping_order_id || '—'}
                          </p>
                          {row.payment_request_id && (
                            <p className="font-mono text-[10px] text-[#64748B] tabular-nums mt-0.5">
                              {row.payment_request_id}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-semibold text-white/95 max-w-[180px] truncate">
                            {row.product_name || '—'}
                          </p>
                          <p className="text-[11px] text-[#94A3B8] mt-0.5">
                            {formatProductTypeLabel(row.product_type)}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span
                            className={`px-2.5 py-1 rounded-full border text-[11px] font-bold inline-flex items-center gap-1 ${meta.badgeClass}`}
                          >
                            <span aria-hidden="true">{meta.emoji}</span>
                            <span>{meta.label}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3.5 max-w-[300px]">
                          {row.comment.trim() ? (
                            <p className="text-[#E2E8F0] leading-relaxed whitespace-pre-wrap break-words">
                              {row.comment}
                            </p>
                          ) : (
                            <span className="text-[#64748B] italic">
                              {td('adminFeedbackNoComment')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap text-[#94A3B8] tabular-nums">
                          {formatFeedbackDate(row.created_at, locale)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Pagination Footer */}
        {!errorKind && pageData && filteredTotal > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
            <p className="text-[#94A3B8] tabular-nums">
              {td('adminFeedbackPaginationSummary', {
                from: rangeStart,
                to: rangeEnd,
                total: filteredTotal,
              })}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOffset((prev) => Math.max(0, prev - pageSize))}
                disabled={!canPrev || loading || refreshing}
                className="min-h-[36px] px-3 rounded-xl border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-white font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-35 disabled:pointer-events-none"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>{td('adminFeedbackPrevBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => setOffset((prev) => prev + pageSize)}
                disabled={!canNext || loading || refreshing}
                className="min-h-[36px] px-3 rounded-xl border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-white font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-35 disabled:pointer-events-none"
              >
                <span>{td('adminFeedbackNextBtn')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
