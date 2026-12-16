import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Gamepad2,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  ShieldAlert,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  computeCustomerCorrectionTimer,
  getCustomerOrderBundle,
  getSavedCustomerOrder,
  subscribeCustomerOrderLiveSync,
  type CodeBlockedReasonCode,
  type CustomerCodeRound,
  type CustomerCorrectionTimerState,
  type CustomerOrderBundle,
  type CustomerRefundRequest,
  type CustomerShippingOrder,
  type SupportSourceContext,
} from '../../services/customerOrders';
import { CUSTOMER_HELP_WHATSAPP_URL } from '../../services/storeManagement';
import { STORE_WALLETS, type WalletId } from '../../services/storeOrders';
import { TOTAL_MAX_CODE_ATTEMPTS } from '../../services/shippingOrders';
import type {
  CheckoutFormConfig,
  StoreSettingsBundle,
} from '../../types/database';
import {
  getCheckoutFieldLabel,
  getCheckoutFieldPlaceholder,
  normalizeCheckoutFormConfig,
} from '../../lib/checkoutForm';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../../lib/mobileFormNavigation';
import { CenteredOrderModal } from './CenteredOrderModal';
import { useCustomerI18n } from '../../context/LanguageContext';

function formatCountdown(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CorrectionTimerBadge({
  shippingOrder,
  showExpired = false,
  className = '',
}: {
  shippingOrder: CustomerShippingOrder | null;
  showExpired?: boolean;
  className?: string;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expiresAtMs = shippingOrder?.correction_phase_expires_at
    ? new Date(shippingOrder.correction_phase_expires_at).getTime()
    : NaN;
  const shouldTick = Boolean(
    shippingOrder &&
      Number.isFinite(expiresAtMs) &&
      shippingOrder.correction_phase !== 'none' &&
      shippingOrder.correction_phase !== 'expired_awaiting_staff' &&
      !shippingOrder.timer_expired_flag
  );

  useEffect(() => {
    const now = Date.now();
    setNowMs(now);
    if (!shouldTick || now >= expiresAtMs) return;

    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= expiresAtMs) {
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    shouldTick,
    expiresAtMs,
    shippingOrder?.correction_phase,
    shippingOrder?.timer_expired_flag,
  ]);

  const timerState = computeCustomerCorrectionTimer(shippingOrder, nowMs);

  if (timerState.isVisibleWindow) {
    return (
      <span
        className={`font-bold text-[#D90429] tabular-nums inline-flex items-center gap-1 ${className}`}
      >
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>
          {timerState.visiblePhaseLabel} ·{' '}
          {formatCountdown(timerState.remainingSeconds)}
        </span>
      </span>
    );
  }

  if (showExpired && timerState.isExpired) {
    return (
      <span
        className={`font-bold text-[#B91C1C] inline-flex items-center gap-1 ${className}`}
      >
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>Window Expired</span>
      </span>
    );
  }

  return null;
}

function MinimalCloseHeader({
  onClose,
  disabled = false,
}: {
  onClose?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="bg-white px-4 pt-3.5 pb-0 flex items-center justify-end shrink-0">
      {onClose ? (
        <button
          type="button"
          disabled={disabled}
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-40 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      ) : (
        <span className="h-8" aria-hidden="true" />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* State 1: Verifying Payment (Clean red circular loading indicator)          */
/* -------------------------------------------------------------------------- */

export function BufferingSpinner({
  className = 'w-12 h-12',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`${className} animate-spin`}
    >
      <circle
        cx="24"
        cy="24"
        r="19"
        stroke="#FEE2E2"
        strokeWidth="4.5"
      />
      <circle
        cx="24"
        cy="24"
        r="19"
        stroke="#D90429"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeDasharray="62 120"
        strokeDashoffset="14"
      />
    </svg>
  );
}

interface PaymentVerificationWaitingModalProps {
  open: boolean;
  orderRef: string | null;
  onClose: () => void;
  onAdvanceToOrder?: (orderRef: string, bundle: CustomerOrderBundle) => void;
}

export function PaymentVerificationWaitingModal({
  open,
  orderRef,
  onClose,
  onAdvanceToOrder,
}: PaymentVerificationWaitingModalProps) {
  const { tc: t } = useCustomerI18n();
  const onAdvanceToOrderRef = useRef(onAdvanceToOrder);
  onAdvanceToOrderRef.current = onAdvanceToOrder;
  const hasAdvanceHandler = Boolean(onAdvanceToOrder);

  useEffect(() => {
    if (!open || !orderRef || !hasAdvanceHandler) return;
    const saved = getSavedCustomerOrder(orderRef);
    const accessToken = saved?.accessToken ?? null;

    return subscribeCustomerOrderLiveSync({
      orderRef,
      accessToken,
      hasShippingOrder: false,
      isTerminal: false,
      onSyncTrigger: () => {
        void getCustomerOrderBundle(orderRef, accessToken)
          .then((bundle) => {
            if (!bundle) return;
            const advanced =
              Boolean(bundle.shipping_order) ||
              (bundle.payment_request.status !== 'pending_verification' &&
                bundle.payment_request.status !== 'resubmitted');
            if (advanced) {
              onAdvanceToOrderRef.current?.(
                bundle.shipping_order?.id ?? bundle.payment_request.id,
                bundle
              );
            }
          })
          .catch(() => {});
      },
    });
  }, [open, orderRef, hasAdvanceHandler]);

  return (
    <CenteredOrderModal
      open={open}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[350px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Verifying Payment"
    >
      <MinimalCloseHeader onClose={onClose} />

      <div className="px-6 pt-3 pb-8 text-center flex flex-col items-center">
        <div className="mb-5 flex items-center justify-center">
          <BufferingSpinner className="w-12 h-12" />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          Verifying Payment…
        </h3>
        <p className="mt-1.5 text-sm text-[#4B5563]">
          {t('storePleaseWaitMoment')}
        </p>
      </div>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* States 2 & 3: Verification Successful & Your Turn!                         */
/* -------------------------------------------------------------------------- */

export type QueueModalMode = 'verified' | 'your_turn' | 'status';

interface QueueNumberModalProps {
  open: boolean;
  mode: QueueModalMode;
  bundle?: CustomerOrderBundle | null;
  shippingOrder: CustomerShippingOrder | null;
  statusTitle?: string | null;
  statusDescription?: string | null;
  primaryActionLabel?: string | null;
  canContinue: boolean;
  onClose: () => void;
  onAcknowledgeVerified: () => void;
  onContinue: () => void;
}

export function QueueNumberModal({
  open,
  mode,
  bundle = null,
  shippingOrder,
  statusTitle = null,
  statusDescription = null,
  primaryActionLabel = null,
  canContinue,
  onClose,
  onAcknowledgeVerified,
  onContinue,
}: QueueNumberModalProps) {
  const { tc: t } = useCustomerI18n();
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;
  const queuePos =
    shippingOrder &&
    shippingOrder.queue_bucket === 'active' &&
    shippingOrder.queue_position !== null
      ? shippingOrder.queue_position
      : null;

  const fallbackQueueDisplay =
    queuePos !== null
      ? String(queuePos)
      : shippingOrder?.queue_position !== null &&
          shippingOrder?.queue_position !== undefined
        ? String(shippingOrder.queue_position)
        : shippingOrder && shippingOrder.daily_order_number > 0
          ? `#${shippingOrder.daily_order_number}`
          : '—';

  const queueNumberCaption =
    queuePos !== null
      ? 'Your Coin Number'
      : shippingOrder?.daily_order_number && shippingOrder.daily_order_number > 0
        ? 'Daily Queue Number'
        : 'Queue Number';

  const isYourTurn = mode === 'your_turn';
  const isStatusMode = mode === 'status';
  const showVerifiedContinue = !isYourTurn && !isStatusMode && canContinue && queuePos === 1;
  const orderDisplayRef =
    shippingOrder?.id ?? bundle?.payment_request.id ?? null;
  const productTitle = bundle?.payment_request.product_name ?? null;

  return (
    <CenteredOrderModal
      open={open && Boolean(shippingOrder || bundle)}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass={isYourTurn ? 'max-w-[350px]' : 'max-w-[360px]'}
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel={
        isYourTurn
          ? 'Your Turn!'
          : isStatusMode
            ? statusTitle || 'Order Queue Status'
            : 'Verification Successful!'
      }
    >
      <MinimalCloseHeader onClose={onClose} />

      {isYourTurn ? (
        <div className="px-4 min-[360px]:px-6 pt-1 pb-6 overflow-y-auto overscroll-contain text-center flex flex-col items-center">
          <div className="mb-3 flex items-center justify-center text-[#D90429]">
            <Users className="w-11 h-11" strokeWidth={2} />
          </div>

          <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
            Your Turn!
          </h3>
          <p className="mt-1 text-sm text-[#4B5563]">
            {t('orderWaitingTurnLine')}
          </p>

          <p className="mt-2.5 mb-5 font-display text-[44px] font-extrabold text-[#D90429] leading-none tracking-tight tabular-nums">
            {queuePos !== null ? queuePos : '—'}
          </p>

          {canContinue && (
            <button
              type="button"
              onClick={onContinue}
              className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
            >
              Continue
            </button>
          )}

          <div
            className={`w-full grid grid-cols-2 gap-2.5 min-[360px]:gap-3 ${
              canContinue ? 'mt-2.5' : ''
            }`}
          >
            <a
              href={supportHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-2.5 min-[360px]:px-4 rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-xs min-[360px]:text-sm font-semibold text-[#111827] whitespace-nowrap inline-flex items-center justify-center transition-colors"
            >
              Help
            </a>
            <button
              type="button"
              onClick={onAcknowledgeVerified}
              className={`min-h-[44px] px-2.5 min-[360px]:px-4 rounded-full font-display text-xs min-[360px]:text-sm whitespace-nowrap transition-colors ${
                canContinue
                  ? 'border border-black/[0.15] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]'
                  : 'bg-[#D90429] hover:bg-[#B80322] font-bold text-white'
              }`}
            >
              Order Details
            </button>
          </div>
        </div>
      ) : isStatusMode ? (
        <div className="px-4 min-[360px]:px-6 pt-2 pb-6 overflow-y-auto overscroll-contain text-center flex flex-col items-center">
          {(productTitle || orderDisplayRef) && (
            <p className="text-[11px] font-semibold text-[#6B7280] truncate max-w-full mb-1.5 tabular-nums">
              {productTitle ? `${productTitle}` : ''}
              {productTitle && orderDisplayRef ? ' · ' : ''}
              {orderDisplayRef ? orderDisplayRef : ''}
            </p>
          )}

          <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
            {statusTitle || 'Order Status'}
          </h3>
          {statusDescription && (
            <p className="mt-1.5 text-xs text-[#4B5563] leading-relaxed line-clamp-2 max-w-[300px]">
              {statusDescription}
            </p>
          )}

          <p className="mt-3 text-xs font-medium text-[#6B7280]">
            {queueNumberCaption}
          </p>

          <div className="relative my-3 w-24 h-24 flex items-center justify-center shrink-0">
            <span
              aria-hidden="true"
              className="somplay-coin-halo motion-reduce:animate-none pointer-events-none absolute inset-0 rounded-full"
            />
            <span className="relative z-10 font-display text-[42px] font-extrabold text-[#D90429] leading-none tracking-tight tabular-nums">
              {fallbackQueueDisplay}
            </span>
          </div>

          {canContinue && (
            <button
              type="button"
              onClick={onContinue}
              className="w-full min-h-[44px] mb-2.5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
            >
              {primaryActionLabel || 'Continue'}
            </button>
          )}

          <div className="w-full grid grid-cols-2 gap-2.5 min-[360px]:gap-3 pt-1">
            <a
              href={supportHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-2.5 min-[360px]:px-4 rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-xs min-[360px]:text-sm font-semibold text-[#111827] whitespace-nowrap inline-flex items-center justify-center transition-colors"
            >
              Help
            </a>
            <button
              type="button"
              onClick={onAcknowledgeVerified}
              className={`min-h-[44px] px-2.5 min-[360px]:px-4 rounded-full font-display text-xs min-[360px]:text-sm whitespace-nowrap transition-colors ${
                canContinue
                  ? 'border border-black/[0.15] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]'
                  : 'bg-[#D90429] hover:bg-[#B80322] font-bold text-white'
              }`}
            >
              Order Details
            </button>
          </div>
        </div>
      ) : (
        <div className="px-4 min-[360px]:px-6 pt-3 pb-6 min-h-[296px] sm:min-h-[360px] overflow-y-auto overscroll-contain text-center flex flex-col items-center justify-between">
          <div className="flex flex-col items-center">
            <div className="w-13 h-13 rounded-full bg-emerald-50 border border-emerald-200 mb-4 flex items-center justify-center">
              <Check className="w-6 h-6 text-[#16A34A]" strokeWidth={2.75} />
            </div>

            <h3 className="font-display text-[20px] font-bold text-[#111827] leading-snug">
              Verification Successful!
            </h3>
            <p className="mt-2 text-sm text-[#4B5563]">Your Coin Number</p>
          </div>

          <div className="relative my-4 w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center shrink-0">
            <span
              aria-hidden="true"
              className="somplay-coin-halo motion-reduce:animate-none pointer-events-none absolute inset-0 rounded-full"
            />
            <span className="relative z-10 font-display text-[44px] sm:text-[48px] font-extrabold text-[#D90429] leading-none tracking-tight tabular-nums">
              {queuePos !== null ? queuePos : '—'}
            </span>
          </div>

          <div className="w-full space-y-2.5 pt-2">
            {showVerifiedContinue && (
              <button
                type="button"
                onClick={onContinue}
                className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
              >
                Continue
              </button>
            )}

            <div className="w-full grid grid-cols-2 gap-2.5 min-[360px]:gap-3">
              <a
                href={supportHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-2.5 min-[360px]:px-4 rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-xs min-[360px]:text-sm font-semibold text-[#111827] whitespace-nowrap inline-flex items-center justify-center transition-colors"
              >
                Help
              </a>
              <button
                type="button"
                onClick={onAcknowledgeVerified}
                className={`min-h-[44px] px-2.5 min-[360px]:px-4 rounded-full font-display text-xs min-[360px]:text-sm whitespace-nowrap transition-colors ${
                  showVerifiedContinue
                    ? 'border border-black/[0.15] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]'
                    : 'bg-[#D90429] hover:bg-[#B80322] font-bold text-white'
                }`}
              >
                Order Details
              </button>
            </div>
          </div>
        </div>
      )}
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* State 4: Enter Your Details (Email Address + Player ID)                    */
/* -------------------------------------------------------------------------- */

interface AccountDetailsModalProps {
  open: boolean;
  accountEmail: string;
  accountPlayerId: string;
  onChangeEmail: (val: string) => void;
  onChangePlayerId: (val: string) => void;
  shippingOrder: CustomerShippingOrder | null;
  timerState?: CustomerCorrectionTimerState;
  checkoutFormConfig?: CheckoutFormConfig;
  submitting: boolean;
  error: string | null;
  canRequestRefund?: boolean;
  onRequestRefund?: () => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AccountDetailsModal({
  open,
  accountEmail,
  accountPlayerId,
  onChangeEmail,
  onChangePlayerId,
  shippingOrder,
  timerState,
  checkoutFormConfig,
  submitting,
  error,
  canRequestRefund = false,
  onRequestRefund,
  onClose,
  onSubmit,
}: AccountDetailsModalProps) {
  const { tc: t } = useCustomerI18n();
  const isTimerExpired = Boolean(timerState?.isExpired);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const playerIdInputRef = useRef<HTMLInputElement | null>(null);

  const resolvedConfig = normalizeCheckoutFormConfig(
    checkoutFormConfig ? { checkout_form: checkoutFormConfig } : undefined
  );

  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[360px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Enter Your Details"
    >
      <MinimalCloseHeader
        onClose={submitting ? undefined : onClose}
        disabled={submitting}
      />

      <form
        noValidate
        onSubmit={onSubmit}
        className="px-4 min-[360px]:px-6 pt-1 pb-6 flex flex-col items-center overflow-y-auto overscroll-contain"
      >
        <div className="mb-2.5 flex items-center justify-center text-[#D90429]">
          <User className="w-9 h-9" strokeWidth={2.2} />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] text-center leading-snug">
          Enter Your Details
        </h3>

        <CorrectionTimerBadge
          shippingOrder={shippingOrder}
          showExpired
          className="mt-1.5 text-xs"
        />

        {isTimerExpired && (
          <p className="mt-2.5 w-full rounded-xl bg-[#FEF2F2] border border-[#DC2626]/25 px-3 py-2 text-[11px] text-[#B91C1C] text-center leading-relaxed">
            {t('orderWindowExpiredRecoveryNote')}
          </p>
        )}

        <div className="w-full mt-4 space-y-3">
          {resolvedConfig.fields.map((field, index) => {
            const isEmail = field.key === 'customer_email';
            const labelText = getCheckoutFieldLabel(field);
            const placeholderText = getCheckoutFieldPlaceholder(field);
            const nextField = resolvedConfig.fields[index + 1];
            const nextRef = nextField
              ? nextField.key === 'customer_email'
                ? emailInputRef
                : playerIdInputRef
              : null;

            return (
              <div key={field.key} className="space-y-1">
                <label className="flex items-center gap-1 text-xs font-semibold text-[#374151]">
                  <span>{labelText}</span>
                  <span aria-hidden="true" className="text-[#D90429]">
                    *
                  </span>
                </label>

                <div className="relative">
                  {isEmail ? (
                    <Mail className="w-4 h-4 text-[#6B7280] pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2" />
                  ) : (
                    <Gamepad2 className="w-4 h-4 text-[#6B7280] pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2" />
                  )}
                  <input
                    ref={isEmail ? emailInputRef : playerIdInputRef}
                    type={isEmail ? 'email' : 'text'}
                    autoFocus={index === 0}
                    autoComplete={isEmail ? 'email' : undefined}
                    enterKeyHint={nextRef ? 'next' : 'done'}
                    required
                    disabled={submitting || isTimerExpired}
                    value={isEmail ? accountEmail : accountPlayerId}
                    onChange={(e) =>
                      isEmail
                        ? onChangeEmail(e.target.value)
                        : onChangePlayerId(e.target.value)
                    }
                    onKeyDown={(e) =>
                      nextRef
                        ? handleSequentialFieldKeyDown(e, {
                            nextTarget: nextRef.current,
                          })
                        : undefined
                    }
                    placeholder={placeholderText}
                    className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#6B7280] disabled:bg-[#F9FAFB] disabled:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
                  />
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <p
            role="alert"
            className="w-full mt-2.5 text-xs text-[#B91C1C] font-medium text-center"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || isTimerExpired}
          className="w-full min-h-[44px] mt-4 rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-50 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
        >
          {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>Continue</span>
        </button>

        {canRequestRefund && onRequestRefund && (
          <p className="mt-4 text-center text-[13px] font-normal text-[#111827] leading-normal">
            {t('orderRefundPromptQuestion')}{' '}
            <button
              type="button"
              disabled={submitting}
              onClick={onRequestRefund}
              className="inline font-normal text-[#D90429] hover:underline disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]/30 rounded"
            >
              Request a Refund
            </button>
          </p>
        )}
      </form>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* State 5: Invalid Email                                                     */
/* -------------------------------------------------------------------------- */

interface InvalidEmailModalProps {
  open: boolean;
  shippingOrder?: CustomerShippingOrder | null;
  customerStatusNote?: string | null;
  timerExpired?: boolean;
  canRetry?: boolean;
  canRequestRefund?: boolean;
  onRequestRefund?: () => void;
  onClose: () => void;
  onTryAgain: () => void;
}

export function InvalidEmailModal({
  open,
  shippingOrder = null,
  customerStatusNote,
  timerExpired = false,
  canRetry = true,
  canRequestRefund = false,
  onRequestRefund,
  onClose,
  onTryAgain,
}: InvalidEmailModalProps) {
  const { tc: t } = useCustomerI18n();
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;
  return (
    <CenteredOrderModal
      open={open}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[350px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Invalid Email"
    >
      <MinimalCloseHeader onClose={onClose} />

      <div className="px-6 pt-2 pb-6 text-center flex flex-col items-center">
        <div className="mb-3.5 flex items-center justify-center text-[#D90429]">
          <AlertCircle className="w-11 h-11" strokeWidth={2} />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          Invalid Email
        </h3>

        {shippingOrder && (
          <CorrectionTimerBadge
            shippingOrder={shippingOrder}
            showExpired
            className="mt-1.5 text-xs"
          />
        )}

        <p className="mt-1.5 mb-5 text-sm text-[#4B5563] leading-relaxed">
          {timerExpired
            ? t('orderWindowExpiredRecoveryNote')
            : customerStatusNote?.trim() || t('orderInvalidEmailBody')}
        </p>

        <div className="w-full space-y-2.5">
          {canRetry && !timerExpired && (
            <button
              type="button"
              onClick={onTryAgain}
              className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
            >
              Try Again
            </button>
          )}

          {canRequestRefund && onRequestRefund && (
            <button
              type="button"
              onClick={onRequestRefund}
              className={`w-full min-h-[44px] rounded-full font-display text-sm transition-colors ${
                !canRetry || timerExpired
                  ? 'bg-[#D90429] hover:bg-[#B80322] font-bold text-white'
                  : 'border border-black/[0.15] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]'
              }`}
            >
              Request a Refund
            </button>
          )}

          {(!canRetry || timerExpired) && (
            <a
              href={supportHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[42px] px-4 rounded-full border border-black/[0.08] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-sm font-semibold text-[#374151] inline-flex items-center justify-center transition-colors"
            >
              Help / Contact Support
            </a>
          )}
        </div>
      </div>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* WhatsApp Icon + States 6, 7, 8, 9: Refund Modals                           */
/* -------------------------------------------------------------------------- */

export function WhatsAppIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.26-1.38c1.45.79 3.08 1.21 4.78 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.78 13.97c-.24.68-1.41 1.3-1.95 1.38-.5.07-1.13.1-1.83-.12-.42-.14-.97-.32-1.66-.62-2.92-1.26-4.82-4.21-4.96-4.4-.15-.19-1.18-1.57-1.18-3 0-1.43.75-2.14 1.01-2.43.26-.29.58-.36.77-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.83 2.02.9 2.16.07.15.12.32.02.51-.1.19-.15.32-.29.49-.15.17-.31.38-.44.51-.15.15-.3.31-.13.61.17.29.77 1.27 1.66 2.06 1.14 1.02 2.1 1.33 2.39 1.48.29.15.46.12.63-.07.17-.19.73-.85.92-1.14.19-.29.39-.24.66-.15.27.1 1.71.81 2 .95.29.15.49.22.56.34.07.12.07.7-.17 1.38Z" />
    </svg>
  );
}

/* State 6: Request a Refund? */
interface RefundConfirmModalProps {
  open: boolean;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function RefundConfirmModal({
  open,
  submitting,
  error,
  onCancel,
  onConfirm,
}: RefundConfirmModalProps) {
  const { tc: t } = useCustomerI18n();
  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onCancel}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[360px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Request a Refund?"
    >
      <MinimalCloseHeader
        onClose={submitting ? undefined : onCancel}
        disabled={submitting}
      />

      <div className="px-6 pt-1 pb-6 text-center flex flex-col items-center">
        <div className="mb-3 flex items-center justify-center text-[#D90429]">
          <RefreshCw className="w-10 h-10" strokeWidth={2.2} />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          Request a Refund?
        </h3>

        <p className="mt-2 mb-5 text-xs sm:text-[13px] text-[#4B5563] leading-relaxed">
          {t('orderRefundConfirmBody')}
        </p>

        {error && (
          <p
            role="alert"
            className="w-full mb-3.5 rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] font-medium"
          >
            {error}
          </p>
        )}

        <div className="w-full grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onConfirm}
            className="min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>I&apos;m Sure</span>
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] disabled:opacity-50 transition-colors"
          >
            I&apos;m Not Sure
          </button>
        </div>
      </div>
    </CenteredOrderModal>
  );
}

/* State 7: Refund Request Submitted */
interface RefundSubmittedModalProps {
  open: boolean;
  whatsappSupportUrl?: string | null;
  onClose: () => void;
}

export function RefundSubmittedModal({
  open,
  onClose,
}: RefundSubmittedModalProps) {
  const { tc: t } = useCustomerI18n();
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;

  return (
    <CenteredOrderModal
      open={open}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[360px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Refund Request Submitted"
    >
      <MinimalCloseHeader onClose={onClose} />

      <div className="px-6 pt-1 pb-6 text-center flex flex-col items-center">
        <div className="mb-3.5 flex items-center justify-center text-[#16A34A]">
          <CheckCircle2 className="w-11 h-11" strokeWidth={2} />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          Refund Request Submitted
        </h3>

        <p className="mt-2 mb-5 text-xs sm:text-[13px] text-[#4B5563] leading-relaxed">
          {t('orderRefundSubmittedBody')}
        </p>

        <a
          href={supportHref}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full min-h-[44px] px-4 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
        >
          <WhatsAppIcon className="w-4 h-4 shrink-0" />
          <span>Contact Support</span>
        </a>
      </div>
    </CenteredOrderModal>
  );
}

/* States 8 & 9: Refund Pending & Refund Completed (+ Rejected/Failed safe state) */
interface RefundStatusModalProps {
  open: boolean;
  refund: CustomerRefundRequest | null;
  whatsappSupportUrl?: string | null;
  onClose: () => void;
}

export function RefundStatusModal({
  open,
  refund,
  onClose,
}: RefundStatusModalProps) {
  const { tc: t } = useCustomerI18n();
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;
  const isCompleted = refund?.status === 'refund_confirmed_completed';
  const isRejected = refund?.status === 'rejected';
  const isFailed = refund?.status === 'refund_failed';

  return (
    <CenteredOrderModal
      open={open && Boolean(refund)}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[350px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel={
        isCompleted
          ? 'Refund Completed'
          : isRejected
            ? 'Refund Rejected'
            : isFailed
              ? 'Refund Failed'
              : 'Refund Pending'
      }
    >
      {refund && (
        <>
          <MinimalCloseHeader onClose={onClose} />

          <div className="px-6 pt-1 pb-6 text-center flex flex-col items-center">
            {isCompleted ? (
              <>
                <div className="mb-3.5 flex items-center justify-center text-[#16A34A]">
                  <CheckCircle2 className="w-11 h-11" strokeWidth={2} />
                </div>
                <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
                  Refund Completed
                </h3>
                <p className="mt-1.5 mb-5 text-sm text-[#4B5563] leading-relaxed">
                  {t('orderRefundCompletedBody')}
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
                >
                  OK
                </button>
              </>
            ) : isRejected || isFailed ? (
              <>
                <div className="mb-3.5 flex items-center justify-center text-[#D90429]">
                  <AlertCircle className="w-11 h-11" strokeWidth={2} />
                </div>
                <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
                  {isRejected ? 'Refund Rejected' : 'Refund Failed'}
                </h3>
                <p className="mt-1.5 mb-5 text-xs sm:text-[13px] text-[#4B5563] leading-relaxed">
                  {isRejected
                    ? refund.review_note.trim() ||
                      t('orderRefundRejectedFallbackDesc')
                    : t('orderRefundFailedBody')}
                </p>
                <div className="w-full space-y-2.5">
                  <a
                    href={supportHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[44px] px-4 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <WhatsAppIcon className="w-4 h-4 shrink-0" />
                    <span>Contact Support</span>
                  </a>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full min-h-[42px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] transition-colors"
                  >
                    OK
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="mb-3.5 flex items-center justify-center text-[#D90429]">
                  <Clock className="w-11 h-11" strokeWidth={2} />
                </div>
                <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
                  Refund Pending
                </h3>
                <p className="mt-1.5 mb-5 text-sm text-[#4B5563] leading-relaxed">
                  {t('orderRefundPendingBody')}
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
                >
                  OK
                </button>
              </>
            )}
          </div>
        </>
      )}
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* Supporting Clean White Modals (Verification Code, Resubmit, Lookup, Ticket)*/
/* -------------------------------------------------------------------------- */

interface VerificationWaitingModalProps {
  open: boolean;
  customerEmail?: string | null;
  playerId?: string | null;
  onClose: () => void;
}

export function VerificationWaitingModal({
  open,
  customerEmail,
  playerId,
  onClose,
}: VerificationWaitingModalProps) {
  const { tc: t } = useCustomerI18n();

  return (
    <CenteredOrderModal
      open={open}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[360px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Verifying Account Details"
    >
      <MinimalCloseHeader onClose={onClose} />

      <div className="px-6 pt-2 pb-7 text-center flex flex-col items-center">
        <div className="mb-4 flex items-center justify-center">
          <BufferingSpinner className="w-12 h-12" />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          Verifying Account Details
        </h3>
        <p className="mt-1.5 text-xs sm:text-sm text-[#4B5563] leading-relaxed">
          {t('orderEmailWaitingModalBody')}
        </p>

        {(customerEmail || playerId) && (
          <div className="mt-4 w-full rounded-xl bg-[#F8F9FA] border border-black/[0.07] px-3.5 py-2.5 text-xs text-[#111827] space-y-1">
            {customerEmail && (
              <p className="font-medium break-all">{customerEmail}</p>
            )}
            {playerId && (
              <p className="font-mono text-[11px] text-[#4B5563] break-all">
                {playerId}
              </p>
            )}
          </div>
        )}
      </div>
    </CenteredOrderModal>
  );
}

interface VerificationCodeModalProps {
  open: boolean;
  codeInput: string;
  onChangeCode: (val: string) => void;
  shippingOrder: CustomerShippingOrder | null;
  activeCodeRound: CustomerCodeRound | null;
  timerState: CustomerCorrectionTimerState;
  canSubmit: boolean;
  blockedReasonCode?: CodeBlockedReasonCode | null;
  blockedReason?: string | null;
  canRequestRefund?: boolean;
  onRequestRefund?: () => void;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function VerificationCodeModal({
  open,
  codeInput,
  onChangeCode,
  shippingOrder,
  activeCodeRound,
  timerState,
  canSubmit,
  blockedReasonCode = null,
  blockedReason = null,
  canRequestRefund = false,
  onRequestRefund,
  submitting,
  error,
  onClose,
  onSubmit,
}: VerificationCodeModalProps) {
  const { tc: t } = useCustomerI18n();
  const [localError, setLocalError] = useState<string | null>(null);
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;

  const roundNumber =
    activeCodeRound?.round_number ?? shippingOrder?.active_code_round ?? 1;
  const roundMax = activeCodeRound?.max_attempts ?? (roundNumber === 3 ? 2 : 5);
  const roundUsed = activeCodeRound?.attempts_used ?? 0;
  const roundRemaining =
    activeCodeRound?.remaining_attempts ?? Math.max(0, roundMax - roundUsed);
  const totalUsed = shippingOrder?.total_code_attempts_used ?? 0;

  useEffect(() => {
    if (open) {
      setLocalError(null);
    }
  }, [open, roundNumber, roundUsed]);

  const isPendingStaffReview =
    blockedReasonCode === 'pending_review' ||
    shippingOrder?.status === 'verifying_code' ||
    Boolean(activeCodeRound?.has_pending_attempt);

  const isRoundAwaitingNext =
    !isPendingStaffReview &&
    roundNumber < 3 &&
    totalUsed < TOTAL_MAX_CODE_ATTEMPTS &&
    (blockedReasonCode === 'round_closed' ||
      blockedReasonCode === 'round_max_reached' ||
      activeCodeRound?.status === 'exhausted' ||
      roundRemaining <= 0);

  const isAllExhausted =
    !isPendingStaffReview && blockedReasonCode === 'all_attempts_used';

  const isTimerExpired = timerState.isExpired;
  const isVisibleWindow = timerState.isVisibleWindow;
  const remainingSec = timerState.remainingSeconds;
  const isUrgent =
    isVisibleWindow && remainingSec !== null && remainingSec > 0 && remainingSec <= 30;
  const formDisabled = submitting || !canSubmit || isTimerExpired;

  const handleSubmitCodeForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (isTimerExpired) {
      setLocalError(t('orderCodeExpiredError'));
      return;
    }
    if (!canSubmit) {
      setLocalError(blockedReason || t('orderCodeRequiresBackendApproval'));
      return;
    }
    const digits = codeInput.trim();
    if (!/^\d{6}$|^\d{8}$/.test(digits)) {
      setLocalError(t('orderCodeFormatError'));
      return;
    }
    setLocalError(null);
    onSubmit(e);
  };

  const displayError = localError || error;
  const stageSubtitle = t('orderCodeRoundSubtitle', {
    round: roundNumber,
    used: roundUsed,
    max: roundMax,
    remaining: roundRemaining,
    totalUsed,
    totalMax: TOTAL_MAX_CODE_ATTEMPTS,
  });

  const nextRoundNumber = roundNumber < 3 ? roundNumber + 1 : 3;
  const nextRoundMax = nextRoundNumber === 3 ? 2 : 5;

  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Enter Verification Code"
    >
      <MinimalCloseHeader
        onClose={submitting ? undefined : onClose}
        disabled={submitting}
      />

      <div className="px-4 min-[360px]:px-6 pt-1 pb-6 space-y-4 overflow-y-auto overscroll-contain">
        <div className="text-center space-y-1">
          <div className="mx-auto mb-2 flex items-center justify-center text-[#D90429]">
            <KeyRound className="w-9 h-9" strokeWidth={2} />
          </div>
          <h3 className="font-display text-[19px] font-bold text-[#111827]">
            Enter Verification Code
          </h3>
          <p className="text-xs text-[#4B5563]">
            {t('orderCodeEntryInstruction')}
          </p>
          <p className="text-xs font-medium text-[#6B7280] tabular-nums">
            {stageSubtitle}
          </p>
        </div>

        {(isVisibleWindow || isTimerExpired) && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
              isTimerExpired
                ? 'bg-[#FEF2F2] border-[#DC2626]/30 text-[#B91C1C]'
                : isUrgent
                  ? 'bg-[#FEF2F2] border-[#D90429]/30 text-[#D90429]'
                  : 'bg-[#F8F9FA] border-black/[0.06] text-[#111827]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Clock
                className={`w-3.5 h-3.5 shrink-0 ${
                  isTimerExpired || isUrgent
                    ? 'text-[#D90429]'
                    : 'text-[#6B7280]'
                }`}
              />
              <span>
                {isTimerExpired
                  ? 'Window Expired'
                  : timerState.visiblePhaseLabel || 'Correction Window'}
              </span>
            </span>
            <span
              className={`font-mono text-sm font-extrabold tabular-nums ${
                isTimerExpired || isUrgent
                  ? 'text-[#D90429]'
                  : 'text-[#111827]'
              }`}
            >
              {isTimerExpired ? '00:00' : formatCountdown(remainingSec)}
            </span>
          </div>
        )}

        {isPendingStaffReview && (
          <div className="rounded-xl border border-black/[0.08] bg-[#F8F9FA] px-3.5 py-2.5 flex items-center gap-2.5 text-left">
            <Loader2 className="w-4 h-4 animate-spin text-[#D90429] shrink-0" />
            <p className="text-xs text-[#374151] leading-snug">
              {t('orderCodeRoundPendingReviewBody', {
                round: roundNumber,
                totalUsed,
                totalMax: TOTAL_MAX_CODE_ATTEMPTS,
              })}
            </p>
          </div>
        )}

        {isRoundAwaitingNext && (
          <div className="rounded-xl border border-[#D97706]/25 bg-[#FFFBEB] px-3.5 py-2.5 text-left">
            <p className="text-xs text-[#92400E] leading-relaxed">
              {t('orderCodeRoundExhaustedWaitBody', {
                round: roundNumber,
                max: roundMax,
                nextRound: nextRoundNumber,
                nextMax: nextRoundMax,
              })}
            </p>
          </div>
        )}

        {isAllExhausted && !isRoundAwaitingNext && (
          <div className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3.5 py-2.5 text-left">
            <p className="text-xs text-[#B91C1C] leading-relaxed">
              {t('orderCodeBlockedAllAttemptsUsed')}
            </p>
          </div>
        )}

        {isTimerExpired && !isPendingStaffReview && (
          <div className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3.5 py-2.5 text-left">
            <p className="text-xs text-[#B91C1C] leading-relaxed">
              {t('orderWindowExpiredRecoveryNote')}
            </p>
          </div>
        )}

        <form noValidate onSubmit={handleSubmitCodeForm} className="space-y-4">
          <label className="space-y-1.5 block">
            <span className="sr-only">Verification Code (6 or 8 digits)</span>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              enterKeyHint="done"
              required
              autoFocus={!formDisabled}
              disabled={formDisabled}
              value={codeInput}
              onChange={(e) => {
                const digitsOnly = e.target.value
                  .replace(/\D/g, '')
                  .slice(0, 8);
                onChangeCode(digitsOnly);
                setLocalError(null);
              }}
              placeholder={t('orderCodePlaceholder')}
              maxLength={8}
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base font-mono font-bold tracking-widest text-center text-[#111827] tabular-nums disabled:bg-[#F9FAFB] disabled:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
            />
          </label>

          {displayError && (
            <p
              role="alert"
              className="text-xs text-[#B91C1C] font-medium text-center"
            >
              {displayError}
            </p>
          )}

          <button
            type="submit"
            disabled={formDisabled}
            className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-50 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Submit</span>
          </button>

          {(isRoundAwaitingNext || isTimerExpired || canRequestRefund) && (
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-1 text-xs">
              {canRequestRefund && onRequestRefund && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onRequestRefund}
                  className="font-semibold text-[#D90429] hover:underline disabled:opacity-50"
                >
                  Request a Refund
                </button>
              )}
              {(isRoundAwaitingNext || isTimerExpired) && (
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#374151] hover:underline"
                >
                  Help / Contact Support
                </a>
              )}
            </div>
          )}
        </form>
      </div>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* Standalone Verification Failed Modal                                       */
/* -------------------------------------------------------------------------- */

interface VerificationFailedModalProps {
  open: boolean;
  reason?: string | null;
  canRequestNewQueue?: boolean;
  canRequestRefund?: boolean;
  submitting: boolean;
  error: string | null;
  onRequestNewQueue: () => void;
  onRequestRefund: () => void;
  onClose: () => void;
}

export function VerificationFailedModal({
  open,
  reason,
  canRequestNewQueue = false,
  canRequestRefund = true,
  submitting,
  error,
  onRequestNewQueue,
  onRequestRefund,
  onClose,
}: VerificationFailedModalProps) {
  const { tc: t } = useCustomerI18n();
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;
  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[360px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Verification Failed"
    >
      <MinimalCloseHeader
        onClose={submitting ? undefined : onClose}
        disabled={submitting}
      />

      <div className="px-6 pt-1 pb-6 text-center flex flex-col items-center">
        <div className="mb-3 flex items-center justify-center text-[#D90429]">
          <AlertCircle className="w-11 h-11" strokeWidth={2} />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          Verification Failed
        </h3>
        <p className="mt-1.5 mb-5 text-xs sm:text-[13px] text-[#4B5563] leading-relaxed">
          {reason || t('orderVerificationFailedDefault')}
        </p>

        {error && (
          <p
            role="alert"
            className="w-full mb-4 rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] font-medium"
          >
            {error}
          </p>
        )}

        <div className="w-full space-y-2.5">
          {canRequestNewQueue && (
            <button
              type="button"
              disabled={submitting}
              onClick={onRequestNewQueue}
              className="w-full min-h-[44px] px-4 rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Get a New Queue Number</span>
            </button>
          )}

          {canRequestRefund && (
            <button
              type="button"
              disabled={submitting}
              onClick={onRequestRefund}
              className={`w-full min-h-[44px] px-4 rounded-full font-display text-sm disabled:opacity-50 transition-colors ${
                !canRequestNewQueue
                  ? 'bg-[#D90429] hover:bg-[#B80322] font-bold text-white'
                  : 'border border-black/[0.15] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827]'
              }`}
            >
              Request a Refund
            </button>
          )}

          <a
            href={supportHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (submitting) e.preventDefault();
            }}
            aria-disabled={submitting || undefined}
            className={`w-full min-h-[42px] px-4 rounded-full border border-black/[0.08] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-sm font-semibold text-[#374151] inline-flex items-center justify-center transition-colors ${
              submitting ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            Help / Contact Support
          </a>
        </div>
      </div>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* Separate Standalone 2-Option Queue Missed Modal                            */
/* -------------------------------------------------------------------------- */

interface QueueMissedModalProps {
  open: boolean;
  queuePassCount: number;
  submitting: boolean;
  error: string | null;
  onRequestNewNumber: () => void;
  onClose: () => void;
}

export function QueueMissedModal({
  open,
  queuePassCount,
  submitting,
  error,
  onRequestNewNumber,
  onClose,
}: QueueMissedModalProps) {
  const { tc: t } = useCustomerI18n();
  const supportHref = CUSTOMER_HELP_WHATSAPP_URL;
  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-[350px]"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Queue Number Missed"
    >
      <MinimalCloseHeader
        onClose={submitting ? undefined : onClose}
        disabled={submitting}
      />

      <div className="px-6 pt-1 pb-6 text-center flex flex-col items-center">
        <div className="mb-3 flex items-center justify-center text-[#D90429]">
          <Clock className="w-11 h-11" strokeWidth={2} />
        </div>

        <h3 className="font-display text-[19px] font-bold text-[#111827] leading-snug">
          {queuePassCount >= 2
            ? 'Queue Turn Missed Again'
            : 'Queue Turn Missed'}
        </h3>
        <p className="mt-1.5 mb-5 text-xs sm:text-[13px] text-[#4B5563] leading-relaxed">
          {t('orderQueueMissedBody')}
        </p>

        {error && (
          <p
            role="alert"
            className="w-full mb-4 rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C] font-medium"
          >
            {error}
          </p>
        )}

        <div className="w-full space-y-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onRequestNewNumber}
            className="w-full min-h-[44px] px-4 rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Get a New Number</span>
          </button>

          <a
            href={supportHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (submitting) e.preventDefault();
            }}
            aria-disabled={submitting || undefined}
            className={`w-full min-h-[44px] px-4 rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] inline-flex items-center justify-center transition-colors ${
              submitting ? 'pointer-events-none opacity-50' : ''
            }`}
          >
            Help
          </a>
        </div>
      </div>
    </CenteredOrderModal>
  );
}

type ResubmitStep = 'wallet' | 'phone';

interface ResubmitPaymentModalProps {
  open: boolean;
  settings: StoreSettingsBundle;
  availableWallets: typeof STORE_WALLETS;
  walletId: WalletId;
  senderPhone: string;
  onChangeWallet: (val: WalletId) => void;
  onChangePhone: (val: string) => void;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function ResubmitPaymentModal({
  open,
  settings,
  availableWallets,
  walletId,
  senderPhone,
  onChangeWallet,
  onChangePhone,
  submitting,
  error,
  onClose,
  onSubmit,
}: ResubmitPaymentModalProps) {
  const { tc: t } = useCustomerI18n();
  const [step, setStep] = useState<ResubmitStep>('wallet');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep('wallet');
      setLocalError(null);
    }
  }, [open]);

  const handleSubmitPhone = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = senderPhone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      setLocalError(t('storeSenderPhoneInvalid'));
      return;
    }
    setLocalError(null);
    onSubmit(e);
  };

  const displayError = localError || error;

  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Update Payment Claim"
    >
      <div className="bg-white px-5 pt-4 pb-3 border-b border-black/[0.06] flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#D90429]">
            {step === 'wallet' ? 'Step 1 of 2' : 'Step 2 of 2'}
          </p>
          <h3 className="font-display text-base font-bold text-[#111827] truncate">
            Update Payment Claim
          </h3>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 min-[360px]:p-5 sm:p-6 overflow-y-auto overscroll-contain">
        {availableWallets.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              {t('orderResubmitWalletsPaused')}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827]"
            >
              Close
            </button>
          </div>
        ) : step === 'wallet' ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#374151]">
                Select Wallet
              </span>
              <div className="grid grid-cols-1 gap-2">
                {availableWallets.map((w) => {
                  const active = w.id === walletId;
                  const label =
                    settings.payment_settings.wallets.find((c) => c.id === w.id)
                      ?.name || w.name;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onChangeWallet(w.id)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between transition-all ${
                        active
                          ? 'border-[#D90429] bg-red-50/50 text-[#111827]'
                          : 'border-black/[0.08] bg-white hover:bg-[#F9FAFB] text-[#374151]'
                      }`}
                    >
                      <span className="font-display text-sm font-bold">
                        {label}
                      </span>
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                          active
                            ? 'border-[#D90429] bg-[#D90429]'
                            : 'border-[#D1D5DB]'
                        }`}
                      >
                        {active && (
                          <span className="w-1.5 h-1.5 rounded-full bg-white" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setStep('phone')}
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
              >
                Continue
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitPhone} className="space-y-4">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-[#374151]">
                Sender Phone Number
              </span>
              <input
                type="tel"
                inputMode="tel"
                enterKeyHint="done"
                required
                autoFocus
                value={senderPhone}
                onChange={(e) => {
                  onChangePhone(e.target.value);
                  setLocalError(null);
                }}
                placeholder={t('orderPhoneExamplePlaceholder')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
              />
            </label>

            {displayError && (
              <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                {displayError}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep('wallet')}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] disabled:opacity-50 transition-colors"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Submit</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </CenteredOrderModal>
  );
}

interface OrderLookupModalProps {
  open: boolean;
  isAuthenticated: boolean;
  lookupRef: string;
  manualTokenInput: string;
  initialStep: 'order_id' | 'access_token';
  onChangeLookupRef: (val: string) => void;
  onChangeManualToken: (val: string) => void;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onSubmitLookup: (e: React.FormEvent) => void;
}

export function OrderLookupModal({
  open,
  isAuthenticated,
  lookupRef,
  manualTokenInput,
  initialStep,
  onChangeLookupRef,
  onChangeManualToken,
  loading,
  error,
  onClose,
  onSubmitLookup,
}: OrderLookupModalProps) {
  const { tc: t } = useCustomerI18n();
  const [step, setStep] = useState<'order_id' | 'access_token'>(initialStep);

  useEffect(() => {
    if (open) {
      setStep(initialStep);
    }
  }, [open, initialStep]);

  return (
    <CenteredOrderModal
      open={open}
      onClose={loading ? undefined : onClose}
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Find an Order"
    >
      <div className="bg-white px-5 pt-4 pb-3 border-b border-black/[0.06] flex items-center justify-between gap-3">
        <h3 className="font-display text-base font-bold text-[#111827] truncate">
          {step === 'order_id' ? 'Find an Order' : 'Enter Guest Access Token'}
        </h3>
        <button
          type="button"
          disabled={loading}
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 min-[360px]:p-5 sm:p-6 overflow-y-auto overscroll-contain">
        {step === 'order_id' ? (
          <form onSubmit={onSubmitLookup} className="space-y-3.5">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-[#374151]">
                Order ID
              </span>
              <input
                type="text"
                enterKeyHint="search"
                autoFocus
                required
                value={lookupRef}
                onChange={(e) => onChangeLookupRef(e.target.value)}
                placeholder={t('orderLookupIdPlaceholder')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
              />
            </label>

            {!isAuthenticated && (
              <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
                <span>{t('orderLookupOtherDeviceHint')}</span>
                <button
                  type="button"
                  onClick={() => setStep('access_token')}
                  className="font-semibold text-[#D90429] hover:underline whitespace-nowrap"
                >
                  Use access token
                </button>
              </div>
            )}

            {error && (
              <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                {error}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={loading}
                onClick={onClose}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Open Order</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={onSubmitLookup} className="space-y-3.5">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-[#374151]">
                Guest Access Token
              </span>
              <input
                type="password"
                autoComplete="off"
                enterKeyHint="done"
                autoFocus
                value={manualTokenInput}
                onChange={(e) => onChangeManualToken(e.target.value)}
                placeholder={t('orderLookupTokenPlaceholder')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
              />
            </label>

            {error && (
              <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                {error}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={loading}
                onClick={() => setStep('order_id')}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] disabled:opacity-50 transition-colors"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Open Order</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </CenteredOrderModal>
  );
}

const SUPPORT_TOPICS: Array<{ value: SupportSourceContext; label: string }> = [
  { value: 'checkout_payment', label: 'Payment Verification' },
  { value: 'shipping_queue_passed', label: 'Queue / Turn Passed' },
  { value: 'email_verification', label: 'Email Verification' },
  { value: 'code_verification', label: 'Code Verification' },
  { value: 'refund_dispute', label: 'Refund Inquiry' },
  { value: 'general_store', label: 'General Order Help' },
];

interface SupportTicketModalProps {
  open: boolean;
  supportContext: SupportSourceContext;
  supportSubject: string;
  supportMessage: string;
  onChangeContext: (val: SupportSourceContext) => void;
  onChangeSubject: (val: string) => void;
  onChangeMessage: (val: string) => void;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function SupportTicketModal({
  open,
  supportContext,
  supportSubject,
  supportMessage,
  onChangeContext,
  onChangeSubject,
  onChangeMessage,
  submitting,
  error,
  onClose,
  onSubmit,
}: SupportTicketModalProps) {
  const { tc: t } = useCustomerI18n();
  const [step, setStep] = useState<'topic' | 'subject' | 'message'>('topic');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep('topic');
      setLocalError(null);
    }
  }, [open]);

  const handleNextSubject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supportSubject.trim()) {
      setLocalError(t('orderSupportSubjectRequired'));
      return;
    }
    setLocalError(null);
    setStep('message');
  };

  const displayError = localError || error;

  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-md"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Open Support Ticket"
    >
      <div className="bg-white px-5 pt-4 pb-3 border-b border-black/[0.06] flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#D90429]">
            {step === 'topic'
              ? 'Step 1 of 3'
              : step === 'subject'
                ? 'Step 2 of 3'
                : 'Step 3 of 3'}
          </p>
          <h3 className="font-display text-base font-bold text-[#111827] truncate">
            New Support Ticket
          </h3>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 min-[360px]:p-5 sm:p-6 overflow-y-auto overscroll-contain">
        {step === 'topic' ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#374151]">
                Select Topic
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {SUPPORT_TOPICS.map((topic) => {
                  const active = topic.value === supportContext;
                  return (
                    <button
                      key={topic.value}
                      type="button"
                      onClick={() => onChangeContext(topic.value)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between text-xs sm:text-sm font-medium transition-all ${
                        active
                          ? 'border-[#D90429] bg-red-50/50 text-[#111827] font-semibold'
                          : 'border-black/[0.08] bg-white hover:bg-[#F9FAFB] text-[#374151]'
                      }`}
                    >
                      <span>{topic.label}</span>
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                          active
                            ? 'border-[#D90429] bg-[#D90429]'
                            : 'border-[#D1D5DB]'
                        }`}
                      >
                        {active && (
                          <span className="w-1.5 h-1.5 rounded-full bg-white" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setStep('subject')}
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
              >
                Continue
              </button>
            </div>
          </div>
        ) : step === 'subject' ? (
          <form onSubmit={handleNextSubject} className="space-y-4">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-[#374151]">
                Subject *
              </span>
              <input
                type="text"
                required
                autoFocus
                enterKeyHint="next"
                maxLength={160}
                value={supportSubject}
                onChange={(e) => {
                  onChangeSubject(e.target.value);
                  setLocalError(null);
                }}
                placeholder={t('orderSupportSubjectPlaceholder')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
              />
            </label>

            {displayError && (
              <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                {displayError}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setStep('topic')}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] transition-colors"
              >
                Back
              </button>
              <button
                type="submit"
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
              >
                Continue
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <label className="space-y-1.5 block">
              <span className="text-xs font-medium text-[#374151]">
                Message *
              </span>
              <textarea
                rows={4}
                required
                autoFocus
                enterKeyHint="done"
                maxLength={4000}
                value={supportMessage}
                onChange={(e) => {
                  onChangeMessage(e.target.value);
                  setLocalError(null);
                }}
                placeholder={t('orderSupportMessagePlaceholder')}
                className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
              />
            </label>

            {displayError && (
              <p role="alert" className="text-xs text-[#B91C1C] font-medium">
                {displayError}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep('subject')}
                className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] disabled:opacity-50 transition-colors"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Send Ticket</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </CenteredOrderModal>
  );
}

interface TicketReplyModalProps {
  ticketId: string | null;
  value: string;
  onChange: (val: string) => void;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function TicketReplyModal({
  ticketId,
  value,
  onChange,
  submitting,
  onClose,
  onSubmit,
}: TicketReplyModalProps) {
  const { tc: t } = useCustomerI18n();
  return (
    <CenteredOrderModal
      open={Boolean(ticketId)}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/50"
      panelClassName="bg-white overflow-hidden"
      ariaLabel="Reply to Support Ticket"
    >
      <div className="bg-white px-5 pt-4 pb-3 border-b border-black/[0.06] flex items-center justify-between gap-3">
        <h3 className="font-display text-base font-bold text-[#111827] truncate">
          Reply to Support
        </h3>
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={onSubmit} className="p-4 min-[360px]:p-5 sm:p-6 space-y-4 overflow-y-auto overscroll-contain">
        <label className="space-y-1.5 block">
          <span className="text-xs font-medium text-[#374151]">
            Your Message
          </span>
          <textarea
            rows={3}
            required
            autoFocus
            enterKeyHint="send"
            maxLength={2000}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('orderReplyPlaceholder')}
            className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
          />
        </label>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="flex-1 min-h-[44px] rounded-full border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] disabled:opacity-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !value.trim()}
            className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>Send Reply</span>
          </button>
        </div>
      </form>
    </CenteredOrderModal>
  );
}
