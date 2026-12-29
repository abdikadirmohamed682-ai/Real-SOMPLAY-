import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Info,
  Loader2,
  Package,
  Percent,
  QrCode,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCustomerI18n } from '../../context/LanguageContext';
import {
  createCustomerPaymentRequest,
  getSavedCustomerOrder,
  isValidUuidToken,
  toReadableCustomerOrderError,
} from '../../services/customerOrders';
import {
  DEFAULT_PAYMENT_CONFIG,
  DEFAULT_SETTINGS_BUNDLE,
  getCheckoutPaymentSettings,
  sanitizeSafeImageUrl,
} from '../../services/storeManagement';
import {
  formatUssdAmount,
  getWalletById,
  STORE_WALLETS,
  type WalletId,
} from '../../services/storeOrders';
import { formatUsdPrice } from '../../services/storeProducts';
import type {
  PaymentConfigSettings,
  StoreProduct,
  StoreSettingsBundle,
} from '../../types/database';
import { CenteredOrderModal } from './CenteredOrderModal';
import { BufferingSpinner } from './OrderFlowSubModals';
import { scrollFocusedFieldIntoView } from '../../lib/mobileFormNavigation';
import type { PurchaseModalDraft } from '../../lib/purchaseIntent';
import { getOrCreateReferralVisitorKey } from '../../lib/referralTracking';
import { attachInfluencerOrderAttribution } from '../../services/influencers';

interface StorePurchaseModalProps {
  product: StoreProduct | null;
  settings?: StoreSettingsBundle;
  restoredDraft?: PurchaseModalDraft | null;
  onRequireAuth?: (draft: {
    product: StoreProduct;
    step: 'payment' | 'sender_phone';
    walletId: WalletId;
    senderPhone: string;
  }) => void;
  onClose: () => void;
  onOrderCreated?: (paymentRequestId: string) => void;
}

type LocalStep = 'payment' | 'sender_phone' | 'submitted';

function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
      return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
    }
  }
  return `prq-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}

function readOrCreateAttemptKey(productId: string): string {
  const storageKey = `somplay_prq_attempt_${productId}`;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing && existing.length >= 16) return existing;
    const next = generateIdempotencyKey();
    window.sessionStorage.setItem(storageKey, next);
    return next;
  } catch {
    return generateIdempotencyKey();
  }
}

function clearAttemptKey(productId: string): void {
  try {
    window.sessionStorage.removeItem(`somplay_prq_attempt_${productId}`);
  } catch {
    // Ignore storage errors
  }
}

export function StorePurchaseModal({
  product,
  settings = DEFAULT_SETTINGS_BUNDLE,
  restoredDraft = null,
  onRequireAuth,
  onClose,
  onOrderCreated,
}: StorePurchaseModalProps) {
  const { user } = useAuth();
  const { t } = useCustomerI18n();
  const lastProductRef = useRef<StoreProduct | null>(product);
  const restoredDraftRef = useRef<PurchaseModalDraft | null>(restoredDraft);
  restoredDraftRef.current = restoredDraft;
  const appliedDraftIdRef = useRef<string | null>(null);
  if (product) {
    lastProductRef.current = product;
  }
  const activeProduct = product ?? lastProductRef.current;

  const [selectedWalletId, setSelectedWalletId] =
    useState<WalletId>('golis_sahal');
  const [copied, setCopied] = useState(false);
  const [qrCopied, setQrCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrImageError, setQrImageError] = useState(false);
  const [productImgError, setProductImgError] = useState(false);
  const [localStep, setLocalStep] = useState<LocalStep>('payment');
  const [createdOrderId, setCreatedOrderId] = useState<string | null>(null);

  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentLoadError, setPaymentLoadError] = useState<string | null>(null);
  const [checkoutPaymentCfg, setCheckoutPaymentCfg] =
    useState<PaymentConfigSettings>(DEFAULT_PAYMENT_CONFIG);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const submissionKeyRef = useRef<string | null>(null);

  // Inputs (one field per step)
  const [senderPhone, setSenderPhone] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Mobile keyboard / visualViewport height adaptation while keeping modal centered
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const webCopy = settings.website_content;
  const storeCfg = settings.store_settings;

  const availableWallets = useMemo(
    () =>
      STORE_WALLETS.filter((w) => {
        const cfg = checkoutPaymentCfg.wallets.find((c) => c.id === w.id);
        return Boolean(
          cfg?.enabled && cfg.name?.trim() && cfg.receiving_number?.trim()
        );
      }),
    [checkoutPaymentCfg.wallets]
  );

  const qrImageUrl = sanitizeSafeImageUrl(checkoutPaymentCfg.qr_image_url);
  const hasValidQr = Boolean(
    checkoutPaymentCfg.qr_enabled &&
      ((checkoutPaymentCfg.qr_account_name.trim() &&
        checkoutPaymentCfg.qr_account_number.trim()) ||
        qrImageUrl)
  );

  useEffect(() => {
    if (
      availableWallets.length > 0 &&
      !availableWallets.some((w) => w.id === selectedWalletId)
    ) {
      setSelectedWalletId(availableWallets[0].id);
    }
  }, [availableWallets, selectedWalletId]);

  useEffect(() => {
    setCopied(false);
    setQrCopied(false);
    setShowQr(false);
    setQrImageError(false);
    setProductImgError(false);
    setCreatedOrderId(null);
    setFormError(null);
    setPromoCode('');
    setPaymentLoadError(null);
    setCheckoutPaymentCfg(DEFAULT_PAYMENT_CONFIG);
    submittingRef.current = false;

    const matchingDraft =
      product?.id &&
      restoredDraftRef.current &&
      restoredDraftRef.current.productId === product.id &&
      appliedDraftIdRef.current !== restoredDraftRef.current.intentId
        ? restoredDraftRef.current
        : null;

    if (matchingDraft) {
      appliedDraftIdRef.current = matchingDraft.intentId;
      setLocalStep(matchingDraft.step ?? 'payment');
      setSenderPhone(matchingDraft.senderPhone ?? '');
      if (matchingDraft.walletId) {
        setSelectedWalletId(matchingDraft.walletId);
      }
    } else {
      setLocalStep('payment');
      setSenderPhone('');
    }

    if (!product?.id) {
      submissionKeyRef.current = null;
      setPaymentLoading(false);
      return;
    }

    submissionKeyRef.current = user ? readOrCreateAttemptKey(product.id) : null;
    let cancelled = false;
    setPaymentLoading(true);

    void getCheckoutPaymentSettings(product.id)
      .then((cfg) => {
        if (cancelled) return;
        setCheckoutPaymentCfg(cfg);
      })
      .catch((err) => {
        if (cancelled) return;
        setCheckoutPaymentCfg(DEFAULT_PAYMENT_CONFIG);
        setPaymentLoadError(
          err instanceof Error && err.message.trim()
            ? err.message
            : t('storePaymentConfigLoadFailed')
        );
      })
      .finally(() => {
        if (!cancelled) setPaymentLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [product?.id]);

  useEffect(() => {
    if (!product?.id || !restoredDraft || restoredDraft.productId !== product.id) {
      return;
    }
    if (appliedDraftIdRef.current === restoredDraft.intentId) return;
    appliedDraftIdRef.current = restoredDraft.intentId;
    if (restoredDraft.walletId) {
      setSelectedWalletId(restoredDraft.walletId);
    }
    if (typeof restoredDraft.senderPhone === 'string') {
      setSenderPhone(restoredDraft.senderPhone);
    }
    if (restoredDraft.step) {
      setLocalStep(restoredDraft.step);
    }
  }, [product?.id, restoredDraft]);

  useEffect(() => {
    if (product?.id && user && !submissionKeyRef.current) {
      submissionKeyRef.current = readOrCreateAttemptKey(product.id);
    } else if (!user) {
      submissionKeyRef.current = null;
    }
  }, [product?.id, user]);

  // Adapt modal max-height cleanly when mobile virtual keyboard opens
  useEffect(() => {
    if (!product) return;
    const vv = window.visualViewport;
    if (!vv) return;

    const handleResize = () => {
      setViewportHeight(vv.height);
    };

    handleResize();
    vv.addEventListener('resize', handleResize);
    vv.addEventListener('scroll', handleResize);
    return () => {
      vv.removeEventListener('resize', handleResize);
      vv.removeEventListener('scroll', handleResize);
    };
  }, [product]);

  if (!activeProduct) return null;

  const wallet = getWalletById(selectedWalletId);
  const walletCfg = checkoutPaymentCfg.wallets.find((w) => w.id === wallet.id);
  const walletDisplayName = walletCfg?.name?.trim() || wallet.name;
  const walletReceivingNumber = walletCfg?.receiving_number?.trim() || '';
  const isSelectedWalletActive = Boolean(
    walletCfg?.enabled && walletDisplayName && walletReceivingNumber
  );

  const ussdAmount = formatUssdAmount(activeProduct.current_price);
  const ussdCode = isSelectedWalletActive
    ? wallet.buildUssd(ussdAmount, walletReceivingNumber)
    : '';
  const telHref = ussdCode ? `tel:${encodeURIComponent(ussdCode)}` : '#';

  const displayTitle =
    activeProduct.product_type === 'coins' &&
    activeProduct.coin_amount &&
    !activeProduct.name
      ? `${activeProduct.coin_amount.toLocaleString()} Coins`
      : activeProduct.name;

  const isIosBlocked =
    activeProduct.platform === 'ios' && !storeCfg.ios_enabled;
  const isGuestBlocked = !user;

  const handleInputFocus = (
    e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const target = e.currentTarget;
    window.setTimeout(() => {
      scrollFocusedFieldIntoView(target);
    }, 180);
  };

  const handleCopyCode = async () => {
    if (!ussdCode) return;
    try {
      await navigator.clipboard.writeText(ussdCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleCopyQrNumber = async () => {
    const num = checkoutPaymentCfg.qr_account_number.trim();
    if (!num) return;
    try {
      await navigator.clipboard.writeText(num);
      setQrCopied(true);
      window.setTimeout(() => setQrCopied(false), 1800);
    } catch {
      setQrCopied(false);
    }
  };

  const handleSubmitPaymentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product || submitting || submittingRef.current) return;
    setFormError(null);

    if (isGuestBlocked || !user) {
      if (onRequireAuth) {
        onRequireAuth({
          product: activeProduct,
          step: localStep === 'sender_phone' ? 'sender_phone' : 'payment',
          walletId: selectedWalletId,
          senderPhone,
        });
      } else {
        setFormError(t('storeAuthRequiredAction'));
      }
      return;
    }
    if (isIosBlocked) {
      setFormError(t('storeIosOrdersUnavailable'));
      return;
    }
    if (!isSelectedWalletActive) {
      setFormError(t('storeSelectedWalletUnavailable'));
      return;
    }
    if (!isValidPhone(senderPhone)) {
      setFormError(t('storeSenderPhoneInvalid'));
      setLocalStep('sender_phone');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (!submissionKeyRef.current) {
        submissionKeyRef.current = readOrCreateAttemptKey(product.id);
      }
      const created = await createCustomerPaymentRequest({
        productId: product.id,
        productName: displayTitle,
        expectedPrice: product.current_price,
        walletId: wallet.id,
        senderPhone: senderPhone.trim(),
        transferReference: null,
        customerNote: '',
        idempotencyKey: submissionKeyRef.current,
      });

      const savedGuestToken =
        !user && !created.access_token
          ? getSavedCustomerOrder(created.payment_request_id)?.accessToken
          : null;

      if (!user && !created.access_token && !isValidUuidToken(savedGuestToken)) {
        setFormError(
          t('storeGuestTokenMissingBrowser', {
            orderId: created.payment_request_id,
          })
        );
        return;
      }

      // Non-blocking influencer attribution (must never fail or delay checkout)
      const guestAccessToken = !user
        ? isValidUuidToken(created.access_token)
          ? created.access_token
          : isValidUuidToken(savedGuestToken)
            ? savedGuestToken
            : null
        : null;
      const visitorKey = getOrCreateReferralVisitorKey() || null;
      const cleanedPromoCode = promoCode.trim() || null;

      void attachInfluencerOrderAttribution({
        paymentRequestId: created.payment_request_id,
        accessToken: guestAccessToken,
        visitorKey,
        promoCode: cleanedPromoCode,
      }).catch(() => {
        // Silent non-blocking attribution call
      });

      clearAttemptKey(product.id);
      submissionKeyRef.current = null;
      setCreatedOrderId(created.payment_request_id);

      if (onOrderCreated) {
        onOrderCreated(created.payment_request_id);
      } else {
        setLocalStep('submitted');
      }
    } catch (err) {
      setFormError(
        toReadableCustomerOrderError(err, t('storeSubmitPaymentFailed'))
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const modalMaxHeight = viewportHeight
    ? `${Math.max(280, Math.floor(viewportHeight - 16))}px`
    : 'min(90dvh, calc(var(--vvh, 100dvh) - 1rem))';

  return (
    <>
      <CenteredOrderModal
        open={Boolean(product)}
        onClose={showQr ? () => setShowQr(false) : onClose}
        closeOnEscape={!showQr}
        zIndexClass="z-50"
        maxWidthClass="max-w-md"
        panelStyle={{ maxHeight: modalMaxHeight }}
        ariaLabelledBy="store-purchase-modal-title"
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-black/[0.06] shrink-0">
          <div className="min-w-0">
            <h3
              id="store-purchase-modal-title"
              className="font-display text-[15px] font-bold text-[#111827] truncate"
            >
              {displayTitle}
            </h3>
            {createdOrderId && (
              <p className="text-[11px] font-mono font-medium text-[#6B7280]">
                {createdOrderId}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div
          ref={scrollContainerRef}
          className="overflow-y-auto overscroll-contain p-4 space-y-4"
        >
          {/* Compact Product Summary Strip */}
          <div className="flex items-center gap-3 bg-[#F8F9FA] rounded-xl p-2.5 border border-black/[0.05]">
            <div className="w-12 h-12 rounded-lg bg-white border border-black/[0.06] flex items-center justify-center shrink-0 overflow-hidden">
              {activeProduct.image_url && !productImgError ? (
                <img
                  src={activeProduct.image_url}
                  alt={displayTitle}
                  onError={() => setProductImgError(true)}
                  className="w-full h-full object-cover block"
                />
              ) : activeProduct.product_type === 'discount' ? (
                <Percent className="w-5 h-5 text-[#D90429]" />
              ) : activeProduct.product_type === 'coins' ? (
                <Coins className="w-5 h-5 text-[#D90429]" />
              ) : activeProduct.product_type === 'player' ? (
                <User className="w-5 h-5 text-[#D90429]" />
              ) : (
                <Package className="w-5 h-5 text-[#D90429]" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold text-[#111827] truncate">
                {displayTitle}
              </p>
              <p className="text-[11px] text-[#6B7280] capitalize">
                {activeProduct.platform} · {activeProduct.product_type}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-display text-base font-extrabold text-[#D90429] tabular-nums">
                {formatUsdPrice(activeProduct.current_price)}
              </p>
            </div>
          </div>

          {localStep === 'submitted' && createdOrderId ? (
            <div className="py-6 text-center space-y-3">
              <div className="flex items-center justify-center mx-auto">
                <BufferingSpinner className="w-12 h-12" />
              </div>
              <h4 className="font-display text-lg font-bold text-[#111827]">
                Verifying Payment…
              </h4>
              <p className="text-sm text-[#4B5563]">
                {t('storePleaseWaitMoment')}
              </p>
            </div>
          ) : localStep === 'payment' ? (
            <div className="space-y-3.5">
              {storeCfg.support_note.trim() && (
                <div className="rounded-xl bg-[#FAFAFB] border border-black/[0.06] px-3 py-2 flex items-start gap-2 text-[11px] text-[#4B5563]">
                  <Info className="w-3.5 h-3.5 text-[#D90429] shrink-0 mt-0.5" />
                  <span>{storeCfg.support_note.trim()}</span>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-[#B91C1C]"
                >
                  {formError}
                </div>
              )}

              {isGuestBlocked ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2.5">
                  <p className="leading-relaxed">
                    {t('storeAuthRequiredBuyItem', { item: displayTitle })}
                  </p>
                  {onRequireAuth && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequireAuth({
                          product: activeProduct,
                          step: 'payment',
                          walletId: selectedWalletId,
                          senderPhone,
                        })
                      }
                      className="w-full min-h-[40px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-xs transition-colors"
                    >
                      Log In or Create Account
                    </button>
                  )}
                </div>
              ) : isIosBlocked ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  {t('storeIosProductOrdersUnavailable')}
                </div>
              ) : paymentLoading ? (
                <div className="py-6 text-center space-y-2">
                  <Loader2 className="w-7 h-7 text-[#D90429] animate-spin mx-auto" />
                  <p className="text-xs text-[#6B7280]">
                    {t('storeLoadingWallets')}
                  </p>
                </div>
              ) : paymentLoadError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-[#B91C1C]"
                >
                  {paymentLoadError}
                </div>
              ) : availableWallets.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  {t('storeWalletsPausedNotice')}
                </div>
              ) : (
                <>
                  {/* Wallet Selection */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-[#374151]">
                      Select Wallet
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      {availableWallets.map((w) => {
                        const active = w.id === selectedWalletId;
                        const label =
                          checkoutPaymentCfg.wallets.find((c) => c.id === w.id)
                            ?.name || w.name;
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              setSelectedWalletId(w.id);
                              setCopied(false);
                            }}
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

                  {/* Dynamic USSD Payment Code + Copy + Merchant Payment Details */}
                  <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] text-[#6B7280]">
                          Payment Code ({walletDisplayName})
                        </p>
                        <p className="font-mono text-sm font-bold text-[#111827] tracking-wide break-all">
                          {ussdCode}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyCode()}
                        className="min-h-[34px] px-3 rounded-lg border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            <span className="text-[#16A34A]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    {copied && (
                      <p className="text-[11px] font-medium text-[#16A34A]">
                        {t('storePaymentCodeCopied')}
                      </p>
                    )}

                    {hasValidQr && (
                      <div className="pt-2 border-t border-black/[0.06] flex items-center justify-between">
                        <span className="text-[11px] text-[#6B7280]">
                          {t('storeWaafiMerchantHint')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowQr(true)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D90429] hover:text-[#B80322] transition-colors"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Merchant Details</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Two Separate Action Buttons: RED Pay & GREEN I Have Paid */}
                  <div className="grid grid-cols-1 gap-2.5 pt-1">
                    <a
                      href={telHref}
                      className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm flex items-center justify-center gap-2 shadow-[0_2px_8px_rgba(217,4,41,0.25)] transition-colors"
                    >
                      <Smartphone className="w-4 h-4" />
                      <span>
                        {webCopy.pay_button_label}{' '}
                        {formatUsdPrice(activeProduct.current_price)}
                      </span>
                    </a>

                    <button
                      type="button"
                      onClick={() => {
                        if (!user) {
                          if (onRequireAuth) {
                            onRequireAuth({
                              product: activeProduct,
                              step: 'payment',
                              walletId: selectedWalletId,
                              senderPhone,
                            });
                          } else {
                            setFormError(t('storeAuthRequiredAction'));
                          }
                          return;
                        }
                        setFormError(null);
                        setLocalStep('sender_phone');
                      }}
                      className="w-full min-h-[44px] rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white font-display font-bold text-sm flex items-center justify-center gap-2 shadow-[0_2px_8px_rgba(22,163,74,0.22)] transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{webCopy.paid_button_label}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleSubmitPaymentRequest(e)}
              className="space-y-3.5"
            >
              <div className="space-y-1">
                <label
                  htmlFor="checkout-sender-phone"
                  className="block font-display text-sm font-bold text-[#111827]"
                >
                  {webCopy.sender_phone_label}
                </label>
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  {t('storeEnterSenderPhoneHint', {
                    amount: formatUsdPrice(activeProduct.current_price),
                    wallet: walletDisplayName,
                  })}
                </p>
              </div>

              <input
                id="checkout-sender-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                enterKeyHint="next"
                autoFocus
                value={senderPhone}
                onFocus={handleInputFocus}
                onChange={(e) => {
                  setSenderPhone(e.target.value);
                  setFormError(null);
                }}
                placeholder={t('storeSenderPhonePlaceholder')}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
                required
              />

              <div className="space-y-1">
                <label
                  htmlFor="checkout-promo-code"
                  className="block font-display text-xs font-semibold text-[#374151]"
                >
                  Promo Code (Optional)
                </label>
                <input
                  id="checkout-promo-code"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={32}
                  enterKeyHint="done"
                  value={promoCode}
                  onFocus={handleInputFocus}
                  onChange={(e) => setPromoCode(e.target.value)}
                  placeholder="Enter promo code if you have one"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
                />
                <p className="text-[11px] text-[#6B7280]">
                  Optional referral code — does not change the price.
                </p>
              </div>

              {formError && (
                <p
                  role="alert"
                  className="text-xs text-[#B91C1C] font-medium"
                >
                  {formError}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setFormError(null);
                    setLocalStep('payment');
                  }}
                  className="flex-1 min-h-[42px] rounded-full border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50 transition-colors"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-[1.6] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60 transition-colors"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{webCopy.sender_phone_submit_label || 'Submit'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </CenteredOrderModal>

      {/* Merchant QR Account Details & QR Image Overlay (Live Supabase Store Settings Only) */}
      <CenteredOrderModal
        open={Boolean(product && showQr && hasValidQr)}
        onClose={() => setShowQr(false)}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-sm"
        backdropClassName="bg-black/60"
        panelClassName="p-5 space-y-4 text-center"
        ariaLabel="Merchant Payment Account Details"
      >
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
            WAAFI / Merchant QR Account
          </p>
          {checkoutPaymentCfg.qr_account_name.trim() && (
            <p className="font-display text-base font-bold text-[#111827]">
              {checkoutPaymentCfg.qr_account_name}
            </p>
          )}
          {checkoutPaymentCfg.qr_account_number.trim() && (
            <p className="font-mono text-lg font-extrabold text-[#D90429] tabular-nums">
              {checkoutPaymentCfg.qr_account_number}
            </p>
          )}
        </div>

        {qrImageUrl && !qrImageError ? (
          <div className="mx-auto w-44 h-44 sm:w-52 sm:h-52 rounded-xl border border-black/[0.08] bg-white p-2 flex items-center justify-center overflow-hidden">
            <img
              src={qrImageUrl}
              alt="Merchant payment QR code"
              onError={() => setQrImageError(true)}
              className="w-full h-full object-contain"
            />
          </div>
        ) : (
          qrImageUrl &&
          qrImageError &&
          !checkoutPaymentCfg.qr_account_name.trim() &&
          !checkoutPaymentCfg.qr_account_number.trim() && (
            <p className="text-xs text-[#6B7280] py-2">
              {t('storeQrUnavailable')}
            </p>
          )
        )}

        <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3 text-xs text-[#4B5563] space-y-2">
          <p>
            {t('storeQrSendInstruction', {
              amount: formatUsdPrice(activeProduct.current_price),
              button: webCopy.paid_button_label,
            })}
          </p>
          {checkoutPaymentCfg.qr_account_number.trim() && (
            <button
              type="button"
              onClick={() => void handleCopyQrNumber()}
              className="w-full min-h-[36px] px-3 rounded-lg border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center justify-center gap-1.5"
            >
              {qrCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  <span className="text-[#16A34A]">Account Number Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Account Number</span>
                </>
              )}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowQr(false)}
          className="w-full min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
        >
          Close
        </button>
      </CenteredOrderModal>
    </>
  );
}
