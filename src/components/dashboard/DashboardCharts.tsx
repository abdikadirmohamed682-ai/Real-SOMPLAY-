import type { StoreOrder } from '../../services/storeOrders';
import { formatUsdPrice } from '../../services/storeProducts';
import type { SiteVisitRecord } from '../../types/database';

interface DailyBucket {
  date: string;
  label: string;
  value: number;
}

function getRecentDays(days = 7): Array<{ date: string; label: string }> {
  const result: Array<{ date: string; label: string }> = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)
    );
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', {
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
  orders: StoreOrder[];
  visits: SiteVisitRecord[];
}) {
  const days = getRecentDays(7);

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
        (o) => o.status === 'completed' && o.created_at.slice(0, 10) === d.date
      )
      .reduce((sum, o) => sum + o.expected_price, 0),
  }));

  const completedCount = orders.filter((o) => o.status === 'completed').length;
  const pendingCount = orders.filter(
    (o) =>
      o.status === 'verifying_payment' ||
      o.status === 'payment_confirmed' ||
      o.status === 'awaiting_code' ||
      o.status === 'verifying_code' ||
      o.status === 'processing'
  ).length;
  const refundRequestedCount = orders.filter(
    (o) =>
      o.status === 'refund_requested' || o.status === 'refund_not_completed'
  ).length;
  const refundCompletedCount = orders.filter(
    (o) => o.status === 'refund_completed'
  ).length;
  const failedCount = orders.filter(
    (o) =>
      o.status === 'payment_not_verified' || o.status === 'code_not_verified'
  ).length;

  const totalOrders = orders.length;
  const distribution = [
    { label: 'Completed', count: completedCount, color: '#16A34A' },
    { label: 'Pending / Active', count: pendingCount, color: '#F59E0B' },
    { label: 'Refund Requested', count: refundRequestedCount, color: '#EA580C' },
    { label: 'Confirmed Refunded', count: refundCompletedCount, color: '#D90429' },
    { label: 'Verification Failed', count: failedCount, color: '#6B7280' },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <MiniBarChart
        title="Visitor Activity"
        subtitle="Unique daily store visitors (last 7 days)"
        buckets={visitorBuckets}
        formatValue={(v) => String(Math.round(v))}
        barColor="#111827"
        emptyText="No visitor activity recorded yet."
      />

      <MiniBarChart
        title="Daily Orders"
        subtitle="Customer orders created (last 7 days)"
        buckets={orderBuckets}
        formatValue={(v) => String(Math.round(v))}
        barColor="#D90429"
        emptyText="No daily orders recorded yet."
      />

      <MiniBarChart
        title="Revenue Over Time"
        subtitle="Completed order revenue (last 7 days)"
        buckets={revenueBuckets}
        formatValue={(v) => formatUsdPrice(v)}
        barColor="#16A34A"
        emptyText="No completed order revenue recorded yet."
      />

      {/* Order Status Distribution */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-[#111827]">
              Order Status Distribution
            </h3>
            <p className="text-[11px] text-[#6B7280]">
              Breakdown across all persisted orders
            </p>
          </div>
          <span className="font-display text-sm font-extrabold text-[#111827] tabular-nums">
            {totalOrders} total
          </span>
        </div>

        {totalOrders === 0 ? (
          <div className="h-32 rounded-xl bg-[#F9FAFB] border border-dashed border-black/[0.08] flex items-center justify-center text-xs text-[#6B7280] px-4 text-center">
            No orders placed yet.
          </div>
        ) : (
          <div className="space-y-2.5 pt-1">
            {distribution.map((row) => {
              const pct = totalOrders > 0 ? (row.count / totalOrders) * 100 : 0;
              return (
                <div key={row.label} className="space-y-1">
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
