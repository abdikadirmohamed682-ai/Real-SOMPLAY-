import {
  canCustomerSubmitAccount,
  canCustomerSubmitCode,
  computeCustomerCorrectionTimer,
  getAccountInfoAttemptsState,
  getActiveCustomerCodeRound,
  getVerificationCodeAttemptsState,
  type CustomerCodeRound,
  type CustomerCorrectionTimerState,
  type CustomerOrderBundle,
} from './customerOrders';
import { MAX_VERIFICATION_CODE_ATTEMPTS } from './shippingOrders';

export interface ComputedVerificationFlowState {
  canSubmitAccountDetails: boolean;
  canEditAccountDetailsFromCodeStage: boolean;
  isWaitingForEmailVerification: boolean;
  accountAttemptsUsed: number;
  accountAttemptsMax: number;
  accountAttemptsRemaining: number;
  isAccountVerificationExhausted: boolean;
  activeRound: CustomerCodeRound | null;
  activeRoundNumber: number;
  codeAttemptsUsed: number;
  codeAttemptsMax: number;
  codeAttemptsRemaining: number;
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

  const accountState = getAccountInfoAttemptsState(shp);
  const codeState = getVerificationCodeAttemptsState(shp);
  const activeRound = getActiveCustomerCodeRound(shp);
  const activeRoundNumber =
    activeRound?.round_number ?? shp?.active_code_round ?? 0;

  const pendingCodeAttempt = Boolean(
    shp &&
      (shp.status === 'verifying_code' ||
        activeRound?.has_pending_attempt ||
        shp.code_rounds.some((r) => r.has_pending_attempt))
  );

  const isAccountVerificationExhausted = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      shp.queue_bucket !== 'closed' &&
      shp.email_verification_status !== 'verified_successfully' &&
      shp.status !== 'verifying_account_email' &&
      accountState.exhausted
  );

  const isCodeVerificationExhausted = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      !pendingCodeAttempt &&
      shp.queue_bucket !== 'closed' &&
      shp.email_verification_status === 'verified_successfully' &&
      codeState.exhausted &&
      (shp.status === 'code_not_verified' ||
        shp.status === 'escalated_to_support' ||
        shp.status === 'awaiting_verification_code')
  );

  const isVerificationExhausted =
    isCodeVerificationExhausted || isAccountVerificationExhausted;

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

  const canEditAccountDetailsFromCodeStage = Boolean(
    shp &&
      !hasRefundHistory &&
      !isCodeVerified &&
      !isQueueMissed &&
      !pendingCodeAttempt &&
      !codeState.exhausted &&
      !accountState.exhausted &&
      shp.queue_bucket === 'active' &&
      shp.email_verification_status === 'verified_successfully' &&
      (shp.status === 'awaiting_verification_code' ||
        shp.status === 'code_not_verified')
  );

  return {
    canSubmitAccountDetails,
    canEditAccountDetailsFromCodeStage,
    isWaitingForEmailVerification,
    accountAttemptsUsed: accountState.used,
    accountAttemptsMax: accountState.max,
    accountAttemptsRemaining: accountState.remaining,
    isAccountVerificationExhausted,
    activeRound,
    activeRoundNumber,
    codeAttemptsUsed: codeState.used,
    codeAttemptsMax: codeState.max,
    codeAttemptsRemaining: codeState.remaining,
    totalCodeAttemptsUsed: codeState.used,
    totalMaxCodeAttempts: MAX_VERIFICATION_CODE_ATTEMPTS,
    pendingCodeAttempt,
    isCurrentRoundExhausted: false,
    isVerificationExhausted,
    isQueueMissed,
    isCodeVerified,
    canShowCodeModal,
    correctionTimer,
  };
}
