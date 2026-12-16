import {
  canCustomerSubmitAccount,
  canCustomerSubmitCode,
  computeCustomerCorrectionTimer,
  getActiveCustomerCodeRound,
  type CustomerCodeRound,
  type CustomerCorrectionTimerState,
  type CustomerOrderBundle,
} from './customerOrders';
import { TOTAL_MAX_CODE_ATTEMPTS } from './shippingOrders';

export interface ComputedVerificationFlowState {
  canSubmitAccountDetails: boolean;
  isWaitingForEmailVerification: boolean;
  activeRound: CustomerCodeRound | null;
  activeRoundNumber: number;
  totalCodeAttemptsUsed: number;
  totalMaxCodeAttempts: number;
  pendingCodeAttempt: boolean;
  isCurrentRoundExhausted: boolean;
  isVerificationExhausted: boolean;
  isQueueMissed: boolean;
  isCodeVerified: boolean;
  canShowCodeModal: boolean;
  correctionTimer: CustomerCorrectionTimerState;
}

export function computeVerificationFlowState(
  bundle: CustomerOrderBundle | null,
  nowMs: number = Date.now()
): ComputedVerificationFlowState {
  const shp = bundle?.shipping_order ?? null;
  const correctionTimer = computeCustomerCorrectionTimer(shp, nowMs);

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

  const isWaitingForEmailVerification = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      shp.queue_bucket === 'active' &&
      shp.status === 'verifying_account_email'
  );

  const activeRound = getActiveCustomerCodeRound(shp);
  const activeRoundNumber =
    activeRound?.round_number ?? shp?.active_code_round ?? 0;
  const totalCodeAttemptsUsed = shp?.total_code_attempts_used ?? 0;

  const pendingCodeAttempt = Boolean(
    shp &&
      (shp.status === 'verifying_code' ||
        activeRound?.has_pending_attempt ||
        shp.code_rounds.some((r) => r.has_pending_attempt))
  );

  const isCurrentRoundExhausted = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      !pendingCodeAttempt &&
      shp.queue_bucket === 'active' &&
      shp.email_verification_status === 'verified_successfully' &&
      activeRound &&
      activeRound.round_number < 3 &&
      totalCodeAttemptsUsed < TOTAL_MAX_CODE_ATTEMPTS &&
      (activeRound.status === 'exhausted' ||
        activeRound.attempts_used >= activeRound.max_attempts ||
        activeRound.remaining_attempts <= 0)
  );

  const isVerificationExhausted = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      !pendingCodeAttempt &&
      shp.queue_bucket === 'active' &&
      shp.email_verification_status === 'verified_successfully' &&
      shp.status === 'code_not_verified' &&
      (totalCodeAttemptsUsed >= TOTAL_MAX_CODE_ATTEMPTS ||
        (activeRoundNumber >= 3 && activeRound?.status === 'exhausted'))
  );

  const codeEligibility = canCustomerSubmitCode(bundle, correctionTimer);
  const canShowCodeModal = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      !isVerificationExhausted &&
      shp.queue_bucket === 'active' &&
      shp.email_verification_status === 'verified_successfully' &&
      (codeEligibility.allowed ||
        pendingCodeAttempt ||
        shp.status === 'awaiting_verification_code' ||
        shp.status === 'verifying_code' ||
        shp.status === 'code_not_verified')
  );

  const canSubmitAccountDetails = Boolean(
    !hasRefundHistory && canCustomerSubmitAccount(bundle, correctionTimer)
  );

  return {
    canSubmitAccountDetails,
    isWaitingForEmailVerification,
    activeRound,
    activeRoundNumber,
    totalCodeAttemptsUsed,
    totalMaxCodeAttempts: TOTAL_MAX_CODE_ATTEMPTS,
    pendingCodeAttempt,
    isCurrentRoundExhausted,
    isVerificationExhausted,
    isQueueMissed,
    isCodeVerified,
    canShowCodeModal,
    correctionTimer,
  };
}
