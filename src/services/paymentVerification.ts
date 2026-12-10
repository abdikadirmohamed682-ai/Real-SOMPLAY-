import { requireSupabase, supabase } from '../lib/supabase';
import { createManagedRealtimeSubscription } from './dashboardRealtime';
import type { StorePlatform, StoreProductType } from '../types/database';

export type PaymentRequestStatus =
  | 'pending_verification'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'cancelled_by_customer';

export type VerifiedSenderSource =
  | 'unverified'
  | 'employee_verified'
  | 'admin_corrected'
  | 'legacy_unverified';

export interface PaymentVerificationRequest {
  id: string;
  legacy_store_order_id: string | null;
  product_name: string;
  product_type: StoreProductType;
  platform: StorePlatform;
  expected_price: number;
  wallet_id: 'golis_sahal' | 'hormuud_evc' | 'zaad_dollar' | string;
  wallet_name: string;
  receiving_number: string;
  sender_phone_raw: string;
  verified_sender_phone_raw: string | null;
  verified_sender_source: VerifiedSenderSource;
  transfer_reference: string | null;
  customer_note: string;
  status: PaymentRequestStatus;
  rejection_reason: string;
  verified_at: string | null;
  created_at: string;
  verified_by?: string | null;
  verified_by_name?: string | null;
}

export interface ApprovePaymentResult {
  payment_request_id: string;
  shipping_order_id: string;
  daily_order_date: string;
  daily_order_number: number;
  idempotent_replay: boolean;
}

export interface RejectPaymentResult {
  payment_request_id: string;
  status: string;
}

export interface VerifyLegacySenderResult {
  payment_request_id: string;
  verified_sender_phone_raw: string;
}

export interface CorrectVerifiedSenderResult {
  payment_request_id: string;
  verified_sender_phone_raw: string;
  verified_sender_source: string;
}

function normalizePaymentRequest(
  raw: Record<string, unknown>
): PaymentVerificationRequest {
  return {
    id: String(raw.id ?? ''),
    legacy_store_order_id: raw.legacy_store_order_id
      ? String(raw.legacy_store_order_id)
      : null,
    product_name: String(raw.product_name ?? ''),
    product_type: (raw.product_type as StoreProductType) ?? 'coins',
    platform: (raw.platform as StorePlatform) ?? 'android',
    expected_price: Number(raw.expected_price ?? 0),
    wallet_id: String(raw.wallet_id ?? ''),
    wallet_name: String(raw.wallet_name ?? ''),
    receiving_number: String(raw.receiving_number ?? ''),
    sender_phone_raw: String(raw.sender_phone_raw ?? ''),
    verified_sender_phone_raw: raw.verified_sender_phone_raw
      ? String(raw.verified_sender_phone_raw)
      : null,
    verified_sender_source:
      (raw.verified_sender_source as VerifiedSenderSource) ?? 'unverified',
    transfer_reference: raw.transfer_reference
      ? String(raw.transfer_reference)
      : null,
    customer_note: String(raw.customer_note ?? ''),
    status: (raw.status as PaymentRequestStatus) ?? 'pending_verification',
    rejection_reason: String(raw.rejection_reason ?? ''),
    verified_at: raw.verified_at ? String(raw.verified_at) : null,
    created_at: String(raw.created_at ?? ''),
    verified_by: raw.verified_by ? String(raw.verified_by) : null,
    verified_by_name: raw.verified_by_name
      ? String(raw.verified_by_name)
      : null,
  };
}

export function toReadablePaymentError(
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

    if (code === '42501') {
      return 'You are not authorized to access Payment Verification Queue.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'Payment verification RPC is unavailable in Supabase. Ensure Migration 011 and the 5-function repair script are applied.';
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

export async function listPaymentVerificationRequests(options?: {
  status?: PaymentRequestStatus | null;
  limit?: number;
}): Promise<PaymentVerificationRequest[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_list_payment_requests', {
    p_status: options?.status ?? null,
    p_limit: options?.limit ?? 150,
  });

  if (error) throw error;

  const list = Array.isArray(data) ? data : [];
  return list
    .map((item) => normalizePaymentRequest(item as Record<string, unknown>))
    .sort((a, b) => {
      const timeDiff =
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });
}

export async function approvePaymentVerificationRequest(params: {
  paymentRequestId: string;
  verifiedSenderPhone?: string;
  note?: string;
}): Promise<ApprovePaymentResult> {
  const cleanPhone = (params.verifiedSenderPhone ?? '').trim();

  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_process_payment_request', {
    p_payment_request_id: params.paymentRequestId,
    p_action: 'approve',
    p_verified_sender_phone: cleanPhone,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as ApprovePaymentResult;
}

export async function rejectPaymentVerificationRequest(params: {
  paymentRequestId: string;
  reason: string;
}): Promise<RejectPaymentResult> {
  const cleanReason = params.reason.trim();
  if (!cleanReason) {
    throw new Error('A rejection reason is required.');
  }

  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_process_payment_request', {
    p_payment_request_id: params.paymentRequestId,
    p_action: 'reject',
    p_verified_sender_phone: null,
    p_note: cleanReason,
  });

  if (error) throw error;
  return data as RejectPaymentResult;
}

export async function verifyLegacyPaymentSenderPhone(params: {
  paymentRequestId: string;
  verifiedSenderPhone: string;
  note?: string;
}): Promise<VerifyLegacySenderResult> {
  const cleanPhone = params.verifiedSenderPhone.trim();
  const digitsOnly = cleanPhone.replace(/\D/g, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 15 || cleanPhone.length > 30) {
    throw new Error(
      'Enter a valid verified sender phone number (7–15 digits).'
    );
  }

  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'staff_verify_legacy_prq_sender_phone',
    {
      p_payment_request_id: params.paymentRequestId,
      p_verified_sender_phone: cleanPhone,
      p_note: params.note?.trim() ?? '',
    }
  );

  if (error) throw error;
  return data as VerifyLegacySenderResult;
}

export async function correctVerifiedSenderPhone(params: {
  paymentRequestId: string;
  newVerifiedSenderPhone: string;
  reason: string;
}): Promise<CorrectVerifiedSenderResult> {
  const cleanPhone = params.newVerifiedSenderPhone.trim();
  const digitsOnly = cleanPhone.replace(/\D/g, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 15 || cleanPhone.length > 30) {
    throw new Error(
      'Enter a valid verified sender phone number (7–15 digits).'
    );
  }
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 5) {
    throw new Error(
      'Enter an audit reason of at least 5 characters for changing a locked sender phone.'
    );
  }

  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'admin_correct_verified_sender_phone',
    {
      p_payment_request_id: params.paymentRequestId,
      p_new_verified_sender_phone: cleanPhone,
      p_reason: cleanReason,
    }
  );

  if (error) throw error;
  return data as CorrectVerifiedSenderResult;
}

export async function pingStaffPresence(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.rpc('staff_ping_presence');
  } catch {
    // Non-blocking presence ping
  }
}

const paymentSyncListeners = new Set<() => void>();
let disposePaymentSyncChannel: (() => void) | null = null;
let paymentSyncDebounceTimer: number | null = null;

export function subscribeToPaymentSyncSignals(
  onSignal: () => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  paymentSyncListeners.add(onSignal);

  if (!disposePaymentSyncChannel) {
    disposePaymentSyncChannel = createManagedRealtimeSubscription(
      'payment-sync-signals',
      (channel) =>
        channel.on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'order_sync_signals',
            filter: 'domain=eq.payment',
          },
          () => {
            if (paymentSyncDebounceTimer !== null) {
              window.clearTimeout(paymentSyncDebounceTimer);
            }
            paymentSyncDebounceTimer = window.setTimeout(() => {
              paymentSyncDebounceTimer = null;
              for (const listener of Array.from(paymentSyncListeners)) {
                listener();
              }
            }, 220);
          }
        )
    );
  }

  return () => {
    paymentSyncListeners.delete(onSignal);
    if (paymentSyncListeners.size === 0) {
      if (paymentSyncDebounceTimer !== null) {
        window.clearTimeout(paymentSyncDebounceTimer);
        paymentSyncDebounceTimer = null;
      }
      if (disposePaymentSyncChannel) {
        disposePaymentSyncChannel();
        disposePaymentSyncChannel = null;
      }
    }
  };
}
