import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  HelpCircle,
  Info,
  KeyRound,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  canCustomerRequestNewQueueNumber,
  canCustomerRequestRefund,
  canCustomerResubmitPayment,
  canCustomerSubmitAccount,
  canCustomerSubmitCode,
  computeCustomerCorrectionTimer,
  createCustomerSupportTicket,
  getActiveCustomerCodeRound,
  getCustomerOrderBundle,
  getCustomerSupportTicket,
  getSavedCustomerOrder,
  isCustomerOrderTerminal,
  isValidUuidToken,
  listMyCustomerOrders,
  listMyCustomerSupportTickets,
  listSavedCustomerOrders,
  removeSavedCustomerOrder,
  replyCustomerSupportTicket,
  requestCustomerRefund,
  requestNewQueueNumber,
  resolveSupportSourceContext,
  resubmitCustomerPaymentClaim,
  submitCustomerShippingAccount,
  submitCustomerVerificationCode,
  subscribeCustomerOrderLiveSync,
  toReadableCustomerOrderError,
  type CustomerOrderBundle,
  type CustomerOrderSummary,
  type CustomerRefundRequest,
  type CustomerSupportTicket,
  type SavedCustomerOrderRecord,
  type SupportSourceContext,
} from '../../services/customerOrders';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getStoreSettings,
} from '../../services/storeManagement';
import { STORE_WALLETS, type WalletId } from '../../services/storeOrders';
import { formatUsdPrice } from '../../services/storeProducts';
import type { StoreProduct, StoreSettingsBundle } from '../../types/database';

interface CustomerOrderTrackingModalProps {
  open: boolean;
  onClose: () => void;
  products?: StoreProduct[];
  settings?: StoreSettingsBundle;
  initialOrderRef?: string | null;
}

function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function formatCountdown(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStageSummary(
  bundle: CustomerOrderBundle,
  isTimerExpired: boolean
): {
  title: string;
  description: string;
  tone: 'neutral' | 'action' | 'warning' | 'success' | 'danger';
} {
  const prq = bundle.payment_request;
  const shp = bundle.shipping_order;

  if (!shp) {
    switch (prq.status) {
      case 'pending_verification':
        return {
          title: 'Payment Verification Pending',
          description:
            'Our staff is verifying your transfer claim. Your shipping queue ID (SHP) will be issued as soon as payment is approved.',
          tone: 'neutral',
        };
      case 'resubmitted':
        return {
          title: 'Updated Payment Claim Under Review',
          description:
            'Your updated sender details were received and are waiting for payment verification.',
          tone: 'neutral',
        };
      case 'rejected':
        return {
          title: 'Payment Not Verified',
          description:
            prq.rejection_reason ||
            'Your payment claim could not be verified. Check your sender phone and wallet, then resubmit below.',
          tone: 'danger',
        };
      case 'cancelled_by_customer':
        return {
          title: 'Payment Request Cancelled',
          description: 'This payment request has been cancelled.',
          tone: 'danger',
        };
      case 'approved':
        return {
          title: 'Payment Approved — Preparing Shipping Order',
          description:
            'Payment has been confirmed. Refresh shortly if your shipping queue entry has not appeared yet.',
          tone: 'success',
        };
    }
  }

  if (shp.status === 'completed') {
    return {
      title: 'Order Completed',
      description:
        shp.customer_status_note ||
        'Your top-up order has been completed successfully.',
      tone: 'success',
    };
  }

  if (shp.status === 'refunded') {
    return {
      title: 'Refund Completed',
      description:
        shp.customer_status_note ||
        'Your refund has been confirmed and completed by staff.',
      tone: 'success',
    };
  }

  if (shp.status === 'refund_pending') {
    return {
      title: 'Refund Under Review',
      description:
        shp.customer_status_note ||
        'Your refund request is paused for manual staff review and payout confirmation.',
      tone: 'warning',
    };
  }

  if (shp.queue_bucket === 'frozen' || shp.status === 'frozen_by_staff') {
    return {
      title: 'Order Temporarily Frozen',
      description:
        shp.customer_status_note ||
        'Your order is currently in the Frozen list while keeping its SHP ID and Daily Number. Wait for staff or open support.',
      tone: 'warning',
    };
  }

  if (shp.queue_bucket === 'incomplete' || shp.status === 'incomplete_order') {
    return {
      title: 'Order Marked Incomplete',
      description:
        shp.customer_status_note ||
        'This order is in the Incomplete list while keeping its SHP ID and Daily Number. Contact support to continue.',
      tone: 'warning',
    };
  }

  if (shp.queue_bucket === 'support' || shp.status === 'escalated_to_support') {
    return {
      title: 'Escalated to Support',
      description:
        shp.customer_status_note ||
        'Your order has been forwarded to customer support for review.',
      tone: 'warning',
    };
  }

  if (isTimerExpired && (shp.status === 'email_not_verified' || shp.status === 'code_not_verified')) {
    return {
      title: 'Correction Window Expired',
      description:
        'The correction time window has expired. Please wait for the staff member to reopen a correction window or open a support ticket.',
      tone: 'danger',
    };
  }

  switch (shp.status) {
    case 'queued_for_shipping':
    case 'awaiting_account_email':
      return {
        title: 'Submit Your Account Email & Player ID',
        description:
          shp.customer_status_note ||
          'Enter the account email (and Player ID if applicable) so staff can verify the destination account.',
        tone: 'action',
      };
    case 'verifying_account_email':
      return {
        title: 'Verifying Account Email',
        description:
          shp.customer_status_note ||
          'Your account email has been submitted and is waiting for manual employee verification.',
        tone: 'neutral',
      };
    case 'email_not_verified':
      return {
        title: 'Email Needs Correction',
        description:
          shp.customer_status_note ||
          'The submitted email could not be verified. Please double-check and submit it again.',
        tone: 'danger',
      };
    case 'awaiting_verification_code':
      return {
        title: 'Enter Verification Code',
        description:
          shp.customer_status_note ||
          'Your email is verified. Enter the login/verification code requested for your account.',
        tone: 'action',
      };
    case 'verifying_code':
      return {
        title: 'Verifying Submitted Code',
        description:
          shp.customer_status_note ||
          'Your verification code is awaiting manual staff check.',
        tone: 'neutral',
      };
    case 'code_not_verified':
      return {
        title: 'Verification Code Not Verified',
        description:
          shp.customer_status_note ||
          'That verification code did not work. Submit a fresh code if attempts remain in your open round.',
        tone: 'danger',
      };
    case 'topup_in_progress':
      return {
        title: 'Top-Up In Progress',
        description:
          shp.customer_status_note ||
          'Your code has been verified and staff is completing the delivery.',
        tone: 'success',
      };
    default:
      return {
        title: 'Order In Progress',
        description: shp.customer_status_note || 'Tracking your order updates.',
        tone: 'neutral',
      };
  }
}

function formatRefundStatusLabel(r: CustomerRefundRequest): string {
  switch (r.status) {
    case 'pending_review':
      return 'Pending Staff Review';
    case 'escalated_mismatch_review':
      return r.phone_match_status === 'unverified_original_sender'
        ? 'Halted — Original Sender Verification Needed'
        : 'Halted — Sender Phone Mismatch Review';
    case 'approved_for_manual_payout':
      return 'Approved — Awaiting Manual Payout';
    case 'refund_confirmed_completed':
      return 'Refund Confirmed & Completed';
    case 'refund_failed':
      return 'Refund Payout Failed — Contact Support or Retry';
    case 'rejected':
      return 'Refund Request Rejected';
  }
}

function formatTicketStatusLabel(status: CustomerSupportTicket['status']): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'assigned':
      return 'Assigned to Staff';
    case 'waiting_on_customer':
      return 'Waiting for Your Reply';
    case 'waiting_on_internal_team':
      return 'Under Internal Review';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
  }
}

function formatQueueBucketLabel(bucket: string): string {
  switch (bucket) {
    case 'active':
      return 'Active Queue';
    case 'frozen':
      return 'Frozen';
    case 'incomplete':
      return 'Incomplete';
    case 'support':
      return 'Support';
    case 'closed':
      return 'Closed';
    default:
      return bucket;
  }
}

function formatOrderSummaryStatus(ord: CustomerOrderSummary): {
  label: string;
  isEnded: boolean;
  badgeClass: string;
} {
  const s = ord.shipping_status;
  if (!s) {
    switch (ord.payment_status) {
      case 'pending_verification':
        return {
          label: 'Verifying Payment',
          isEnded: false,
          badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        };
      case 'resubmitted':
        return {
          label: 'Payment Resubmitted',
          isEnded: false,
          badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        };
      case 'rejected':
        return {
          label: 'Payment Rejected',
          isEnded: false,
          badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
        };
      case 'cancelled_by_customer':
        return {
          label: 'Cancelled',
          isEnded: true,
          badgeClass: 'bg-[#F3F4F6] text-[#4B5563] border-black/[0.08]',
        };
      case 'approved':
        return {
          label: 'Payment Approved',
          isEnded: false,
          badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        };
    }
  }

  switch (s) {
    case 'completed':
      return {
        label: 'Completed',
        isEnded: true,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'refunded':
      return {
        label: 'Refunded',
        isEnded: true,
        badgeClass: 'bg-[#F3F4F6] text-[#4B5563] border-black/[0.08]',
      };
    case 'refund_pending':
      return {
        label: 'Refund Pending',
        isEnded: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'queued_for_shipping':
    case 'awaiting_account_email':
      return {
        label: 'Awaiting Email',
        isEnded: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'verifying_account_email':
      return {
        label: 'Checking Email',
        isEnded: false,
        badgeClass: 'bg-[#F3F4F6] text-[#111827] border-black/[0.1]',
        };
    case 'email_not_verified':
      return {
        label: 'Email Rejected',
        isEnded: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'awaiting_verification_code':
      return {
        label: 'Awaiting Code',
        isEnded: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'verifying_code':
      return {
        label: 'Checking Code',
        isEnded: false,
        badgeClass: 'bg-[#F3F4F6] text-[#111827] border-black/[0.1]',
      };
    case 'code_not_verified':
      return {
        label: 'Code Rejected',
        isEnded: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'topup_in_progress':
      return {
        label: 'Top-Up In Progress',
        isEnded: false,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'frozen_by_staff':
      return {
        label: 'Frozen',
        isEnded: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'incomplete_order':
      return {
        label: 'Incomplete',
        isEnded: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'escalated_to_support':
      return {
        label: 'Support Review',
        isEnded: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    default:
      return {
        label: String(s).replace(/_/g, ' '),
        isEnded: ord.queue_bucket === 'closed',
        badgeClass: 'bg-[#F3F4F6] text-[#374151] border-black/[0.08]',
      };
  }
}

export function CustomerOrderTrackingModal({
  open,
  onClose,
  settings = DEFAULT_SETTINGS_BUNDLE,
  initialOrderRef = null,
}: CustomerOrderTrackingModalProps) {
  const { user } = useAuth();
  const [savedOrders, setSavedOrders] = useState<SavedCustomerOrderRecord[]>(
    () => listSavedCustomerOrders()
  );
  const [myOrders, setMyOrders] = useState<CustomerOrderSummary[]>([]);
  const [myTickets, setMyTickets] = useState<CustomerSupportTicket[]>([]);
  const [expandedAccountTicket, setExpandedAccountTicket] =
    useState<CustomerSupportTicket | null>(null);
  const [loadingAccountHistory, setLoadingAccountHistory] = useState(false);
  const [loadingTicketId, setLoadingTicketId] = useState<string | null>(null);

  // Lookup & Active Bundle state
  const [lookupRef, setLookupRef] = useState('');
  const [manualTokenInput, setManualTokenInput] = useState('');
  const [showManualTokenField, setShowManualTokenField] = useState(false);
  const [showLookupBar, setShowLookupBar] = useState(false);
  const [showTicketsList, setShowTicketsList] = useState(false);
  const [activeRef, setActiveRef] = useState<string | null>(null);
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [bundle, setBundle] = useState<CustomerOrderBundle | null>(null);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState(false);

  // Live clock for correction timers
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Payment Resubmit inputs
  const [resubmitWalletId, setResubmitWalletId] =
    useState<WalletId>('golis_sahal');
  const [resubmitSenderPhone, setResubmitSenderPhone] = useState('');
  const [resubmitTransferRef, setResubmitTransferRef] = useState('');
  const [resubmitNote, setResubmitNote] = useState('');

  // Account submission inputs
  const [accountEmail, setAccountEmail] = useState('');
  const [accountPlayerId, setAccountPlayerId] = useState('');

  // Verification code input
  const [codeInput, setCodeInput] = useState('');

  // Refund panel & input (claimed sender phone ONLY)
  const [refundOpen, setRefundOpen] = useState(false);
  const [claimedSenderPhone, setClaimedSenderPhone] = useState('');
  const [refundReason, setRefundReason] = useState('');

  // Support panel & inputs
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportContext, setSupportContext] =
    useState<SupportSourceContext>('general_store');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingTicketId, setReplyingTicketId] = useState<string | null>(null);

  const [fallbackSettings, setFallbackSettings] =
    useState<StoreSettingsBundle | null>(null);
  const resolvedSettings =
    settings !== DEFAULT_SETTINGS_BUNDLE
      ? settings
      : (fallbackSettings ?? settings);

  const availableWallets = useMemo(
    () =>
      STORE_WALLETS.filter((w) => {
        const cfg = resolvedSettings.payment_settings.wallets.find(
          (c) => c.id === w.id
        );
        return cfg ? Boolean(cfg.enabled) : true;
      }),
    [resolvedSettings.payment_settings.wallets]
  );

  const refreshSavedList = useCallback(() => {
    setSavedOrders(listSavedCustomerOrders());
  }, []);

  const refreshAccountHistory = useCallback(async () => {
    if (!user || !isSupabaseConfigured) {
      setMyOrders([]);
      setMyTickets([]);
      return { orders: [] as CustomerOrderSummary[], tickets: [] as CustomerSupportTicket[] };
    }
    setLoadingAccountHistory(true);
    try {
      const [ordersList, ticketsList] = await Promise.all([
        listMyCustomerOrders(25).catch(() => [] as CustomerOrderSummary[]),
        listMyCustomerSupportTickets(25).catch(
          () => [] as CustomerSupportTicket[]
        ),
      ]);
      setMyOrders(ordersList);
      setMyTickets(ticketsList);
      return { orders: ordersList, tickets: ticketsList };
    } finally {
      setLoadingAccountHistory(false);
    }
  }, [user]);

  const loadOrderBundle = useCallback(
    async (
      orderRef: string,
      explicitToken?: string | null,
      silent = false
    ) => {
      const cleanRef = orderRef.trim();
      if (!cleanRef) return;

      if (!silent) {
        setLoadingBundle(true);
        setLookupError(null);
        setActionError(null);
        setActionSuccess(null);
      } else {
        setRefreshing(true);
      }

      const saved = getSavedCustomerOrder(cleanRef);
      const tokenToUse =
        (explicitToken && isValidUuidToken(explicitToken)
          ? explicitToken.trim()
          : null) ??
        (saved?.accessToken && isValidUuidToken(saved.accessToken)
          ? saved.accessToken
          : null);

      try {
        const fetched = await getCustomerOrderBundle(cleanRef, tokenToUse);
        if (!fetched) {
          if (!silent) {
            setBundle(null);
            setActiveRef(null);
            setLookupError(
              user
                ? 'Order not found or you are not authorized to view it.'
                : 'Order not found. For guest orders created on another device, enter the guest access token below.'
            );
            if (!user) setShowManualTokenField(true);
          }
          return;
        }

        setBundle(fetched);
        setActiveRef(fetched.shipping_order?.id ?? fetched.payment_request.id);
        setActiveToken(tokenToUse);
        setLookupRef(fetched.shipping_order?.id ?? fetched.payment_request.id);
        setLookupError(null);
        refreshSavedList();

        // Sync sensible input defaults only on non-silent load
        if (!silent) {
          setResubmitWalletId(fetched.payment_request.wallet_id);
          setResubmitSenderPhone(fetched.payment_request.sender_phone_raw);
          setResubmitTransferRef(
            fetched.payment_request.transfer_reference ?? ''
          );
          if (fetched.shipping_order?.customer_email) {
            setAccountEmail(fetched.shipping_order.customer_email);
          }
          if (fetched.shipping_order?.player_id) {
            setAccountPlayerId(fetched.shipping_order.player_id);
          }
          setSupportContext(resolveSupportSourceContext(fetched));
        }
      } catch (err) {
        if (!silent) {
          setLookupError(
            toReadableCustomerOrderError(err, 'Unable to load order details.')
          );
        }
      } finally {
        setLoadingBundle(false);
        setRefreshing(false);
      }
    },
    [refreshSavedList, user]
  );

  // Sync open / initial props — default to inbox list unless initialOrderRef is supplied
  useEffect(() => {
    if (!open) return;
    refreshSavedList();
    setActionError(null);
    setActionSuccess(null);
    setLookupError(null);
    setShowLookupBar(false);
    setShowManualTokenField(false);
    setRefundOpen(false);
    setSupportOpen(false);

    if (initialOrderRef?.trim()) {
      setLookupRef(initialOrderRef.trim());
      void loadOrderBundle(initialOrderRef.trim(), null, false);
    } else {
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
      setLookupRef('');
    }

    if (user && isSupabaseConfigured) {
      void refreshAccountHistory();
    } else {
      setMyOrders([]);
      setMyTickets([]);
      setExpandedAccountTicket(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialOrderRef, user]);

  useEffect(() => {
    if (!open || !isSupabaseConfigured || settings !== DEFAULT_SETTINGS_BUNDLE) {
      return;
    }
    let cancelled = false;
    void getStoreSettings()
      .then((loaded) => {
        if (!cancelled) setFallbackSettings(loaded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, settings]);

  // 1s timer tick when tracking a shipping order with a correction phase
  const hasActiveClock = Boolean(
    open &&
      bundle?.shipping_order &&
      (bundle.shipping_order.correction_phase !== 'none' ||
        bundle.shipping_order.correction_phase_expires_at)
  );
  useEffect(() => {
    if (!hasActiveClock) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActiveClock]);

  // Live synchronization: order_sync_signals + polling fallback + presence heartbeat
  const isTerminal = isCustomerOrderTerminal(bundle);
  const hasShippingOrder = Boolean(bundle?.shipping_order);

  useEffect(() => {
    if (!open || !activeRef || !bundle) return;
    return subscribeCustomerOrderLiveSync({
      orderRef: activeRef,
      accessToken: activeToken,
      hasShippingOrder,
      isTerminal,
      onSyncTrigger: () => {
        void loadOrderBundle(activeRef, activeToken, true);
      },
    });
  }, [
    open,
    activeRef,
    activeToken,
    bundle,
    hasShippingOrder,
    isTerminal,
    loadOrderBundle,
  ]);

  const { activeInboxOrders, endedInboxOrders, uniqueSavedOrders } =
    useMemo(() => {
      const seenRefs = new Set<string>();
      const activeList: Array<{
        ord: CustomerOrderSummary;
        statusInfo: ReturnType<typeof formatOrderSummaryStatus>;
      }> = [];
      const endedList: Array<{
        ord: CustomerOrderSummary;
        statusInfo: ReturnType<typeof formatOrderSummaryStatus>;
      }> = [];

      for (const ord of myOrders) {
        seenRefs.add(ord.payment_request_id);
        if (ord.shipping_order_id) seenRefs.add(ord.shipping_order_id);
        const statusInfo = formatOrderSummaryStatus(ord);
        if (statusInfo.isEnded) {
          endedList.push({ ord, statusInfo });
        } else {
          activeList.push({ ord, statusInfo });
        }
      }

      const unsyncedSaved = savedOrders.filter((rec) => {
        if (seenRefs.has(rec.orderRef)) return false;
        if (rec.shippingOrderId && seenRefs.has(rec.shippingOrderId)) {
          return false;
        }
        return true;
      });

      return {
        activeInboxOrders: activeList,
        endedInboxOrders: endedList,
        uniqueSavedOrders: unsyncedSaved,
      };
    }, [myOrders, savedOrders]);

  if (!open) return null;

  const timerState = computeCustomerCorrectionTimer(
    bundle?.shipping_order ?? null,
    nowMs
  );
  const stage = bundle
    ? getStageSummary(bundle, timerState.isExpired)
    : null;
  const canResubmitPayment = canCustomerResubmitPayment(bundle);
  const canSubmitAccount = canCustomerSubmitAccount(bundle, timerState);
  const codeEligibility = canCustomerSubmitCode(bundle, timerState);
  const activeCodeRound = getActiveCustomerCodeRound(
    bundle?.shipping_order ?? null
  );
  const canNewQueueNumber = canCustomerRequestNewQueueNumber(bundle);
  const canRefund = canCustomerRequestRefund(bundle);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ref = lookupRef.trim();
    if (!ref) {
      setLookupError('Enter your SHP ID or PRQ ID to track an order.');
      return;
    }
    const token = manualTokenInput.trim() || null;
    if (token && !isValidUuidToken(token)) {
      setLookupError('Guest access token must be a valid UUID.');
      return;
    }
    void loadOrderBundle(ref, token, false);
  };

  const handleForgetSaved = (orderRef: string, e: React.MouseEvent) => {
    e.stopPropagation();
    removeSavedCustomerOrder(orderRef);
    refreshSavedList();
    if (
      bundle &&
      (bundle.payment_request.id === orderRef ||
        bundle.shipping_order?.id === orderRef)
    ) {
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
    }
  };

  const handleResubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle || submittingAction) return;
    setActionError(null);
    setActionSuccess(null);

    if (!isValidPhone(resubmitSenderPhone)) {
      setActionError('Please enter a valid sender phone number (7–15 digits).');
      return;
    }

    setSubmittingAction(true);
    try {
      const updated = await resubmitCustomerPaymentClaim({
        paymentRequestId: bundle.payment_request.id,
        accessToken: activeToken,
        walletId: resubmitWalletId,
        senderPhone: resubmitSenderPhone,
        transferReference: resubmitTransferRef || null,
        customerNote: resubmitNote,
      });
      setBundle(updated);
      setActionSuccess('Updated payment claim submitted for staff verification.');
      refreshSavedList();
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not update payment claim.')
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleSubmitAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle?.shipping_order || submittingAction) return;
    setActionError(null);
    setActionSuccess(null);

    if (!isValidEmail(accountEmail)) {
      setActionError('Please enter a valid account email address.');
      return;
    }

    setSubmittingAction(true);
    try {
      const updated = await submitCustomerShippingAccount({
        shippingOrderId: bundle.shipping_order.id,
        accessToken: activeToken,
        customerEmail: accountEmail,
        playerId: accountPlayerId || null,
      });
      setBundle(updated);
      setActionSuccess(
        'Account email submitted. Please wait while staff verifies it.'
      );
      refreshSavedList();
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not submit account email.')
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle?.shipping_order || submittingAction) return;
    setActionError(null);
    setActionSuccess(null);

    if (!codeInput.trim()) {
      setActionError('Please enter the verification code.');
      return;
    }

    setSubmittingAction(true);
    try {
      const updated = await submitCustomerVerificationCode({
        shippingOrderId: bundle.shipping_order.id,
        accessToken: activeToken,
        code: codeInput,
      });
      setBundle(updated);
      setCodeInput('');
      setActionSuccess(
        'Verification code submitted for manual employee review.'
      );
      refreshSavedList();
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not submit verification code.')
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleRequestNewQueue = async () => {
    if (!bundle?.shipping_order || submittingAction || !canNewQueueNumber) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setSubmittingAction(true);
    try {
      const updated = await requestNewQueueNumber(
        bundle.shipping_order.id,
        activeToken
      );
      setBundle(updated);
      setActionSuccess(
        'New queue number requested. Staff will place your order back in the queue shortly.'
      );
      refreshSavedList();
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(
          err,
          'Could not request a new queue number.'
        )
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleRequestRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle || submittingAction || !canRefund) return;
    setActionError(null);
    setActionSuccess(null);

    if (!isValidPhone(claimedSenderPhone)) {
      setActionError(
        'Enter the phone number you originally sent payment from (7–15 digits).'
      );
      return;
    }

    setSubmittingAction(true);
    try {
      const updated = await requestCustomerRefund({
        orderRef: bundle.shipping_order?.id ?? bundle.payment_request.id,
        accessToken: activeToken,
        claimedSenderPhone,
        reason: refundReason,
      });
      setBundle(updated);
      setRefundOpen(false);
      setClaimedSenderPhone('');
      setRefundReason('');
      setActionSuccess(
        'Refund request submitted. Refund requires staff review and manual payout confirmation.'
      );
      refreshSavedList();
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not submit refund request.')
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleCreateSupportTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle || submittingAction) return;
    setActionError(null);
    setActionSuccess(null);

    if (!supportSubject.trim() || !supportMessage.trim()) {
      setActionError('Please provide both a subject and a message.');
      return;
    }

    setSubmittingAction(true);
    try {
      const latestRefundId = bundle.refund_requests[0]?.id ?? null;
      const res = await createCustomerSupportTicket({
        orderRef: bundle.shipping_order?.id ?? bundle.payment_request.id,
        accessToken: activeToken,
        subject: supportSubject,
        message: supportMessage,
        sourceContext: supportContext,
        refundRequestId:
          supportContext === 'refund_dispute' ? latestRefundId : null,
      });
      setSupportSubject('');
      setSupportMessage('');
      setActionSuccess(`Support ticket ${res.ticket_id} opened.`);
      await loadOrderBundle(
        bundle.shipping_order?.id ?? bundle.payment_request.id,
        activeToken,
        true
      );
      if (user) {
        void refreshAccountHistory();
      }
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not create support ticket.')
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleOpenAccountTicket = async (ticket: CustomerSupportTicket) => {
    if (expandedAccountTicket?.id === ticket.id) {
      setExpandedAccountTicket(null);
      return;
    }
    setLoadingTicketId(ticket.id);
    setActionError(null);
    try {
      const fullTicket = await getCustomerSupportTicket(ticket.id, activeToken);
      setExpandedAccountTicket(fullTicket ?? ticket);
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not load support ticket details.')
      );
    } finally {
      setLoadingTicketId(null);
    }
  };

  const handleReplySupportTicket = async (ticketId: string) => {
    const body = (replyDrafts[ticketId] ?? '').trim();
    if (!body || replyingTicketId) return;
    setActionError(null);
    setActionSuccess(null);
    setReplyingTicketId(ticketId);
    try {
      await replyCustomerSupportTicket({
        ticketId,
        accessToken: activeToken,
        message: body,
      });
      setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
      setActionSuccess('Reply sent to support.');
      if (activeRef) {
        await loadOrderBundle(activeRef, activeToken, true);
      }
      if (expandedAccountTicket?.id === ticketId) {
        const refreshedTicket = await getCustomerSupportTicket(
          ticketId,
          activeToken
        ).catch(() => null);
        if (refreshedTicket) setExpandedAccountTicket(refreshedTicket);
      }
      if (user) {
        void refreshAccountHistory();
      }
    } catch (err) {
      setActionError(
        toReadableCustomerOrderError(err, 'Could not send reply.')
      );
    } finally {
      setReplyingTicketId(null);
    }
  };

  const handleBackToInbox = () => {
    setBundle(null);
    setActiveRef(null);
    setActiveToken(null);
    setLookupError(null);
    setActionError(null);
    setActionSuccess(null);
    setRefundOpen(false);
    setSupportOpen(false);
    if (user && isSupabaseConfigured) {
      void refreshAccountHistory();
    }
    refreshSavedList();
  };

  const showCodeSection = Boolean(
    bundle?.shipping_order &&
      bundle.shipping_order.email_verification_status ===
        'verified_successfully' &&
      (bundle.shipping_order.status === 'awaiting_verification_code' ||
        bundle.shipping_order.status === 'verifying_code' ||
        bundle.shipping_order.status === 'code_not_verified' ||
        bundle.shipping_order.code_rounds.length > 0) &&
      bundle.shipping_order.status !== 'completed' &&
      bundle.shipping_order.status !== 'refunded'
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-order-tracker-title"
    >
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-black/[0.08] shadow-xl flex flex-col max-h-[92dvh] overflow-hidden">
        {/* Mobile grab affordance */}
        <div className="w-10 h-1.5 rounded-full bg-[#D1D5DB] mx-auto mt-2.5 sm:hidden shrink-0" />

        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-black/[0.06] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {bundle ? (
              <button
                type="button"
                onClick={handleBackToInbox}
                aria-label="Back to My Orders"
                className="min-h-[38px] min-w-[38px] -ml-1.5 rounded-xl hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            ) : null}
            <div className="min-w-0">
              <h2
                id="customer-order-tracker-title"
                className="font-display text-base sm:text-lg font-bold text-[#111827] truncate"
              >
                {bundle
                  ? bundle.shipping_order?.id ?? bundle.payment_request.id
                  : 'My Orders'}
              </h2>
              <p className="text-xs text-[#6B7280] truncate">
                {bundle
                  ? bundle.payment_request.product_name
                  : 'Your coin and top-up orders'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {bundle ? (
              <button
                type="button"
                onClick={() => {
                  if (activeRef) {
                    void loadOrderBundle(activeRef, activeToken, true);
                  }
                }}
                disabled={refreshing}
                aria-label="Refresh order"
                title="Refresh"
                className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center transition-colors"
              >
                <RefreshCw
                  className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
                />
              </button>
            ) : (
              user && (
                <button
                  type="button"
                  onClick={() => void refreshAccountHistory()}
                  disabled={loadingAccountHistory}
                  aria-label="Refresh orders"
                  title="Refresh"
                  className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center transition-colors"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${loadingAccountHistory ? 'animate-spin' : ''}`}
                  />
                </button>
              )
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close My Orders"
              className="min-h-[40px] min-w-[40px] rounded-xl hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
          {resolvedSettings.store_settings.support_note.trim() && (
            <div className="rounded-xl border border-black/[0.06] bg-[#FAFAFB] px-3.5 py-2.5 flex items-start gap-2 text-xs text-[#4B5563]">
              <Info className="w-4 h-4 text-[#D90429] shrink-0 mt-0.5" />
              <span>{resolvedSettings.store_settings.support_note.trim()}</span>
            </div>
          )}

          {!isSupabaseConfigured && (
            <div className="rounded-xl border border-black/[0.08] bg-[#F8F9FA] p-4 text-xs text-[#4B5563]">
              Store database connection is not configured in this environment.
            </div>
          )}

          {actionError && (
            <div className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3.5 py-3 flex items-start gap-2.5 text-xs text-[#991B1B]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}

          {actionSuccess && (
            <div className="rounded-xl border border-[#16A34A]/25 bg-[#F0FDF4] px-3.5 py-3 flex items-start gap-2.5 text-xs text-[#166534]">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {loadingBundle && !bundle ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280]">
              <Loader2 className="w-5 h-5 animate-spin text-[#D90429]" />
              <span>Opening order...</span>
            </div>
          ) : !bundle ? (
            /* Order Inbox View */
            <div className="space-y-4">
              {loadingAccountHistory && myOrders.length === 0 ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#D90429]" />
                  <span>Loading your orders...</span>
                </div>
              ) : (
                <>
                  {/* Active Orders (Needs Action / In Progress) */}
                  {activeInboxOrders.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="flex items-center justify-between px-0.5">
                        <h3 className="text-xs font-semibold text-[#111827]">
                          Active Orders
                        </h3>
                        <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                          {activeInboxOrders.length}
                        </span>
                      </div>
                      <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] bg-white overflow-hidden">
                        {activeInboxOrders.map(({ ord, statusInfo }) => {
                          const displayRef =
                            ord.shipping_order_id || ord.payment_request_id;
                          return (
                            <button
                              key={ord.payment_request_id}
                              type="button"
                              onClick={() => {
                                setLookupRef(displayRef);
                                void loadOrderBundle(displayRef, null, false);
                              }}
                              className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FAFAFB] transition-colors min-h-[54px]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full bg-[#D90429] shrink-0"
                                  aria-hidden="true"
                                />
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-semibold text-[#111827] truncate">
                                    {ord.product_name}{' '}
                                    <span className="font-normal text-[#6B7280] tabular-nums">
                                      · {displayRef}
                                    </span>
                                  </p>
                                  <p className="text-[11px] text-[#6B7280] tabular-nums truncate">
                                    {formatShortTime(ord.created_at)}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${statusInfo.badgeClass}`}
                                >
                                  {statusInfo.label}
                                </span>
                                <ChevronRight className="w-4 h-4 text-[#9CA3AF]" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Completed & Ended Order History */}
                  {endedInboxOrders.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="flex items-center justify-between px-0.5">
                        <h3 className="text-xs font-semibold text-[#6B7280]">
                          Completed &amp; Ended
                        </h3>
                        <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                          {endedInboxOrders.length}
                        </span>
                      </div>
                      <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] bg-white overflow-hidden">
                        {endedInboxOrders.map(({ ord, statusInfo }) => {
                          const displayRef =
                            ord.shipping_order_id || ord.payment_request_id;
                          return (
                            <button
                              key={ord.payment_request_id}
                              type="button"
                              onClick={() => {
                                setLookupRef(displayRef);
                                void loadOrderBundle(displayRef, null, false);
                              }}
                              className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FAFAFB] transition-colors min-h-[54px]"
                            >
                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-medium text-[#111827] truncate">
                                  {ord.product_name}{' '}
                                  <span className="font-normal text-[#6B7280] tabular-nums">
                                    · {displayRef}
                                  </span>
                                </p>
                                <p className="text-[11px] text-[#6B7280] tabular-nums truncate">
                                  {formatShortTime(ord.created_at)}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${statusInfo.badgeClass}`}
                                >
                                  {statusInfo.label}
                                </span>
                                <ChevronRight className="w-4 h-4 text-[#9CA3AF]" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Saved Guest / Device Orders (deduplicated) */}
                  {uniqueSavedOrders.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="flex items-center justify-between px-0.5">
                        <h3 className="text-xs font-semibold text-[#6B7280]">
                          Saved on This Device
                        </h3>
                        <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                          {uniqueSavedOrders.length}
                        </span>
                      </div>
                      <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] bg-white overflow-hidden">
                        {uniqueSavedOrders.slice(0, 8).map((rec) => {
                          const displayRef = rec.shippingOrderId || rec.orderRef;
                          return (
                            <div
                              key={rec.orderRef}
                              className="flex items-center justify-between gap-2 px-3.5 py-1 hover:bg-[#FAFAFB] transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setLookupRef(displayRef);
                                  void loadOrderBundle(
                                    displayRef,
                                    rec.accessToken,
                                    false
                                  );
                                }}
                                className="flex-1 min-w-0 min-h-[48px] py-2 text-left flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-semibold text-[#111827] truncate">
                                    {rec.productName || 'Order'}{' '}
                                    <span className="font-normal text-[#6B7280] tabular-nums">
                                      · {displayRef}
                                    </span>
                                  </p>
                                  <p className="text-[11px] text-[#6B7280] tabular-nums truncate">
                                    {formatShortTime(rec.updatedAt)}
                                  </p>
                                </div>
                                <span className="px-2 py-0.5 rounded-md border border-black/[0.08] bg-[#F3F4F6] text-[11px] font-semibold text-[#374151] whitespace-nowrap shrink-0">
                                  View
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleForgetSaved(rec.orderRef, e)}
                                aria-label={`Remove ${displayRef} from saved list`}
                                className="min-h-[38px] min-w-[38px] rounded-lg text-[#9CA3AF] hover:text-[#D90429] hover:bg-[#FEF2F2] flex items-center justify-center shrink-0 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Empty Inbox State */}
                  {activeInboxOrders.length === 0 &&
                    endedInboxOrders.length === 0 &&
                    uniqueSavedOrders.length === 0 && (
                      <div className="rounded-2xl border border-dashed border-black/[0.1] bg-[#FAFAFB] py-10 px-6 text-center space-y-2">
                        <div className="w-10 h-10 rounded-full bg-white border border-black/[0.06] text-[#6B7280] flex items-center justify-center mx-auto">
                          <ShoppingBag className="w-5 h-5" />
                        </div>
                        <p className="text-sm font-semibold text-[#111827]">
                          No orders yet
                        </p>
                        <p className="text-xs text-[#6B7280] max-w-xs mx-auto">
                          Your coin and top-up orders placed in Coins &amp; Packs
                          will appear here.
                        </p>
                      </div>
                    )}

                  {/* Compact Order ID Lookup Toggle */}
                  <div className="pt-1 border-t border-black/[0.06] space-y-2.5">
                    {!showLookupBar && !lookupError ? (
                      <button
                        type="button"
                        onClick={() => setShowLookupBar(true)}
                        className="text-xs font-semibold text-[#D90429] hover:underline"
                      >
                        Find an order by Order ID
                      </button>
                    ) : (
                      <form
                        onSubmit={handleLookupSubmit}
                        className="space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={lookupRef}
                            onChange={(e) => setLookupRef(e.target.value)}
                            placeholder="Order ID (SHP-123456 or PRQ-123456)"
                            aria-label="Order reference ID"
                            className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/25 focus:border-[#D90429]"
                          />
                          <button
                            type="submit"
                            disabled={loadingBundle}
                            className="min-h-[42px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            {loadingBundle ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : null}
                            <span>Open Order</span>
                          </button>
                        </div>

                        {!user && (
                          <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
                            <span>Guest orders stay saved on this browser.</span>
                            <button
                              type="button"
                              onClick={() =>
                                setShowManualTokenField((v) => !v)
                              }
                              className="text-[#D90429] font-medium hover:underline whitespace-nowrap shrink-0"
                            >
                              {showManualTokenField
                                ? 'Hide token'
                                : 'Use device token'}
                            </button>
                          </div>
                        )}

                        {showManualTokenField && (
                          <input
                            type="password"
                            autoComplete="off"
                            value={manualTokenInput}
                            onChange={(e) =>
                              setManualTokenInput(e.target.value)
                            }
                            placeholder="Paste guest access token (UUID)"
                            aria-label="Guest access token"
                            className="w-full min-h-[42px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#D90429]/25"
                          />
                        )}

                        {lookupError && (
                          <p className="text-xs text-[#DC2626] font-medium">
                            {lookupError}
                          </p>
                        )}
                      </form>
                    )}
                  </div>
                </>
              )}

              {/* Optional Compact Account Support Tickets Toggle */}
              {user && myTickets.length > 0 && (
                <div className="pt-1 border-t border-black/[0.06] space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setShowTicketsList((v) => !v)}
                    className="w-full flex items-center justify-between text-xs font-semibold text-[#4B5563] hover:text-[#111827]"
                  >
                    <span>Support Tickets ({myTickets.length})</span>
                    <span>{showTicketsList ? 'Hide' : 'Show'}</span>
                  </button>

                  {showTicketsList && (
                    <div className="divide-y divide-black/[0.06] rounded-xl border border-black/[0.07] bg-[#FAFAFB] overflow-hidden">
                      {myTickets.map((ticket) => {
                        const isExpanded =
                          expandedAccountTicket?.id === ticket.id;
                        const activeTicketData = isExpanded
                          ? expandedAccountTicket
                          : ticket;
                        const linkedRef =
                          ticket.shipping_order_id || ticket.payment_request_id;
                        return (
                          <div key={ticket.id} className="p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleOpenAccountTicket(ticket)
                                }
                                className="text-left min-w-0 flex-1"
                              >
                                <p className="text-xs font-bold text-[#111827] truncate">
                                  {ticket.subject}
                                </p>
                                <p className="text-[11px] text-[#6B7280] tabular-nums">
                                  {ticket.id} ·{' '}
                                  {formatTicketStatusLabel(ticket.status)} ·{' '}
                                  {formatShortTime(ticket.updated_at)}
                                </p>
                              </button>
                              <div className="flex items-center gap-2 shrink-0">
                                {linkedRef && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLookupRef(linkedRef);
                                      void loadOrderBundle(linkedRef, null, false);
                                    }}
                                    className="text-[11px] font-semibold text-[#D90429] hover:underline whitespace-nowrap"
                                  >
                                    Open {linkedRef}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleOpenAccountTicket(ticket)
                                  }
                                  className="min-h-[32px] px-2.5 rounded-lg border border-black/[0.1] bg-white text-[11px] font-semibold text-[#111827]"
                                >
                                  {loadingTicketId === ticket.id
                                    ? 'Loading...'
                                    : isExpanded
                                      ? 'Hide'
                                      : 'View'}
                                </button>
                              </div>
                            </div>

                            {isExpanded && activeTicketData && (
                              <div className="space-y-2.5 pt-2 border-t border-black/[0.06]">
                                {activeTicketData.messages.length === 0 ? (
                                  <p className="text-xs text-[#6B7280]">
                                    No messages loaded yet.
                                  </p>
                                ) : (
                                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                                    {activeTicketData.messages.map((msg) => (
                                      <div
                                        key={msg.id}
                                        className={`rounded-lg px-3 py-2 text-xs ${
                                          msg.sender_type === 'customer'
                                            ? 'bg-white border border-black/[0.06]'
                                            : 'bg-[#F3F4F6] text-[#111827]'
                                        }`}
                                      >
                                        <p className="text-[11px] font-semibold text-[#4B5563] mb-0.5">
                                          {msg.sender_type === 'customer'
                                            ? 'You'
                                            : msg.sender_type === 'system'
                                              ? 'System'
                                              : msg.sender_display_name ||
                                                (msg.sender_type === 'admin'
                                                  ? 'Admin'
                                                  : 'Support')}{' '}
                                          · {formatShortTime(msg.created_at)}
                                        </p>
                                        <p className="text-[#111827] whitespace-pre-wrap break-words">
                                          {msg.body}
                                        </p>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {activeTicketData.status !== 'closed' && (
                                  <div className="flex gap-2">
                                    <input
                                      type="text"
                                      value={replyDrafts[ticket.id] ?? ''}
                                      onChange={(e) =>
                                        setReplyDrafts((prev) => ({
                                          ...prev,
                                          [ticket.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="Reply to this ticket..."
                                      className="flex-1 min-h-[40px] px-3 rounded-xl border border-black/[0.12] bg-white text-xs text-[#111827]"
                                    />
                                    <button
                                      type="button"
                                      disabled={
                                        replyingTicketId === ticket.id ||
                                        !(replyDrafts[ticket.id] ?? '').trim()
                                      }
                                      onClick={() =>
                                        void handleReplySupportTicket(ticket.id)
                                      }
                                      aria-label="Send ticket reply"
                                      className="min-h-[40px] px-3 rounded-xl bg-[#111827] hover:bg-black disabled:opacity-50 text-white inline-flex items-center justify-center shrink-0"
                                    >
                                      {replyingTicketId === ticket.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Send className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : stage ? (
            <div className="space-y-4">
              {/* Order Summary Header */}
              <div className="rounded-2xl border border-black/[0.08] bg-[#FAFAFB] px-4 py-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-sm sm:text-base font-bold text-[#111827]">
                    {bundle.payment_request.product_name}
                  </span>
                  <span className="text-xs font-bold text-[#111827] tabular-nums">
                    {formatUsdPrice(bundle.payment_request.expected_price)}
                  </span>
                </div>
                <p className="text-xs text-[#6B7280] tabular-nums">
                  {bundle.shipping_order
                    ? `${bundle.shipping_order.id} · Daily #${bundle.shipping_order.daily_order_number}`
                    : bundle.payment_request.id}{' '}
                  · {bundle.payment_request.wallet_name} ·{' '}
                  {formatShortTime(bundle.payment_request.created_at)}
                </p>
                {bundle.shipping_order && (
                  <p className="text-[11px] text-[#6B7280] tabular-nums">
                    Payment Ref: {bundle.payment_request.id}
                    {bundle.shipping_order.completed_at
                      ? ` · Completed: ${formatShortTime(bundle.shipping_order.completed_at)}`
                      : ''}
                  </p>
                )}
              </div>

              {/* Queue Metrics Row (only while active & SHP exists) */}
              {bundle.shipping_order && !isTerminal && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      <div className="rounded-2xl border border-black/[0.07] bg-[#FAFAFB] px-3.5 py-2.5">
                        <p className="text-[11px] text-[#6B7280]">Queue</p>
                        <p className="text-sm font-bold text-[#111827]">
                          {formatQueueBucketLabel(
                            bundle.shipping_order.queue_bucket
                          )}
                        </p>
                      </div>

                      <div className="rounded-2xl border border-black/[0.07] bg-[#FAFAFB] px-3.5 py-2.5">
                        <p className="text-[11px] text-[#6B7280]">
                          Global Position
                        </p>
                        <p className="text-sm font-bold text-[#111827] tabular-nums">
                          {bundle.shipping_order.queue_bucket === 'active' &&
                          bundle.shipping_order.queue_position !== null
                            ? `#${bundle.shipping_order.queue_position}${
                                bundle.shipping_order.active_queue_total
                                  ? ` / ${bundle.shipping_order.active_queue_total}`
                                  : ''
                              }`
                            : 'Preserved'}
                        </p>
                      </div>

                      <div className="col-span-2 sm:col-span-1 rounded-2xl border border-black/[0.07] bg-[#FAFAFB] px-3.5 py-2.5">
                        <p className="text-[11px] text-[#6B7280]">
                          Code Attempts
                        </p>
                        <p className="text-sm font-bold text-[#111827] tabular-nums">
                          {bundle.shipping_order.total_code_attempts_used} / 12
                          {bundle.shipping_order.active_code_round > 0
                            ? ` (R${bundle.shipping_order.active_code_round}/3)`
                            : ''}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Queue Pass Notice */}
                  {bundle.shipping_order &&
                    bundle.shipping_order.queue_pass_status !== 'none' &&
                    bundle.shipping_order.queue_pass_status !== 'resolved' && (
                      <div className="rounded-2xl border border-[#D97706]/30 bg-[#FFFBEB] p-3.5 space-y-2.5">
                        <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
                          <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <p className="font-semibold">
                              {bundle.shipping_order.queue_pass_status ===
                              'new_number_requested'
                                ? 'New Queue Number Requested'
                                : bundle.shipping_order.queue_pass_status ===
                                    'passed_again'
                                  ? 'Your Queue Turn Passed Again'
                                  : 'Your Queue Turn Passed'}
                            </p>
                            <p>
                              {bundle.shipping_order.queue_pass_status ===
                              'new_number_requested'
                                ? 'Staff has received your request and will re-queue your order at the end of the active queue.'
                                : 'Your SHP ID and Daily Order Number remain preserved. You can request a new queue number or contact support.'}
                            </p>
                          </div>
                        </div>

                        {canNewQueueNumber && (
                          <button
                            type="button"
                            disabled={submittingAction}
                            onClick={() => void handleRequestNewQueue()}
                            className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            {submittingAction ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <RotateCcw className="w-4 h-4" />
                            )}
                            <span>Request New Queue Number</span>
                          </button>
                        )}
                      </div>
                    )}

                  {/* Stage Summary & Visible Correction Countdown */}
                  <div
                    className={`rounded-2xl border p-4 space-y-2 ${
                      stage.tone === 'danger'
                        ? 'border-[#DC2626]/25 bg-[#FEF2F2]/70'
                        : stage.tone === 'warning'
                          ? 'border-[#D97706]/30 bg-[#FFFBEB]/80'
                          : stage.tone === 'success'
                            ? 'border-[#16A34A]/25 bg-[#F0FDF4]/80'
                            : stage.tone === 'action'
                              ? 'border-[#D90429]/25 bg-[#FFF5F6]'
                              : 'border-black/[0.08] bg-[#FAFAFB]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-display text-sm sm:text-base font-bold text-[#111827]">
                        {stage.title}
                      </p>
                      {timerState.isVisibleWindow && (
                        <span className="text-xs font-bold text-[#D90429] tabular-nums inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          <span>
                            {timerState.visiblePhaseLabel} ·{' '}
                            {formatCountdown(timerState.remainingSeconds)}
                          </span>
                        </span>
                      )}
                      {timerState.isExpired && (
                        <span className="text-xs font-bold text-[#B91C1C] inline-flex items-center gap-1">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Window Expired</span>
                        </span>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">
                      {stage.description}
                    </p>
                  </div>

                  {/* 1. Payment Claim Resubmission */}
                  {canResubmitPayment && (
                    <form
                      onSubmit={handleResubmitPayment}
                      className="rounded-2xl border border-black/[0.08] p-4 space-y-3 bg-white"
                    >
                      <h3 className="font-display text-sm font-bold text-[#111827]">
                        Update Payment Claim
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1 block">
                          <span className="text-xs font-medium text-[#374151]">
                            Wallet
                          </span>
                          <select
                            value={resubmitWalletId}
                            onChange={(e) =>
                              setResubmitWalletId(e.target.value as WalletId)
                            }
                            className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
                          >
                            {availableWallets.map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-xs font-medium text-[#374151]">
                            Sender Phone Number
                          </span>
                          <input
                            type="tel"
                            value={resubmitSenderPhone}
                            onChange={(e) =>
                              setResubmitSenderPhone(e.target.value)
                            }
                            placeholder="e.g. 061xxxxxxx"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1 block">
                          <span className="text-xs font-medium text-[#374151]">
                            Transfer Reference (Optional)
                          </span>
                          <input
                            type="text"
                            value={resubmitTransferRef}
                            onChange={(e) =>
                              setResubmitTransferRef(e.target.value)
                            }
                            placeholder="Transaction ID if available"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
                          />
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-xs font-medium text-[#374151]">
                            Note (Optional)
                          </span>
                          <input
                            type="text"
                            value={resubmitNote}
                            onChange={(e) => setResubmitNote(e.target.value)}
                            placeholder="Any helpful payment note"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={submittingAction}
                        className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        {submittingAction ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : null}
                        <span>Resubmit Payment Claim</span>
                      </button>
                    </form>
                  )}

                  {/* 2. Account Email & Player ID Submission */}
                  {canSubmitAccount && (
                    <form
                      onSubmit={handleSubmitAccount}
                      className="rounded-2xl border border-black/[0.08] p-4 space-y-3 bg-white"
                    >
                      <div className="flex items-center gap-2">
                        <Mail className="w-4 h-4 text-[#D90429] shrink-0" />
                        <h3 className="font-display text-sm font-bold text-[#111827]">
                          Submit Account Details
                        </h3>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1 block">
                          <span className="text-xs font-medium text-[#374151]">
                            Account Email *
                          </span>
                          <input
                            type="email"
                            required
                            value={accountEmail}
                            onChange={(e) => setAccountEmail(e.target.value)}
                            placeholder="name@example.com"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
                          />
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-xs font-medium text-[#374151]">
                            Player ID (Optional)
                          </span>
                          <input
                            type="text"
                            value={accountPlayerId}
                            onChange={(e) => setAccountPlayerId(e.target.value)}
                            placeholder="In-game Player ID"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
                          />
                        </label>
                      </div>

                      <button
                        type="submit"
                        disabled={submittingAction}
                        className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        {submittingAction ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : null}
                        <span>Submit Account Details</span>
                      </button>
                    </form>
                  )}

                  {/* Read-only submitted account details summary */}
                  {bundle.shipping_order?.customer_email && !canSubmitAccount && (
                    <div className="rounded-2xl border border-black/[0.07] bg-[#FAFAFB] px-4 py-3 text-xs text-[#374151] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[#6B7280]">Account: </span>
                        <span className="font-semibold text-[#111827]">
                          {bundle.shipping_order.customer_email}
                        </span>
                        {bundle.shipping_order.player_id && (
                          <span className="text-[#6B7280] tabular-nums">
                            {' '}
                            · Player ID: {bundle.shipping_order.player_id}
                          </span>
                        )}
                      </div>
                      <span className="font-medium text-[#111827]">
                        {bundle.shipping_order.email_verification_status ===
                        'verified_successfully'
                          ? 'Email Verified'
                          : bundle.shipping_order.email_verification_status ===
                              'pending_employee_check'
                            ? 'Pending Staff Check'
                            : 'Needs Attention'}
                      </span>
                    </div>
                  )}

                  {/* 3. Verification Code Submission (5 + 5 + 2 Rounds) */}
                  {showCodeSection && bundle.shipping_order && (
                    <div className="rounded-2xl border border-black/[0.08] p-4 space-y-3 bg-white">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-[#D90429] shrink-0" />
                          <h3 className="font-display text-sm font-bold text-[#111827]">
                            Verification Code
                          </h3>
                        </div>
                        {activeCodeRound && (
                          <span className="text-xs font-semibold text-[#374151] tabular-nums">
                            Round {activeCodeRound.round_number} of 3 ·{' '}
                            {activeCodeRound.remaining_attempts} /{' '}
                            {activeCodeRound.max_attempts} left
                          </span>
                        )}
                      </div>

                      {/* Clean unboxed round progress */}
                      {bundle.shipping_order.code_rounds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7280] tabular-nums">
                          {bundle.shipping_order.code_rounds.map((r) => (
                            <span key={r.round_number}>
                              Round {r.round_number}: {r.attempts_used}/
                              {r.max_attempts} (
                              {r.status === 'open'
                                ? 'Open'
                                : r.status === 'verified_success'
                                  ? 'Verified'
                                  : r.status === 'exhausted'
                                    ? 'Exhausted'
                                    : r.status === 'closed_by_staff'
                                      ? 'Closed by Staff'
                                      : 'Closed'}
                              )
                            </span>
                          ))}
                        </div>
                      )}

                      {codeEligibility.allowed ? (
                        <form
                          onSubmit={handleSubmitCode}
                          className="flex flex-col sm:flex-row gap-2"
                        >
                          <input
                            type="text"
                            value={codeInput}
                            onChange={(e) => setCodeInput(e.target.value)}
                            placeholder="Enter verification code"
                            aria-label="Verification code"
                            maxLength={64}
                            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] text-sm text-[#111827] tabular-nums"
                          />
                          <button
                            type="submit"
                            disabled={submittingAction}
                            className="min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            {submittingAction ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : null}
                            <span>Submit Code</span>
                          </button>
                        </form>
                      ) : codeEligibility.blockedReason ? (
                        <p className="text-xs text-[#4B5563] bg-[#FAFAFB] rounded-xl px-3 py-2.5 border border-black/[0.06]">
                          {codeEligibility.blockedReason}
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* 4. Existing Refund Requests */}
                  {bundle.refund_requests.length > 0 && (
                    <div className="rounded-2xl border border-black/[0.08] p-4 space-y-2.5 bg-white">
                      <h3 className="font-display text-sm font-bold text-[#111827]">
                        Refund Requests
                      </h3>
                      <div className="divide-y divide-black/[0.06]">
                        {bundle.refund_requests.map((r) => (
                          <div
                            key={r.id}
                            className="py-2.5 first:pt-0 last:pb-0 space-y-1 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#111827] tabular-nums">
                                {r.id} · {formatUsdPrice(r.refund_amount)}
                              </span>
                              <span className="font-medium text-[#374151]">
                                {formatRefundStatusLabel(r)}
                              </span>
                            </div>
                            <p className="text-[#6B7280] tabular-nums">
                              Claimed sender: {r.claimed_sender_phone_raw} ·{' '}
                              {formatShortTime(r.created_at)}
                            </p>
                            {r.status === 'refund_confirmed_completed' &&
                              r.payout_reference && (
                                <p className="text-[#166534] font-medium tabular-nums">
                                  Payout reference: {r.payout_reference}
                                </p>
                              )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 5. Customer Action Bar (Refund + Support) */}
                  <div className="flex flex-wrap items-center gap-2">
                    {canRefund && (
                      <button
                        type="button"
                        onClick={() => setRefundOpen((v) => !v)}
                        className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#111827] whitespace-nowrap inline-flex items-center gap-2 transition-colors"
                      >
                        <RotateCcw className="w-4 h-4 text-[#D90429]" />
                        <span>{refundOpen ? 'Hide Refund Form' : 'Request Refund'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setSupportOpen((v) => !v)}
                      className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#111827] whitespace-nowrap inline-flex items-center gap-2 transition-colors"
                    >
                      <HelpCircle className="w-4 h-4 text-[#D90429]" />
                      <span>
                        Support
                        {bundle.support_tickets.length > 0
                          ? ` (${bundle.support_tickets.length})`
                          : ''}
                      </span>
                    </button>
                  </div>

                  {/* Refund Request Inline Form (Claimed Sender Phone ONLY) */}
                  {canRefund && refundOpen && (
                    <form
                      onSubmit={handleRequestRefund}
                      className="rounded-2xl border border-black/[0.08] bg-[#FAFAFB] p-4 space-y-3"
                    >
                      <div className="space-y-1">
                        <h3 className="font-display text-sm font-bold text-[#111827]">
                          Request Refund Verification
                        </h3>
                        <p className="text-xs text-[#4B5563]">
                          For security, enter the exact original phone number
                          you paid from. Refunds cannot be sent to an alternate
                          number and require staff review and manual payout
                          confirmation.
                        </p>
                      </div>

                      <label className="space-y-1 block">
                        <span className="text-xs font-medium text-[#374151]">
                          Original Sender Phone Number *
                        </span>
                        <input
                          type="tel"
                          required
                          value={claimedSenderPhone}
                          onChange={(e) =>
                            setClaimedSenderPhone(e.target.value)
                          }
                          placeholder="Phone number you originally paid from"
                          className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
                        />
                      </label>

                      <label className="space-y-1 block">
                        <span className="text-xs font-medium text-[#374151]">
                          Reason (Optional)
                        </span>
                        <input
                          type="text"
                          value={refundReason}
                          onChange={(e) => setRefundReason(e.target.value)}
                          placeholder="Brief reason for your refund request"
                          maxLength={500}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
                        />
                      </label>

                      <button
                        type="submit"
                        disabled={submittingAction}
                        className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        {submittingAction ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : null}
                        <span>Submit Refund Request</span>
                      </button>
                    </form>
                  )}

                  {/* Customer Support Section */}
                  {(supportOpen || bundle.support_tickets.length > 0) && (
                    <section className="rounded-2xl border border-black/[0.08] bg-white p-4 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-[#D90429] shrink-0" />
                          <h3 className="font-display text-sm font-bold text-[#111827]">
                            Customer Support
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSupportOpen((v) => !v)}
                          className="min-h-[36px] text-xs font-semibold text-[#D90429] hover:underline whitespace-nowrap shrink-0"
                        >
                          {supportOpen ? 'Close New Ticket' : 'New Ticket'}
                        </button>
                      </div>

                      {/* Existing Order Support Tickets */}
                      {bundle.support_tickets.length > 0 && (
                        <div className="space-y-3">
                          {bundle.support_tickets.map((ticket) => (
                            <div
                              key={ticket.id}
                              className="rounded-xl border border-black/[0.07] bg-[#FAFAFB] p-3 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[#111827]">
                                  {ticket.subject}
                                </span>
                                <span className="text-[11px] font-medium text-[#4B5563] tabular-nums">
                                  {ticket.id} ·{' '}
                                  {formatTicketStatusLabel(ticket.status)}
                                </span>
                              </div>

                              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                                {ticket.messages.map((msg) => (
                                  <div
                                    key={msg.id}
                                    className={`rounded-lg px-3 py-2 text-xs ${
                                      msg.sender_type === 'customer'
                                        ? 'bg-white border border-black/[0.06]'
                                        : 'bg-[#F3F4F6] text-[#111827]'
                                    }`}
                                  >
                                    <p className="text-[11px] font-semibold text-[#4B5563] mb-0.5">
                                      {msg.sender_type === 'customer'
                                        ? 'You'
                                        : msg.sender_type === 'system'
                                          ? 'System'
                                          : msg.sender_display_name ||
                                            (msg.sender_type === 'admin'
                                              ? 'Admin'
                                              : 'Support')}{' '}
                                      · {formatShortTime(msg.created_at)}
                                    </p>
                                    <p className="text-[#111827] whitespace-pre-wrap break-words">
                                      {msg.body}
                                    </p>
                                  </div>
                                ))}
                              </div>

                              {ticket.status !== 'closed' && (
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={replyDrafts[ticket.id] ?? ''}
                                    onChange={(e) =>
                                      setReplyDrafts((prev) => ({
                                        ...prev,
                                        [ticket.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="Reply to this ticket..."
                                    className="flex-1 min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-xs sm:text-sm text-[#111827]"
                                  />
                                  <button
                                    type="button"
                                    disabled={
                                      replyingTicketId === ticket.id ||
                                      !(replyDrafts[ticket.id] ?? '').trim()
                                    }
                                    onClick={() =>
                                      void handleReplySupportTicket(ticket.id)
                                    }
                                    aria-label="Send support reply"
                                    className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[#111827] hover:bg-black disabled:opacity-50 text-white inline-flex items-center justify-center shrink-0 transition-colors"
                                  >
                                    {replyingTicketId === ticket.id ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <Send className="w-4 h-4" />
                                    )}
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Open New Support Ticket Form */}
                      {supportOpen && (
                        <form
                          onSubmit={handleCreateSupportTicket}
                          className="space-y-3 pt-2 border-t border-black/[0.06]"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="space-y-1 block">
                              <span className="text-xs font-medium text-[#374151]">
                                Topic
                              </span>
                              <select
                                value={supportContext}
                                onChange={(e) =>
                                  setSupportContext(
                                    e.target.value as SupportSourceContext
                                  )
                                }
                                className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-xs sm:text-sm text-[#111827]"
                              >
                                <option value="checkout_payment">
                                  Payment Verification
                                </option>
                                <option value="shipping_queue_passed">
                                  Queue / Turn Passed
                                </option>
                                <option value="email_verification">
                                  Email Verification
                                </option>
                                <option value="code_verification">
                                  Code Verification
                                </option>
                                <option value="refund_dispute">
                                  Refund Inquiry
                                </option>
                                <option value="general_store">
                                  General Order Help
                                </option>
                              </select>
                            </label>
                            <label className="space-y-1 block">
                              <span className="text-xs font-medium text-[#374151]">
                                Subject *
                              </span>
                              <input
                                type="text"
                                required
                                maxLength={160}
                                value={supportSubject}
                                onChange={(e) =>
                                  setSupportSubject(e.target.value)
                                }
                                placeholder="Short summary of your issue"
                                className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
                              />
                            </label>
                          </div>

                          <label className="space-y-1 block">
                            <span className="text-xs font-medium text-[#374151]">
                              Message *
                            </span>
                            <textarea
                              rows={3}
                              required
                              maxLength={4000}
                              value={supportMessage}
                              onChange={(e) =>
                                setSupportMessage(e.target.value)
                              }
                              placeholder="Describe how our support team can help..."
                              className="w-full px-3 py-2.5 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
                            />
                          </label>

                          <button
                            type="submit"
                            disabled={submittingAction}
                            className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                          >
                            {submittingAction ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : null}
                            <span>Send Support Ticket</span>
                          </button>
                        </form>
                      )}
                    </section>
                  )}
                </div>
              ) : null}
        </div>
      </div>
    </div>
  );
}
