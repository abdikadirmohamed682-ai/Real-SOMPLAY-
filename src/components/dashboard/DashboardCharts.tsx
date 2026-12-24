import { AlertCircle, RefreshCw } from 'lucide-react';
import { useDashboardI18n } from '../../context/LanguageContext';
import type {
  AdminAnalyticsSummary,
  AdminAnalyticsTimeseries,
  AnalyticsRangeDays,
} from '../../services/adminAnalytics';
import { formatUsdPrice } from '../../services/storeProducts';

interface DailyBucket {
  date: string;
  label: string;
  value: number;
}

function formatIsoDayLabel(isoDate: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const utcDay = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  return utcDay.toLocaleDateString([locale], {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function shouldShowAxisLabel(index: number, total: number): boolean {
  if (total <= 10) return true;
  if (index === 0 || index === total - 1) return true;
  const step = total <= 31 ? 5 : 15;
  return index % step === 0;
}

function MiniBarChart({
  title,
  subtitle,
  buckets,
  formatValue,
  barColor = '#D90429',
  emptyText,
  loading,
}: {
  title: string;
  subtitle: string;
  buckets: DailyBucket[];
  formatValue: (val: number) => string;
  barColor?: string;
  emptyText: string;
  loading?: boolean;
}) {
  const maxVal = Math.max(...buckets.map((b) => b.value), 0);
  const total = buckets.reduce((acc, b) => acc + b.value, 0);
  const isDense = buckets.length > 10;

  return (
    <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3 min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-bold text-[#111827] truncate">
            {title}
          </h3>
          <p className="text-[11px] text-[#6B7280] leading-snug">{subtitle}</p>
        </div>
        <span className="font-display text-sm font-extrabold text-[#111827] tabular-nums shrink-0">
          {loading && buckets.length === 0 ? '—' : formatValue(total)}
        </span>
      </div>

      {loading && buckets.length === 0 ? (
        <div className="h-32 rounded-xl bg-[#F3F4F6] animate-pulse" />
      ) : total === 0 ? (
        <div className="h-32 rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] flex items-center justify-center text-xs text-[#6B7280] px-4 text-center">
          {emptyText}
        </div>
      ) : (
        <div
          className={`h-32 pt-4 flex items-end ${
            isDense ? 'gap-[2px]' : 'gap-1.5 sm:gap-2'
          }`}
        >
          {buckets.map((b, idx) => {
            const pct = maxVal > 0 ? Math.max(6, (b.value / maxVal) * 100) : 0;
            const showLabel = shouldShowAxisLabel(idx, buckets.length);
            return (
              <div
                key={b.date}
                title={`${b.label}: ${formatValue(b.value)}`}
                className="flex-1 h-full flex flex-col items-center justify-end gap-1 min-w-0"
              >
                {!isDense && (
                  <span className="text-[10px] font-semibold text-[#4B5563] tabular-nums truncate max-w-full">
                    {b.value > 0 ? formatValue(b.value) : ''}
                  </span>
                )}
                <div className="w-full flex-1 flex items-end">
                  <div
                    style={{
                      height: b.value > 0 ? `${pct}%` : '4px',
                      backgroundColor: b.value > 0 ? barColor : '#E5E7EB',
                    }}
                    className={`w-full transition-all ${
                      isDense ? 'rounded-t-[2px]' : 'rounded-t-md'
                    }`}
                  />
                </div>
                <span className="text-[9px] sm:text-[10px] text-[#6B7280] h-3 leading-none whitespace-nowrap">
                  {showLabel ? b.label : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const RANGE_OPTIONS: AnalyticsRangeDays[] = [7, 30, 90];

export function DashboardCharts({
  summary,
  timeseries,
  loading = false,
  error = null,
  rangeDays = 7,
  showRangeSelector = false,
  onRangeChange,
  onRetry,
}: {
  summary: AdminAnalyticsSummary | null;
  timeseries: AdminAnalyticsTimeseries | null;
  loading?: boolean;
  error?: string | null;
  rangeDays?: AnalyticsRangeDays;
  showRangeSelector?: boolean;
  onRangeChange?: (days: AnalyticsRangeDays) => void;
  onRetry?: () => void;
}) {
  const { td, locale } = useDashboardI18n();
  const days = timeseries?.days ?? [];
  const activeDaysCount = days.length > 0 ? days.length : rangeDays;

  const visitorBuckets: DailyBucket[] = days.map((d) => ({
    date: d.date,
    label: formatIsoDayLabel(d.date, locale),
    value: d.visitors,
  }));

  const orderBuckets: DailyBucket[] = days.map((d) => ({
    date: d.date,
    label: formatIsoDayLabel(d.date, locale),
    value: d.orders,
  }));

  const grossSalesBuckets: DailyBucket[] = days.map((d) => ({
    date: d.date,
    label: formatIsoDayLabel(d.date, locale),
    value: d.gross_sales,
  }));

  const confirmedRefundsBuckets: DailyBucket[] = days.map((d) => ({
    date: d.date,
    label: formatIsoDayLabel(d.date, locale),
    value: d.confirmed_refunds,
  }));

  const totalOrders = summary?.total_orders ?? 0;
  const distribution = [
    {
      key: 'completed',
      label: td('chartStatusCompleted'),
      count: summary?.completed_orders ?? 0,
      color: '#16A34A',
    },
    {
      key: 'pending',
      label: td('chartStatusPendingActive'),
      count: summary?.pending_orders ?? 0,
      color: '#F59E0B',
    },
    {
      key: 'refund_requested',
      label: td('chartStatusRefundRequested'),
      count: summary?.refund_requested_orders ?? 0,
      color: '#EA580C',
    },
    {
      key: 'refund_completed',
      label: td('chartStatusConfirmedRefunded'),
      count: summary?.refunded_orders ?? 0,
      color: '#D90429',
    },
    {
      key: 'refund_failed',
      label: td('adminRefundFailed'),
      count: summary?.refund_failed_orders ?? 0,
      color: '#9333EA',
    },
    {
      key: 'refund_rejected',
      label: td('adminRefundRejected'),
      count: summary?.refund_rejected_orders ?? 0,
      color: '#475569',
    },
    {
      key: 'verification_failed',
      label: td('adminVerificationFailed'),
      count: summary?.verification_failed_orders ?? 0,
      color: '#DC2626',
    },
    {
      key: 'cancelled',
      label: td('adminCancelledOrders'),
      count: summary?.cancelled_orders ?? 0,
      color: '#6B7280',
    },
  ];

  return (
    <div className="space-y-3">
      {showRangeSelector && onRangeChange && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#6B7280]">
            {td('adminAnalyticsTimezoneHint')}
          </p>
          <div className="inline-flex items-center gap-1 rounded-xl border border-black/[0.08] bg-white p-1">
            {RANGE_OPTIONS.map((opt) => {
              const active = rangeDays === opt;
              const label =
                opt === 7
                  ? td('adminAnalyticsRange7d')
                  : opt === 30
                    ? td('adminAnalyticsRange30d')
                    : td('adminAnalyticsRange90d');
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onRangeChange(opt)}
                  className={`min-h-[38px] sm:min-h-[32px] px-3.5 rounded-lg text-xs font-bold transition-colors ${
                    active
                      ? 'bg-[#D90429] text-white'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{error}</span>
          </span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[36px] sm:min-h-[32px] px-3 rounded-lg border border-red-300 bg-white text-xs font-bold text-[#B91C1C] hover:bg-red-50 inline-flex items-center gap-1.5 shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{td('adminAnalyticsRetryBtn')}</span>
            </button>
          )}
        </div>
      )}

      <div
        className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 transition-opacity ${
          loading && days.length > 0 ? 'opacity-75' : 'opacity-100'
        }`}
      >
        <MiniBarChart
          title={td('chartVisitorActivityTitle')}
          subtitle={td('chartVisitorActivitySubtitle', {
            days: activeDaysCount,
          })}
          buckets={visitorBuckets}
          formatValue={(v) => String(Math.round(v))}
          barColor="#111827"
          emptyText={td('chartVisitorActivityEmpty')}
          loading={loading}
        />

        <MiniBarChart
          title={td('chartDailyOrdersTitle')}
          subtitle={td('chartDailyOrdersSubtitle', { days: activeDaysCount })}
          buckets={orderBuckets}
          formatValue={(v) => String(Math.round(v))}
          barColor="#D90429"
          emptyText={td('chartDailyOrdersEmpty')}
          loading={loading}
        />

        <MiniBarChart
          title={td('chartRevenueOverTimeTitle')}
          subtitle={td('chartRevenueOverTimeSubtitle')}
          buckets={grossSalesBuckets}
          formatValue={(v) => formatUsdPrice(v)}
          barColor="#16A34A"
          emptyText={td('chartRevenueOverTimeEmpty')}
          loading={loading}
        />

        <MiniBarChart
          title={td('chartRefundsOverTimeTitle')}
          subtitle={td('chartRefundsOverTimeSubtitle')}
          buckets={confirmedRefundsBuckets}
          formatValue={(v) => formatUsdPrice(v)}
          barColor="#EA580C"
          emptyText={td('chartRefundsOverTimeEmpty')}
          loading={loading}
        />

        {/* Order Status Distribution (8 mutually exclusive, exhaustive buckets) */}
        <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3 md:col-span-2 min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-[#111827]">
                {td('chartStatusDistTitle')}
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                {td('chartStatusDistSubtitle')}
              </p>
            </div>
            <span className="font-display text-sm font-extrabold text-[#111827] tabular-nums shrink-0">
              {loading && !summary
                ? '—'
                : td('chartTotalLabel', { total: totalOrders })}
            </span>
          </div>

          {loading && !summary ? (
            <div className="h-32 rounded-xl bg-[#F3F4F6] animate-pulse" />
          ) : totalOrders === 0 ? (
            <div className="h-32 rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] flex items-center justify-center text-xs text-[#6B7280] px-4 text-center">
              {td('chartStatusDistEmpty')}
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
                {distribution.map((row) => {
                  const pct =
                    totalOrders > 0 ? (row.count / totalOrders) * 100 : 0;
                  return (
                    <div key={row.key} className="space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#374151] truncate">
                          {row.label}
                        </span>
                        <span className="font-semibold text-[#111827] tabular-nums shrink-0">
                          {row.count} ({Math.round(pct)}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#F3F4F6] overflow-hidden">
                        <div
                          style={{
                            width: `${pct}%`,
                            backgroundColor: row.color,
                          }}
                          className="h-full rounded-full transition-all"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {summary && !summary.status_reconciled && (
                <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  {td('chartStatusMismatchNote', {
                    sum: summary.status_sum,
                    total: summary.total_orders,
                  })}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
