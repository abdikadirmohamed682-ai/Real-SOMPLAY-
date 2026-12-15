import type {
  CustomerOrderBundle,
  CustomerShippingOrder,
} from './customerOrders';

export const MAX_ACCOUNT_DETAIL_SUBMISSIONS = 3;
export const MAX_CODE_ATTEMPTS = 3;

export const CODE_ATTEMPT_1_DURATION_SECONDS = 5 * 60; // 5 minutes
export const CODE_ATTEMPT_2_DURATION_SECONDS = 5 * 60; // 5 minutes
export const CODE_ATTEMPT_3_DURATION_SECONDS = 2 * 60; // 2 minutes
export const POST_EDIT_WAITING_DURATION_SECONDS = 5 * 60; // 5 minutes
export const POST_EDIT_CODE_DURATION_SECONDS = 2 * 60; // 2 minutes

export type VerificationStageTimerKey =
  | 'code_attempt_1'
  | 'code_attempt_2'
  | 'code_attempt_3'
  | 'post_edit_waiting'
  | 'post_edit_code';

export interface PersistedStageTimer {
  key: VerificationStageTimerKey;
  durationSeconds: number;
  startedAtMs: number;
  expiresAtMs: number;
}

export interface PersistedVerificationFlowRecord {
  orderRef: string;
  queueEnteredAt: string | null;
  emailAttemptsUsed: number;
  awaitingAccountSubmit: boolean;
  hasEditedEmailAfterCodeFailure: boolean;
  postEditWaitingActive: boolean;
  usePostEditTwoMinCode: boolean;
  codeStepUnlockedBySubmit: boolean;
  timers: Partial<Record<VerificationStageTimerKey, PersistedStageTimer>>;
  updatedAtMs: number;
}

export interface ActiveVerificationTimerSnapshot {
  key: VerificationStageTimerKey;
  label: string;
  durationSeconds: number;
  startedAtMs: number;
  expiresAtMs: number;
  remainingSeconds: number;
  isExpired: boolean;
}

export type VerificationExhaustedReasonCode =
  | 'code_attempts'
  | 'code_window_expired'
  | 'account_attempts';

export interface ComputedVerificationFlowState {
  emailAttemptsUsed: number;
  emailAttemptsRemaining: number;
  canSubmitAccountDetails: boolean;
  activeCodeAttempt: 1 | 2 | 3;
  failedCodeAttemptsCount: number;
  pendingCodeAttempt: boolean;
  hasCodeFailure: boolean;
  isPostEditWaiting: boolean;
  waitingTimer: ActiveVerificationTimerSnapshot | null;
  codeTimer: ActiveVerificationTimerSnapshot | null;
  isVerificationExhausted: boolean;
  exhaustedReason: string | null;
  exhaustedReasonCode: VerificationExhaustedReasonCode | null;
  isQueueMissed: boolean;
  isCodeVerified: boolean;
  isInPostSubmitCodeView: boolean;
}

const FLOW_STORAGE_PREFIX = 'somplay_verif_flow_v1:';

function getFlowStorageKey(orderRef: string): string {
  return `${FLOW_STORAGE_PREFIX}${orderRef.trim()}`;
}

function createEmptyFlowRecord(
  orderRef: string,
  queueEnteredAt: string | null = null
): PersistedVerificationFlowRecord {
  return {
    orderRef,
    queueEnteredAt,
    emailAttemptsUsed: 0,
    awaitingAccountSubmit: false,
    hasEditedEmailAfterCodeFailure: false,
    postEditWaitingActive: false,
    usePostEditTwoMinCode: false,
    codeStepUnlockedBySubmit: false,
    timers: {},
    updatedAtMs: Date.now(),
  };
}

export function readVerificationFlowRecord(
  orderRef: string | null | undefined,
  currentQueueEnteredAt?: string | null
): PersistedVerificationFlowRecord | null {
  const cleanRef = typeof orderRef === 'string' ? orderRef.trim() : '';
  if (!cleanRef || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getFlowStorageKey(cleanRef));
    if (!raw) {
      return createEmptyFlowRecord(cleanRef, currentQueueEnteredAt ?? null);
    }
    const parsed = JSON.parse(raw) as Partial<PersistedVerificationFlowRecord>;
    const savedQueueEnteredAt =
      typeof parsed.queueEnteredAt === 'string' ? parsed.queueEnteredAt : null;

    // If order received a brand new queue turn, preserve order/payment data
    // while cleanly resetting verification attempt counters & timers for the new turn.
    if (
      currentQueueEnteredAt &&
      savedQueueEnteredAt &&
      savedQueueEnteredAt !== currentQueueEnteredAt
    ) {
      const reset = createEmptyFlowRecord(cleanRef, currentQueueEnteredAt);
      writeVerificationFlowRecord(reset);
      return reset;
    }

    return {
      orderRef: cleanRef,
      queueEnteredAt: currentQueueEnteredAt ?? savedQueueEnteredAt,
      emailAttemptsUsed: Math.max(
        0,
        Math.min(
          MAX_ACCOUNT_DETAIL_SUBMISSIONS,
          Number(parsed.emailAttemptsUsed ?? 0) || 0
        )
      ),
      awaitingAccountSubmit: Boolean(parsed.awaitingAccountSubmit),
      hasEditedEmailAfterCodeFailure: Boolean(
        parsed.hasEditedEmailAfterCodeFailure
      ),
      postEditWaitingActive: Boolean(parsed.postEditWaitingActive),
      usePostEditTwoMinCode: Boolean(parsed.usePostEditTwoMinCode),
      codeStepUnlockedBySubmit: Boolean(parsed.codeStepUnlockedBySubmit),
      timers:
        parsed.timers && typeof parsed.timers === 'object'
          ? parsed.timers
          : {},
      updatedAtMs: Number(parsed.updatedAtMs ?? Date.now()) || Date.now(),
    };
  } catch {
    return createEmptyFlowRecord(cleanRef, currentQueueEnteredAt ?? null);
  }
}

export function writeVerificationFlowRecord(
  record: PersistedVerificationFlowRecord
): void {
  if (typeof window === 'undefined' || !record.orderRef.trim()) return;
  try {
    window.localStorage.setItem(
      getFlowStorageKey(record.orderRef),
      JSON.stringify({
        ...record,
        updatedAtMs: Date.now(),
      })
    );
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export function getDurationSecondsForTimerKey(
  key: VerificationStageTimerKey
): number {
  switch (key) {
    case 'code_attempt_1':
      return CODE_ATTEMPT_1_DURATION_SECONDS;
    case 'code_attempt_2':
      return CODE_ATTEMPT_2_DURATION_SECONDS;
    case 'code_attempt_3':
      return CODE_ATTEMPT_3_DURATION_SECONDS;
    case 'post_edit_waiting':
      return POST_EDIT_WAITING_DURATION_SECONDS;
    case 'post_edit_code':
      return POST_EDIT_CODE_DURATION_SECONDS;
  }
}

function getTimerLabelForKey(key: VerificationStageTimerKey): string {
  switch (key) {
    case 'code_attempt_1':
      return 'Attempt 1 · 5:00';
    case 'code_attempt_2':
      return 'Attempt 2 · 5:00';
    case 'code_attempt_3':
      return 'Attempt 3 · 2:00';
    case 'post_edit_waiting':
      return 'Account Update Wait · 5:00';
    case 'post_edit_code':
      return 'Code Entry · 2:00';
  }
}

function toTimerSnapshot(
  timer: PersistedStageTimer | undefined,
  nowMs: number
): ActiveVerificationTimerSnapshot | null {
  if (!timer || !Number.isFinite(timer.expiresAtMs)) return null;
  const remainingSeconds = Math.max(
    0,
    Math.ceil((timer.expiresAtMs - nowMs) / 1000)
  );
  return {
    key: timer.key,
    label: getTimerLabelForKey(timer.key),
    durationSeconds: timer.durationSeconds,
    startedAtMs: timer.startedAtMs,
    expiresAtMs: timer.expiresAtMs,
    remainingSeconds,
    isExpired: nowMs >= timer.expiresAtMs,
  };
}

/**
 * Ensures a stage timer exists without EVER resetting or extending an already-started timer.
 */
export function ensureVerificationStageTimer(
  orderRef: string,
  key: VerificationStageTimerKey,
  nowMs: number = Date.now(),
  queueEnteredAt?: string | null,
  customStartMs?: number
): PersistedVerificationFlowRecord | null {
  const rec = readVerificationFlowRecord(orderRef, queueEnteredAt);
  if (!rec) return null;
  if (rec.timers[key]) {
    return rec;
  }
  const durationSeconds = getDurationSecondsForTimerKey(key);
  const startedAtMs =
    typeof customStartMs === 'number' && Number.isFinite(customStartMs)
      ? customStartMs
      : nowMs;
  const expiresAtMs = startedAtMs + durationSeconds * 1000;
  const next: PersistedVerificationFlowRecord = {
    ...rec,
    queueEnteredAt: queueEnteredAt ?? rec.queueEnteredAt,
    timers: {
      ...rec.timers,
      [key]: {
        key,
        durationSeconds,
        startedAtMs,
        expiresAtMs,
      },
    },
  };
  writeVerificationFlowRecord(next);
  return next;
}

/**
 * Records a combined (Email + Player ID) submission attempt (max 3 total).
 * Opening or navigating Back without submitting NEVER calls this function.
 */
export function recordAccountDetailsSubmissionAttempt(
  orderRef: string,
  shp: CustomerShippingOrder | null,
  hasCodeFailure: boolean,
  nowMs: number = Date.now()
): {
  allowed: boolean;
  record: PersistedVerificationFlowRecord | null;
  nextMode: 'code_direct' | 'waiting_5m';
} {
  const queueEnteredAt = shp ? `${shp.id}:${shp.queue_pass_count}` : null;
  const current =
    readVerificationFlowRecord(orderRef, queueEnteredAt) ??
    createEmptyFlowRecord(orderRef, queueEnteredAt);

  const baselineEmailUsed = Math.max(
    current.emailAttemptsUsed,
    shp?.customer_email && current.emailAttemptsUsed === 0 ? 1 : 0
  );

  if (baselineEmailUsed >= MAX_ACCOUNT_DETAIL_SUBMISSIONS) {
    return { allowed: false, record: current, nextMode: 'code_direct' };
  }

  const nextUsed = Math.min(
    MAX_ACCOUNT_DETAIL_SUBMISSIONS,
    baselineEmailUsed + 1
  );

  let nextTimers = { ...current.timers };
  let postEditWaitingActive = current.postEditWaitingActive;
  let usePostEditTwoMinCode = current.usePostEditTwoMinCode;
  let hasEditedEmailAfterCodeFailure = current.hasEditedEmailAfterCodeFailure;

  if (hasCodeFailure) {
    // Customer went back after a code failure and re-submitted Email / Player ID:
    // Start independent 5-minute Waiting Modal, followed by independent 2-minute Code stage.
    hasEditedEmailAfterCodeFailure = true;
    postEditWaitingActive = true;
    usePostEditTwoMinCode = false;
    delete nextTimers.post_edit_waiting;
    delete nextTimers.post_edit_code;
    const waitStart = nowMs;
    nextTimers.post_edit_waiting = {
      key: 'post_edit_waiting',
      durationSeconds: POST_EDIT_WAITING_DURATION_SECONDS,
      startedAtMs: waitStart,
      expiresAtMs: waitStart + POST_EDIT_WAITING_DURATION_SECONDS * 1000,
    };
  } else if (!nextTimers.code_attempt_1) {
    // First details submission transitions directly into Attempt 1 (5 minutes).
    nextTimers.code_attempt_1 = {
      key: 'code_attempt_1',
      durationSeconds: CODE_ATTEMPT_1_DURATION_SECONDS,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + CODE_ATTEMPT_1_DURATION_SECONDS * 1000,
    };
  }

  const nextRecord: PersistedVerificationFlowRecord = {
    ...current,
    queueEnteredAt: queueEnteredAt ?? current.queueEnteredAt,
    emailAttemptsUsed: nextUsed,
    awaitingAccountSubmit: false,
    hasEditedEmailAfterCodeFailure,
    postEditWaitingActive,
    usePostEditTwoMinCode,
    codeStepUnlockedBySubmit: !hasCodeFailure,
    timers: nextTimers,
    updatedAtMs: nowMs,
  };

  writeVerificationFlowRecord(nextRecord);
  return {
    allowed: true,
    record: nextRecord,
    nextMode: hasCodeFailure ? 'waiting_5m' : 'code_direct',
  };
}

/**
 * Transitions from finished 5m Waiting Modal to independent 2m Code Entry stage.
 * Never grants extra time; anchors Code 2m start to exact waiting deadline if already passed.
 */
export function completePostEditWaitingStage(
  orderRef: string,
  nowMs: number = Date.now(),
  queueEnteredAt?: string | null
): PersistedVerificationFlowRecord | null {
  const current = readVerificationFlowRecord(orderRef, queueEnteredAt);
  if (!current || !current.postEditWaitingActive) return current;

  const waitTimer = current.timers.post_edit_waiting;
  const anchorStartMs = waitTimer ? Math.min(nowMs, waitTimer.expiresAtMs) : nowMs;
  const existingCode2m = current.timers.post_edit_code;

  const nextTimers = { ...current.timers };
  if (!existingCode2m) {
    nextTimers.post_edit_code = {
      key: 'post_edit_code',
      durationSeconds: POST_EDIT_CODE_DURATION_SECONDS,
      startedAtMs: anchorStartMs,
      expiresAtMs: anchorStartMs + POST_EDIT_CODE_DURATION_SECONDS * 1000,
    };
  }

  const nextRecord: PersistedVerificationFlowRecord = {
    ...current,
    postEditWaitingActive: false,
    usePostEditTwoMinCode: true,
    codeStepUnlockedBySubmit: true,
    timers: nextTimers,
    updatedAtMs: nowMs,
  };
  writeVerificationFlowRecord(nextRecord);
  return nextRecord;
}

export function resetVerificationFlowForNewQueue(
  orderRef: string,
  nextQueueEnteredAt: string | null = null
): void {
  const fresh = createEmptyFlowRecord(orderRef, nextQueueEnteredAt);
  writeVerificationFlowRecord(fresh);
}

export function computeVerificationFlowState(
  bundle: CustomerOrderBundle | null,
  nowMs: number = Date.now()
): ComputedVerificationFlowState {
  const shp = bundle?.shipping_order ?? null;
  const orderRef = shp?.id ?? bundle?.payment_request.id ?? '';
  const stored = orderRef
    ? readVerificationFlowRecord(
        orderRef,
        shp ? `${shp.id}:${shp.queue_pass_count}` : null
      )
    : null;

  const hasSubmittedEmailInBackend = Boolean(
    shp?.customer_email &&
      shp.email_verification_status !== 'not_submitted'
  );
  const emailAttemptsUsed = Math.max(
    stored?.emailAttemptsUsed ?? 0,
    hasSubmittedEmailInBackend ? 1 : 0
  );
  const emailAttemptsRemaining = Math.max(
    0,
    MAX_ACCOUNT_DETAIL_SUBMISSIONS - emailAttemptsUsed
  );

  const isCodeVerified = Boolean(
    shp &&
      (shp.status === 'topup_in_progress' ||
        shp.status === 'completed' ||
        shp.code_rounds.some((r) => r.status === 'verified_success'))
  );

  const hasRefundHistory = Boolean(
    bundle &&
      (bundle.refund_requests.length > 0 ||
        shp?.status === 'refund_pending' ||
        shp?.status === 'refunded' ||
        shp?.status === 'refund_rejected')
  );

  const isQueueMissed = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      shp.queue_bucket !== 'closed' &&
      shp.status !== 'completed' &&
      (shp.queue_pass_status === 'passed_once' ||
        shp.queue_pass_status === 'passed_again')
  );

  const pendingCodeAttempt = Boolean(
    shp &&
      (shp.status === 'verifying_code' ||
        shp.code_rounds.some((r) => r.has_pending_attempt))
  );

  const totalCodeUsed = shp?.total_code_attempts_used ?? 0;
  const failedCodeAttemptsCount = Math.max(
    0,
    pendingCodeAttempt ? totalCodeUsed - 1 : totalCodeUsed
  );
  const hasCodeFailure = Boolean(
    failedCodeAttemptsCount > 0 || shp?.status === 'code_not_verified'
  );

  const activeCodeAttempt: 1 | 2 | 3 =
    failedCodeAttemptsCount >= 2 || (pendingCodeAttempt && totalCodeUsed >= 3)
      ? 3
      : failedCodeAttemptsCount === 1 ||
          (pendingCodeAttempt && totalCodeUsed === 2)
        ? 2
        : 1;

  const waitingTimer = stored?.postEditWaitingActive
    ? toTimerSnapshot(stored.timers.post_edit_waiting, nowMs)
    : null;

  const activeCodeTimerKey: VerificationStageTimerKey =
    stored?.usePostEditTwoMinCode
      ? 'post_edit_code'
      : activeCodeAttempt === 3
        ? 'code_attempt_3'
        : activeCodeAttempt === 2
          ? 'code_attempt_2'
          : 'code_attempt_1';

  const codeTimer = toTimerSnapshot(stored?.timers[activeCodeTimerKey], nowMs);

  const allThreeCodeAttemptsFailed = Boolean(
    shp &&
      !isCodeVerified &&
      !pendingCodeAttempt &&
      failedCodeAttemptsCount >= MAX_CODE_ATTEMPTS
  );

  const finalCodeWindowExpired = Boolean(
    shp &&
      !isCodeVerified &&
      !pendingCodeAttempt &&
      (activeCodeAttempt === 3 || stored?.usePostEditTwoMinCode) &&
      codeTimer?.isExpired
  );

  const allAccountAttemptsFailed = Boolean(
    shp &&
      !isCodeVerified &&
      shp.status === 'email_not_verified' &&
      emailAttemptsRemaining <= 0
  );

  const isVerificationExhausted = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      shp.queue_bucket === 'active' &&
      (allThreeCodeAttemptsFailed ||
        finalCodeWindowExpired ||
        allAccountAttemptsFailed)
  );

  let exhaustedReason: string | null = null;
  let exhaustedReasonCode: VerificationExhaustedReasonCode | null = null;
  if (allThreeCodeAttemptsFailed) {
    exhaustedReason =
      'All 3 verification code attempts did not succeed.';
    exhaustedReasonCode = 'code_attempts';
  } else if (finalCodeWindowExpired) {
    exhaustedReason =
      'The final 2-minute verification code window expired.';
    exhaustedReasonCode = 'code_window_expired';
  } else if (allAccountAttemptsFailed) {
    exhaustedReason =
      'All 3 account details submission attempts have been used.';
    exhaustedReasonCode = 'account_attempts';
  }

  const canSubmitAccountDetails = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isVerificationExhausted &&
      shp.queue_bucket === 'active' &&
      emailAttemptsRemaining > 0 &&
      (shp.status === 'queued_for_shipping' ||
        shp.status === 'awaiting_account_email' ||
        shp.status === 'email_not_verified' ||
        shp.status === 'verifying_account_email' ||
        shp.status === 'awaiting_verification_code' ||
        shp.status === 'code_not_verified')
  );

  const isInPostSubmitCodeView = Boolean(
    stored?.codeStepUnlockedBySubmit &&
      !stored.postEditWaitingActive &&
      !isCodeVerified &&
      !hasRefundHistory &&
      !isQueueMissed &&
      !isVerificationExhausted
  );

  return {
    emailAttemptsUsed,
    emailAttemptsRemaining,
    canSubmitAccountDetails,
    activeCodeAttempt,
    failedCodeAttemptsCount,
    pendingCodeAttempt,
    hasCodeFailure,
    isPostEditWaiting: Boolean(stored?.postEditWaitingActive),
    waitingTimer,
    codeTimer,
    isVerificationExhausted,
    exhaustedReason,
    exhaustedReasonCode,
    isQueueMissed,
    isCodeVerified,
    isInPostSubmitCodeView,
  };
}
