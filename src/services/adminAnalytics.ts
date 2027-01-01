import { requireSupabase } from '../lib/supabase';

export type AnalyticsRangeDays = 7 | 30 | 90;

export interface WalletRevenueRow {
  wallet_name: string;
  count: number;
  total: number;
}

export interface AdminAnalyticsSummary {
  timezone: string;
  today_date: string;
  visitors_today: number;
  total_visitors: number;
  total_customers: number;
  identifiable_customers: number;
  unknown_identity_completed_orders: number;
  todays_orders: number;
  total_orders: number;
  completed_orders: number;
  pending_orders: number;
  refund_requested_orders: number;
  refunded_orders: number;
  refund_failed_orders: number;
  refund_rejected_orders: number;
  verification_failed_orders: number;
  cancelled_orders: number;
  todays_revenue: number;
  total_revenue: number;
  todays_completed_gross_sales: number;
  completed_gross_sales: number;
  historical_completed_gross_sales: number;
  confirmed_refunds_total_count: number;
  confirmed_refunds_total_amount: number;
  pre_completion_refunded_amount: number;
  completed_then_refunded_count: number;
  completed_then_refunded_amount: number;
  todays_confirmed_refunded_amount: number;
  net_completed_sales_after_post_completion_refunds: number;
  net_profit_available: boolean;
  net_profit: number | null;
  completed_missing_timestamp_count: number;
  revenue_by_wallet: WalletRevenueRow[];
  status_sum: number;
  status_reconciled: boolean;
}

export interface AdminAnalyticsDayPoint {
  date: string;
  visitors: number;
  orders: number;
  revenue: number;
  gross_sales: number;
  confirmed_refunds: number;
  net_profit: number | null;
}

export interface AdminAnalyticsTimeseries {
  timezone: string;
  from_date: string;
  to_date: string;
  net_profit_available: boolean;
  days: AdminAnalyticsDayPoint[];
}

export interface CompletedCustomerRow {
  key: string;
  phone: string;
  email: string;
  player_id: string;
  orders_count: number;
  total_spent: number;
  last_order_at: string;
}

export interface CompletedCustomersPage {
  total_customers: number;
  identifiable_customers: number;
  unknown_identity_completed_orders: number;
  limit: number;
  offset: number;
  customers: CompletedCustomerRow[];
}

export interface AdminSignupStatistics {
  total_signups: number | null;
  confirmed_signups: number | null;
  unconfirmed_signups: number | null;
  signups_today: number | null;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toInt(value: unknown, fallback = 0): number {
  return Math.max(0, Math.round(toFiniteNumber(value, fallback)));
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSummary(raw: unknown): AdminAnalyticsSummary {
  const r = isPlainRecord(raw) ? raw : {};

  const totalOrders = toInt(r.total_orders);
  const completedOrders = toInt(r.completed_orders);
  const pendingOrders = toInt(r.pending_orders);
  const refundRequestedOrders = toInt(r.refund_requested_orders);
  const refundedOrders = toInt(r.refunded_orders);
  const refundFailedOrders = toInt(r.refund_failed_orders);
  const refundRejectedOrders = toInt(r.refund_rejected_orders);
  const verificationFailedOrders = toInt(r.verification_failed_orders);
  const cancelledOrders = toInt(r.cancelled_orders);

  const statusSum =
    completedOrders +
    pendingOrders +
    refundRequestedOrders +
    refundedOrders +
    refundFailedOrders +
    refundRejectedOrders +
    verificationFailedOrders +
    cancelledOrders;

  const identifiableCustomers = toInt(
    r.identifiable_customers ?? r.total_customers
  );
  const todaysCompletedGrossSales = toFiniteNumber(
    r.todays_completed_gross_sales ?? r.todays_revenue
  );
  const completedGrossSales = toFiniteNumber(
    r.completed_gross_sales ?? r.total_revenue
  );
  const historicalCompletedGrossSales = toFiniteNumber(
    r.historical_completed_gross_sales,
    completedGrossSales
  );
  const completedThenRefundedAmount = toFiniteNumber(
    r.completed_then_refunded_amount
  );

  const walletRaw = Array.isArray(r.revenue_by_wallet)
    ? r.revenue_by_wallet
    : [];
  const revenueByWallet: WalletRevenueRow[] = walletRaw
    .filter(isPlainRecord)
    .map((item) => ({
      wallet_name: String(item.wallet_name ?? '').trim() || 'Unknown Wallet',
      count: toInt(item.count),
      total: toFiniteNumber(item.total),
    }));

  return {
    timezone: String(r.timezone ?? 'Africa/Mogadishu'),
    today_date: String(r.today_date ?? ''),
    visitors_today: toInt(r.visitors_today),
    total_visitors: toInt(r.total_visitors),
    total_customers: identifiableCustomers,
    identifiable_customers: identifiableCustomers,
    unknown_identity_completed_orders: toInt(
      r.unknown_identity_completed_orders
    ),
    todays_orders: toInt(r.todays_orders),
    total_orders: totalOrders,
    completed_orders: completedOrders,
    pending_orders: pendingOrders,
    refund_requested_orders: refundRequestedOrders,
    refunded_orders: refundedOrders,
    refund_failed_orders: refundFailedOrders,
    refund_rejected_orders: refundRejectedOrders,
    verification_failed_orders: verificationFailedOrders,
    cancelled_orders: cancelledOrders,
    todays_revenue: toFiniteNumber(r.todays_revenue, todaysCompletedGrossSales),
    total_revenue: toFiniteNumber(r.total_revenue, completedGrossSales),
    todays_completed_gross_sales: todaysCompletedGrossSales,
    completed_gross_sales: completedGrossSales,
    historical_completed_gross_sales: historicalCompletedGrossSales,
    confirmed_refunds_total_count: toInt(r.confirmed_refunds_total_count),
    confirmed_refunds_total_amount: toFiniteNumber(
      r.confirmed_refunds_total_amount
    ),
    pre_completion_refunded_amount: toFiniteNumber(
      r.pre_completion_refunded_amount
    ),
    completed_then_refunded_count: toInt(r.completed_then_refunded_count),
    completed_then_refunded_amount: completedThenRefundedAmount,
    todays_confirmed_refunded_amount: toFiniteNumber(
      r.todays_confirmed_refunded_amount
    ),
    net_completed_sales_after_post_completion_refunds: toFiniteNumber(
      r.net_completed_sales_after_post_completion_refunds,
      historicalCompletedGrossSales - completedThenRefundedAmount
    ),
    net_profit_available: Boolean(r.net_profit_available),
    net_profit: toNullableNumber(r.net_profit),
    completed_missing_timestamp_count: toInt(
      r.completed_missing_timestamp_count
    ),
    revenue_by_wallet: revenueByWallet,
    status_sum: statusSum,
    status_reconciled: statusSum === totalOrders,
  };
}

function normalizeTimeseries(raw: unknown): AdminAnalyticsTimeseries {
  const r = isPlainRecord(raw) ? raw : {};
  const daysRaw = Array.isArray(r.days) ? r.days : [];
  const days: AdminAnalyticsDayPoint[] = daysRaw
    .filter(isPlainRecord)
    .map((d) => {
      const grossSales = toFiniteNumber(d.gross_sales ?? d.revenue);
      return {
        date: String(d.date ?? ''),
        visitors: toInt(d.visitors),
        orders: toInt(d.orders),
        revenue: toFiniteNumber(d.revenue, grossSales),
        gross_sales: grossSales,
        confirmed_refunds: toFiniteNumber(d.confirmed_refunds),
        net_profit: toNullableNumber(d.net_profit),
      };
    });

  return {
    timezone: String(r.timezone ?? 'Africa/Mogadishu'),
    from_date: String(r.from_date ?? ''),
    to_date: String(r.to_date ?? ''),
    net_profit_available: Boolean(r.net_profit_available),
    days,
  };
}

function normalizeCompletedCustomers(raw: unknown): CompletedCustomersPage {
  const r = isPlainRecord(raw) ? raw : {};
  const identifiableTotal = toInt(
    r.identifiable_customers ?? r.total_customers
  );
  const customersRaw = Array.isArray(r.customers) ? r.customers : [];
  const customers: CompletedCustomerRow[] = customersRaw
    .filter(isPlainRecord)
    .map((c) => ({
      key: String(c.key ?? ''),
      phone: String(c.phone ?? '—'),
      email: String(c.email ?? '—'),
      player_id: String(c.player_id ?? '—'),
      orders_count: toInt(c.orders_count),
      total_spent: toFiniteNumber(c.total_spent),
      last_order_at: String(c.last_order_at ?? ''),
    }));

  return {
    total_customers: identifiableTotal,
    identifiable_customers: identifiableTotal,
    unknown_identity_completed_orders: toInt(
      r.unknown_identity_completed_orders
    ),
    limit: toInt(r.limit, 50),
    offset: toInt(r.offset, 0),
    customers,
  };
}

export function toReadableAnalyticsError(
  err: unknown,
  fallback: string
): string {
  if (typeof err === 'object' && err !== null) {
    const code =
      'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : '';
    const message =
      'message' in err &&
      typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : '';

    if (
      code === '42501' ||
      /administrator access required/i.test(message) ||
      /authentication required/i.test(message)
    ) {
      return 'Administrator access is required to view analytics.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'Analytics service is temporarily unavailable. Please verify the analytics SQL functions are deployed.';
    }
    if (message.trim()) {
      return message;
    }
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export async function getAdminAnalyticsSummary(): Promise<AdminAnalyticsSummary> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_analytics_summary');
  if (error) throw error;
  return normalizeSummary(data);
}

export async function getAdminAnalyticsTimeseries(options?: {
  days?: number;
  from?: string | null;
  to?: string | null;
}): Promise<AdminAnalyticsTimeseries> {
  const client = requireSupabase();
  const hasCustomRange = Boolean(options?.from && options?.to);
  const { data, error } = await client.rpc('admin_get_analytics_timeseries', {
    p_days: hasCustomRange ? null : (options?.days ?? 7),
    p_from: hasCustomRange ? options!.from : null,
    p_to: hasCustomRange ? options!.to : null,
  });
  if (error) throw error;
  return normalizeTimeseries(data);
}

export async function getAdminCompletedCustomers(options?: {
  limit?: number;
  offset?: number;
}): Promise<CompletedCustomersPage> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_completed_customers', {
    p_limit: options?.limit ?? 50,
    p_offset: options?.offset ?? 0,
  });
  if (error) throw error;
  return normalizeCompletedCustomers(data);
}

function readExactCount(
  record: Record<string, unknown>,
  keys: readonly string[]
): number | null {
  for (const key of keys) {
    if (!(key in record)) continue;
    const raw = record[key];
    if (raw === null || raw === undefined || raw === '') continue;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw;
    }
    if (typeof raw === 'string' && raw.trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

function normalizeSignupStatistics(
  raw: unknown
): AdminSignupStatistics | null {
  const row = Array.isArray(raw) ? raw[0] : raw;
  if (!isPlainRecord(row)) return null;

  const stats: AdminSignupStatistics = {
    total_signups: readExactCount(row, [
      'total_signups',
      'total_sign_ups',
      'total_users',
      'auth_total',
    ]),
    confirmed_signups: readExactCount(row, [
      'confirmed_signups',
      'confirmed_sign_ups',
      'confirmed_users',
      'auth_confirmed',
    ]),
    unconfirmed_signups: readExactCount(row, [
      'unconfirmed_signups',
      'unconfirmed_sign_ups',
      'unconfirmed_users',
      'auth_unconfirmed',
    ]),
    signups_today: readExactCount(row, [
      'signups_today',
      'sign_ups_today',
      'today_signups',
      'today_sign_ups',
    ]),
  };

  if (
    stats.total_signups === null &&
    stats.confirmed_signups === null &&
    stats.unconfirmed_signups === null &&
    stats.signups_today === null
  ) {
    return null;
  }

  return stats;
}

export function toReadableSignupStatsError(
  err: unknown,
  fallback = 'Unable to load sign-up statistics.'
): string {
  if (typeof err === 'object' && err !== null) {
    const code =
      'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : '';
    const message =
      'message' in err &&
      typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : '';

    if (
      code === '42501' ||
      /administrator access required/i.test(message) ||
      /authentication required/i.test(message)
    ) {
      return 'Administrator access is required to view sign-up statistics.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'Sign-up statistics RPC is unavailable. Please verify admin_get_signup_statistics() exists in Supabase.';
    }
    if (message.trim()) {
      return message;
    }
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export async function getAdminSignupStatistics(): Promise<AdminSignupStatistics | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_signup_statistics');
  if (error) throw error;
  return normalizeSignupStatistics(data);
}
