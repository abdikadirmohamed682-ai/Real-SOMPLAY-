import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type { StorePlatform } from '../types/database';
import {
  MAX_ACCOUNT_INFO_ATTEMPTS,
  MAX_VERIFICATION_CODE_ATTEMPTS,
  type CorrectionPhase,
  type EmailVerificationStatus,
  type QueuePassStatus,
  type ShippingOrderStatus,
  type ShippingQueueBucket,
} from './shippingOrders';
import type { WalletId } from './storeOrders';

export type PaymentRequestStatus =
  | 'pending_verification'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'cancelled_by_customer';

export type CustomerCodeRoundStatus =
  | 'open'
  | 'exhausted'
  | 'verified_success'
  | 'closed_by_staff';

export type RefundRequestStatus =
  | 'pending_review'
  | 'escalated_mismatch_review'
  | 'approved_for_manual_payout'
  | 'rejected'
  | 'refund_confirmed_completed'
  | 'refund_failed';

export type SupportSourceContext =
  | 'checkout_payment'
  | 'shipping_queue_passed'
  | 'email_verification'
  | 'code_verification'
  | 'refund_dispute'
  | 'general_store';

export type SupportTicketStatus =
  | 'queued'
  | 'assigned'
  | 'waiting_on_customer'
  | 'waiting_on_internal_team'
  | 'resolved'
  | 'closed';

export interface CustomerPaymentRequest {
  id: string;
  legacy_store_order_id: string | null;
  product_id: string | null;
  product_name: string;
  product_type: string;
  product_image_url: string;
  platform: StorePlatform;
  expected_price: number;
  wallet_id: WalletId;
  wallet_name: string;
  receiving_number: string;
  sender_phone_raw: string;
  transfer_reference: string | null;
  status: PaymentRequestStatus;
  rejection_reason: string;
  verified_at: string | null;
  created_at: string;
}

export interface CustomerCodeRound {
  round_number: number;
  max_attempts: number;
  attempts_used: number;
  remaining_attempts: number;
  status: CustomerCodeRoundStatus;
  has_pending_attempt: boolean;
  has_failed_attempt?: boolean;
  opened_at: string | null;
  closed_at: string | null;
}

export interface CustomerShippingOrder {
  id: string;
  daily_order_date: string;
  daily_order_number: number;
  queue_bucket: ShippingQueueBucket;
  queue_position: number | null;
  active_queue_total: number | null;
  queue_pass_count: number;
  queue_pass_status: QueuePassStatus;
  status: ShippingOrderStatus;
  customer_email: string | null;
  player_id: string | null;
  email_verification_status: EmailVerificationStatus;
  account_info_attempts: number;
  verification_code_attempts: number;
  active_code_round: number;
  total_code_attempts_used: number;
  correction_phase: CorrectionPhase;
  correction_phase_started_at: string | null;
  correction_phase_expires_at: string | null;
  timer_expired_flag: boolean;
  customer_status_note: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  code_rounds: CustomerCodeRound[];
}

export interface CustomerRefundRequest {
  id: string;
  status: RefundRequestStatus;
  verified_original_sender_raw: string;
  refund_amount: number;
  source_trigger: string;
  payout_reference: string;
  review_note: string;
  confirmation_note: string;
  reviewed_at: string | null;
  created_at: string;
  confirmed_at: string | null;
}

export const REFUND_REJECTION_FALLBACK_MESSAGE =
  'Your refund request could not be approved. Please contact customer support if you need further assistance.';

export type CustomerSupportSenderType =
  | 'customer'
  | 'support_staff'
  | 'admin'
  | 'system';

export interface CustomerSupportMessage {
  id: string;
  sender_type: CustomerSupportSenderType;
  sender_display_name: string;
  body: string;
  created_at: string;
}

export interface CustomerSupportTicket {
  id: string;
  source_context: SupportSourceContext;
  subject: string;
  status: SupportTicketStatus;
  priority: string;
  payment_request_id?: string | null;
  shipping_order_id: string | null;
  refund_request_id: string | null;
  created_at: string;
  updated_at: string;
  messages: CustomerSupportMessage[];
}

export interface CustomerOrderSummary {
  payment_request_id: string;
  shipping_order_id: string | null;
  daily_order_date: string | null;
  daily_order_number: number | null;
  product_name: string;
  product_type: string;
  platform: StorePlatform;
  expected_price: number;
  wallet_name: string;
  payment_status: PaymentRequestStatus;
  shipping_status: ShippingOrderStatus | null;
  queue_bucket: ShippingQueueBucket | null;
  queue_position: number | null;
  created_at: string;
  updated_at: string;
}

export interface CustomerOrderBundle {
  payment_request: CustomerPaymentRequest;
  shipping_order: CustomerShippingOrder | null;
  refund_requests: CustomerRefundRequest[];
  support_tickets: CustomerSupportTicket[];
}

export interface CreatePaymentRequestResult {
  payment_request_id: string;
  status: PaymentRequestStatus;
  access_token: string | null;
  replayed: boolean;
}

export interface SavedCustomerOrderRecord {
  orderRef: string;
  shippingOrderId: string | null;
  accessToken: string;
  productName: string;
  expectedPrice: number;
  updatedAt: string;
}

const CUSTOMER_ORDERS_STORAGE_KEY = 'somplay_v2_customer_orders_v1';
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuidToken(value: string | null | undefined): boolean {
  if (!value) return false;
  return UUID_REGEX.test(value.trim());
}

function readSavedRecordsMap(): Record<string, SavedCustomerOrderRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CUSTOMER_ORDERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSavedRecordsMap(
  map: Record<string, SavedCustomerOrderRecord>
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CUSTOMER_ORDERS_STORAGE_KEY,
      JSON.stringify(map)
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function listSavedCustomerOrders(): SavedCustomerOrderRecord[] {
  const map = readSavedRecordsMap();
  return Object.values(map).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
}

export function getSavedCustomerOrder(
  orderRef: string
): SavedCustomerOrderRecord | null {
  const clean = orderRef.trim();
  if (!clean) return null;
  const map = readSavedRecordsMap();
  if (map[clean]) return map[clean];
  const byShp = Object.values(map).find(
    (item) => item.shippingOrderId === clean || item.orderRef === clean
  );
  return byShp ?? null;
}

export function saveCustomerOrderRecord(
  record: SavedCustomerOrderRecord
): void {
  const map = readSavedRecordsMap();
  const key = record.orderRef.trim();
  if (!key) return;
  map[key] = {
    ...record,
    orderRef: key,
    updatedAt: record.updatedAt || new Date().toISOString(),
  };
  writeSavedRecordsMap(map);
}

export function syncSavedCustomerOrderFromBundle(
  bundle: CustomerOrderBundle,
  accessToken?: string | null
): void {
  const prqId = bundle.payment_request.id;
  if (!prqId) return;
  const existing = getSavedCustomerOrder(prqId);
  const resolvedToken =
    (accessToken && isValidUuidToken(accessToken) ? accessToken.trim() : '') ||
    existing?.accessToken ||
    '';

  // Only store if we already have an entry or a valid guest access token
  if (!existing && !resolvedToken) return;

  saveCustomerOrderRecord({
    orderRef: prqId,
    shippingOrderId:
      bundle.shipping_order?.id ?? existing?.shippingOrderId ?? null,
    accessToken: resolvedToken,
    productName:
      bundle.payment_request.product_name || existing?.productName || 'Order',
    expectedPrice: bundle.payment_request.expected_price,
    updatedAt: new Date().toISOString(),
  });
}

export function removeSavedCustomerOrder(orderRef: string): void {
  const clean = orderRef.trim();
  if (!clean) return;
  const map = readSavedRecordsMap();
  let changed = false;
  for (const [k, rec] of Object.entries(map)) {
    if (k === clean || rec.orderRef === clean || rec.shippingOrderId === clean) {
      delete map[k];
      changed = true;
    }
  }
  if (changed) writeSavedRecordsMap(map);
}

function normalizePaymentStatus(raw: unknown): PaymentRequestStatus {
  const value = String(raw ?? 'pending_verification');
  if (value === 'cancelled') return 'cancelled_by_customer';
  return value as PaymentRequestStatus;
}

function normalizeCodeRoundStatus(raw: unknown): CustomerCodeRoundStatus {
  const value = String(raw ?? 'open');
  if (value === 'cancelled') return 'closed_by_staff';
  return value as CustomerCodeRoundStatus;
}

function normalizePaymentRequest(
  raw: Record<string, unknown>
): CustomerPaymentRequest {
  return {
    id: String(raw.id ?? ''),
    legacy_store_order_id: raw.legacy_store_order_id
      ? String(raw.legacy_store_order_id)
      : null,
    product_id: raw.product_id ? String(raw.product_id) : null,
    product_name: String(raw.product_name ?? ''),
    product_type: String(raw.product_type ?? ''),
    product_image_url: String(raw.product_image_url ?? ''),
    platform: (raw.platform as StorePlatform) ?? 'android',
    expected_price: Number(raw.expected_price ?? 0),
    wallet_id: (raw.wallet_id as WalletId) ?? 'golis_sahal',
    wallet_name: String(raw.wallet_name ?? ''),
    receiving_number: String(raw.receiving_number ?? ''),
    sender_phone_raw: String(raw.sender_phone_raw ?? ''),
    transfer_reference: raw.transfer_reference
      ? String(raw.transfer_reference)
      : null,
    status: normalizePaymentStatus(raw.status),
    rejection_reason: String(raw.rejection_reason ?? ''),
    verified_at: raw.verified_at ? String(raw.verified_at) : null,
    created_at: String(raw.created_at ?? ''),
  };
}

function normalizeCodeRound(raw: Record<string, unknown>): CustomerCodeRound {
  return {
    round_number: Number(raw.round_number ?? 1),
    max_attempts: Number(raw.max_attempts ?? 5),
    attempts_used: Number(raw.attempts_used ?? 0),
    remaining_attempts: Number(raw.remaining_attempts ?? 0),
    status: normalizeCodeRoundStatus(raw.status),
    has_pending_attempt: Boolean(raw.has_pending_attempt),
    has_failed_attempt: Boolean(raw.has_failed_attempt),
    opened_at: raw.opened_at ? String(raw.opened_at) : null,
    closed_at: raw.closed_at ? String(raw.closed_at) : null,
  };
}

function normalizeShippingOrder(
  raw: Record<string, unknown> | null | undefined
): CustomerShippingOrder | null {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const rawRounds = Array.isArray(raw.code_rounds) ? raw.code_rounds : [];
  return {
    id: String(raw.id),
    daily_order_date: String(raw.daily_order_date ?? ''),
    daily_order_number: Number(raw.daily_order_number ?? 0),
    queue_bucket: (raw.queue_bucket as ShippingQueueBucket) ?? 'active',
    queue_position:
      raw.queue_position !== null && raw.queue_position !== undefined
        ? Number(raw.queue_position)
        : null,
    active_queue_total:
      raw.active_queue_total !== null && raw.active_queue_total !== undefined
        ? Number(raw.active_queue_total)
        : null,
    queue_pass_count: Number(raw.queue_pass_count ?? 0),
    queue_pass_status: (raw.queue_pass_status as QueuePassStatus) ?? 'none',
    status: (raw.status as ShippingOrderStatus) ?? 'queued_for_shipping',
    customer_email: raw.customer_email ? String(raw.customer_email) : null,
    player_id: raw.player_id ? String(raw.player_id) : null,
    email_verification_status:
      (raw.email_verification_status as EmailVerificationStatus) ??
      'not_submitted',
    account_info_attempts: Number(
      raw.account_info_attempts ??
        (raw.email_verification_status &&
        raw.email_verification_status !== 'not_submitted'
          ? 1
          : 0)
    ),
    verification_code_attempts: Number(
      raw.verification_code_attempts ??
        Math.min(
          MAX_VERIFICATION_CODE_ATTEMPTS,
          Number(raw.total_code_attempts_used ?? 0)
        )
    ),
    active_code_round: Number(raw.active_code_round ?? 0),
    total_code_attempts_used: Number(raw.total_code_attempts_used ?? 0),
    correction_phase: (raw.correction_phase as CorrectionPhase) ?? 'none',
    correction_phase_started_at: raw.correction_phase_started_at
      ? String(raw.correction_phase_started_at)
      : null,
    correction_phase_expires_at: raw.correction_phase_expires_at
      ? String(raw.correction_phase_expires_at)
      : null,
    timer_expired_flag: Boolean(raw.timer_expired_flag),
    customer_status_note: String(raw.customer_status_note ?? ''),
    completed_at: raw.completed_at ? String(raw.completed_at) : null,
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? ''),
    code_rounds: rawRounds.map((r) =>
      normalizeCodeRound((r ?? {}) as Record<string, unknown>)
    ),
  };
}

function normalizeRefundRequest(
  raw: Record<string, unknown>
): CustomerRefundRequest {
  return {
    id: String(raw.id ?? ''),
    status: (raw.status as RefundRequestStatus) ?? 'pending_review',
    verified_original_sender_raw: String(
      raw.verified_original_sender_raw ?? raw.claimed_sender_phone_raw ?? ''
    ),
    refund_amount: Number(raw.refund_amount ?? 0),
    source_trigger: String(raw.source_trigger ?? ''),
    payout_reference: String(raw.payout_reference ?? ''),
    review_note: String(raw.review_note ?? ''),
    confirmation_note: String(raw.confirmation_note ?? ''),
    reviewed_at: raw.reviewed_at ? String(raw.reviewed_at) : null,
    created_at: String(raw.created_at ?? ''),
    confirmed_at: raw.confirmed_at ? String(raw.confirmed_at) : null,
  };
}

function normalizeSupportSenderType(raw: unknown): CustomerSupportSenderType {
  const value = String(raw ?? 'customer');
  if (value === 'staff') return 'support_staff';
  if (
    value === 'customer' ||
    value === 'support_staff' ||
    value === 'admin' ||
    value === 'system'
  ) {
    return value;
  }
  return 'support_staff';
}

function normalizeSupportMessage(
  raw: Record<string, unknown>
): CustomerSupportMessage {
  return {
    id: String(raw.id ?? ''),
    sender_type: normalizeSupportSenderType(raw.sender_type),
    sender_display_name: String(raw.sender_display_name ?? ''),
    body: String(raw.body ?? ''),
    created_at: String(raw.created_at ?? ''),
  };
}

function normalizeSupportTicket(
  raw: Record<string, unknown>
): CustomerSupportTicket {
  const rawMessages = Array.isArray(raw.messages) ? raw.messages : [];
  return {
    id: String(raw.id ?? ''),
    source_context:
      (raw.source_context as SupportSourceContext) ?? 'general_store',
    subject: String(raw.subject ?? ''),
    status: (raw.status as SupportTicketStatus) ?? 'queued',
    priority: String(raw.priority ?? 'normal'),
    payment_request_id: raw.payment_request_id
      ? String(raw.payment_request_id)
      : null,
    shipping_order_id: raw.shipping_order_id
      ? String(raw.shipping_order_id)
      : null,
    refund_request_id: raw.refund_request_id
      ? String(raw.refund_request_id)
      : null,
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? ''),
    messages: rawMessages.map((m) =>
      normalizeSupportMessage((m ?? {}) as Record<string, unknown>)
    ),
  };
}

function normalizeCustomerOrderSummary(
  raw: Record<string, unknown>
): CustomerOrderSummary {
  return {
    payment_request_id: String(raw.payment_request_id ?? raw.id ?? ''),
    shipping_order_id: raw.shipping_order_id
      ? String(raw.shipping_order_id)
      : null,
    daily_order_date: raw.daily_order_date
      ? String(raw.daily_order_date)
      : null,
    daily_order_number:
      raw.daily_order_number !== null && raw.daily_order_number !== undefined
        ? Number(raw.daily_order_number)
        : null,
    product_name: String(raw.product_name ?? 'Order'),
    product_type: String(raw.product_type ?? ''),
    platform: (raw.platform as StorePlatform) ?? 'android',
    expected_price: Number(raw.expected_price ?? 0),
    wallet_name: String(raw.wallet_name ?? ''),
    payment_status: normalizePaymentStatus(
      raw.payment_status ?? raw.status ?? 'pending_verification'
    ),
    shipping_status: raw.shipping_status
      ? (String(raw.shipping_status) as ShippingOrderStatus)
      : null,
    queue_bucket: raw.queue_bucket
      ? (String(raw.queue_bucket) as ShippingQueueBucket)
      : null,
    queue_position:
      raw.queue_position !== null && raw.queue_position !== undefined
        ? Number(raw.queue_position)
        : null,
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? raw.created_at ?? ''),
  };
}

export function normalizeCustomerOrderBundle(
  raw: unknown
): CustomerOrderBundle | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.payment_request || typeof obj.payment_request !== 'object') {
    return null;
  }

  const rawRefunds = Array.isArray(obj.refund_requests)
    ? obj.refund_requests
    : [];
  const rawTickets = Array.isArray(obj.support_tickets)
    ? obj.support_tickets
    : [];

  return {
    payment_request: normalizePaymentRequest(
      obj.payment_request as Record<string, unknown>
    ),
    shipping_order: normalizeShippingOrder(
      obj.shipping_order as Record<string, unknown> | null | undefined
    ),
    refund_requests: rawRefunds.map((r) =>
      normalizeRefundRequest((r ?? {}) as Record<string, unknown>)
    ),
    support_tickets: rawTickets.map((t) =>
      normalizeSupportTicket((t ?? {}) as Record<string, unknown>)
    ),
  };
}

export function toReadableCustomerOrderError(
  err: unknown,
  fallback: string
): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

function resolveAccessTokenParam(token?: string | null): string | null {
  if (!token) return null;
  const clean = token.trim();
  return isValidUuidToken(clean) ? clean : null;
}

export async function createCustomerPaymentRequest(input: {
  productId: string;
  productName: string;
  expectedPrice: number;
  walletId: WalletId;
  senderPhone: string;
  transferReference?: string | null;
  customerNote?: string;
  idempotencyKey?: string | null;
}): Promise<CreatePaymentRequestResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_payment_request', {
    p_product_id: input.productId,
    p_wallet_id: input.walletId,
    p_sender_phone: input.senderPhone.trim(),
    p_transfer_reference: input.transferReference?.trim() || null,
    p_customer_note: input.customerNote?.trim() ?? '',
    p_idempotency_key: input.idempotencyKey?.trim() || null,
  });

  if (error) throw error;
  const obj = (data ?? {}) as Record<string, unknown>;
  const result: CreatePaymentRequestResult = {
    payment_request_id: String(obj.payment_request_id ?? ''),
    status: (obj.status as PaymentRequestStatus) ?? 'pending_verification',
    access_token: obj.access_token ? String(obj.access_token) : null,
    replayed: Boolean(obj.replayed),
  };

  if (result.payment_request_id && result.access_token) {
    saveCustomerOrderRecord({
      orderRef: result.payment_request_id,
      shippingOrderId: null,
      accessToken: result.access_token,
      productName: input.productName,
      expectedPrice: input.expectedPrice,
      updatedAt: new Date().toISOString(),
    });
  }

  return result;
}

function isMissingRpcError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code =
    'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  return code === 'PGRST202' || code === '42883';
}

function stableSyncFingerprint(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSyncFingerprint(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b)
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableSyncFingerprint(v)}`)
    .join(',')}}`;
}

export async function getCustomerOrderBundle(
  orderRef: string,
  accessToken?: string | null
): Promise<CustomerOrderBundle | null> {
  const client = requireSupabase();
  const cleanRef = orderRef.trim();
  if (!cleanRef) return null;

  const tokenParam = resolveAccessTokenParam(accessToken);
  const { data, error } = await client.rpc('get_customer_order_bundle', {
    p_order_ref: cleanRef,
    p_access_token: tokenParam,
  });

  if (error) throw error;
  const bundle = normalizeCustomerOrderBundle(data);
  if (bundle) {
    syncSavedCustomerOrderFromBundle(bundle, tokenParam);
  }
  return bundle;
}

export async function listMyCustomerOrders(
  limit = 30
): Promise<CustomerOrderSummary[]> {
  const client = requireSupabase();
  let res = await client.rpc('customer_list_my_orders', { p_limit: limit });
  if (res.error && isMissingRpcError(res.error)) {
    res = await client.rpc('customer_list_my_orders');
  }
  if (res.error) {
    if (isMissingRpcError(res.error)) return [];
    throw res.error;
  }
  const rows = Array.isArray(res.data) ? res.data : [];
  return rows
    .map((r) => normalizeCustomerOrderSummary((r ?? {}) as Record<string, unknown>))
    .filter((r) => Boolean(r.payment_request_id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getCustomerOrderSyncState(
  orderRef: string,
  accessToken?: string | null
): Promise<{
  supported: boolean;
  fingerprint: string | null;
  raw: Record<string, unknown> | null;
}> {
  const client = requireSupabase();
  const cleanRef = orderRef.trim();
  if (!cleanRef) {
    return { supported: true, fingerprint: null, raw: null };
  }
  const { data, error } = await client.rpc('get_customer_order_sync_state', {
    p_order_ref: cleanRef,
    p_access_token: resolveAccessTokenParam(accessToken),
  });
  if (error) {
    if (isMissingRpcError(error)) {
      return { supported: false, fingerprint: null, raw: null };
    }
    throw error;
  }
  if (!data || typeof data !== 'object') {
    return { supported: true, fingerprint: null, raw: null };
  }
  const raw = data as Record<string, unknown>;
  return {
    supported: true,
    fingerprint: stableSyncFingerprint(raw),
    raw,
  };
}

export async function pingCustomerOrderPresence(
  orderRef: string,
  accessToken?: string | null
): Promise<string | null> {
  const client = requireSupabase();
  const cleanRef = orderRef.trim();
  if (!cleanRef) return null;
  const { data, error } = await client.rpc('customer_ping_order_presence', {
    p_order_ref: cleanRef,
    p_access_token: resolveAccessTokenParam(accessToken),
  });
  if (error) throw error;
  return data ? String(data) : null;
}

export async function resubmitCustomerPaymentClaim(input: {
  paymentRequestId: string;
  accessToken?: string | null;
  walletId: WalletId;
  senderPhone: string;
  transferReference?: string | null;
  customerNote?: string;
}): Promise<CustomerOrderBundle> {
  const client = requireSupabase();
  const tokenParam = resolveAccessTokenParam(input.accessToken);
  const { data, error } = await client.rpc('customer_resubmit_payment_claim', {
    p_payment_request_id: input.paymentRequestId.trim(),
    p_access_token: tokenParam,
    p_wallet_id: input.walletId,
    p_sender_phone: input.senderPhone.trim(),
    p_transfer_reference: input.transferReference?.trim() || null,
    p_customer_note: input.customerNote?.trim() ?? '',
  });
  if (error) throw error;
  const bundle = normalizeCustomerOrderBundle(data);
  if (!bundle) throw new Error('Unable to refresh order after resubmission');
  syncSavedCustomerOrderFromBundle(bundle, tokenParam);
  return bundle;
}

export async function submitCustomerShippingAccount(input: {
  shippingOrderId: string;
  accessToken?: string | null;
  customerEmail: string;
  playerId?: string | null;
}): Promise<CustomerOrderBundle> {
  const client = requireSupabase();
  const tokenParam = resolveAccessTokenParam(input.accessToken);
  const { data, error } = await client.rpc('customer_submit_shipping_account', {
    p_shipping_order_id: input.shippingOrderId.trim(),
    p_access_token: tokenParam,
    p_customer_email: input.customerEmail.trim(),
    p_player_id: input.playerId?.trim() || null,
  });
  if (error) throw error;
  const bundle = normalizeCustomerOrderBundle(data);
  if (!bundle) throw new Error('Unable to refresh order after email submission');
  syncSavedCustomerOrderFromBundle(bundle, tokenParam);
  return bundle;
}

export async function submitCustomerVerificationCode(input: {
  shippingOrderId: string;
  accessToken?: string | null;
  code: string;
}): Promise<CustomerOrderBundle> {
  const client = requireSupabase();
  const tokenParam = resolveAccessTokenParam(input.accessToken);
  const { data, error } = await client.rpc('customer_submit_verification_code', {
    p_shipping_order_id: input.shippingOrderId.trim(),
    p_access_token: tokenParam,
    p_code: input.code.trim(),
  });
  if (error) throw error;
  const bundle = normalizeCustomerOrderBundle(data);
  if (!bundle) throw new Error('Unable to refresh order after code submission');
  syncSavedCustomerOrderFromBundle(bundle, tokenParam);
  return bundle;
}

export async function requestNewQueueNumber(
  shippingOrderId: string,
  accessToken?: string | null
): Promise<CustomerOrderBundle> {
  const client = requireSupabase();
  const tokenParam = resolveAccessTokenParam(accessToken);
  const { data, error } = await client.rpc('customer_request_new_queue_number', {
    p_shipping_order_id: shippingOrderId.trim(),
    p_access_token: tokenParam,
  });
  if (error) throw error;
  const bundle = normalizeCustomerOrderBundle(data);
  if (!bundle) throw new Error('Unable to refresh order after queue request');
  syncSavedCustomerOrderFromBundle(bundle, tokenParam);
  return bundle;
}

export async function requestCustomerRefund(input: {
  orderRef: string;
  accessToken?: string | null;
  reason?: string;
}): Promise<CustomerOrderBundle> {
  const client = requireSupabase();
  const tokenParam = resolveAccessTokenParam(input.accessToken);
  const { data, error } = await client.rpc('customer_request_refund', {
    p_order_ref: input.orderRef.trim(),
    p_access_token: tokenParam,
    p_reason: input.reason?.trim() ?? '',
  });
  if (error) throw error;
  const bundle = normalizeCustomerOrderBundle(data);
  if (!bundle) throw new Error('Unable to refresh order after refund request');
  syncSavedCustomerOrderFromBundle(bundle, tokenParam);
  return bundle;
}

export async function createCustomerSupportTicket(input: {
  orderRef?: string | null;
  accessToken?: string | null;
  subject: string;
  message: string;
  sourceContext: SupportSourceContext;
  refundRequestId?: string | null;
}): Promise<{
  ticket_id: string;
  payment_request_id: string | null;
  standalone_access_token: string | null;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('customer_create_support_ticket', {
    p_order_ref: input.orderRef?.trim() || null,
    p_access_token: resolveAccessTokenParam(input.accessToken),
    p_subject: input.subject.trim(),
    p_message: input.message.trim(),
    p_source_context: input.sourceContext,
    p_refund_request_id: input.refundRequestId?.trim() || null,
  });
  if (error) throw error;
  const obj = (data ?? {}) as Record<string, unknown>;
  return {
    ticket_id: String(obj.ticket_id ?? ''),
    payment_request_id: obj.payment_request_id
      ? String(obj.payment_request_id)
      : null,
    standalone_access_token: obj.standalone_access_token
      ? String(obj.standalone_access_token)
      : null,
  };
}

export async function replyCustomerSupportTicket(input: {
  ticketId: string;
  accessToken?: string | null;
  message: string;
}): Promise<{ ticket_id: string; status: string }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('customer_reply_support_ticket', {
    p_ticket_id: input.ticketId.trim(),
    p_access_token: resolveAccessTokenParam(input.accessToken),
    p_message: input.message.trim(),
  });
  if (error) throw error;
  const obj = (data ?? {}) as Record<string, unknown>;
  return {
    ticket_id: String(obj.ticket_id ?? ''),
    status: String(obj.status ?? 'sent'),
  };
}

export async function listMyCustomerSupportTickets(
  limit = 30
): Promise<CustomerSupportTicket[]> {
  const client = requireSupabase();
  let res = await client.rpc('customer_list_my_support_tickets', {
    p_limit: limit,
  });
  if (res.error && isMissingRpcError(res.error)) {
    res = await client.rpc('customer_list_my_support_tickets');
  }
  if (res.error) {
    if (isMissingRpcError(res.error)) return [];
    throw res.error;
  }
  const rows = Array.isArray(res.data) ? res.data : [];
  return rows
    .map((t) => normalizeSupportTicket((t ?? {}) as Record<string, unknown>))
    .filter((t) => Boolean(t.id))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function getCustomerSupportTicket(
  ticketId: string,
  accessToken?: string | null
): Promise<CustomerSupportTicket | null> {
  const client = requireSupabase();
  const cleanId = ticketId.trim();
  if (!cleanId) return null;

  const { data, error } = await client.rpc('customer_get_support_ticket', {
    p_ticket_id: cleanId,
    p_access_token: resolveAccessTokenParam(accessToken),
  });
  if (error) {
    if (isMissingRpcError(error)) return null;
    throw error;
  }
  if (!data || typeof data !== 'object') return null;

  const obj = data as Record<string, unknown>;
  if (obj.ticket && typeof obj.ticket === 'object') {
    return normalizeSupportTicket({
      ...(obj.ticket as Record<string, unknown>),
      messages: Array.isArray(obj.messages)
        ? obj.messages
        : (obj.ticket as Record<string, unknown>).messages,
    });
  }
  return normalizeSupportTicket(obj);
}

export interface CustomerCorrectionTimerState {
  phase: CorrectionPhase;
  isHiddenPhase: boolean;
  isVisibleWindow: boolean;
  visiblePhaseLabel: string | null;
  expiresAtMs: number | null;
  remainingSeconds: number | null;
  isExpired: boolean;
}

export function computeCustomerCorrectionTimer(
  _shp: CustomerShippingOrder | null,
  _nowMs?: number
): CustomerCorrectionTimerState {
  return {
    phase: 'none',
    isHiddenPhase: false,
    isVisibleWindow: false,
    visiblePhaseLabel: null,
    expiresAtMs: null,
    remainingSeconds: null,
    isExpired: false,
  };
}

export function getActiveCustomerCodeRound(
  shp: CustomerShippingOrder | null
): CustomerCodeRound | null {
  if (!shp || shp.active_code_round < 1) return null;
  return (
    shp.code_rounds.find((r) => r.round_number === shp.active_code_round) ??
    null
  );
}

export function canCustomerResubmitPayment(
  bundle: CustomerOrderBundle | null
): boolean {
  if (!bundle) return false;
  const s = bundle.payment_request.status;
  return s === 'pending_verification' || s === 'rejected' || s === 'resubmitted';
}

export interface StageAttemptsState {
  used: number;
  max: number;
  remaining: number;
  exhausted: boolean;
}

export function getAccountInfoAttemptsState(
  shp: Pick<
    CustomerShippingOrder,
    'account_info_attempts' | 'email_verification_status'
  > | null
): StageAttemptsState {
  if (!shp) {
    return {
      used: 0,
      max: MAX_ACCOUNT_INFO_ATTEMPTS,
      remaining: MAX_ACCOUNT_INFO_ATTEMPTS,
      exhausted: false,
    };
  }
  const used = Math.max(
    0,
    Math.min(
      MAX_ACCOUNT_INFO_ATTEMPTS,
      Number(
        shp.account_info_attempts ??
          (shp.email_verification_status !== 'not_submitted' ? 1 : 0)
      )
    )
  );
  const remaining = Math.max(0, MAX_ACCOUNT_INFO_ATTEMPTS - used);
  return {
    used,
    max: MAX_ACCOUNT_INFO_ATTEMPTS,
    remaining,
    exhausted: used >= MAX_ACCOUNT_INFO_ATTEMPTS,
  };
}

export function getVerificationCodeAttemptsState(
  shp: Pick<
    CustomerShippingOrder,
    'verification_code_attempts' | 'total_code_attempts_used'
  > | null
): StageAttemptsState {
  if (!shp) {
    return {
      used: 0,
      max: MAX_VERIFICATION_CODE_ATTEMPTS,
      remaining: MAX_VERIFICATION_CODE_ATTEMPTS,
      exhausted: false,
    };
  }
  const rawUsed =
    typeof shp.verification_code_attempts === 'number' &&
    Number.isFinite(shp.verification_code_attempts)
      ? shp.verification_code_attempts
      : Number(shp.total_code_attempts_used ?? 0);
  const used = Math.max(0, Math.min(MAX_VERIFICATION_CODE_ATTEMPTS, rawUsed));
  const remaining = Math.max(0, MAX_VERIFICATION_CODE_ATTEMPTS - used);
  return {
    used,
    max: MAX_VERIFICATION_CODE_ATTEMPTS,
    remaining,
    exhausted: used >= MAX_VERIFICATION_CODE_ATTEMPTS,
  };
}

export function validateShippingAccountInputs(input: {
  customerEmail: string;
  playerId: string | null | undefined;
}): {
  ok: boolean;
  reason: 'missing_email' | 'invalid_email' | 'missing_player_id' | 'player_id_too_long' | null;
  cleanEmail: string;
  cleanPlayerId: string;
} {
  const cleanEmail = (input.customerEmail ?? '').trim();
  const cleanPlayerId = (input.playerId ?? '').trim();

  if (!cleanEmail) {
    return { ok: false, reason: 'missing_email', cleanEmail, cleanPlayerId };
  }
  if (
    cleanEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
  ) {
    return { ok: false, reason: 'invalid_email', cleanEmail, cleanPlayerId };
  }
  if (!cleanPlayerId) {
    return { ok: false, reason: 'missing_player_id', cleanEmail, cleanPlayerId };
  }
  if (cleanPlayerId.length > 120) {
    return {
      ok: false,
      reason: 'player_id_too_long',
      cleanEmail,
      cleanPlayerId,
    };
  }
  return { ok: true, reason: null, cleanEmail, cleanPlayerId };
}

export function canCustomerSubmitAccount(
  bundle: CustomerOrderBundle | null,
  _timer?: CustomerCorrectionTimerState
): boolean {
  const shp = bundle?.shipping_order;
  if (!shp) return false;
  if (shp.queue_bucket !== 'active') return false;
  if (getAccountInfoAttemptsState(shp).exhausted) return false;

  const hasVerifiedCode =
    shp.status === 'topup_in_progress' ||
    shp.status === 'completed' ||
    shp.code_rounds.some((r) => r.status === 'verified_success');
  if (hasVerifiedCode) return false;

  const hasPendingCode =
    shp.status === 'verifying_code' ||
    shp.code_rounds.some((r) => r.has_pending_attempt);
  if (hasPendingCode || shp.status === 'verifying_account_email') {
    return false;
  }

  const stage1Statuses =
    shp.status === 'queued_for_shipping' ||
    shp.status === 'awaiting_account_email' ||
    shp.status === 'email_not_verified';

  const canGoBackFromCodeStage =
    (shp.status === 'awaiting_verification_code' ||
      shp.status === 'code_not_verified') &&
    !getVerificationCodeAttemptsState(shp).exhausted;

  if (!stage1Statuses && !canGoBackFromCodeStage) {
    return false;
  }

  if (
    (shp.status === 'queued_for_shipping' ||
      shp.status === 'awaiting_account_email') &&
    shp.email_verification_status === 'not_submitted' &&
    shp.queue_position !== null &&
    shp.queue_position > 1
  ) {
    return false;
  }

  return true;
}

export type CodeBlockedReasonCode =
  | 'pending_review'
  | 'all_attempts_used'
  | 'round_closed'
  | 'round_max_reached';

export function canCustomerSubmitCode(
  bundle: CustomerOrderBundle | null,
  _timer?: CustomerCorrectionTimerState
): {
  allowed: boolean;
  blockedReason: string | null;
  blockedReasonCode?: CodeBlockedReasonCode | null;
  round: CustomerCodeRound | null;
} {
  const shp = bundle?.shipping_order;
  if (!shp) {
    return {
      allowed: false,
      blockedReason: null,
      blockedReasonCode: null,
      round: null,
    };
  }

  const round = getActiveCustomerCodeRound(shp);
  const codeAttempts = getVerificationCodeAttemptsState(shp);

  if (shp.email_verification_status !== 'verified_successfully') {
    return {
      allowed: false,
      blockedReason: null,
      blockedReasonCode: null,
      round,
    };
  }

  if (shp.status === 'verifying_code' || round?.has_pending_attempt) {
    return {
      allowed: false,
      blockedReason:
        'Your latest verification code is currently being reviewed by staff.',
      blockedReasonCode: 'pending_review',
      round,
    };
  }

  if (codeAttempts.exhausted) {
    return {
      allowed: false,
      blockedReason:
        'All 5 verification code attempts have been used. Please contact support or request a refund.',
      blockedReasonCode: 'all_attempts_used',
      round,
    };
  }

  if (shp.queue_bucket !== 'active') {
    return {
      allowed: false,
      blockedReason: null,
      blockedReasonCode: null,
      round,
    };
  }

  if (
    shp.status !== 'awaiting_verification_code' &&
    shp.status !== 'code_not_verified'
  ) {
    return {
      allowed: false,
      blockedReason: null,
      blockedReasonCode: null,
      round,
    };
  }

  if (round && round.status !== 'open') {
    return {
      allowed: false,
      blockedReason:
        'All 5 verification code attempts have been used. Please contact support or request a refund.',
      blockedReasonCode: 'all_attempts_used',
      round,
    };
  }

  return {
    allowed: true,
    blockedReason: null,
    blockedReasonCode: null,
    round,
  };
}

export interface CustomerRefundEligibility {
  eligible: boolean;
  caseType: 'verification_failed' | 'queue_missed' | null;
  reason: string | null;
}

export function getCustomerRefundEligibility(
  bundle: CustomerOrderBundle | null
): CustomerRefundEligibility {
  if (!bundle) {
    return { eligible: false, caseType: null, reason: null };
  }
  if (bundle.payment_request.status !== 'approved') {
    return {
      eligible: false,
      caseType: null,
      reason: 'Payment must be verified before requesting a refund.',
    };
  }
  const shp = bundle.shipping_order;
  if (!shp) {
    return {
      eligible: false,
      caseType: null,
      reason: 'Order has not entered verification yet.',
    };
  }
  if (bundle.refund_requests.length > 0) {
    return {
      eligible: false,
      caseType: null,
      reason: 'A refund request has already been submitted for this order.',
    };
  }
  if (
    shp.status === 'completed' ||
    shp.status === 'refunded' ||
    shp.status === 'refund_pending' ||
    shp.status === 'refund_rejected' ||
    shp.status === 'topup_in_progress' ||
    shp.queue_bucket === 'closed'
  ) {
    return {
      eligible: false,
      caseType: null,
      reason: 'This order is no longer eligible for a refund request.',
    };
  }

  const hasVerifiedCode = shp.code_rounds.some(
    (r) => r.status === 'verified_success'
  );
  if (hasVerifiedCode) {
    return {
      eligible: false,
      caseType: null,
      reason:
        'Refunds are not available once verification succeeds and top-up begins.',
    };
  }

  const latestCodeRound =
    shp.code_rounds.length > 0
      ? [...shp.code_rounds].sort((a, b) => b.round_number - a.round_number)[0]
      : null;

  const stage1Exhausted =
    getAccountInfoAttemptsState(shp).exhausted &&
    shp.email_verification_status !== 'verified_successfully' &&
    shp.status !== 'verifying_account_email';

  const stage2Exhausted =
    shp.email_verification_status === 'verified_successfully' &&
    getVerificationCodeAttemptsState(shp).exhausted &&
    shp.status !== 'verifying_code';

  const latestRoundFailed =
    shp.email_verification_status === 'verified_successfully' &&
    (stage2Exhausted ||
      (latestCodeRound
        ? latestCodeRound.status === 'exhausted' ||
          (!latestCodeRound.has_pending_attempt &&
            Boolean(latestCodeRound.has_failed_attempt)) ||
          shp.status === 'code_not_verified'
        : shp.status === 'code_not_verified'));

  const verificationFailed =
    shp.status === 'email_not_verified' ||
    shp.email_verification_status === 'not_verified' ||
    stage1Exhausted ||
    latestRoundFailed;

  if (verificationFailed) {
    return { eligible: true, caseType: 'verification_failed', reason: null };
  }

  const queueMissed =
    shp.queue_pass_status === 'passed_once' ||
    shp.queue_pass_status === 'passed_again';

  if (queueMissed) {
    return { eligible: true, caseType: 'queue_missed', reason: null };
  }

  return {
    eligible: false,
    caseType: null,
    reason:
      'Refunds are only available if email/code verification fails or if your queue turn was missed.',
  };
}

export function canCustomerRequestNewQueueNumber(
  bundle: CustomerOrderBundle | null
): boolean {
  if (!bundle || bundle.payment_request.status !== 'approved') return false;
  const shp = bundle.shipping_order;
  if (!shp) return false;
  if (bundle.refund_requests.length > 0) return false;
  if (
    shp.status === 'completed' ||
    shp.status === 'refunded' ||
    shp.status === 'refund_pending' ||
    shp.status === 'refund_rejected' ||
    shp.status === 'topup_in_progress'
  ) {
    return false;
  }
  if (shp.code_rounds.some((r) => r.status === 'verified_success')) {
    return false;
  }
  return (
    shp.queue_pass_status === 'passed_once' ||
    shp.queue_pass_status === 'passed_again'
  );
}

export function canCustomerRequestRefund(
  bundle: CustomerOrderBundle | null
): boolean {
  return getCustomerRefundEligibility(bundle).eligible;
}

export function resolveSupportSourceContext(
  bundle: CustomerOrderBundle | null
): SupportSourceContext {
  if (!bundle) return 'general_store';
  if (bundle.refund_requests.length > 0) return 'refund_dispute';
  const shp = bundle.shipping_order;
  if (!shp) return 'checkout_payment';
  if (
    shp.queue_pass_status === 'passed_once' ||
    shp.queue_pass_status === 'passed_again' ||
    shp.queue_pass_status === 'new_number_requested'
  ) {
    return 'shipping_queue_passed';
  }
  if (
    shp.status === 'awaiting_verification_code' ||
    shp.status === 'verifying_code' ||
    shp.status === 'code_not_verified'
  ) {
    return 'code_verification';
  }
  if (
    shp.status === 'awaiting_account_email' ||
    shp.status === 'verifying_account_email' ||
    shp.status === 'email_not_verified'
  ) {
    return 'email_verification';
  }
  return 'general_store';
}

export function isCustomerOrderTerminal(
  bundle: CustomerOrderBundle | null
): boolean {
  if (!bundle) return false;
  if (bundle.payment_request.status === 'cancelled_by_customer') return true;
  const shp = bundle.shipping_order;
  if (!shp) return false;
  // Keep live sync active while a refund request is pending so Admin decisions appear immediately.
  if (shp.status === 'refund_pending') return false;
  return (
    shp.status === 'completed' ||
    shp.status === 'refunded' ||
    shp.status === 'refund_rejected' ||
    shp.queue_bucket === 'closed'
  );
}

export function isCustomerOrderResumable(
  bundle: CustomerOrderBundle | null
): boolean {
  if (!bundle) return false;
  if (isCustomerOrderTerminal(bundle)) return false;
  const shp = bundle.shipping_order;
  if (shp?.status === 'refund_pending') {
    return true;
  }
  if (bundle.refund_requests.length > 0) return false;
  if (
    shp &&
    (shp.status === 'refunded' || shp.status === 'refund_rejected')
  ) {
    return false;
  }
  return true;
}

export function isCustomerOrderSummaryEnded(
  ord: CustomerOrderSummary
): boolean {
  if (ord.shipping_status === 'refund_pending') return false;
  if (ord.payment_status === 'cancelled_by_customer') return true;
  if (
    ord.shipping_status === 'completed' ||
    ord.shipping_status === 'refunded' ||
    ord.shipping_status === 'refund_rejected'
  ) {
    return true;
  }
  if (ord.queue_bucket === 'closed') return true;
  return false;
}

/**
 * Combines order_sync_signals realtime with lightweight get_customer_order_sync_state
 * change-detection polling and presence heartbeats so customers/guests receive
 * live updates cleanly without polling full order bundles unnecessarily.
 */
export function subscribeCustomerOrderLiveSync(params: {
  orderRef: string;
  accessToken?: string | null;
  hasShippingOrder: boolean;
  hasShippingOrderRef?: { current: boolean };
  isWaitingInQueue?: boolean;
  isWaitingInQueueRef?: { current: boolean };
  relatedEntityIdsRef?: { current: Set<string> };
  isTerminal: boolean;
  onSyncTrigger: () => void;
}): () => void {
  const {
    orderRef,
    accessToken,
    hasShippingOrder,
    hasShippingOrderRef,
    isWaitingInQueue = false,
    isWaitingInQueueRef,
    relatedEntityIdsRef,
    isTerminal,
    onSyncTrigger,
  } = params;

  if (!orderRef.trim() || isTerminal) {
    return () => {};
  }

  let closed = false;
  let checkingSync = false;
  let seededInitial = false;
  let isRealtimeSubscribed = false;
  let lastFingerprint: string | null = null;
  let lastPresencePingAt = 0;
  let signalTimer: number | null = null;
  let queueCheckTimer: number | null = null;
  let pollTimer: number | null = null;
  const client = supabase;

  const isShippingActive = () =>
    hasShippingOrderRef?.current ?? hasShippingOrder;

  const pingPresenceIfNeeded = (force = false) => {
    if (closed || !isShippingActive()) return;
    const now = Date.now();
    if (!force && now - lastPresencePingAt < 10_000) return;
    lastPresencePingAt = now;
    void pingCustomerOrderPresence(orderRef, accessToken).catch(() => {});
  };

  const scheduleSyncTrigger = () => {
    if (closed) return;
    if (signalTimer !== null) {
      window.clearTimeout(signalTimer);
    }
    signalTimer = window.setTimeout(() => {
      signalTimer = null;
      if (!closed) onSyncTrigger();
    }, 120);
  };

  const checkSyncAndNotify = async () => {
    if (closed || checkingSync) return;
    checkingSync = true;
    const isInitialSeed = !seededInitial;
    seededInitial = true;
    try {
      const state = await getCustomerOrderSyncState(orderRef, accessToken);
      if (closed) return;
      if (!state.supported) {
        if (!isInitialSeed) {
          onSyncTrigger();
        }
        return;
      }
      const waitingInQueue = isWaitingInQueueRef?.current ?? isWaitingInQueue;
      if (
        isShippingActive() &&
        waitingInQueue &&
        state.raw &&
        !('queue_position' in state.raw)
      ) {
        if (!isInitialSeed) {
          onSyncTrigger();
        }
        return;
      }
      if (state.fingerprint === null) return;
      if (lastFingerprint === null) {
        lastFingerprint = state.fingerprint;
        return;
      }
      if (state.fingerprint !== lastFingerprint) {
        lastFingerprint = state.fingerprint;
        onSyncTrigger();
      }
    } catch {
      if (!closed && !isInitialSeed) {
        onSyncTrigger();
      }
    } finally {
      checkingSync = false;
    }
  };

  const scheduleQueueSyncCheck = () => {
    if (closed) return;
    if (queueCheckTimer !== null) {
      window.clearTimeout(queueCheckTimer);
    }
    queueCheckTimer = window.setTimeout(() => {
      queueCheckTimer = null;
      if (!closed) {
        void checkSyncAndNotify();
      }
    }, 250);
  };

  const scheduleNextPoll = () => {
    if (closed) return;
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
    }
    const delayMs = isRealtimeSubscribed ? 12_000 : 4_500;
    pollTimer = window.setTimeout(() => {
      pollTimer = null;
      if (closed) return;
      if (document.visibilityState !== 'hidden') {
        void checkSyncAndNotify();
      }
      scheduleNextPoll();
    }, delayMs);
  };

  // Seed initial sync-state fingerprint in the background
  void checkSyncAndNotify();
  scheduleNextPoll();

  // Realtime wake-up on order_sync_signals (scoped to this order's IDs or shipping queue moves when waiting)
  const channel = client
    ? client
        .channel(createRealtimeChannelName('customer-order-sync'))
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'order_sync_signals' },
          (payload) => {
            if (closed) return;
            const row = (payload.new ?? null) as
              | { domain?: string; entity_id?: string }
              | null;
            const entityId = row?.entity_id ? String(row.entity_id) : '';
            const domain = row?.domain ? String(row.domain) : '';

            const matchesOrder =
              Boolean(entityId) &&
              (entityId === orderRef ||
                Boolean(relatedEntityIdsRef?.current.has(entityId)));

            if (matchesOrder) {
              scheduleSyncTrigger();
              return;
            }

            const waitingInQueue = isWaitingInQueueRef?.current ?? isWaitingInQueue;
            if (waitingInQueue && domain === 'shipping') {
              scheduleQueueSyncCheck();
            }
          }
        )
        .subscribe((status) => {
          if (closed) return;
          const nextSubscribed = status === 'SUBSCRIBED';
          if (nextSubscribed !== isRealtimeSubscribed) {
            isRealtimeSubscribed = nextSubscribed;
            scheduleNextPoll();
          }
        })
    : null;

  const handleVisibilityChange = () => {
    if (closed || document.visibilityState !== 'visible') return;
    void checkSyncAndNotify();
    pingPresenceIfNeeded(false);
    scheduleNextPoll();
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  // Presence heartbeat for active shipping orders (checks live shipping ref so channel stays mounted)
  if (isShippingActive()) {
    pingPresenceIfNeeded(true);
  }
  const presenceTimer = window.setInterval(() => {
    if (!closed && document.visibilityState !== 'hidden') {
      pingPresenceIfNeeded(false);
    }
  }, 15_000);

  return () => {
    closed = true;
    if (signalTimer !== null) {
      window.clearTimeout(signalTimer);
      signalTimer = null;
    }
    if (queueCheckTimer !== null) {
      window.clearTimeout(queueCheckTimer);
      queueCheckTimer = null;
    }
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    window.clearInterval(presenceTimer);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (client && channel) {
      void client.removeChannel(channel);
    }
  };
}
