import { isSupabaseConfigured, requireSupabase, supabase } from '../lib/supabase';

export type InfluencerAttributionSource = 'referral_link' | 'promo_code';

export interface InfluencerWithStats {
  id: string;
  user_id: string | null;
  linked_email: string | null;
  linked_username: string | null;
  linked_full_name: string | null;
  display_name: string;
  referral_code: string;
  promo_code: string;
  is_active: boolean;
  current_period_started_at: string;
  current_visitors_count: number;
  current_successful_orders_count: number;
  current_cancelled_orders_count: number;
  current_total_orders_count: number;
  closed_periods_count: number;
  total_paid_out: number;
  last_closed_at: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface InfluencerUserSearchResult {
  user_id: string;
  email: string | null;
  username: string;
  full_name: string;
  avatar_url: string | null;
  linked_influencer_id: string | null;
  linked_influencer_name: string | null;
}

export interface AdminUpsertInfluencerInput {
  id?: string | null;
  displayName?: string | null;
  referralCode?: string | null;
  promoCode?: string | null;
  userId?: string | null;
  clearUserLink?: boolean;
  isActive?: boolean | null;
  notes?: string | null;
}

export interface AdminUpsertInfluencerResult {
  id: string;
  user_id: string | null;
  linked_email: string | null;
  linked_username: string | null;
  linked_full_name: string | null;
  display_name: string;
  referral_code: string;
  promo_code: string;
  is_active: boolean;
  current_period_started_at: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface AdminInfluencerPayoutPeriod {
  id: string;
  influencer_id: string;
  display_name_snapshot: string;
  referral_code_snapshot: string;
  promo_code_snapshot: string;
  period_start: string;
  period_end: string;
  visitors_count: number;
  successful_orders_count: number;
  cancelled_orders_count: number;
  total_orders_count: number;
  payout_amount: number;
  payout_note: string;
  closed_by: string;
  closed_by_name: string;
  closed_at: string;
}

export interface AdminCloseInfluencerPeriodInput {
  influencerId: string;
  payoutAmount: number;
  payoutNote?: string;
  expectedPeriodStartedAt?: string | null;
}

export interface AdminCloseInfluencerPeriodResult {
  id: string;
  influencer_id: string;
  period_start: string;
  period_end: string;
  next_period_started_at: string;
  visitors_count: number;
  successful_orders_count: number;
  cancelled_orders_count: number;
  total_orders_count: number;
  payout_amount: number;
  payout_note: string;
  closed_at: string;
}

export interface InfluencerDashboardData {
  display_name: string;
  referral_code: string;
  promo_code: string;
  current_period_started_at: string;
  visitors_count: number;
  successful_orders_count: number;
  cancelled_orders_count: number;
  total_orders_count: number;
}

export interface InfluencerPayoutHistoryItem {
  id: string;
  period_start: string;
  period_end: string;
  visitors_count: number;
  successful_orders_count: number;
  cancelled_orders_count: number;
  total_orders_count: number;
  closed_at: string;
}

export interface RecordInfluencerVisitInput {
  referralCode: string;
  visitorKey: string;
  sessionKey: string;
  landingPath?: string;
}

export interface RecordInfluencerVisitResult {
  visit_recorded: boolean;
  reason: string;
  attribution_expires_at?: string | null;
  first_touch_preserved?: boolean;
}

export interface AttachInfluencerOrderAttributionInput {
  paymentRequestId: string;
  accessToken?: string | null;
  visitorKey?: string | null;
  promoCode?: string | null;
}

export interface AttachInfluencerOrderAttributionResult {
  attached: boolean;
  attribution_source?: InfluencerAttributionSource | null;
  reason: string;
}

function toCount(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
}

function toMoney(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function toNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function normalizeInfluencerWithStats(
  row: Record<string, unknown>
): InfluencerWithStats {
  return {
    id: String(row.id ?? ''),
    user_id: toNullableString(row.user_id),
    linked_email: toNullableString(row.linked_email),
    linked_username: toNullableString(row.linked_username),
    linked_full_name: toNullableString(row.linked_full_name),
    display_name: String(row.display_name ?? ''),
    referral_code: String(row.referral_code ?? ''),
    promo_code: String(row.promo_code ?? ''),
    is_active: Boolean(row.is_active),
    current_period_started_at: String(row.current_period_started_at ?? ''),
    current_visitors_count: toCount(row.current_visitors_count),
    current_successful_orders_count: toCount(row.current_successful_orders_count),
    current_cancelled_orders_count: toCount(row.current_cancelled_orders_count),
    current_total_orders_count: toCount(row.current_total_orders_count),
    closed_periods_count: toCount(row.closed_periods_count),
    total_paid_out: toMoney(row.total_paid_out),
    last_closed_at: toNullableString(row.last_closed_at),
    notes: String(row.notes ?? ''),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

function normalizeAdminPayoutPeriod(
  row: Record<string, unknown>
): AdminInfluencerPayoutPeriod {
  return {
    id: String(row.id ?? ''),
    influencer_id: String(row.influencer_id ?? ''),
    display_name_snapshot: String(row.display_name_snapshot ?? ''),
    referral_code_snapshot: String(row.referral_code_snapshot ?? ''),
    promo_code_snapshot: String(row.promo_code_snapshot ?? ''),
    period_start: String(row.period_start ?? ''),
    period_end: String(row.period_end ?? ''),
    visitors_count: toCount(row.visitors_count),
    successful_orders_count: toCount(row.successful_orders_count),
    cancelled_orders_count: toCount(row.cancelled_orders_count),
    total_orders_count: toCount(row.total_orders_count),
    payout_amount: toMoney(row.payout_amount),
    payout_note: String(row.payout_note ?? ''),
    closed_by: String(row.closed_by ?? ''),
    closed_by_name: String(row.closed_by_name ?? ''),
    closed_at: String(row.closed_at ?? ''),
  };
}

export async function adminListInfluencersWithCurrentStats(): Promise<
  InfluencerWithStats[]
> {
  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'admin_list_influencers_with_current_stats'
  );
  if (error) throw error;
  return Array.isArray(data)
    ? data.map((row) =>
        normalizeInfluencerWithStats(row as Record<string, unknown>)
      )
    : [];
}

export async function adminSearchUsersForInfluencer(
  query: string,
  limit = 15
): Promise<InfluencerUserSearchResult[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'admin_search_users_for_influencer',
    {
      p_query: cleanQuery,
      p_limit: limit,
    }
  );
  if (error) throw error;
  return Array.isArray(data)
    ? data.map((raw) => {
        const row = raw as Record<string, unknown>;
        return {
          user_id: String(row.user_id ?? ''),
          email: toNullableString(row.email),
          username: String(row.username ?? ''),
          full_name: String(row.full_name ?? ''),
          avatar_url: toNullableString(row.avatar_url),
          linked_influencer_id: toNullableString(row.linked_influencer_id),
          linked_influencer_name: toNullableString(row.linked_influencer_name),
        };
      })
    : [];
}

export async function adminUpsertInfluencer(
  input: AdminUpsertInfluencerInput
): Promise<AdminUpsertInfluencerResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_upsert_influencer', {
    p_id: input.id ?? null,
    p_display_name:
      input.displayName === undefined ? null : input.displayName,
    p_referral_code:
      input.referralCode === undefined ? null : input.referralCode,
    p_promo_code: input.promoCode === undefined ? null : input.promoCode,
    p_user_id: input.userId ?? null,
    p_clear_user_link: Boolean(input.clearUserLink),
    p_is_active: input.isActive === undefined ? null : input.isActive,
    p_notes: input.notes === undefined ? null : input.notes,
  });
  if (error) throw error;

  const row = (data ?? {}) as Record<string, unknown>;
  return {
    id: String(row.id ?? ''),
    user_id: toNullableString(row.user_id),
    linked_email: toNullableString(row.linked_email),
    linked_username: toNullableString(row.linked_username),
    linked_full_name: toNullableString(row.linked_full_name),
    display_name: String(row.display_name ?? ''),
    referral_code: String(row.referral_code ?? ''),
    promo_code: String(row.promo_code ?? ''),
    is_active: Boolean(row.is_active),
    current_period_started_at: String(row.current_period_started_at ?? ''),
    notes: String(row.notes ?? ''),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export async function adminListInfluencerPayoutPeriods(
  influencerId: string | null = null,
  limit = 100
): Promise<AdminInfluencerPayoutPeriod[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'admin_list_influencer_payout_periods',
    {
      p_influencer_id: influencerId,
      p_limit: limit,
    }
  );
  if (error) throw error;
  return Array.isArray(data)
    ? data.map((row) =>
        normalizeAdminPayoutPeriod(row as Record<string, unknown>)
      )
    : [];
}

export async function adminCloseInfluencerPeriod(
  input: AdminCloseInfluencerPeriodInput
): Promise<AdminCloseInfluencerPeriodResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_close_influencer_period', {
    p_influencer_id: input.influencerId,
    p_payout_amount: input.payoutAmount,
    p_payout_note: input.payoutNote ?? '',
    p_expected_period_started_at: input.expectedPeriodStartedAt ?? null,
  });
  if (error) throw error;

  const row = (data ?? {}) as Record<string, unknown>;
  return {
    id: String(row.id ?? ''),
    influencer_id: String(row.influencer_id ?? ''),
    period_start: String(row.period_start ?? ''),
    period_end: String(row.period_end ?? ''),
    next_period_started_at: String(row.next_period_started_at ?? ''),
    visitors_count: toCount(row.visitors_count),
    successful_orders_count: toCount(row.successful_orders_count),
    cancelled_orders_count: toCount(row.cancelled_orders_count),
    total_orders_count: toCount(row.total_orders_count),
    payout_amount: toMoney(row.payout_amount),
    payout_note: String(row.payout_note ?? ''),
    closed_at: String(row.closed_at ?? ''),
  };
}

export async function getMyInfluencerId(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data, error } = await supabase.rpc('get_my_influencer_id');
  if (error) throw error;
  return toNullableString(data);
}

export async function influencerGetMyDashboard(): Promise<InfluencerDashboardData | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('influencer_get_my_dashboard');
  if (error) throw error;

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length === 0) return null;

  const row = rows[0] as Record<string, unknown>;
  return {
    display_name: String(row.display_name ?? ''),
    referral_code: String(row.referral_code ?? ''),
    promo_code: String(row.promo_code ?? ''),
    current_period_started_at: String(row.current_period_started_at ?? ''),
    visitors_count: toCount(row.visitors_count),
    successful_orders_count: toCount(row.successful_orders_count),
    cancelled_orders_count: toCount(row.cancelled_orders_count),
    total_orders_count: toCount(row.total_orders_count),
  };
}

export async function influencerGetMyPayoutHistory(
  limit = 50
): Promise<InfluencerPayoutHistoryItem[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('influencer_get_my_payout_history', {
    p_limit: limit,
  });
  if (error) throw error;

  return Array.isArray(data)
    ? data.map((raw) => {
        const row = raw as Record<string, unknown>;
        return {
          id: String(row.id ?? ''),
          period_start: String(row.period_start ?? ''),
          period_end: String(row.period_end ?? ''),
          visitors_count: toCount(row.visitors_count),
          successful_orders_count: toCount(row.successful_orders_count),
          cancelled_orders_count: toCount(row.cancelled_orders_count),
          total_orders_count: toCount(row.total_orders_count),
          closed_at: String(row.closed_at ?? ''),
        };
      })
    : [];
}

export async function recordInfluencerVisit(
  input: RecordInfluencerVisitInput
): Promise<RecordInfluencerVisitResult | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const { data, error } = await supabase.rpc('record_influencer_visit', {
    p_referral_code: input.referralCode,
    p_visitor_key: input.visitorKey,
    p_session_key: input.sessionKey,
    p_landing_path: input.landingPath ?? '/',
  });
  if (error) throw error;

  const row = (data ?? {}) as Record<string, unknown>;
  return {
    visit_recorded: Boolean(row.visit_recorded),
    reason: String(row.reason ?? ''),
    attribution_expires_at: toNullableString(row.attribution_expires_at),
    first_touch_preserved:
      typeof row.first_touch_preserved === 'boolean'
        ? row.first_touch_preserved
        : undefined,
  };
}

export async function attachInfluencerOrderAttribution(
  input: AttachInfluencerOrderAttributionInput
): Promise<AttachInfluencerOrderAttributionResult | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const { data, error } = await supabase.rpc(
    'attach_influencer_order_attribution',
    {
      p_payment_request_id: input.paymentRequestId,
      p_access_token: input.accessToken ?? null,
      p_visitor_key: input.visitorKey ?? null,
      p_promo_code: input.promoCode ?? null,
    }
  );
  if (error) throw error;

  const row = (data ?? {}) as Record<string, unknown>;
  const rawSource = row.attribution_source;
  const attributionSource: InfluencerAttributionSource | null =
    rawSource === 'referral_link' || rawSource === 'promo_code'
      ? rawSource
      : null;

  return {
    attached: Boolean(row.attached),
    attribution_source: attributionSource,
    reason: String(row.reason ?? ''),
  };
}

export interface AdminInfluencerPurchaseRow {
  row_id: string;
  payment_request_id: string | null;
  shipping_order_id: string | null;
  daily_order_date: string | null;
  daily_order_number: number | null;
  buyer_key: string | null;
  buyer_full_name: string | null;
  buyer_username: string | null;
  buyer_email: string | null;
  player_id: string | null;
  product_name: string;
  product_type: string | null;
  coin_amount: number | null;
  price_usd: number;
  currency: string;
  completed_at: string | null;
  attribution_source: InfluencerAttributionSource | null;
}

export interface AdminListInfluencerPurchasesInput {
  influencerId: string;
  from?: string | null;
  to?: string | null;
}

function firstNonEmptyString(
  row: Record<string, unknown>,
  keys: readonly string[]
): string | null {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return null;
}

function firstFiniteNumber(
  row: Record<string, unknown>,
  keys: readonly string[]
): number | null {
  for (const key of keys) {
    const val = row[key];
    if (val === null || val === undefined || val === '') continue;
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function normalizeInfluencerPurchaseRow(
  row: Record<string, unknown>,
  index: number
): AdminInfluencerPurchaseRow {
  const paymentRequestId = firstNonEmptyString(row, [
    'payment_request_id',
    'order_id',
    'prq_id',
  ]);
  const shippingOrderId = firstNonEmptyString(row, [
    'shipping_order_id',
    'shp_id',
  ]);
  const rawDailyOrderNumber = firstFiniteNumber(row, ['daily_order_number']);
  const dailyOrderNumber =
    rawDailyOrderNumber !== null && rawDailyOrderNumber > 0
      ? Math.trunc(rawDailyOrderNumber)
      : null;

  const rawCoinAmount = firstFiniteNumber(row, ['coin_amount', 'coins_amount']);
  const coinAmount =
    rawCoinAmount !== null && rawCoinAmount > 0
      ? Math.trunc(rawCoinAmount)
      : null;

  const rawPrice = firstFiniteNumber(row, [
    'price_usd',
    'expected_price',
    'amount_usd',
    'purchase_price',
    'price',
    'amount',
  ]);

  const rawSource = firstNonEmptyString(row, ['attribution_source']);
  const attributionSource: InfluencerAttributionSource | null =
    rawSource === 'referral_link' || rawSource === 'promo_code'
      ? rawSource
      : null;

  return {
    row_id:
      shippingOrderId ||
      paymentRequestId ||
      `purchase-${index}`,
    payment_request_id: paymentRequestId,
    shipping_order_id: shippingOrderId,
    daily_order_date: firstNonEmptyString(row, ['daily_order_date']),
    daily_order_number: dailyOrderNumber,
    buyer_key: firstNonEmptyString(row, ['buyer_key']),
    buyer_full_name: firstNonEmptyString(row, [
      'buyer_full_name',
      'buyer_name',
      'customer_full_name',
      'full_name',
    ]),
    buyer_username: firstNonEmptyString(row, [
      'buyer_username',
      'customer_username',
      'username',
    ]),
    buyer_email: firstNonEmptyString(row, [
      'buyer_email',
      'customer_email',
      'email',
    ]),
    player_id: firstNonEmptyString(row, [
      'player_id',
      'buyer_player_id',
      'customer_player_id',
    ]),
    product_name:
      firstNonEmptyString(row, ['product_name', 'package_name']) ?? '—',
    product_type: firstNonEmptyString(row, ['product_type']),
    coin_amount: coinAmount,
    price_usd: rawPrice !== null ? Math.round(rawPrice * 100) / 100 : 0,
    currency: (firstNonEmptyString(row, ['currency']) ?? 'USD').toUpperCase(),
    completed_at: firstNonEmptyString(row, [
      'completed_at',
      'order_completed_at',
      'verified_at',
      'created_at',
    ]),
    attribution_source: attributionSource,
  };
}

export async function adminListInfluencerPurchases(
  input: AdminListInfluencerPurchasesInput
): Promise<AdminInfluencerPurchaseRow[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_list_influencer_purchases', {
    p_influencer_id: input.influencerId,
    p_from: input.from ?? null,
    p_to: input.to ?? null,
  });
  if (error) throw error;

  if (!Array.isArray(data)) return [];
  return data.map((raw, idx) =>
    normalizeInfluencerPurchaseRow(
      (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>,
      idx
    )
  );
}

