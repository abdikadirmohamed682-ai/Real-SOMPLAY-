import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, HelpCircle, KeyRound, Loader2, Mail, RotateCcw, Send, ShieldAlert, X } from 'lucide-react';
import {
  computeCustomerCorrectionTimer,
  getCustomerOrderBundle,
  getSavedCustomerOrder,
  subscribeCustomerOrderLiveSync,
  type CustomerCodeRound,
  type CustomerShippingOrder,
  type SupportSourceContext,
} from '../../services/customerOrders';
import { STORE_WALLETS, type WalletId } from '../../services/storeOrders';
import { formatUsdPrice } from '../../services/storeProducts';
import type { StoreSettingsBundle } from '../../types/database';
import { CenteredOrderModal } from './CenteredOrderModal';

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
  const shouldTick = Boolean(
    shippingOrder &&
      (shippingOrder.correction_phase !== 'none' ||
        shippingOrder.correction_phase_expires_at)
  );

  useEffect(() => {
    if (!shouldTick) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [shouldTick, shippingOrder?.correction_phase_expires_at]);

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

/* -------------------------------------------------------------------------- */
/* 0. Smooth YouTube-Style Circular Buffering Spinner                        */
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
        r="20"
        stroke="currentColor"
        strokeOpacity="0.14"
        strokeWidth="4"
      />
      <circle
        cx="24"
        cy="24"
        r="20"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray="92 126"
        strokeDashoffset="18"
      />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* 0B. Payment Verification Waiting Modal (Stage 2)                           */
/* -------------------------------------------------------------------------- */

interface PaymentVerificationWaitingModalProps {
  open: boolean;
  orderRef: string | null;
  onClose: () => void;
  onViewOrder?: () => void;
  onAdvanceToOrder?: (orderRef: string) => void;
}

export function PaymentVerificationWaitingModal({
  open,
  orderRef,
  onClose,
  onViewOrder,
  onAdvanceToOrder,
}: PaymentVerificationWaitingModalProps) {
  useEffect(() => {
    if (!open || !orderRef || !onAdvanceToOrder) return;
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
              onAdvanceToOrder(
                bundle.shipping_order?.id ?? bundle.payment_request.id
              );
            }
          })
          .catch(() => {});
      },
    });
  }, [open, orderRef, onAdvanceToOrder]);

  return (
    <CenteredOrderModal
      open={open}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/55"
      panelClassName="p-6 text-center space-y-5"
      ariaLabel="Payment Verification"
    >
      <div className="flex items-center justify-center mx-auto pt-1">
        <BufferingSpinner className="w-12 h-12 text-[#D90429]" />
      </div>

      <div className="space-y-2">
        <h3 className="font-display text-lg font-bold text-[#111827]">
          Payment Verification
        </h3>
        {orderRef && (
          <p className="text-[11px] font-mono font-semibold text-[#6B7280] tabular-nums">
            {orderRef}
          </p>
        )}
        <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
          Your payment information has been submitted successfully. Please wait
          while our team verifies your payment.
        </p>
      </div>

      <div className="space-y-2 pt-1">
        {onViewOrder && (
          <button
            type="button"
            onClick={onViewOrder}
            className="w-full min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
          >
            View Order Status
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
        >
          Close
        </button>
      </div>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Payment Verified & Live Queue Position Modal (Stage 3 & 4)              */
/* -------------------------------------------------------------------------- */

interface QueueNumberModalProps {
  open: boolean;
  shippingOrder: CustomerShippingOrder | null;
  canSubmitAccount: boolean;
  onClose: () => void;
  onOpenAccountDetails: () => void;
}

export function QueueNumberModal({
  open,
  shippingOrder,
  canSubmitAccount,
  onClose,
  onOpenAccountDetails,
}: QueueNumberModalProps) {
  const queuePos =
    shippingOrder &&
    shippingOrder.queue_bucket === 'active' &&
    shippingOrder.queue_position !== null
      ? shippingOrder.queue_position
      : null;

  return (
    <CenteredOrderModal
      open={open && Boolean(shippingOrder)}
      onClose={onClose}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/55"
      panelClassName="p-6 text-center space-y-5"
      ariaLabel="Payment Verified Successfully"
    >
      <div className="flex items-center justify-end -mt-2 -mr-2">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="-mt-3 flex flex-col items-center space-y-3">
        <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
          <CheckCircle2 className="w-6 h-6 text-[#16A34A]" />
        </div>

        <div className="space-y-1.5">
          <h3 className="font-display text-lg font-bold text-[#111827]">
            Payment Verified Successfully
          </h3>
          {shippingOrder && (
            <p className="text-[11px] font-mono text-[#6B7280] tabular-nums">
              {shippingOrder.id} · Daily #{shippingOrder.daily_order_number}
            </p>
          )}
          <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
            Your payment has been verified. Your queue number is:
          </p>
        </div>

        <div className="w-full rounded-2xl bg-[#F8F9FA] border border-black/[0.06] py-5 px-4 space-y-1.5">
          <p className="font-display text-6xl font-extrabold text-[#D90429] tracking-tight tabular-nums leading-none">
            {queuePos !== null ? queuePos : '—'}
          </p>
          {queuePos !== null && shippingOrder?.active_queue_total ? (
            <p className="text-xs font-medium text-[#6B7280] tabular-nums pt-1">
              {queuePos === 1
                ? 'You are at the front of the queue'
                : `Position ${queuePos} of ${shippingOrder.active_queue_total} active`}
            </p>
          ) : null}
        </div>

        <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed max-w-xs">
          Please wait until your number is called. Your position will update
          automatically as previous sessions are completed.
        </p>
      </div>

      <div className="space-y-2 pt-1">
        {canSubmitAccount ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAccountDetails();
            }}
            className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
          >
            Continue
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
          >
            Close
          </button>
        )}
      </div>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Refund 3-Step Centered Flow Modals                                      */
/* -------------------------------------------------------------------------- */

export type RefundFlowStep = 'confirm' | 'amount' | 'waiting' | null;

interface RefundFlowModalsProps {
  step: RefundFlowStep;
  expectedPrice: number;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirmStep: () => void;
  onSubmitAmount: (amountText: string) => void;
}

export function RefundFlowModals({
  step,
  expectedPrice,
  submitting,
  error,
  onCancel,
  onConfirmStep,
  onSubmitAmount,
}: RefundFlowModalsProps) {
  const [transferAmount, setTransferAmount] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (step === 'confirm' || step === null) {
      setTransferAmount('');
      setLocalError(null);
    } else if (step === 'amount') {
      setLocalError(null);
    }
  }, [step]);

  const handleAmountSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setLocalError(null);
    const cleaned = transferAmount.trim();
    const parsed = Number(cleaned);
    if (!cleaned || !Number.isFinite(parsed) || parsed <= 0) {
      setLocalError('Please enter a valid transfer amount greater than 0.');
      return;
    }
    onSubmitAmount(cleaned);
  };

  const displayError = localError || error;

  return (
    <>
      {/* Step 1: Confirm Refund Modal */}
      <CenteredOrderModal
        open={step === 'confirm'}
        onClose={onCancel}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-sm"
        backdropClassName="bg-black/55"
        panelClassName="p-5 sm:p-6 space-y-4"
        ariaLabel="Confirm Refund"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-red-50 border border-[#D90429]/15 flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4 text-[#D90429]" />
            </div>
            <h3 className="font-display text-base font-bold text-[#111827]">
              Confirm Refund
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
          Are you sure you want to request a refund? The applicable fee will be
          deducted, and the remaining amount will be refunded to you.
        </p>

        <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6B7280]">Order Amount</span>
            <span className="font-semibold text-[#111827] tabular-nums">
              {formatUsdPrice(expectedPrice)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6B7280]">Applicable Fee</span>
            <span className="font-semibold text-[#111827] tabular-nums">
              $0.00
            </span>
          </div>
          <div className="pt-2 border-t border-black/[0.06] flex items-center justify-between gap-2">
            <span className="font-semibold text-[#111827]">Refund Amount</span>
            <span className="font-display text-sm font-extrabold text-[#D90429] tabular-nums">
              {formatUsdPrice(expectedPrice)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirmStep}
            className="flex-[1.4] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-xs sm:text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
          >
            Confirm Refund
          </button>
        </div>
      </CenteredOrderModal>

      {/* Step 2: Enter Transfer Amount Modal (Single input field ONLY) */}
      <CenteredOrderModal
        open={step === 'amount'}
        onClose={submitting ? undefined : onCancel}
        closeOnBackdrop={!submitting}
        closeOnEscape={!submitting}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-sm"
        backdropClassName="bg-black/55"
        panelClassName="p-5 sm:p-6 space-y-4"
        ariaLabel="Enter Transfer Amount"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold text-[#111827]">
            Enter Transfer Amount
          </h3>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleAmountSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-[#374151]">
              Enter the amount you transferred
            </span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0.01"
              required
              autoFocus
              value={transferAmount}
              onChange={(e) => {
                setTransferAmount(e.target.value);
                setLocalError(null);
              }}
              placeholder="0.00"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
              onClick={onCancel}
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-[1.4] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>OK</span>
            </button>
          </div>
        </form>
      </CenteredOrderModal>

      {/* Step 3: Waiting for Verification Modal (No additional inputs) */}
      <CenteredOrderModal
        open={step === 'waiting'}
        onClose={onCancel}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-sm"
        backdropClassName="bg-black/55"
        panelClassName="p-6 text-center space-y-4"
        ariaLabel="Please Wait"
      >
        <div className="w-12 h-12 rounded-full bg-red-50 border border-[#D90429]/15 flex items-center justify-center mx-auto">
          <Loader2 className="w-6 h-6 text-[#D90429] animate-spin" />
        </div>

        <div className="space-y-1.5">
          <h3 className="font-display text-lg font-bold text-[#111827]">
            Please Wait
          </h3>
          <p className="text-xs sm:text-sm text-[#4B5563] leading-relaxed">
            Your refund request is being verified. Your refund will be processed
            as soon as possible.
          </p>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="w-full min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
        >
          Back to Order
        </button>
      </CenteredOrderModal>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Account Email & Player ID Modal (ONLY these 2 fields together)          */
/* -------------------------------------------------------------------------- */

interface AccountDetailsModalProps {
  open: boolean;
  accountEmail: string;
  accountPlayerId: string;
  onChangeEmail: (val: string) => void;
  onChangePlayerId: (val: string) => void;
  shippingOrder: CustomerShippingOrder | null;
  submitting: boolean;
  error: string | null;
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
  submitting,
  error,
  onClose,
  onSubmit,
}: AccountDetailsModalProps) {
  return (
    <CenteredOrderModal
      open={open}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-md"
      backdropClassName="bg-black/55"
      panelClassName="p-5 sm:p-6 space-y-4"
      ariaLabel="Submit Account Details"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-red-50 border border-[#D90429]/15 flex items-center justify-center shrink-0">
            <Mail className="w-4 h-4 text-[#D90429]" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-[#111827]">
              Submit Account Details
            </h3>
            <CorrectionTimerBadge
              shippingOrder={shippingOrder}
              className="text-[11px]"
            />
          </div>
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

      <form onSubmit={onSubmit} className="space-y-3.5">
        <label className="space-y-1.5 block">
          <span className="text-xs font-medium text-[#374151]">
            Account Email *
          </span>
          <input
            type="email"
            required
            autoFocus
            value={accountEmail}
            onChange={(e) => onChangeEmail(e.target.value)}
            placeholder="name@example.com"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
          />
        </label>

        <label className="space-y-1.5 block">
          <span className="text-xs font-medium text-[#374151]">
            Player ID (Optional)
          </span>
          <input
            type="text"
            value={accountPlayerId}
            onChange={(e) => onChangePlayerId(e.target.value)}
            placeholder="In-game Player ID"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
            disabled={submitting}
            onClick={onClose}
            className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Submit Account Details</span>
          </button>
        </div>
      </form>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Verification Code Modal (Single field ONLY)                             */
/* -------------------------------------------------------------------------- */

interface VerificationCodeModalProps {
  open: boolean;
  codeInput: string;
  onChangeCode: (val: string) => void;
  activeCodeRound: CustomerCodeRound | null;
  shippingOrder: CustomerShippingOrder | null;
  submitting: boolean;
  error: string | null;
  onBack: () => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function VerificationCodeModal({
  open,
  codeInput,
  onChangeCode,
  activeCodeRound,
  shippingOrder,
  submitting,
  error,
  onBack,
  onClose,
  onSubmit,
}: VerificationCodeModalProps) {
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLocalError(null);
    }
  }, [open]);

  const handleSubmitCodeForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const digits = codeInput.trim();
    if (!/^\d{6}$|^\d{8}$/.test(digits)) {
      setLocalError(
        'Please enter a valid 6-digit or 8-digit numeric verification code.'
      );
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
      backdropClassName="bg-black/55"
      panelClassName="p-5 sm:p-6 space-y-4"
      ariaLabel="Enter Verification Code"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-red-50 border border-[#D90429]/15 flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4 text-[#D90429]" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-[#111827]">
              Enter Verification Code
            </h3>
            {activeCodeRound && (
              <p className="text-[11px] font-semibold text-[#4B5563] tabular-nums">
                Round {activeCodeRound.round_number} of 3 ·{' '}
                {activeCodeRound.remaining_attempts} /{' '}
                {activeCodeRound.max_attempts} left
              </p>
            )}
          </div>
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

      {/* Prominent real correction timer header */}
      <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
        <CorrectionTimerBadge
          shippingOrder={shippingOrder}
          showExpired
          className="text-xs"
        />
        {(!shippingOrder ||
          shippingOrder.correction_phase === 'none' ||
          shippingOrder.correction_phase === 'initial_hidden_20s') && (
          <span className="text-[#4B5563] font-medium inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#D90429] shrink-0" />
            <span>Enter 6- or 8-digit code</span>
          </span>
        )}
      </div>

      <form onSubmit={handleSubmitCodeForm} className="space-y-4">
        <label className="space-y-1.5 block">
          <span className="text-xs font-medium text-[#374151]">
            Verification Code (6 or 8 digits)
          </span>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            required
            autoFocus
            value={codeInput}
            onChange={(e) => {
              const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 8);
              onChangeCode(digitsOnly);
              setLocalError(null);
            }}
            placeholder="123456 or 12345678"
            maxLength={8}
            className="w-full min-h-[46px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base font-mono font-bold tracking-widest text-center text-[#111827] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
            onClick={onBack}
            className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
          >
            Back
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Submit Code</span>
          </button>
        </div>
      </form>
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Payment Claim Resubmission Modal (One field per step)                   */
/* -------------------------------------------------------------------------- */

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
      setLocalError('Please enter a valid sender phone number (7–15 digits).');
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
      maxWidthClass="max-w-md"
      backdropClassName="bg-black/55"
      panelClassName="p-5 sm:p-6 space-y-4"
      ariaLabel="Update Payment Claim"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#D90429]">
            {step === 'wallet' ? 'Step 1 of 2' : 'Step 2 of 2'}
          </p>
          <h3 className="font-display text-base font-bold text-[#111827]">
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

      {availableWallets.length === 0 ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
            Online wallet payments are temporarily paused in store settings.
            Please check back soon or contact support.
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151]"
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setStep('phone')}
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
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
              required
              autoFocus
              value={senderPhone}
              onChange={(e) => {
                onChangePhone(e.target.value);
                setLocalError(null);
              }}
              placeholder="e.g. 061xxxxxxx"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Resubmit Payment Claim</span>
            </button>
          </div>
        </form>
      )}
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Order Lookup & Guest Token Modal (One field per step)                   */
/* -------------------------------------------------------------------------- */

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
      backdropClassName="bg-black/55"
      panelClassName="p-5 sm:p-6 space-y-4"
      ariaLabel="Find an Order"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-base font-bold text-[#111827]">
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

      {step === 'order_id' ? (
        <form onSubmit={onSubmitLookup} className="space-y-3.5">
          <label className="space-y-1.5 block">
            <span className="text-xs font-medium text-[#374151]">Order ID</span>
            <input
              type="text"
              autoFocus
              required
              value={lookupRef}
              onChange={(e) => onChangeLookupRef(e.target.value)}
              placeholder="SHP-123456 or PRQ-123456"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
            />
          </label>

          {!isAuthenticated && (
            <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
              <span>Order from another device?</span>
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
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
              autoFocus
              value={manualTokenInput}
              onChange={(e) => onChangeManualToken(e.target.value)}
              placeholder="Paste guest access token (UUID)"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Open Order</span>
            </button>
          </div>
        </form>
      )}
    </CenteredOrderModal>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Support Ticket Modal (One field per step) & Single-Field Reply Modal    */
/* -------------------------------------------------------------------------- */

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
      setLocalError('Please enter a subject.');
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
      backdropClassName="bg-black/55"
      panelClassName="p-5 sm:p-6 space-y-4"
      ariaLabel="Open Support Ticket"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-red-50 border border-[#D90429]/15 flex items-center justify-center shrink-0">
            <HelpCircle className="w-4 h-4 text-[#D90429]" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#D90429]">
              {step === 'topic'
                ? 'Step 1 of 3'
                : step === 'subject'
                  ? 'Step 2 of 3'
                  : 'Step 3 of 3'}
            </p>
            <h3 className="font-display text-base font-bold text-[#111827]">
              New Support Ticket
            </h3>
          </div>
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setStep('subject')}
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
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
              maxLength={160}
              value={supportSubject}
              onChange={(e) => {
                onChangeSubject(e.target.value);
                setLocalError(null);
              }}
              placeholder="Short summary of your issue"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] transition-colors"
            >
              Back
            </button>
            <button
              type="submit"
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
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
              maxLength={4000}
              value={supportMessage}
              onChange={(e) => {
                onChangeMessage(e.target.value);
                setLocalError(null);
              }}
              placeholder="Describe how our support team can help..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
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
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Send Support Ticket</span>
            </button>
          </div>
        </form>
      )}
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
  return (
    <CenteredOrderModal
      open={Boolean(ticketId)}
      onClose={submitting ? undefined : onClose}
      closeOnBackdrop={!submitting}
      closeOnEscape={!submitting}
      zIndexClass="z-[60]"
      maxWidthClass="max-w-sm"
      backdropClassName="bg-black/55"
      panelClassName="p-5 sm:p-6 space-y-4"
      ariaLabel="Reply to Support Ticket"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-[#111827]">
            Reply to Support
          </h3>
          {ticketId && (
            <p className="text-[11px] font-mono text-[#6B7280] truncate">
              {ticketId}
            </p>
          )}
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

      <form onSubmit={onSubmit} className="space-y-4">
        <label className="space-y-1.5 block">
          <span className="text-xs font-medium text-[#374151]">
            Your Message
          </span>
          <textarea
            rows={3}
            required
            autoFocus
            maxLength={2000}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Write your reply..."
            className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
          />
        </label>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !value.trim()}
            className="flex-[1.5] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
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
