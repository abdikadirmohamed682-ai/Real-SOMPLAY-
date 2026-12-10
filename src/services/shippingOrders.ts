import { requireSupabase, supabase } from '../lib/supabase';
import { createManagedRealtimeSubscription } from './dashboardRealtime';
import type {
  StaffPermissions,
  StorePlatform,
  StoreProductType,
} from '../types/database';
import type { VerifiedSenderSource } from './paymentVerification';

export type ShippingQueueBucket =
  | 'active'
  | 'frozen'
  | 'incomplete'
  | 'support'
  | 'closed';

export type ShippingOrderStatus =
  | 'queued_for_shipping'
  | 'awaiting_account_email'
  | 'verifying_account_email'
  | 'email_not_verified'
  | 'awaiting_verification_code'
  | 'verifying_code'
  | 'code_not_verified'
  | 'topup_in_progress'
  | 'completed'
  | 'frozen_by_staff'
  | 'incomplete_order'
  | 'escalated_to_support'
  | 'refund_pending'
  | 'refunded'
  | 'refund_rejected';

export type EmailVerificationStatus =
  | 'not_submitted'
  | 'pending_employee_check'
  | 'verified_successfully'
  | 'not_verified';

export type QueuePassStatus =
  | 'none'
  | 'passed_once'
  | 'new_number_requested'
  | 'passed_again'
  | 'resolved';

export type CorrectionPhase =
  | 'none'
  | 'initial_hidden_20s'
  | 'window_1_60s'
  | 'window_2_60s'
  | 'final_window_30s'
  | 'expired_awaiting_staff';

export type CorrectionWindowPhase =
  | 'initial_hidden_20s'
  | 'window_1_60s'
  | 'window_2_60s'
  | 'final_window_30s';

export type ShippingQueueAction =
  | 'mark_passed'
  | 'requeue_passed_to_end'
  | 'move_to_frozen'
  | 'move_to_incomplete'
  | 'escalate_to_support'
  | 'resume_to_active';

export type ResumeTargetShippingStatus =
  | 'queued_for_shipping'
  | 'awaiting_account_email'
  | 'awaiting_verification_code'
  | 'topup_in_progress';

export type CodeAttemptVerificationResult =
  | 'pending_employee_review'
  | 'verified_successfully'
  | 'not_verified'
  | 'rejected_expired';

export interface ShippingQueueItem {
  id: string;
  payment_request_id: string;
  daily_order_date: string;
  daily_order_number: number;
  queue_bucket: ShippingQueueBucket;
  queue_position: number | null;
  queue_pass_count: number;
  queue_pass_status: QueuePassStatus;
  status: ShippingOrderStatus;
  product_name: string;
  product_type?: StoreProductType;
  platform: StorePlatform;
  expected_price: number | null;
  email_verification_status: EmailVerificationStatus;
  active_code_round: number;
  total_code_attempts_used: number;
  assigned_employee_id: string | null;
  correction_phase: CorrectionPhase;
  correction_phase_expires_at: string | null;
  timer_expired_flag: boolean;
  queue_entered_at: string;
  created_at: string;
}

export interface ShippingCodeAttemptItem {
  id: string;
  global_attempt_number: number;
  attempt_number_in_round: number;
  submitted_code: string;
  verification_result: CodeAttemptVerificationResult;
  reviewed_at: string | null;
  submitted_at: string;
}

export interface ShippingOrderDetail {
  shipping_order: {
    id: string;
    payment_request_id: string;
    daily_order_date: string;
    daily_order_number: number;
    queue_bucket: ShippingQueueBucket;
    queue_position: number | null;
    status: ShippingOrderStatus;
    customer_email: string | null;
    player_id: string | null;
    email_verification_status: EmailVerificationStatus;
    active_code_round: number;
    total_code_attempts_used: number;
    assigned_employee_id: string | null;
    correction_phase: CorrectionPhase;
    correction_phase_expires_at: string | null;
    timer_expired_flag: boolean;
    staff_internal_note: string;
  };
  payment_summary: {
    product_name: string;
    product_type?: StoreProductType;
    expected_price: number | null;
    wallet_name: string;
    verified_sender_phone_raw: string | null;
    verified_sender_source: VerifiedSenderSource | null;
  };
  code_attempts: ShippingCodeAttemptItem[];
}

export interface ShippingCapabilities {
  canViewQueue: boolean;
  canHandleShipping: boolean;
  canVerifyEmail: boolean;
  canVerifyCode: boolean;
  canViewPaymentPhone: boolean;
  canViewUnassigned: boolean;
  canViewInternalNotes: boolean;
}

export function getShippingCapabilities(
  isAdmin: boolean,
  permissions?: StaffPermissions
): ShippingCapabilities {
  if (isAdmin) {
    return {
      canViewQueue: true,
      canHandleShipping: true,
      canVerifyEmail: true,
      canVerifyCode: true,
      canViewPaymentPhone: true,
      canViewUnassigned: true,
      canViewInternalNotes: true,
    };
  }

  const canHandleShipping = Boolean(
    permissions?.can_handle_shipping === true ||
      permissions?.can_complete_order === true
  );
  const canVerifyEmail = Boolean(permissions?.can_verify_email === true);
  const canVerifyCode = Boolean(permissions?.can_verify_code === true);

  return {
    canViewQueue: canHandleShipping || canVerifyEmail || canVerifyCode,
    canHandleShipping,
    canVerifyEmail,
    canVerifyCode,
    canViewPaymentPhone: Boolean(permissions?.can_verify_payment === true),
    canViewUnassigned: Boolean(permissions?.can_view_unassigned_orders === true),
    canViewInternalNotes: false,
  };
}

export const TOTAL_CORRECTION_CYCLE_SECONDS = 170;

export const CORRECTION_CYCLE_STAGES: Array<{
  phase: CorrectionWindowPhase;
  shortLabel: string;
  label: string;
  durationSeconds: number;
  isHidden: boolean;
}> = [
  {
    phase: 'initial_hidden_20s',
    shortLabel: '20s Hidden',
    label: 'Initial Hidden Delay (20s)',
    durationSeconds: 20,
    isHidden: true,
  },
  {
    phase: 'window_1_60s',
    shortLabel: '60s W1',
    label: 'Correction Window 1 (60s)',
    durationSeconds: 60,
    isHidden: false,
  },
  {
    phase: 'window_2_60s',
    shortLabel: '60s W2',
    label: 'Correction Window 2 (60s)',
    durationSeconds: 60,
    isHidden: false,
  },
  {
    phase: 'final_window_30s',
    shortLabel: '30s Final',
    label: 'Final Correction Window (30s)',
    durationSeconds: 30,
    isHidden: false,
  },
];

export const CODE_ROUND_LIMITS: Record<number, number> = {
  1: 5,
  2: 5,
  3: 2,
};

export const TOTAL_MAX_CODE_ATTEMPTS = 12;

export function isCorrectionWaitingStatus(status: ShippingOrderStatus): boolean {
  return status === 'email_not_verified' || status === 'code_not_verified';
}

export function getAvailableCorrectionWindowPhases(
  currentPhase: CorrectionPhase
): CorrectionWindowPhase[] {
  switch (currentPhase) {
    case 'none':
      return ['initial_hidden_20s'];
    case 'initial_hidden_20s':
      return ['window_1_60s'];
    case 'window_1_60s':
      return ['window_2_60s'];
    case 'window_2_60s':
      return ['final_window_30s'];
    case 'final_window_30s':
    case 'expired_awaiting_staff':
    default:
      return [];
  }
}

export function getNextCorrectionWindowPhase(
  currentPhase: CorrectionPhase
): CorrectionWindowPhase | null {
  return getAvailableCorrectionWindowPhases(currentPhase)[0] ?? null;
}

export interface CorrectionTimerState {
  phase: CorrectionPhase;
  hasTimerContext: boolean;
  isWaitingForCustomer: boolean;
  isHiddenPhase: boolean;
  phaseDurationSeconds: number | null;
  expiresAtMs: number | null;
  remainingSeconds: number | null;
  isExpired: boolean;
  needsServerExpiryFlag: boolean;
  isLateActionBlocked: boolean;
}

export function computeCorrectionTimerState(
  item: Pick<
    ShippingQueueItem,
    | 'status'
    | 'queue_bucket'
    | 'correction_phase'
    | 'correction_phase_expires_at'
    | 'timer_expired_flag'
  >,
  nowMs: number
): CorrectionTimerState {
  const isWaitingForCustomer =
    item.queue_bucket === 'active' && isCorrectionWaitingStatus(item.status);
  const stageMeta = CORRECTION_CYCLE_STAGES.find(
    (s) => s.phase === item.correction_phase
  );
  const expiresAtMs = item.correction_phase_expires_at
    ? new Date(item.correction_phase_expires_at).getTime()
    : null;
  const validExpiresAtMs =
    expiresAtMs !== null && Number.isFinite(expiresAtMs) ? expiresAtMs : null;

  const remainingSeconds =
    validExpiresAtMs !== null
      ? Math.max(0, Math.ceil((validExpiresAtMs - nowMs) / 1000))
      : null;

  const pastDeadline =
    validExpiresAtMs !== null && nowMs >= validExpiresAtMs;

  const isExpired =
    item.timer_expired_flag ||
    item.correction_phase === 'expired_awaiting_staff' ||
    (isWaitingForCustomer && pastDeadline);

  const hasTimerContext =
    item.correction_phase !== 'none' ||
    validExpiresAtMs !== null ||
    item.timer_expired_flag ||
    isWaitingForCustomer;

  const needsServerExpiryFlag =
    isWaitingForCustomer && pastDeadline && !item.timer_expired_flag;

  // Prevent late verification/window-bypass actions after a correction deadline expires
  const isLateActionBlocked = isWaitingForCustomer && isExpired;

  return {
    phase: item.correction_phase,
    hasTimerContext,
    isWaitingForCustomer,
    isHiddenPhase: item.correction_phase === 'initial_hidden_20s',
    phaseDurationSeconds: stageMeta?.durationSeconds ?? null,
    expiresAtMs: validExpiresAtMs,
    remainingSeconds,
    isExpired,
    needsServerExpiryFlag,
    isLateActionBlocked,
  };
}

export interface CodeRoundsSummary {
  activeRound: number;
  roundMaxAttempts: number;
  roundAttemptsUsed: number;
  roundAttemptsRemaining: number;
  totalAttemptsUsed: number;
  totalAttemptsRemaining: number;
  isCurrentRoundExhausted: boolean;
  canOpenNextRound: boolean;
  nextRoundNumber: number | null;
  nextRoundMaxAttempts: number | null;
  all12AttemptsExhausted: boolean;
}

export function computeCodeRoundsSummary(
  item: Pick<
    ShippingQueueItem,
    | 'queue_bucket'
    | 'status'
    | 'email_verification_status'
    | 'active_code_round'
    | 'total_code_attempts_used'
  >,
  attempts?: ShippingCodeAttemptItem[]
): CodeRoundsSummary {
  const activeRound = item.active_code_round;
  const totalUsed = item.total_code_attempts_used;
  const totalRemaining = Math.max(0, TOTAL_MAX_CODE_ATTEMPTS - totalUsed);
  const roundMaxAttempts = CODE_ROUND_LIMITS[activeRound] ?? 0;

  let roundAttemptsUsed = 0;
  if (activeRound === 1) {
    roundAttemptsUsed = Math.min(5, totalUsed);
  } else if (activeRound === 2) {
    roundAttemptsUsed = Math.min(5, Math.max(0, totalUsed - 5));
  } else if (activeRound === 3) {
    roundAttemptsUsed = Math.min(2, Math.max(0, totalUsed - 10));
  }

  // If detailed code attempts are loaded, verify there is no pending review in the round
  const hasPendingAttempt = Boolean(
    attempts?.some((a) => a.verification_result === 'pending_employee_review')
  );

  const roundAttemptsRemaining = Math.max(
    0,
    roundMaxAttempts - roundAttemptsUsed
  );

  const isCurrentRoundExhausted =
    activeRound >= 1 &&
    roundMaxAttempts > 0 &&
    roundAttemptsUsed >= roundMaxAttempts &&
    !hasPendingAttempt &&
    item.status === 'code_not_verified';

  const canOpenNextRound =
    item.queue_bucket === 'active' &&
    item.email_verification_status === 'verified_successfully' &&
    activeRound >= 1 &&
    activeRound < 3 &&
    isCurrentRoundExhausted;

  const nextRoundNumber =
    activeRound >= 1 && activeRound < 3 ? activeRound + 1 : null;
  const nextRoundMaxAttempts =
    nextRoundNumber !== null ? CODE_ROUND_LIMITS[nextRoundNumber] ?? null : null;

  const all12AttemptsExhausted =
    activeRound >= 3 &&
    totalUsed >= TOTAL_MAX_CODE_ATTEMPTS &&
    !hasPendingAttempt &&
    item.status === 'code_not_verified';

  return {
    activeRound,
    roundMaxAttempts,
    roundAttemptsUsed,
    roundAttemptsRemaining,
    totalAttemptsUsed: totalUsed,
    totalAttemptsRemaining: totalRemaining,
    isCurrentRoundExhausted,
    canOpenNextRound,
    nextRoundNumber,
    nextRoundMaxAttempts,
    all12AttemptsExhausted,
  };
}

export const STAFF_MAX_CODE_ATTEMPTS = 3;

export const STAFF_CODE_ATTEMPT_WINDOWS: Array<{
  attempt: 1 | 2 | 3;
  label: string;
  durationLabel: string;
  durationSeconds: number;
}> = [
  {
    attempt: 1,
    label: 'Attempt 1',
    durationLabel: '5:00',
    durationSeconds: 300,
  },
  {
    attempt: 2,
    label: 'Attempt 2',
    durationLabel: '5:00',
    durationSeconds: 300,
  },
  {
    attempt: 3,
    label: 'Attempt 3',
    durationLabel: '2:00',
    durationSeconds: 120,
  },
];

export interface StaffVerificationStageItem {
  attempt: 1 | 2 | 3;
  label: string;
  durationLabel: string;
  state: 'done_failed' | 'verified' | 'active_pending' | 'active_waiting' | 'upcoming';
}

export interface StaffVerificationFlowSummary {
  activeAttempt: 1 | 2 | 3;
  attemptsUsed: number;
  failedAttemptsCount: number;
  hasPendingAttempt: boolean;
  isCodeVerified: boolean;
  isThreeAttemptsExhausted: boolean;
  canReviewPendingCode: boolean;
  currentWindowLabel: string;
  stages: StaffVerificationStageItem[];
}

export function computeStaffVerificationFlowSummary(
  item: Pick<
    ShippingQueueItem,
    | 'queue_bucket'
    | 'status'
    | 'email_verification_status'
    | 'active_code_round'
    | 'total_code_attempts_used'
  >,
  attempts?: ShippingCodeAttemptItem[]
): StaffVerificationFlowSummary {
  const hasPendingAttempt =
    item.status === 'verifying_code' ||
    Boolean(
      attempts?.some((a) => a.verification_result === 'pending_employee_review')
    );

  const isCodeVerified =
    item.status === 'topup_in_progress' ||
    item.status === 'completed' ||
    Boolean(
      attempts?.some((a) => a.verification_result === 'verified_successfully')
    );

  const rawUsed = Math.max(0, item.total_code_attempts_used);
  const failedAttemptsCount = Math.max(
    0,
    hasPendingAttempt ? rawUsed - 1 : rawUsed
  );

  const isThreeAttemptsExhausted = Boolean(
    !isCodeVerified &&
      !hasPendingAttempt &&
      failedAttemptsCount >= STAFF_MAX_CODE_ATTEMPTS
  );

  const activeAttempt: 1 | 2 | 3 =
    failedAttemptsCount >= 2 || (hasPendingAttempt && rawUsed >= 3)
      ? 3
      : failedAttemptsCount === 1 || (hasPendingAttempt && rawUsed === 2)
        ? 2
        : 1;

  const canReviewPendingCode = Boolean(
    item.queue_bucket === 'active' &&
      item.status === 'verifying_code' &&
      !isThreeAttemptsExhausted &&
      rawUsed <= STAFF_MAX_CODE_ATTEMPTS
  );

  const activeMeta =
    STAFF_CODE_ATTEMPT_WINDOWS.find((w) => w.attempt === activeAttempt) ??
    STAFF_CODE_ATTEMPT_WINDOWS[0];

  const currentWindowLabel = isCodeVerified
    ? 'Verified'
    : isThreeAttemptsExhausted
      ? 'Exhausted (3/3)'
      : `${activeMeta.label} · ${activeMeta.durationLabel}`;

  const stages: StaffVerificationStageItem[] = STAFF_CODE_ATTEMPT_WINDOWS.map(
    (win) => {
      let state: StaffVerificationStageItem['state'] = 'upcoming';
      if (isCodeVerified && win.attempt === activeAttempt) {
        state = 'verified';
      } else if (win.attempt <= failedAttemptsCount) {
        state = 'done_failed';
      } else if (isThreeAttemptsExhausted) {
        state = 'done_failed';
      } else if (win.attempt === activeAttempt) {
        state = hasPendingAttempt ? 'active_pending' : 'active_waiting';
      }
      return {
        attempt: win.attempt,
        label: win.label,
        durationLabel: win.durationLabel,
        state,
      };
    }
  );

  return {
    activeAttempt,
    attemptsUsed: Math.min(STAFF_MAX_CODE_ATTEMPTS, rawUsed),
    failedAttemptsCount: Math.min(
      STAFF_MAX_CODE_ATTEMPTS,
      failedAttemptsCount
    ),
    hasPendingAttempt,
    isCodeVerified,
    isThreeAttemptsExhausted,
    canReviewPendingCode,
    currentWindowLabel,
    stages,
  };
}

function normalizeQueueItem(raw: Record<string, unknown>): ShippingQueueItem {
  return {
    id: String(raw.id ?? ''),
    payment_request_id: String(raw.payment_request_id ?? ''),
    daily_order_date: String(raw.daily_order_date ?? ''),
    daily_order_number: Number(raw.daily_order_number ?? 0),
    queue_bucket: (raw.queue_bucket as ShippingQueueBucket) ?? 'active',
    queue_position:
      raw.queue_position !== null && raw.queue_position !== undefined
        ? Number(raw.queue_position)
        : null,
    queue_pass_count: Number(raw.queue_pass_count ?? 0),
    queue_pass_status: (raw.queue_pass_status as QueuePassStatus) ?? 'none',
    status: (raw.status as ShippingOrderStatus) ?? 'queued_for_shipping',
    product_name: String(raw.product_name ?? ''),
    product_type: raw.product_type
      ? (raw.product_type as StoreProductType)
      : undefined,
    platform: (raw.platform as StorePlatform) ?? 'android',
    expected_price:
      raw.expected_price !== null &&
      raw.expected_price !== undefined &&
      Number.isFinite(Number(raw.expected_price))
        ? Number(raw.expected_price)
        : null,
    email_verification_status:
      (raw.email_verification_status as EmailVerificationStatus) ??
      'not_submitted',
    active_code_round: Number(raw.active_code_round ?? 0),
    total_code_attempts_used: Number(raw.total_code_attempts_used ?? 0),
    assigned_employee_id: raw.assigned_employee_id
      ? String(raw.assigned_employee_id)
      : null,
    correction_phase: (raw.correction_phase as CorrectionPhase) ?? 'none',
    correction_phase_expires_at: raw.correction_phase_expires_at
      ? String(raw.correction_phase_expires_at)
      : null,
    timer_expired_flag: Boolean(raw.timer_expired_flag),
    queue_entered_at: String(raw.queue_entered_at ?? ''),
    created_at: String(raw.created_at ?? ''),
  };
}

function normalizeOrderDetail(
  raw: Record<string, unknown>
): ShippingOrderDetail {
  const shp = (raw.shipping_order ?? {}) as Record<string, unknown>;
  const pay = (raw.payment_summary ?? {}) as Record<string, unknown>;
  const attempts = Array.isArray(raw.code_attempts) ? raw.code_attempts : [];

  return {
    shipping_order: {
      id: String(shp.id ?? ''),
      payment_request_id: String(shp.payment_request_id ?? ''),
      daily_order_date: String(shp.daily_order_date ?? ''),
      daily_order_number: Number(shp.daily_order_number ?? 0),
      queue_bucket: (shp.queue_bucket as ShippingQueueBucket) ?? 'active',
      queue_position:
        shp.queue_position !== null && shp.queue_position !== undefined
          ? Number(shp.queue_position)
          : null,
      status: (shp.status as ShippingOrderStatus) ?? 'queued_for_shipping',
      customer_email: shp.customer_email ? String(shp.customer_email) : null,
      player_id: shp.player_id ? String(shp.player_id) : null,
      email_verification_status:
        (shp.email_verification_status as EmailVerificationStatus) ??
        'not_submitted',
      active_code_round: Number(shp.active_code_round ?? 0),
      total_code_attempts_used: Number(shp.total_code_attempts_used ?? 0),
      assigned_employee_id: shp.assigned_employee_id
        ? String(shp.assigned_employee_id)
        : null,
      correction_phase: (shp.correction_phase as CorrectionPhase) ?? 'none',
      correction_phase_expires_at: shp.correction_phase_expires_at
        ? String(shp.correction_phase_expires_at)
        : null,
      timer_expired_flag: Boolean(shp.timer_expired_flag),
      staff_internal_note:
        shp.staff_internal_note !== null &&
        shp.staff_internal_note !== undefined
          ? String(shp.staff_internal_note)
          : '',
    },
    payment_summary: {
      product_name: String(pay.product_name ?? ''),
      product_type: pay.product_type
        ? (pay.product_type as StoreProductType)
        : undefined,
      expected_price:
        pay.expected_price !== null &&
        pay.expected_price !== undefined &&
        Number.isFinite(Number(pay.expected_price))
          ? Number(pay.expected_price)
          : null,
      wallet_name:
        pay.wallet_name !== null && pay.wallet_name !== undefined
          ? String(pay.wallet_name)
          : '',
      verified_sender_phone_raw: pay.verified_sender_phone_raw
        ? String(pay.verified_sender_phone_raw)
        : null,
      verified_sender_source: pay.verified_sender_source
        ? (pay.verified_sender_source as VerifiedSenderSource)
        : null,
    },
    code_attempts: attempts.map((item) => {
      const a = item as Record<string, unknown>;
      return {
        id: String(a.id ?? ''),
        global_attempt_number: Number(a.global_attempt_number ?? 0),
        attempt_number_in_round: Number(a.attempt_number_in_round ?? 0),
        submitted_code: String(a.submitted_code ?? ''),
        verification_result:
          (a.verification_result as CodeAttemptVerificationResult) ??
          'pending_employee_review',
        reviewed_at: a.reviewed_at ? String(a.reviewed_at) : null,
        submitted_at: String(a.submitted_at ?? ''),
      };
    }),
  };
}

export function toReadableShippingError(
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
      return 'You do not have permission to access this Shipping Queue action or order.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'Shipping RPC is unavailable in Supabase. Ensure Migration 011 and the 5-function repair script are applied.';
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

export async function listShippingQueue(options?: {
  bucket?: ShippingQueueBucket | null;
  limit?: number;
}): Promise<ShippingQueueItem[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_list_shipping_queue', {
    p_bucket: options?.bucket ?? 'active',
    p_limit: options?.limit ?? 150,
  });

  if (error) throw error;

  const list = Array.isArray(data) ? data : [];
  return list
    .map((item) => normalizeQueueItem(item as Record<string, unknown>))
    .sort((a, b) => {
      const enteredDiff =
        new Date(a.queue_entered_at).getTime() -
        new Date(b.queue_entered_at).getTime();
      if (enteredDiff !== 0) return enteredDiff;
      const createdDiff =
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (createdDiff !== 0) return createdDiff;
      return a.id.localeCompare(b.id);
    });
}

export async function getShippingOrderDetail(
  shippingOrderId: string
): Promise<ShippingOrderDetail | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_get_shipping_order_detail', {
    p_shipping_order_id: shippingOrderId,
  });

  if (error) throw error;
  if (!data || typeof data !== 'object') return null;

  return normalizeOrderDetail(data as Record<string, unknown>);
}

export async function claimOrExitShippingOrder(params: {
  shippingOrderId: string;
  action: 'claim' | 'exit';
}): Promise<{ shipping_order_id: string; assigned_employee_id: string | null }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'staff_claim_or_exit_shipping_order',
    {
      p_shipping_order_id: params.shippingOrderId,
      p_action: params.action,
    }
  );

  if (error) throw error;
  return data as {
    shipping_order_id: string;
    assigned_employee_id: string | null;
  };
}

export async function verifyCustomerEmail(params: {
  shippingOrderId: string;
  decision: 'verified_successfully' | 'not_verified';
  note?: string;
}): Promise<{ shipping_order_id: string; status: ShippingOrderStatus }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_verify_customer_email', {
    p_shipping_order_id: params.shippingOrderId,
    p_decision: params.decision,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as { shipping_order_id: string; status: ShippingOrderStatus };
}

export async function verifyCodeAttempt(params: {
  shippingOrderId: string;
  decision: 'verified_successfully' | 'not_verified';
  note?: string;
}): Promise<{
  shipping_order_id: string;
  status: ShippingOrderStatus;
  round_status: string;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_verify_code_attempt', {
    p_shipping_order_id: params.shippingOrderId,
    p_decision: params.decision,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as {
    shipping_order_id: string;
    status: ShippingOrderStatus;
    round_status: string;
  };
}

export async function openNextCodeRound(params: {
  shippingOrderId: string;
  note?: string;
}): Promise<{
  shipping_order_id: string;
  active_code_round: number;
  max_attempts: number;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_open_next_code_round', {
    p_shipping_order_id: params.shippingOrderId,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as {
    shipping_order_id: string;
    active_code_round: number;
    max_attempts: number;
  };
}

export async function setCorrectionWindow(params: {
  shippingOrderId: string;
  phase: CorrectionWindowPhase;
}): Promise<{
  shipping_order_id: string;
  correction_phase: CorrectionPhase;
  expires_at: string;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_set_correction_window', {
    p_shipping_order_id: params.shippingOrderId,
    p_phase: params.phase,
  });

  if (error) throw error;
  return data as {
    shipping_order_id: string;
    correction_phase: CorrectionPhase;
    expires_at: string;
  };
}

export async function flagExpiredCorrectionTimer(
  shippingOrderId: string
): Promise<{
  shipping_order_id: string;
  timer_expired_flag: boolean;
  changed?: boolean;
  correction_phase?: CorrectionPhase;
  status: ShippingOrderStatus;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('flag_expired_correction_timer', {
    p_shipping_order_id: shippingOrderId,
  });

  if (error) throw error;
  return data as {
    shipping_order_id: string;
    timer_expired_flag: boolean;
    changed?: boolean;
    correction_phase?: CorrectionPhase;
    status: ShippingOrderStatus;
  };
}

export async function manageShippingQueue(params: {
  shippingOrderId: string;
  action: ShippingQueueAction;
  resumeToStatus?: ResumeTargetShippingStatus | null;
  note?: string;
}): Promise<{
  shipping_order_id: string;
  daily_order_date: string;
  daily_order_number: number;
  queue_bucket: ShippingQueueBucket;
  status: ShippingOrderStatus;
  queue_entered_at: string;
}> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_manage_shipping_queue', {
    p_shipping_order_id: params.shippingOrderId,
    p_action: params.action,
    p_resume_to_status: params.resumeToStatus ?? null,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as {
    shipping_order_id: string;
    daily_order_date: string;
    daily_order_number: number;
    queue_bucket: ShippingQueueBucket;
    status: ShippingOrderStatus;
    queue_entered_at: string;
  };
}

export async function completeShippingOrder(params: {
  shippingOrderId: string;
  note?: string;
}): Promise<{ shipping_order_id: string; status: string }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_complete_shipping_order', {
    p_shipping_order_id: params.shippingOrderId,
    p_note: params.note?.trim() ?? '',
  });

  if (error) throw error;
  return data as { shipping_order_id: string; status: string };
}

const shippingSyncListeners = new Set<() => void>();
let disposeShippingSyncChannel: (() => void) | null = null;
let shippingSyncDebounceTimer: number | null = null;

export function subscribeToShippingSyncSignals(
  onSignal: () => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  shippingSyncListeners.add(onSignal);

  if (!disposeShippingSyncChannel) {
    disposeShippingSyncChannel = createManagedRealtimeSubscription(
      'shipping-sync-signals',
      (channel) =>
        channel.on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'order_sync_signals',
            filter: 'domain=eq.shipping',
          },
          () => {
            if (shippingSyncDebounceTimer !== null) {
              window.clearTimeout(shippingSyncDebounceTimer);
            }
            shippingSyncDebounceTimer = window.setTimeout(() => {
              shippingSyncDebounceTimer = null;
              for (const listener of Array.from(shippingSyncListeners)) {
                listener();
              }
            }, 220);
          }
        )
    );
  }

  return () => {
    shippingSyncListeners.delete(onSignal);
    if (shippingSyncListeners.size === 0) {
      if (shippingSyncDebounceTimer !== null) {
        window.clearTimeout(shippingSyncDebounceTimer);
        shippingSyncDebounceTimer = null;
      }
      if (disposeShippingSyncChannel) {
        disposeShippingSyncChannel();
        disposeShippingSyncChannel = null;
      }
    }
  };
}
