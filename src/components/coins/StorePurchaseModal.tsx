import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Info,
  Loader2,
  Mail,
  Percent,
  QrCode,
  RotateCcw,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  clearSavedCustomerOrderToken,
  createStoreOrder,
  customerUpdateStoreOrder,
  fetchCustomerStoreOrder,
  formatUssdAmount,
  getSavedCustomerOrderToken,
  getWalletById,
  STORE_WALLETS,
  toReadableOrderError,
  type StoreOrder,
  type WalletId,
} from '../../services/storeOrders';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getCheckoutPaymentSettings,
} from '../../services/storeManagement';
import { formatUsdPrice } from '../../services/storeProducts';
import type {
  PaymentConfigSettings,
  StoreProduct,
  StoreSettingsBundle,
} from '../../types/database';

interface StorePurchaseModalProps {
  product: StoreProduct | null;
  settings?: StoreSettingsBundle;
  onClose: () => void;
}

type LocalStep =
  | 'payment'
  | 'sender_phone'
  | 'refund_form'
  | 'email_player_id';

function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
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
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}

export function StorePurchaseModal({
  product,
  settings = DEFAULT_SETTINGS_BUNDLE,
  onClose,
}: StorePurchaseModalProps) {
  const { user } = useAuth();
  const [selectedWalletId, setSelectedWalletId] =
    useState<WalletId>('golis_sahal');
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [localStep, setLocalStep] = useState<LocalStep>('payment');
  const [order, setOrder] = useState<StoreOrder | null>(null);
  const [resuming, setResuming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Inputs
  const [senderPhone, setSenderPhone] = useState('');
  const [refundPhone, setRefundPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Mobile keyboard / visualViewport adaptation
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const submissionKeyRef = useRef<string | null>(null);

  const [checkoutPaymentCfg, setCheckoutPaymentCfg] =
    useState<PaymentConfigSettings>(settings.payment_settings);

  const webCopy = settings.website_content;
  const storeCfg = settings.store_settings;
  const paymentCfg = checkoutPaymentCfg;

  const availableWallets = useMemo(
    () =>
      STORE_WALLETS.filter((w) => {
        const cfg = paymentCfg.wallets.find((c) => c.id === w.id);
        return Boolean(cfg?.enabled);
      }),
    [paymentCfg.wallets]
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
    setCheckoutPaymentCfg(settings.payment_settings);
  }, [settings.payment_settings]);

  useEffect(() => {
    if (!product?.id) return;
    let cancelled = false;
    void getCheckoutPaymentSettings(product.id)
      .then((cfg) => {
        if (!cancelled) setCheckoutPaymentCfg(cfg);
      })
      .catch((err) => {
        if (!cancelled) {
          setCheckoutPaymentCfg(settings.payment_settings);
          if (err instanceof Error && err.message.trim()) {
            setFormError(err.message);
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [product?.id]);

  // Reset state & resume any active persisted order whenever a product is opened
  useEffect(() => {
    const defaultWallet = availableWallets[0]?.id ?? 'golis_sahal';
    setSelectedWalletId(defaultWallet);
    setCopied(false);
    setShowQr(false);
    setLocalStep('payment');
    setOrder(null);
    setSenderPhone('');
    setRefundPhone('');
    setCustomerEmail('');
    setPlayerId('');
    setVerificationCode('');
    setFormError(null);
    submissionKeyRef.current = null;

    if (!product) {
      setResuming(false);
      return;
    }

    const saved = getSavedCustomerOrderToken(product.id);
    if (!saved) {
      setResuming(false);
      return;
    }

    let cancelled = false;
    setResuming(true);
    void fetchCustomerStoreOrder(saved.orderId, saved.accessToken)
      .then((found) => {
        if (cancelled) return;
        if (
          found &&
          found.status !== 'completed' &&
          found.status !== 'refund_completed'
        ) {
          setOrder({ ...found, access_token: saved.accessToken });
          setSelectedWalletId(found.wallet_id);
          setSenderPhone(found.sender_phone);
        } else {
          clearSavedCustomerOrderToken(product.id);
        }
      })
      .catch(() => {
        // Silent resume fallback
      })
      .finally(() => {
        if (!cancelled) setResuming(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  // Poll persisted Supabase order across devices while waiting on staff decisions
  useEffect(() => {
    if (!order?.id || !order.access_token) return;
    if (
      order.status === 'completed' ||
      order.status === 'refund_completed'
    ) {
      if (product?.id) clearSavedCustomerOrderToken(product.id);
      return;
    }

    const syncOrder = async () => {
      try {
        const latest = await fetchCustomerStoreOrder(
          order.id,
          order.access_token!
        );
        if (latest) {
          setOrder({ ...latest, access_token: order.access_token });
        }
      } catch {
        // Ignore transient poll network errors
      }
    };

    const interval = window.setInterval(() => {
      void syncOrder();
    }, 2500);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncOrder();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [order?.id, order?.access_token, order?.status, product?.id]);

  // Adapt modal height and alignment when iPhone / mobile keyboard opens
  useEffect(() => {
    if (!product) return;
    const vv = window.visualViewport;
    if (!vv) return;

    const handleResize = () => {
      const vh = vv.height;
      setViewportHeight(vh);
      setKeyboardOpen(window.innerHeight - vh > 120);
    };

    handleResize();
    vv.addEventListener('resize', handleResize);
    vv.addEventListener('scroll', handleResize);
    return () => {
      vv.removeEventListener('resize', handleResize);
      vv.removeEventListener('scroll', handleResize);
    };
  }, [product]);

  // Close on Escape
  useEffect(() => {
    if (!product) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showQr) setShowQr(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [product, showQr, onClose]);

  if (!product) return null;

  const wallet = getWalletById(selectedWalletId);
  const walletCfg = paymentCfg.wallets.find((w) => w.id === wallet.id);
  const walletDisplayName = walletCfg?.name?.trim() || wallet.name;
  const walletReceivingNumber =
    walletCfg?.receiving_number?.trim() || wallet.receivingNumber;

  const ussdAmount = formatUssdAmount(product.current_price);
  const ussdCode = wallet.buildUssd(ussdAmount, walletReceivingNumber);
  const telHref = `tel:${encodeURIComponent(ussdCode)}`;

  const displayTitle =
    product.product_type === 'coins' && product.coin_amount && !product.name
      ? `${product.coin_amount.toLocaleString()} Coins`
      : product.name;

  const handleInputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    window.setTimeout(() => {
      e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 180);
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(ussdCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmitSenderPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    if (!isValidPhone(senderPhone)) {
      setFormError('Please enter a valid phone number.');
      return;
    }

    setSubmitting(true);
    try {
      if (order && order.access_token) {
        const updated = await customerUpdateStoreOrder({
          orderId: order.id,
          accessToken: order.access_token,
          action: 'retry_payment',
          walletId: wallet.id,
          walletName: walletDisplayName,
          receivingNumber: walletReceivingNumber,
          senderPhone: senderPhone.trim(),
        });
        setOrder({ ...updated, access_token: order.access_token });
      } else {
        if (!submissionKeyRef.current) {
          submissionKeyRef.current = generateIdempotencyKey();
        }
        const created = await createStoreOrder({
          product,
          walletId: wallet.id,
          walletName: walletDisplayName,
          receivingNumber: walletReceivingNumber,
          senderPhone,
          idempotencyKey: submissionKeyRef.current,
        });
        submissionKeyRef.current = null;
        setOrder(created);
      }
    } catch (err) {
      setFormError(
        toReadableOrderError(err, 'Unable to submit payment order.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    if (!order || !order.access_token) return;
    if (!isValidPhone(refundPhone)) {
      setFormError('Please enter a valid phone number to receive the refund.');
      return;
    }

    setSubmitting(true);
    try {
      const updated = await customerUpdateStoreOrder({
        orderId: order.id,
        accessToken: order.access_token,
        action: 'request_refund',
        refundPhone: refundPhone.trim(),
      });
      setOrder({ ...updated, access_token: order.access_token });
    } catch (err) {
      setFormError(
        toReadableOrderError(err, 'Unable to submit refund request.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitEmailAndPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    if (!order || !order.access_token) return;
    if (!isValidEmail(customerEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (!playerId.trim()) {
      setFormError('Please enter your Player ID.');
      return;
    }

    setSubmitting(true);
    try {
      const updated = await customerUpdateStoreOrder({
        orderId: order.id,
        accessToken: order.access_token,
        action: 'submit_account_details',
        customerEmail: customerEmail.trim(),
        playerId: playerId.trim(),
      });
      setOrder({ ...updated, access_token: order.access_token });
      setVerificationCode('');
    } catch (err) {
      setFormError(
        toReadableOrderError(err, 'Unable to submit account details.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    if (!order || !order.access_token) return;
    if (!verificationCode.trim()) {
      setFormError('Please enter the verification code sent to your email.');
      return;
    }

    setSubmitting(true);
    try {
      const updated = await customerUpdateStoreOrder({
        orderId: order.id,
        accessToken: order.access_token,
        action: 'submit_verification_code',
        submittedCode: verificationCode.trim(),
      });
      setOrder({ ...updated, access_token: order.access_token });
    } catch (err) {
      setFormError(
        toReadableOrderError(err, 'Unable to submit verification code.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const status = order?.status ?? null;

  const modalMaxHeight = viewportHeight
    ? `${Math.max(300, Math.floor(viewportHeight - 24))}px`
    : '90dvh';

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-center bg-black/50 backdrop-blur-[2px] p-3 transition-all ${
        keyboardOpen ? 'items-start pt-3' : 'items-center'
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="store-purchase-modal-title"
      onClick={onClose}
    >
      <div
        style={{ maxHeight: modalMaxHeight }}
        className="w-full max-w-md bg-white rounded-2xl border border-black/[0.08] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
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
            {order && (
              <p className="text-[11px] font-medium text-[#6B7280]">
                Order {order.id}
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
              {product.image_url ? (
                <img
                  src={product.image_url}
                  alt={displayTitle}
                  className="w-full h-full object-contain p-1"
                />
              ) : product.product_type === 'discount' ? (
                <Percent className="w-5 h-5 text-[#D90429]" />
              ) : product.product_type === 'coins' ? (
                <Coins className="w-5 h-5 text-[#D90429]" />
              ) : (
                <User className="w-5 h-5 text-[#D90429]" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold text-[#111827] truncate">
                {displayTitle}
              </p>
              <p className="text-[11px] text-[#6B7280] capitalize">
                {product.platform} · {product.product_type}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-display text-base font-extrabold text-[#D90429]">
                {formatUsdPrice(product.current_price)}
              </p>
            </div>
          </div>

          {resuming ? (
            <div className="py-6 text-center space-y-2">
              <Loader2 className="w-7 h-7 text-[#D90429] animate-spin mx-auto" />
              <p className="text-xs text-[#6B7280]">Loading order status...</p>
            </div>
          ) : (
            <>
              {/* STAGE 1: INITIAL PAYMENT SCREEN */}
              {(!status || status === 'payment_not_verified') &&
                localStep === 'payment' && (
                  <div className="space-y-3.5">
                    {status === 'payment_not_verified' && (
                      <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2.5 text-xs text-[#B91C1C]">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold">Payment Not Verified</p>
                          <p className="mt-0.5 text-[#991B1B]">
                            Your payment has not been confirmed yet. Please
                            review the payment details below and try again.
                          </p>
                        </div>
                      </div>
                    )}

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

                    {!storeCfg.allow_guest_orders && !user && !order ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        Guest checkout is currently disabled by store settings.
                        Please sign in to place a new order.
                      </div>
                    ) : availableWallets.length === 0 ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        Online wallet payments are temporarily paused in store
                        settings. Please check back soon.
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
                                paymentCfg.wallets.find((c) => c.id === w.id)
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

                        {/* Dynamic USSD Payment Code + Copy + Discreet Show QR Code */}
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
                              Payment code copied to clipboard.
                            </p>
                          )}

                          {paymentCfg.qr_enabled && (
                            <div className="pt-2 border-t border-black/[0.06] flex items-center justify-between">
                              <span className="text-[11px] text-[#6B7280]">
                                Prefer scanning with WAAFI?
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowQr(true)}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D90429] hover:text-[#B80322] transition-colors"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>Show QR Code</span>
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
                              {formatUsdPrice(product.current_price)}
                            </span>
                          </a>

                          <button
                            type="button"
                            onClick={() => {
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
                )}

              {/* STAGE 2: SENDER PHONE NUMBER */}
              {(!status || status === 'payment_not_verified') &&
                localStep === 'sender_phone' && (
                  <form
                    onSubmit={(e) => void handleSubmitSenderPhone(e)}
                    className="space-y-3.5"
                  >
                    <div className="space-y-1">
                      <h4 className="font-display text-sm font-bold text-[#111827]">
                        {webCopy.sender_phone_label}
                      </h4>
                      <p className="text-xs text-[#6B7280] leading-relaxed">
                        Enter the phone number you used to send the payment via{' '}
                        <span className="font-semibold text-[#111827]">
                          {walletDisplayName}
                        </span>
                        .
                      </p>
                    </div>

                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={senderPhone}
                      onFocus={handleInputFocus}
                      onChange={(e) => {
                        setSenderPhone(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="e.g. 061xxxxxxx"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                      required
                    />

                    {formError && (
                      <p className="text-xs text-[#B91C1C] font-medium">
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
                        className="flex-1 min-h-[42px] rounded-full border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                      >
                        Back
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex-[1.6] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {submitting && (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        <span>{webCopy.sender_phone_submit_label}</span>
                      </button>
                    </div>
                  </form>
                )}

              {/* STAGE 3: VERIFYING PAYMENT (STAFF CONTROLLED) */}
              {status === 'verifying_payment' && (
                <div className="py-6 text-center space-y-3">
                  <Loader2 className="w-10 h-10 text-[#D90429] animate-spin mx-auto" />
                  <h4 className="font-display text-base font-bold text-[#111827]">
                    Verifying Your Payment
                  </h4>
                  <p className="text-xs text-[#6B7280] max-w-xs mx-auto leading-relaxed">
                    Our staff is checking your payment from{' '}
                    <span className="font-semibold text-[#111827]">
                      {order?.sender_phone}
                    </span>
                    . This screen will update automatically once confirmed.
                  </p>
                </div>
              )}

              {/* STAGE 4: PAYMENT CONFIRMED -> REFUND OR CONTINUE TO EMAIL & PLAYER ID */}
              {status === 'payment_confirmed' &&
                localStep !== 'refund_form' &&
                localStep !== 'email_player_id' && (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-center gap-2.5">
                      <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0" />
                      <div>
                        <p className="font-display text-sm font-bold text-[#111827]">
                          Payment Confirmed
                        </p>
                        <p className="text-xs text-[#4B5563]">
                          Continue to enter your Email and Player ID, or request
                          a refund.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setFormError(null);
                          setLocalStep('email_player_id');
                        }}
                        className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.24)]"
                      >
                        Continue to {webCopy.email_field_label} &amp;{' '}
                        {webCopy.player_id_field_label}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setFormError(null);
                          setLocalStep('refund_form');
                        }}
                        className="w-full min-h-[42px] rounded-full border border-[#D90429]/30 bg-red-50/40 hover:bg-red-50 text-[#D90429] font-display font-bold text-xs flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{webCopy.refund_button_label}</span>
                      </button>
                    </div>
                  </div>
                )}

              {/* STAGE 4B: REFUND PHONE NUMBER FORM */}
              {(status === 'payment_confirmed' ||
                status === 'refund_not_completed') &&
                localStep === 'refund_form' && (
                  <form
                    onSubmit={(e) => void handleSubmitRefund(e)}
                    className="space-y-3.5"
                  >
                    <div className="space-y-1">
                      <h4 className="font-display text-sm font-bold text-[#D90429]">
                        Request Refund
                      </h4>
                      <p className="text-xs text-[#6B7280]">
                        Enter the phone number where you want to receive your
                        refund.
                      </p>
                    </div>

                    <input
                      type="tel"
                      inputMode="tel"
                      value={refundPhone}
                      onFocus={handleInputFocus}
                      onChange={(e) => {
                        setRefundPhone(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="Refund receiving phone number"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                      required
                    />

                    {formError && (
                      <p className="text-xs text-[#B91C1C] font-medium">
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
                        className="flex-1 min-h-[42px] rounded-full border border-black/[0.1] bg-white text-xs font-semibold text-[#374151] disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex-[1.6] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {submitting && (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        <span>Submit Refund Request</span>
                      </button>
                    </div>
                  </form>
                )}

              {/* REFUND STATES */}
              {status === 'refund_requested' && (
                <div className="py-6 text-center space-y-3">
                  <Loader2 className="w-10 h-10 text-[#D90429] animate-spin mx-auto" />
                  <h4 className="font-display text-base font-bold text-[#111827]">
                    Refund Requested
                  </h4>
                  <p className="text-xs text-[#6B7280] max-w-xs mx-auto leading-relaxed">
                    Our staff is reviewing your refund request to{' '}
                    <span className="font-semibold text-[#111827]">
                      {order?.refund_phone}
                    </span>
                    .
                  </p>
                </div>
              )}

              {status === 'refund_completed' && (
                <div className="py-5 text-center space-y-3.5">
                  <CheckCircle2 className="w-11 h-11 text-[#16A34A] mx-auto" />
                  <h4 className="font-display text-base font-bold text-[#111827]">
                    Refund Completed
                  </h4>
                  <p className="text-xs text-[#4B5563] max-w-xs mx-auto leading-relaxed">
                    Your refund has been processed. Please check your account.
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full min-h-[42px] rounded-full bg-[#D90429] text-white font-display font-bold text-sm"
                  >
                    Go Back to Store
                  </button>
                </div>
              )}

              {status === 'refund_not_completed' &&
                localStep !== 'refund_form' && (
                  <div className="space-y-3.5">
                    <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 flex items-start gap-2.5 text-xs text-[#B91C1C]">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">Refund Not Completed</p>
                        <p className="mt-0.5">
                          Your refund could not be completed with the provided
                          number. You can submit another refund phone number.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setLocalStep('refund_form');
                      }}
                      className="w-full min-h-[42px] rounded-full bg-[#D90429] text-white font-display font-bold text-sm"
                    >
                      Update Refund Number
                    </button>
                  </div>
                )}

              {/* STAGE 5: EMAIL AND PLAYER ID */}
              {status === 'payment_confirmed' &&
                localStep === 'email_player_id' && (
                  <form
                    onSubmit={(e) => void handleSubmitEmailAndPlayer(e)}
                    className="space-y-3.5"
                  >
                    <div className="space-y-1">
                      <h4 className="font-display text-sm font-bold text-[#111827]">
                        Account Details
                      </h4>
                      <p className="text-xs text-[#6B7280]">
                        Enter your {webCopy.email_field_label} and{' '}
                        {webCopy.player_id_field_label} to continue.
                      </p>
                    </div>

                    <div className="space-y-2.5">
                      <input
                        type="email"
                        autoComplete="email"
                        value={customerEmail}
                        onFocus={handleInputFocus}
                        onChange={(e) => {
                          setCustomerEmail(e.target.value);
                          setFormError(null);
                        }}
                        placeholder={webCopy.email_field_label}
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                        required
                      />

                      <input
                        type="text"
                        value={playerId}
                        onFocus={handleInputFocus}
                        onChange={(e) => {
                          setPlayerId(e.target.value);
                          setFormError(null);
                        }}
                        placeholder={webCopy.player_id_field_label}
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                        required
                      />
                    </div>

                    {formError && (
                      <p className="text-xs text-[#B91C1C] font-medium">
                        {formError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.24)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      {submitting && (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      )}
                      <span>Submit</span>
                    </button>
                  </form>
                )}

              {/* STAGE 6: MANUAL VERIFICATION CODE */}
              {(status === 'awaiting_code' ||
                status === 'code_not_verified') && (
                <form
                  onSubmit={(e) => void handleSubmitCode(e)}
                  className="space-y-3.5"
                >
                  {status === 'code_not_verified' && (
                    <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-[#B91C1C]">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        The code was not verified. Please check your email and
                        enter the code again.
                      </span>
                    </div>
                  )}

                  <div className="flex items-start gap-2.5 rounded-xl bg-[#F8F9FA] border border-black/[0.06] p-3">
                    <Mail className="w-4 h-4 text-[#D90429] shrink-0 mt-0.5" />
                    <p className="text-xs text-[#4B5563] leading-relaxed">
                      A verification code was sent to{' '}
                      <span className="font-semibold text-[#111827]">
                        {order?.customer_email}
                      </span>
                      . Enter the code below.
                    </p>
                  </div>

                  <input
                    type="text"
                    autoComplete="one-time-code"
                    value={verificationCode}
                    onFocus={handleInputFocus}
                    onChange={(e) => {
                      setVerificationCode(e.target.value);
                      setFormError(null);
                    }}
                    placeholder={webCopy.code_field_label}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                    required
                  />

                  {formError && (
                    <p className="text-xs text-[#B91C1C] font-medium">
                      {formError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.24)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {submitting && (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    )}
                    <span>{webCopy.verify_button_label}</span>
                  </button>
                </form>
              )}

              {/* STAGE 6B: VERIFYING CODE */}
              {status === 'verifying_code' && (
                <div className="py-6 text-center space-y-3">
                  <Loader2 className="w-10 h-10 text-[#D90429] animate-spin mx-auto" />
                  <h4 className="font-display text-base font-bold text-[#111827]">
                    Verifying Code
                  </h4>
                  <p className="text-xs text-[#6B7280] max-w-xs mx-auto leading-relaxed">
                    Our staff is verifying your code. This screen will update
                    automatically.
                  </p>
                </div>
              )}

              {/* STAGE 7: PROCESSING */}
              {status === 'processing' && (
                <div className="py-5 text-center space-y-3.5">
                  <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center mx-auto">
                    <Clock className="w-6 h-6 text-[#D90429]" />
                  </div>
                  <h4 className="font-display text-base font-bold text-[#111827]">
                    Your order is being processed.
                  </h4>
                  <p className="text-xs font-semibold text-[#4B5563]">
                    Estimated time: Less than 5 minutes
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm shadow-[0_2px_8px_rgba(217,4,41,0.24)]"
                  >
                    Go Back to Store
                  </button>
                </div>
              )}

              {/* STAGE 8: COMPLETED */}
              {status === 'completed' && (
                <div className="py-5 text-center space-y-3.5">
                  <CheckCircle2 className="w-12 h-12 text-[#16A34A] mx-auto" />
                  <h4 className="font-display text-base font-bold text-[#111827]">
                    Order Completed Successfully
                  </h4>
                  <p className="text-xs text-[#4B5563] max-w-xs mx-auto">
                    Your order for{' '}
                    <span className="font-semibold">{displayTitle}</span> has
                    been fulfilled.
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm"
                  >
                    Go Back to Store
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Secondary QR Display Overlay (Exact Original Image, Available for All Wallets) */}
      {showQr && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Payment QR Code"
          onClick={() => setShowQr(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-black/[0.08] shadow-2xl p-5 space-y-3 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-0.5">
              <p className="font-display text-base font-bold text-[#111827]">
                {paymentCfg.qr_account_name || 'Abdikadir Mohamed'}
              </p>
              <p className="font-mono text-sm font-semibold text-[#4B5563]">
                {paymentCfg.qr_account_number || '252610560702'}
              </p>
            </div>

            <div className="w-full bg-white rounded-xl border border-black/[0.06] p-2 flex items-center justify-center">
              <img
                src="/assets/aistudio/IMG_1005_3e8a0e24.jpeg"
                alt="Abdikadir Mohamed - 252610560702 QR Code"
                className="w-full h-auto max-h-[60vh] object-contain"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowQr(false)}
              className="w-full min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-sm transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
