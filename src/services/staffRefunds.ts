import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type { StaffPermissions } from '../types/database';

export type RefundRequestStatus =
  | 'pending_review'
  | 'escalated_mismatch_review'
  | 'approved_for_manual_payout'
  | 'rejected'
  | 'refund_confirmed_completed'
  | 'refund_failed';

export type RefundPhoneMatchStatus =
  | 'matched'
  | 'mismatch'
  | 'unverified_original_sender';

export type RefundSourceTrigger =
  | 'customer_verification_failed'
  | 'customer_queue_passed'
  | 'customer_after_payment'
  | 'customer_after_second_queue_pass'
  | 'employee_escalation'
  | 'support_escalation'
  | 'legacy_010_backfill';

export type RefundReviewAction =
  | 'approve_for_manual_payout'
  | 'admin_override_mismatch_approve'
  | 'reject';

export type RefundConfirmAction = 'confirm_completed' | 'mark_failed';

export type AdminRefundDecision = 'completed' | 'rejected';

export interface StaffRefundRequest {
  id: string;
  payment_request_id: string;
  shipping_order_id: string | null;
  verified_original_sender_raw: string | null;
  claimed_sender_phone_raw: string | null;
  phone_match_status: RefundPhoneMatchStatus;
  refund_amount: number | null;
  source_trigger: RefundSourceTrigger;
  customer_reason: string;
  review_note: string;
  confirmation_note: string;
  status: RefundRequestStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  payout_reference: string | null;
  created_at: string;
  product_name: string | null;
  product_type: string | null;
  platform: string | null;
  wallet_name: string | null;
  customer_email: string | null;
  player_id: string | null;
  customer_username: string | null;
  customer_full_name: string | null;
}

export interface RefundCapabilities {
  canViewRefunds: boolean;
  canReviewRefund: boolean;
  canConfirmRefund: boolean;
  canViewPaymentDetails: boolean;
  canOverrideMismatch: boolean;
}

export function getRefundCapabilities(
  isAdmin: boolean,
  _permissions?: StaffPermissions
): RefundCapabilities {
  if (isAdmin) {
    return {
      canViewRefunds: true,
      canReviewRefund: true,
      canConfirmRefund: true,
      canViewPaymentDetails: true,
      canOverrideMismatch: true,
    };
  }

  return {
    canViewRefunds: false,
    canReviewRefund: false,
    canConfirmRefund: false,
    canViewPaymentDetails: false,
    canOverrideMismatch: false,
  };
}

function normalizeRefundRequest(
  raw: Record<string, unknown>
): StaffRefundRequest {
  const parsedAmount =
    raw.refund_amount !== null &&
    raw.refund_amount !== undefined &&
    Number.isFinite(Number(raw.refund_amount))
      ? Number(raw.refund_amount)
      : null;

  return {
    id: String(raw.id ?? ''),
    payment_request_id: String(raw.payment_request_id ?? ''),
    shipping_order_id: raw.shipping_order_id
      ? String(raw.shipping_order_id)
      : null,
    verified_original_sender_raw: raw.verified_original_sender_raw
      ? String(raw.verified_original_sender_raw)
      : null,
    claimed_sender_phone_raw: raw.claimed_sender_phone_raw
      ? String(raw.claimed_sender_phone_raw)
      : null,
    phone_match_status:
      (raw.phone_match_status as RefundPhoneMatchStatus) ??
      'unverified_original_sender',
    refund_amount: parsedAmount,
    source_trigger:
      (raw.source_trigger as RefundSourceTrigger) ?? 'customer_after_payment',
    customer_reason:
      raw.customer_reason !== null && raw.customer_reason !== undefined
        ? String(raw.customer_reason)
        : '',
    review_note:
      raw.review_note !== null && raw.review_note !== undefined
        ? String(raw.review_note)
        : '',
    confirmation_note:
      raw.confirmation_note !== null && raw.confirmation_note !== undefined
        ? String(raw.confirmation_note)
        : '',
    status: (raw.status as RefundRequestStatus) ?? 'pending_review',
    reviewed_by: raw.reviewed_by ? String(raw.reviewed_by) : null,
    reviewed_at: raw.reviewed_at ? String(raw.reviewed_at) : null,
    confirmed_by: raw.confirmed_by ? String(raw.confirmed_by) : null,
    confirmed_at: raw.confirmed_at ? String(raw.confirmed_at) : null,
    payout_reference: raw.payout_reference
      ? String(raw.payout_reference)
      : null,
    created_at: String(raw.created_at ?? ''),
    product_name: raw.product_name ? String(raw.product_name) : null,
    product_type: raw.product_type ? String(raw.product_type) : null,
    platform: raw.platform ? String(raw.platform) : null,
    wallet_name: raw.wallet_name ? String(raw.wallet_name) : null,
    customer_email: raw.customer_email ? String(raw.customer_email) : null,
    player_id: raw.player_id ? String(raw.player_id) : null,
    customer_username: raw.customer_username
      ? String(raw.customer_username)
      : null,
    customer_full_name: raw.customer_full_name
      ? String(raw.customer_full_name)
      : null,
  };
}

export function toReadableRefundError(err: unknown, fallback: string): string {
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
      return 'You do not have permission to access Refund Requests.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'Refund Requests RPC is unavailable in Supabase. Ensure the order management migration is applied.';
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

export async function listStaffRefundRequests(options?: {
  status?: RefundRequestStatus | null;
  limit?: number;
}): Promise<StaffRefundRequest[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_list_refund_requests', {
    p_status: options?.status ?? null,
    p_limit: options?.limit ?? 150,
  });

  if (error) throw error;
  const list = Array.isArray(data) ? data : [];
  return list.map((item) =>
    normalizeRefundRequest(item as Record<string, unknown>)
  );
}

export async function reviewStaffRefundRequest(params: {
  refundId: string;
  action: RefundReviewAction;
  note?: string;
}): Promise<{
  refund_id: string;
  status: RefundRequestStatus;
  payout_destination_only?: string | null;
}> {
  const cleanNote = params.note?.trim() ?? '';
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_review_refund', {
    p_refund_id: params.refundId,
    p_action: params.action,
    p_note: cleanNote,
  });

  if (error) throw error;
  return data as {
    refund_id: string;
    status: RefundRequestStatus;
    payout_destination_only?: string | null;
  };
}

export async function confirmStaffRefundPayout(params: {
  refundId: string;
  action: RefundConfirmAction;
  payoutReference?: string;
  note?: string;
}): Promise<{
  refund_id: string;
  status: RefundRequestStatus;
  paid_to_verified_original_sender?: string | null;
}> {
  const cleanRef = params.payoutReference?.trim() ?? '';
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_confirm_refund_payout', {
    p_refund_id: params.refundId,
    p_action: params.action,
    p_payout_reference: cleanRef,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as {
    refund_id: string;
    status: RefundRequestStatus;
    paid_to_verified_original_sender?: string | null;
  };
}

export async function adminDecideRefundRequest(params: {
  refundId: string;
  decision: AdminRefundDecision;
  note?: string;
}): Promise<{
  refund_id: string;
  status: RefundRequestStatus;
  shipping_status: string;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_decide_refund_request', {
    p_refund_id: params.refundId,
    p_decision: params.decision,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as {
    refund_id: string;
    status: RefundRequestStatus;
    shipping_status: string;
  };
}

const refundSyncListeners = new Set<() => void>();
let refundSyncChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null =
  null;
let refundSyncDebounceTimer: number | null = null;

export function subscribeToRefundSyncSignals(onSignal: () => void): () => void {
  const client = supabase;
  if (!client) return () => {};

  refundSyncListeners.add(onSignal);

  if (!refundSyncChannel) {
    refundSyncChannel = client
      .channel(createRealtimeChannelName('refund-sync-signals'))
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'order_sync_signals',
          filter: 'domain=eq.refund',
        },
        () => {
          if (refundSyncDebounceTimer !== null) {
            window.clearTimeout(refundSyncDebounceTimer);
          }
          refundSyncDebounceTimer = window.setTimeout(() => {
            refundSyncDebounceTimer = null;
            for (const listener of Array.from(refundSyncListeners)) {
              listener();
            }
          }, 250);
        }
      )
      .subscribe();
  }

  return () => {
    refundSyncListeners.delete(onSignal);
    if (refundSyncListeners.size === 0) {
      if (refundSyncDebounceTimer !== null) {
        window.clearTimeout(refundSyncDebounceTimer);
        refundSyncDebounceTimer = null;
      }
      if (refundSyncChannel) {
        void client.removeChannel(refundSyncChannel);
        refundSyncChannel = null;
      }
    }
  };
}
