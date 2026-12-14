import { useDashboardI18n } from '../../context/LanguageContext';
import { formatUsdPrice } from '../../services/storeProducts';
import type { UnifiedOrderMetricRow } from '../../services/unifiedOrderMetrics';
import type { SiteVisitRecord } from '../../types/database';

interface DailyBucket {
  date: string;
  label: string;
  value: number;
}

function getRecentDays(
  days = 7,
  locale = 'en-US'
): Array<{ date: string; label: string }> {
  const result: Array<{ date: string; label: string }> = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)
    );
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString([locale], {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    result.push({ date: iso, label });
  }
  return result;
}

function MiniBarChart({
  title,
  subtitle,
  buckets,
  formatValue,
  barColor = '#D90429',
  emptyText,
}: {
  title: string;
  subtitle: string;
  buckets: DailyBucket[];
  formatValue: (val: number) => string;
  barColor?: string;
  emptyText: string;
}) {
  const maxVal = Math.max(...buckets.map((b) => b.value), 0);
  const total = buckets.reduce((acc, b) => acc + b.value, 0);

  return (
    <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#111827]">
            {title}
          </h3>
          <p className="text-[11px] text-[#6B7280]">{subtitle}</p>
        </div>
        <span className="font-display text-sm font-extrabold text-[#111827] tabular-nums">
          {formatValue(total)}
        </span>
      </div>

      {total === 0 ? (
        <div className="h-32 rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] flex items-center justify-center text-xs text-[#6B7280] px-4 text-center">
          {emptyText}
        </div>
      ) : (
        <div className="h-32 pt-4 flex items-end gap-1.5 sm:gap-2">
          {buckets.map((b) => {
            const pct = maxVal > 0 ? Math.max(6, (b.value / maxVal) * 100) : 0;
            return (
              <div
                key={b.date}
                className="flex-1 h-full flex flex-col items-center justify-end gap-1 min-w-0"
              >
                <span className="text-[10px] font-semibold text-[#4B5563] tabular-nums truncate max-w-full">
                  {b.value > 0 ? formatValue(b.value) : ''}
                </span>
                <div className="w-full flex-1 flex items-end">
                  <div
                    style={{
                      height: b.value > 0 ? `${pct}%` : '4px',
                      backgroundColor: b.value > 0 ? barColor : '#E5E7EB',
                    }}
                    className="w-full rounded-t-md transition-all"
                  />
                </div>
                <span className="text-[10px] text-[#6B7280] truncate max-w-full">
                  {b.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DashboardCharts({
  orders,
  visits,
}: {
  orders: UnifiedOrderMetricRow[];
  visits: SiteVisitRecord[];
}) {
  const { td, locale } = useDashboardI18n();
  const days = getRecentDays(7, locale);

  const visitorBuckets: DailyBucket[] = days.map((d) => ({
    ...d,
    value: visits.filter((v) => v.visit_date === d.date).length,
  }));

  const orderBuckets: DailyBucket[] = days.map((d) => ({
    ...d,
    value: orders.filter((o) => o.created_at.slice(0, 10) === d.date).length,
  }));

  const revenueBuckets: DailyBucket[] = days.map((d) => ({
    ...d,
    value: orders
      .filter(
        (o) =>
          o.bucket === 'completed' &&
          (o.completed_at ?? o.created_at).slice(0, 10) === d.date
      )
      .reduce((sum, o) => sum + o.expected_price, 0),
  }));

  const completedCount = orders.filter((o) => o.bucket === 'completed').length;
  const pendingCount = orders.filter((o) => o.bucket === 'pending').length;
  const refundRequestedCount = orders.filter(
    (o) => o.bucket === 'refund_requested'
  ).length;
  const refundCompletedCount = orders.filter(
    (o) => o.bucket === 'refund_completed'
  ).length;
  const failedCount = orders.filter(
    (o) => o.bucket === 'failed' || o.bucket === 'cancelled'
  ).length;

  const totalOrders = orders.length;
  const distribution = [
    {
      key: 'completed',
      label: td('chartStatusCompleted'),
      count: completedCount,
      color: '#16A34A',
    },
    {
      key: 'pending',
      label: td('chartStatusPendingActive'),
      count: pendingCount,
      color: '#F59E0B',
    },
    {
      key: 'refund_requested',
      label: td('chartStatusRefundRequested'),
      count: refundRequestedCount,
      color: '#EA580C',
    },
    {
      key: 'refund_completed',
      label: td('chartStatusConfirmedRefunded'),
      count: refundCompletedCount,
      color: '#D90429',
    },
    {
      key: 'failed',
      label: td('chartStatusFailedCancelled'),
      count: failedCount,
      color: '#6B7280',
    },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <MiniBarChart
        title={td('chartVisitorActivityTitle')}
        subtitle={td('chartVisitorActivitySubtitle')}
        buckets={visitorBuckets}
        formatValue={(v) => String(Math.round(v))}
        barColor="#111827"
        emptyText={td('chartVisitorActivityEmpty')}
      />

      <MiniBarChart
        title={td('chartDailyOrdersTitle')}
        subtitle={td('chartDailyOrdersSubtitle')}
        buckets={orderBuckets}
        formatValue={(v) => String(Math.round(v))}
        barColor="#D90429"
        emptyText={td('chartDailyOrdersEmpty')}
      />

      <MiniBarChart
        title={td('chartRevenueOverTimeTitle')}
        subtitle={td('chartRevenueOverTimeSubtitle')}
        buckets={revenueBuckets}
        formatValue={(v) => formatUsdPrice(v)}
        barColor="#16A34A"
        emptyText={td('chartRevenueOverTimeEmpty')}
      />

      {/* Order Status Distribution */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-[#111827]">
              {td('chartStatusDistTitle')}
            </h3>
            <p className="text-[11px] text-[#6B7280]">
              {td('chartStatusDistSubtitle')}
            </p>
          </div>
          <span className="font-display text-sm font-extrabold text-[#111827] tabular-nums">
            {td('chartTotalLabel', { total: totalOrders })}
          </span>
        </div>

        {totalOrders === 0 ? (
          <div className="h-32 rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] flex items-center justify-center text-xs text-[#6B7280] px-4 text-center">
            {td('chartStatusDistEmpty')}
          </div>
        ) : (
          <div className="space-y-2.5 pt-1">
            {distribution.map((row) => {
              const pct = totalOrders > 0 ? (row.count / totalOrders) * 100 : 0;
              return (
                <div key={row.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#374151]">
                      {row.label}
                    </span>
                    <span className="font-semibold text-[#111827] tabular-nums">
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
        )}
      </div>
    </div>
  );
}
