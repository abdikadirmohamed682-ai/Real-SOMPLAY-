import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CenteredOrderModal } from './CenteredOrderModal';
import {
  AccountDetailsModal,
  CorrectionTimerBadge,
  OrderLookupModal,
  PaymentVerificationWaitingModal,
  QueueNumberModal,
  RefundConfirmModal,
  RefundSubmittedModal,
  ResubmitPaymentModal,
  SupportTicketModal,
  TicketReplyModal,
  VerificationCodeModal,
  WhatsAppIcon,
} from './OrderFlowSubModals';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  REFUND_REJECTION_FALLBACK_MESSAGE,
  canCustomerRequestNewQueueNumber,
  canCustomerResubmitPayment,
  canCustomerSubmitAccount,
  canCustomerSubmitCode,
  computeCustomerCorrectionTimer,
  createCustomerSupportTicket,
  getActiveCustomerCodeRound,
  getCustomerOrderBundle,
  getCustomerRefundEligibility,
  getCustomerSupportTicket,
  getSavedCustomerOrder,
  isCustomerOrderTerminal,
  isValidUuidToken,
  listMyCustomerOrders,
  listMyCustomerSupportTickets,
  listSavedCustomerOrders,
  pingCustomerOrderPresence,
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
  buildWhatsAppSupportHref,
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
        'Your refund has been completed and returned to your original payment sender number.',
      tone: 'success',
    };
  }

  if (shp.status === 'refund_rejected') {
    const latestRefund = bundle.refund_requests[0];
    return {
      title: 'Refund Rejected',
      description:
        latestRefund?.review_note?.trim() || REFUND_REJECTION_FALLBACK_MESSAGE,
      tone: 'danger',
    };
  }

  if (shp.status === 'refund_pending') {
    return {
      title: 'Refund Pending',
      description:
        'We’re working to return your money. Your refund should be processed within 24 hours. If your refund is delayed or you experience any issue, please contact our support team.',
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
      if (shp.queue_position !== null && shp.queue_position > 1) {
        return {
          title: `Waiting in Queue (Position ${shp.queue_position})`,
          description:
            'Please wait until your number is called. Your position will update automatically as previous sessions are completed.',
          tone: 'neutral',
        };
      }
      return {
        title: 'Submit Your Account Email & Player ID',
        description:
          shp.customer_status_note ||
          'Enter the account email (and Player ID if applicable) so staff can verify the destination account.',
        tone: 'action',
      };
    case 'email_not_verified':
      return {
        title: 'Email Needs Correction',
        description:
          shp.customer_status_note ||
          'The submitted email could not be verified. Please double-check your email and submit again.',
        tone: 'danger',
      };
    case 'verifying_account_email':
      return {
        title: 'Verifying Account Email',
        description:
          shp.customer_status_note ||
          'Your account email has been submitted and is waiting for manual employee verification.',
        tone: 'neutral',
      };
    case 'awaiting_verification_code':
      return {
        title: 'Enter Verification Code',
        description:
          shp.customer_status_note ||
          'Your email is verified. Enter the 6-digit or 8-digit verification code requested for your account.',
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
          'That verification code did not work. Submit a fresh 6- or 8-digit code if attempts remain in your open round.',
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
    case 'escalated_mismatch_review':
    case 'approved_for_manual_payout':
      return 'Refund Pending';
    case 'refund_confirmed_completed':
      return 'Refund Completed';
    case 'refund_failed':
      return 'Refund Failed — Contact Support';
    case 'rejected':
      return 'Refund Rejected';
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
        label: 'Refund Completed',
        isEnded: true,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'refund_pending':
      return {
        label: 'Refund Pending',
        isEnded: true,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'refund_rejected':
      return {
        label: 'Refund Rejected',
        isEnded: true,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'queued_for_shipping':
    case 'awaiting_account_email':
      return {
        label: 'Awaiting Email',
        isEnded: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'email_not_verified':
      return {
        label: 'Email Rejected',
        isEnded: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'verifying_account_email':
      return {
        label: 'Checking Email',
        isEnded: false,
        badgeClass: 'bg-[#F3F4F6] text-[#111827] border-black/[0.1]',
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
  const userId = user?.id ?? null;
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
  const [lookupModalOpen, setLookupModalOpen] = useState(false);
  const [lookupModalStep, setLookupModalStep] = useState<
    'order_id' | 'access_token'
  >('order_id');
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

  // Dedicated centered sub-modals state
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const shownQueueForShpRef = useRef<Set<string>>(new Set());
  const autoOpenedAccountForShpRef = useRef<Set<string>>(new Set());
  const prevShippingOrderIdRef = useRef<string | null>(null);
  const prevQueuePositionRef = useRef<number | null>(null);
  const [resubmitModalOpen, setResubmitModalOpen] = useState(false);
  const [paymentWaitingOpen, setPaymentWaitingOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [codeModalOpen, setCodeModalOpen] = useState(false);

  // Payment Resubmit inputs (single-field step modal)
  const [resubmitWalletId, setResubmitWalletId] =
    useState<WalletId>('golis_sahal');
  const [resubmitSenderPhone, setResubmitSenderPhone] = useState('');

  // Account submission inputs (Email & Player ID together)
  const [accountEmail, setAccountEmail] = useState('');
  const [accountPlayerId, setAccountPlayerId] = useState('');

  // Verification code input (single-field modal)
  const [codeInput, setCodeInput] = useState('');

  // Refund Confirmation & Submitted modals state
  const [refundConfirmOpen, setRefundConfirmOpen] = useState(false);
  const [refundSubmittedOpen, setRefundSubmittedOpen] = useState(false);
  const [refundModalError, setRefundModalError] = useState<string | null>(null);

  // Support centered modal & reply modal state
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportContext, setSupportContext] =
    useState<SupportSourceContext>('general_store');
  const [replyModalTicketId, setReplyModalTicketId] = useState<string | null>(
    null
  );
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
        return Boolean(cfg?.enabled);
      }),
    [resolvedSettings.payment_settings.wallets]
  );

  useEffect(() => {
    if (
      availableWallets.length > 0 &&
      !availableWallets.some((w) => w.id === resubmitWalletId)
    ) {
      setResubmitWalletId(availableWallets[0].id);
    }
  }, [availableWallets, resubmitWalletId]);

  const refreshSavedList = useCallback(() => {
    setSavedOrders(listSavedCustomerOrders());
  }, []);

  const refreshAccountHistory = useCallback(async () => {
    if (!userId || !isSupabaseConfigured) {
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
  }, [userId]);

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
              userId
                ? 'Order not found or you are not authorized to view it.'
                : 'Order not found. For guest orders created on another device, use your guest access token.'
            );
            if (!userId) setLookupModalStep('access_token');
          }
          return;
        }

        setBundle(fetched);
        setActiveRef(fetched.shipping_order?.id ?? fetched.payment_request.id);
        setActiveToken(tokenToUse);
        setLookupRef(fetched.shipping_order?.id ?? fetched.payment_request.id);
        setLookupError(null);
        setLookupModalOpen(false);
        refreshSavedList();

        // Sync sensible input defaults only on non-silent load
        if (!silent) {
          setResubmitWalletId(fetched.payment_request.wallet_id);
          setResubmitSenderPhone(fetched.payment_request.sender_phone_raw);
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
    [refreshSavedList, userId]
  );

  // Sync open / initial props — default to inbox list unless initialOrderRef is supplied
  useEffect(() => {
    if (!open) {
      shownQueueForShpRef.current.clear();
      autoOpenedAccountForShpRef.current.clear();
      prevShippingOrderIdRef.current = null;
      prevQueuePositionRef.current = null;
      return;
    }
    refreshSavedList();
    setActionError(null);
    setActionSuccess(null);
    setLookupError(null);
    setLookupModalOpen(false);
    setLookupModalStep('order_id');
    setQueueModalOpen(false);
    setResubmitModalOpen(false);
    setPaymentWaitingOpen(false);
    setAccountModalOpen(false);
    setCodeModalOpen(false);
    setRefundConfirmOpen(false);
    setRefundSubmittedOpen(false);
    setRefundModalError(null);
    setSupportModalOpen(false);
    setReplyModalTicketId(null);

    if (initialOrderRef?.trim()) {
      setLookupRef(initialOrderRef.trim());
      void loadOrderBundle(initialOrderRef.trim(), null, false);
    } else {
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
      setLookupRef('');
    }

    if (userId && isSupabaseConfigured) {
      void refreshAccountHistory();
    } else {
      setMyOrders([]);
      setMyTickets([]);
      setExpandedAccountTicket(null);
    }
  }, [
    open,
    initialOrderRef,
    userId,
    loadOrderBundle,
    refreshAccountHistory,
    refreshSavedList,
  ]);

  // Show Payment Verified & Queue Modal on verification, and automatically open Account Details when reaching the front of the queue
  useEffect(() => {
    if (!open || !bundle) return;
    const shp = bundle.shipping_order;
    const prevShpId = prevShippingOrderIdRef.current;
    const prevPos = prevQueuePositionRef.current;
    prevShippingOrderIdRef.current = shp?.id ?? null;
    prevQueuePositionRef.current = shp?.queue_position ?? null;

    if (!shp || shp.queue_bucket !== 'active') return;
    if (
      shp.status === 'completed' ||
      shp.status === 'refunded' ||
      shp.status === 'refund_pending' ||
      shp.status === 'refund_rejected' ||
      bundle.refund_requests.length > 0
    ) {
      return;
    }

    const currentPos = shp.queue_position;
    const awaitingEmailEntry =
      (shp.status === 'queued_for_shipping' ||
        shp.status === 'awaiting_account_email') &&
      shp.email_verification_status === 'not_submitted';

    const reachedFrontFromQueue =
      awaitingEmailEntry &&
      prevShpId === shp.id &&
      prevPos !== null &&
      prevPos > 1 &&
      currentPos === 1 &&
      !autoOpenedAccountForShpRef.current.has(shp.id);

    if (reachedFrontFromQueue) {
      autoOpenedAccountForShpRef.current.add(shp.id);
      shownQueueForShpRef.current.add(shp.id);
      setQueueModalOpen(false);
      setActionError(null);
      setAccountModalOpen(true);
      return;
    }

    const justVerifiedIntoQueue =
      !prevShpId && Boolean(shp.id) && shp.email_verification_status === 'not_submitted';
    const waitingBehindOthers =
      awaitingEmailEntry && currentPos !== null && currentPos > 1;

    if (
      !shownQueueForShpRef.current.has(shp.id) &&
      (justVerifiedIntoQueue || waitingBehindOthers)
    ) {
      shownQueueForShpRef.current.add(shp.id);
      setQueueModalOpen(true);
    }
  }, [open, bundle]);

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

  // Automatically advance out of waiting modal once staff verifies or updates status
  useEffect(() => {
    if (!paymentWaitingOpen || !bundle) return;
    const advanced =
      Boolean(bundle.shipping_order) ||
      (bundle.payment_request.status !== 'pending_verification' &&
        bundle.payment_request.status !== 'resubmitted');
    if (advanced) {
      setPaymentWaitingOpen(false);
    }
  }, [paymentWaitingOpen, bundle]);

  // Exact-deadline expiry refresh (visual 1s countdown lives inside CorrectionTimerBadge)
  const isTerminal = isCustomerOrderTerminal(bundle);
  const hasShippingOrder = Boolean(bundle?.shipping_order);
  const correctionExpiresAt =
    bundle?.shipping_order?.correction_phase_expires_at ?? null;
  const correctionPhase = bundle?.shipping_order?.correction_phase ?? 'none';

  useEffect(() => {
    if (!open || !hasShippingOrder) return;
    const now = Date.now();
    setNowMs(now);

    if (correctionPhase === 'none' || !correctionExpiresAt) return;
    const expiresMs = new Date(correctionExpiresAt).getTime();
    if (!Number.isFinite(expiresMs)) return;

    const delayMs = expiresMs - now;
    if (delayMs <= 0) return;

    const timerId = window.setTimeout(() => {
      setNowMs(Date.now());
    }, Math.min(delayMs + 50, 2_147_483_647));

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && Date.now() >= expiresMs) {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [open, hasShippingOrder, correctionPhase, correctionExpiresAt]);

  // Live synchronization: order_sync_signals + polling fallback + presence heartbeat
  const isWaitingInQueue = Boolean(
    bundle?.shipping_order &&
      bundle.shipping_order.queue_bucket === 'active' &&
      bundle.shipping_order.queue_position !== null &&
      bundle.shipping_order.queue_position > 1
  );
  const hasShippingOrderRef = useRef(hasShippingOrder);
  hasShippingOrderRef.current = hasShippingOrder;
  const isWaitingInQueueRef = useRef(isWaitingInQueue);
  isWaitingInQueueRef.current = isWaitingInQueue;
  const loadOrderBundleRef = useRef(loadOrderBundle);
  loadOrderBundleRef.current = loadOrderBundle;
  const relatedEntityIdsRef = useRef<Set<string>>(new Set());
  const nextRelatedIds = new Set<string>();
  if (activeRef) nextRelatedIds.add(activeRef);
  if (bundle?.payment_request.id) nextRelatedIds.add(bundle.payment_request.id);
  if (bundle?.shipping_order?.id) nextRelatedIds.add(bundle.shipping_order.id);
  for (const r of bundle?.refund_requests ?? []) {
    if (r.id) nextRelatedIds.add(r.id);
  }
  for (const t of bundle?.support_tickets ?? []) {
    if (t.id) nextRelatedIds.add(t.id);
  }
  relatedEntityIdsRef.current = nextRelatedIds;

  const hasBundle = Boolean(bundle);
  const prevHasShippingForPresenceRef = useRef(hasShippingOrder);

  useEffect(() => {
    const wasShipping = prevHasShippingForPresenceRef.current;
    prevHasShippingForPresenceRef.current = hasShippingOrder;
    if (
      open &&
      activeRef &&
      hasBundle &&
      !isTerminal &&
      !wasShipping &&
      hasShippingOrder
    ) {
      void pingCustomerOrderPresence(activeRef, activeToken).catch(() => {});
    }
  }, [open, activeRef, activeToken, hasBundle, isTerminal, hasShippingOrder]);

  useEffect(() => {
    if (!open || !activeRef || !hasBundle) return;
    return subscribeCustomerOrderLiveSync({
      orderRef: activeRef,
      accessToken: activeToken,
      hasShippingOrder: hasShippingOrderRef.current,
      hasShippingOrderRef,
      isWaitingInQueue: isWaitingInQueueRef.current,
      isWaitingInQueueRef,
      relatedEntityIdsRef,
      isTerminal,
      onSyncTrigger: () => {
        void loadOrderBundleRef.current(activeRef, activeToken, true);
      },
    });
  }, [open, activeRef, activeToken, hasBundle, isTerminal]);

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

  const timerState = computeCustomerCorrectionTimer(
    bundle?.shipping_order ?? null,
    nowMs
  );
  const stage = bundle
    ? getStageSummary(bundle, timerState.isExpired)
    : null;
  const hasRefundHistory = Boolean(
    bundle &&
      (bundle.refund_requests.length > 0 ||
        bundle.shipping_order?.status === 'refund_pending' ||
        bundle.shipping_order?.status === 'refunded' ||
        bundle.shipping_order?.status === 'refund_rejected')
  );
  const canResubmitPayment =
    !hasRefundHistory && canCustomerResubmitPayment(bundle);
  const canSubmitAccount =
    !hasRefundHistory && canCustomerSubmitAccount(bundle, timerState);
  const codeEligibility = canCustomerSubmitCode(bundle, timerState);
  const activeCodeRound = getActiveCustomerCodeRound(
    bundle?.shipping_order ?? null
  );
  const canNewQueueNumber = canCustomerRequestNewQueueNumber(bundle);
  const refundEligibility = getCustomerRefundEligibility(bundle);
  const canRefund = refundEligibility.eligible;
  const whatsappSupportHref = buildWhatsAppSupportHref(
    resolvedSettings.store_settings.whatsapp_support_url
  );
  const showQueueMissedDualChoice = Boolean(
    bundle?.shipping_order &&
      !hasRefundHistory &&
      bundle.shipping_order.status !== 'topup_in_progress' &&
      !bundle.shipping_order.code_rounds.some(
        (r) => r.status === 'verified_success'
      ) &&
      bundle.shipping_order.queue_pass_status !== 'none' &&
      bundle.shipping_order.queue_pass_status !== 'resolved'
  );

  const hasOpenSubModal = Boolean(
    lookupModalOpen ||
      queueModalOpen ||
      resubmitModalOpen ||
      paymentWaitingOpen ||
      accountModalOpen ||
      codeModalOpen ||
      refundConfirmOpen ||
      refundSubmittedOpen ||
      supportModalOpen ||
      replyModalTicketId
  );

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
        transferReference: null,
        customerNote: '',
      });
      setBundle(updated);
      setResubmitModalOpen(false);
      setPaymentWaitingOpen(true);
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

  const openAccountModal = useCallback(() => {
    setActionError(null);
    if (bundle?.shipping_order) {
      setAccountEmail(bundle.shipping_order.customer_email ?? '');
      setAccountPlayerId(bundle.shipping_order.player_id ?? '');
    }
    setAccountModalOpen(true);
  }, [bundle]);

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
      setAccountModalOpen(false);
      setActionSuccess(
        'Account email submitted for staff verification.'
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

    const trimmedCode = codeInput.trim();
    if (!/^\d{6}$|^\d{8}$/.test(trimmedCode)) {
      setActionError(
        'Please enter a valid 6-digit or 8-digit numeric verification code.'
      );
      return;
    }

    setSubmittingAction(true);
    try {
      const updated = await submitCustomerVerificationCode({
        shippingOrderId: bundle.shipping_order.id,
        accessToken: activeToken,
        code: trimmedCode,
      });
      setBundle(updated);
      setCodeInput('');
      setCodeModalOpen(false);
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
      const assignedPos = updated.shipping_order?.queue_position;
      setActionSuccess(
        assignedPos
          ? `New queue number assigned: #${assignedPos}. You are back in the active queue.`
          : 'You have been placed back in the active queue.'
      );
      if (assignedPos) {
        setQueueModalOpen(true);
      }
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

  const handleConfirmRefund = async () => {
    if (!bundle || submittingAction || !canRefund) return;
    setActionError(null);
    setActionSuccess(null);
    setRefundModalError(null);

    setSubmittingAction(true);
    try {
      const updated = await requestCustomerRefund({
        orderRef: bundle.shipping_order?.id ?? bundle.payment_request.id,
        accessToken: activeToken,
        reason:
          refundEligibility.caseType === 'queue_missed'
            ? 'Customer requested refund after missed queue number'
            : 'Customer requested refund after verification failure',
      });
      setBundle(updated);
      setRefundConfirmOpen(false);
      setRefundSubmittedOpen(true);
      refreshSavedList();
      if (userId && isSupabaseConfigured) {
        void refreshAccountHistory();
      }
    } catch (err) {
      setRefundModalError(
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
      setSupportModalOpen(false);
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
      setReplyModalTicketId(null);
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
    setQueueModalOpen(false);
    setResubmitModalOpen(false);
    setPaymentWaitingOpen(false);
    setAccountModalOpen(false);
    setCodeModalOpen(false);
    setRefundConfirmOpen(false);
    setRefundSubmittedOpen(false);
    setRefundModalError(null);
    setSupportModalOpen(false);
    setReplyModalTicketId(null);
    prevShippingOrderIdRef.current = null;
    prevQueuePositionRef.current = null;
    if (user && isSupabaseConfigured) {
      void refreshAccountHistory();
    }
    refreshSavedList();
  };

  const showCodeSection = Boolean(
    !hasRefundHistory &&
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
    <>
      <CenteredOrderModal
        open={open}
        onClose={hasOpenSubModal ? undefined : onClose}
        closeOnBackdrop={!hasOpenSubModal}
        closeOnEscape={!hasOpenSubModal}
        zIndexClass="z-50"
        maxWidthClass="max-w-2xl"
        ariaLabelledBy="customer-order-tracker-title"
      >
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

                  {/* Compact Order ID Lookup Modal Trigger */}
                  <div className="pt-2 border-t border-black/[0.06]">
                    <button
                      type="button"
                      onClick={() => {
                        setLookupError(null);
                        setLookupModalStep('order_id');
                        setLookupModalOpen(true);
                      }}
                      className="text-xs font-semibold text-[#D90429] hover:underline"
                    >
                      Find an order by Order ID
                    </button>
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
                                  <div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReplyModalTicketId(ticket.id)
                                      }
                                      className="min-h-[36px] px-3 rounded-lg bg-[#111827] hover:bg-black text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                                    >
                                      <span>Reply to Ticket</span>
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

                      <button
                        type="button"
                        onClick={() => {
                          if (activeRef) {
                            void loadOrderBundle(activeRef, activeToken, true);
                          }
                          setQueueModalOpen(true);
                        }}
                        className="rounded-2xl border border-black/[0.07] hover:border-[#D90429]/30 bg-[#FAFAFB] hover:bg-white px-3.5 py-2.5 text-left transition-colors"
                      >
                        <p className="text-[11px] text-[#6B7280] flex items-center justify-between gap-1">
                          <span>Queue Position</span>
                          <span className="text-[#D90429] font-semibold">
                            View
                          </span>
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
                      </button>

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

                  {/* Queue Pass Notice (Case B: Missed Queue Number) */}
                  {showQueueMissedDualChoice && bundle.shipping_order && (
                    <div className="rounded-2xl border border-[#D97706]/30 bg-[#FFFBEB] p-3.5 space-y-3">
                      <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
                        <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="font-semibold">
                            {bundle.shipping_order.queue_pass_status ===
                            'new_number_requested'
                              ? 'New Queue Number Requested'
                              : bundle.shipping_order.queue_pass_status ===
                                  'passed_again'
                                ? 'Your Queue Turn Was Missed Again'
                                : 'Your Queue Turn Was Missed'}
                          </p>
                          <p>
                            {bundle.shipping_order.queue_pass_status ===
                            'new_number_requested'
                              ? 'Your order is queued for a new position in the active queue.'
                              : 'Your payment is already verified. Choose whether to get a new queue number or request a refund.'}
                          </p>
                        </div>
                      </div>

                      {(canNewQueueNumber || canRefund) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {canNewQueueNumber && (
                            <button
                              type="button"
                              disabled={submittingAction}
                              onClick={() => void handleRequestNewQueue()}
                              className="w-full sm:w-auto min-h-[42px] px-4 rounded-full bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                            >
                              {submittingAction ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <RotateCcw className="w-4 h-4" />
                              )}
                              <span>Get a New Queue Number</span>
                            </button>
                          )}

                          {canRefund && (
                            <button
                              type="button"
                              disabled={submittingAction}
                              onClick={() => {
                                setRefundModalError(null);
                                setRefundConfirmOpen(true);
                              }}
                              className="w-full sm:w-auto min-h-[42px] px-4 rounded-full border border-[#D90429]/30 bg-white hover:bg-[#FEF2F2] disabled:opacity-60 text-[#D90429] text-xs sm:text-sm font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                            >
                              <RotateCcw className="w-4 h-4" />
                              <span>Request Refund</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Stage Summary & Visible Correction Countdown */}
                  <div
                    className={`rounded-2xl border p-4 space-y-2.5 ${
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
                      <CorrectionTimerBadge
                        shippingOrder={bundle.shipping_order}
                        showExpired
                        className="text-xs"
                      />
                    </div>
                    <p className="text-xs sm:text-sm text-[#374151] leading-relaxed">
                      {stage.description}
                    </p>
                    {(bundle.shipping_order?.status === 'refund_pending' ||
                      bundle.shipping_order?.status === 'refund_rejected') && (
                      <div className="pt-1">
                        <a
                          href={whatsappSupportHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full sm:w-auto min-h-[42px] px-4 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display font-bold text-xs sm:text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <WhatsAppIcon className="w-4 h-4 shrink-0" />
                          <span>Contact Customer Support</span>
                        </a>
                      </div>
                    )}
                  </div>

                  {/* 1. Payment Claim Resubmission (launches centered single-field step modal) */}
                  {canResubmitPayment && (
                    <div className="rounded-2xl border border-black/[0.08] p-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                      <div className="space-y-0.5 min-w-0">
                        <h3 className="font-display text-sm font-bold text-[#111827]">
                          Update Payment Claim
                        </h3>
                        <p className="text-xs text-[#6B7280] truncate">
                          {bundle.payment_request.wallet_name} ·{' '}
                          {bundle.payment_request.sender_phone_raw}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setResubmitModalOpen(true);
                        }}
                        className="w-full sm:w-auto min-h-[42px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display text-xs sm:text-sm font-bold whitespace-nowrap transition-colors"
                      >
                        Update Payment Details
                      </button>
                    </div>
                  )}

                  {/* 2. Account Email & Player ID Submission */}
                  {!hasRefundHistory &&
                    (canSubmitAccount ||
                      bundle.shipping_order?.customer_email) && (
                    <div className="rounded-2xl border border-black/[0.08] p-4 space-y-3 bg-white">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <Mail className="w-4 h-4 text-[#D90429] shrink-0 mt-0.5" />
                          <div className="space-y-0.5 min-w-0">
                            <h3 className="font-display text-sm font-bold text-[#111827]">
                              Account Email &amp; Player ID
                            </h3>
                            {bundle.shipping_order?.customer_email ? (
                              <p className="text-xs text-[#374151] break-all">
                                <span className="font-semibold text-[#111827]">
                                  {bundle.shipping_order.customer_email}
                                </span>
                                {bundle.shipping_order.player_id ? (
                                  <span className="text-[#6B7280] tabular-nums">
                                    {' '}
                                    · Player ID: {bundle.shipping_order.player_id}
                                  </span>
                                ) : null}
                                <span className="text-[#6B7280]">
                                  {' · '}
                                  {bundle.shipping_order.email_verification_status ===
                                  'verified_successfully'
                                    ? 'Email Verified'
                                    : bundle.shipping_order.email_verification_status ===
                                        'not_verified'
                                      ? 'Email Not Verified'
                                      : 'Pending Staff Verification'}
                                </span>
                              </p>
                            ) : (
                              <p className="text-xs text-[#6B7280]">
                                Enter your account email and Player ID in the
                                centered form.
                              </p>
                            )}
                          </div>
                        </div>
                        {canSubmitAccount && (
                          <button
                            type="button"
                            onClick={openAccountModal}
                            className="w-full sm:w-auto min-h-[42px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display text-xs sm:text-sm font-bold whitespace-nowrap transition-colors"
                          >
                            {bundle.shipping_order?.customer_email
                              ? 'Resubmit Email & Player ID'
                              : 'Enter Email & Player ID'}
                          </button>
                        )}
                      </div>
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
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setCodeModalOpen(true);
                          }}
                          className="w-full sm:w-auto min-h-[42px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] text-white font-display text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <KeyRound className="w-4 h-4" />
                          <span>Enter Verification Code</span>
                        </button>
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
                        Refund Request
                      </h3>
                      <div className="divide-y divide-black/[0.06]">
                        {bundle.refund_requests.map((r) => {
                          const isCompleted =
                            r.status === 'refund_confirmed_completed';
                          const isRejected =
                            r.status === 'rejected' ||
                            r.status === 'refund_failed';
                          const statusBadgeClass = isCompleted
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : isRejected
                              ? 'bg-red-50 text-[#D90429] border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200';
                          return (
                            <div
                              key={r.id}
                              className="py-2.5 first:pt-0 last:pb-0 space-y-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-[#111827] tabular-nums">
                                  {r.id} · {formatUsdPrice(r.refund_amount)}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadgeClass}`}
                                >
                                  {formatRefundStatusLabel(r)}
                                </span>
                              </div>
                              <p className="text-[#6B7280] tabular-nums">
                                Original sender: {r.claimed_sender_phone_raw} ·{' '}
                                {formatShortTime(r.created_at)}
                              </p>
                              {r.status === 'rejected' && (
                                <p className="rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-[#991B1B] font-medium leading-relaxed">
                                  {r.review_note.trim() ||
                                    REFUND_REJECTION_FALLBACK_MESSAGE}
                                </p>
                              )}
                              {isCompleted && r.confirmation_note.trim() && (
                                <p className="text-[#166534] font-medium">
                                  {r.confirmation_note.trim()}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 5. Customer Action Bar (Queue Number, Refund, Support) */}
                  <div className="flex flex-wrap items-center gap-2">
                    {bundle.shipping_order &&
                      bundle.shipping_order.queue_bucket === 'active' &&
                      !isTerminal &&
                      !hasRefundHistory && (
                        <button
                          type="button"
                          onClick={() => {
                            if (activeRef) {
                              void loadOrderBundle(activeRef, activeToken, true);
                            }
                            setQueueModalOpen(true);
                          }}
                          className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#111827] whitespace-nowrap inline-flex items-center gap-2 transition-colors"
                        >
                          <Clock className="w-4 h-4 text-[#D90429]" />
                          <span>Your Queue Number</span>
                        </button>
                      )}

                    {canRefund && !showQueueMissedDualChoice && (
                      <button
                        type="button"
                        onClick={() => {
                          setRefundModalError(null);
                          setRefundConfirmOpen(true);
                        }}
                        className="min-h-[44px] px-4 rounded-xl border border-[#D90429]/25 bg-white hover:bg-[#FEF2F2] text-xs sm:text-sm font-semibold text-[#D90429] whitespace-nowrap inline-flex items-center gap-2 transition-colors"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Request Refund</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        setSupportModalOpen(true);
                      }}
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

                  {/* Customer Support Tickets List */}
                  {bundle.support_tickets.length > 0 && (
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
                          onClick={() => {
                            setActionError(null);
                            setSupportModalOpen(true);
                          }}
                          className="min-h-[36px] text-xs font-semibold text-[#D90429] hover:underline whitespace-nowrap shrink-0"
                        >
                          New Ticket
                        </button>
                      </div>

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
                              <div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReplyModalTicketId(ticket.id)
                                  }
                                  className="min-h-[36px] px-3.5 rounded-lg bg-[#111827] hover:bg-black text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                                >
                                  <span>Reply to Ticket</span>
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : null}
        </div>
      </CenteredOrderModal>

      {/* Dedicated Centered Sub-Modals */}
      <OrderLookupModal
        open={open && lookupModalOpen}
        isAuthenticated={Boolean(user)}
        lookupRef={lookupRef}
        manualTokenInput={manualTokenInput}
        initialStep={lookupModalStep}
        onChangeLookupRef={setLookupRef}
        onChangeManualToken={setManualTokenInput}
        loading={loadingBundle}
        error={lookupError}
        onClose={() => setLookupModalOpen(false)}
        onSubmitLookup={handleLookupSubmit}
      />

      <QueueNumberModal
        open={open && queueModalOpen}
        shippingOrder={bundle?.shipping_order ?? null}
        canSubmitAccount={canSubmitAccount}
        onClose={() => setQueueModalOpen(false)}
        onOpenAccountDetails={openAccountModal}
      />

      <ResubmitPaymentModal
        open={open && resubmitModalOpen && canResubmitPayment}
        settings={resolvedSettings}
        availableWallets={availableWallets}
        walletId={resubmitWalletId}
        senderPhone={resubmitSenderPhone}
        onChangeWallet={setResubmitWalletId}
        onChangePhone={setResubmitSenderPhone}
        submitting={submittingAction}
        error={actionError}
        onClose={() => setResubmitModalOpen(false)}
        onSubmit={(e) => void handleResubmitPayment(e)}
      />

      <PaymentVerificationWaitingModal
        open={open && paymentWaitingOpen}
        orderRef={bundle?.payment_request.id ?? null}
        onClose={() => setPaymentWaitingOpen(false)}
      />

      <AccountDetailsModal
        open={open && accountModalOpen && canSubmitAccount}
        accountEmail={accountEmail}
        accountPlayerId={accountPlayerId}
        onChangeEmail={setAccountEmail}
        onChangePlayerId={setAccountPlayerId}
        shippingOrder={bundle?.shipping_order ?? null}
        submitting={submittingAction}
        error={actionError}
        onClose={() => setAccountModalOpen(false)}
        onSubmit={(e) => void handleSubmitAccount(e)}
      />

      <VerificationCodeModal
        open={open && codeModalOpen && codeEligibility.allowed}
        codeInput={codeInput}
        onChangeCode={setCodeInput}
        activeCodeRound={activeCodeRound}
        shippingOrder={bundle?.shipping_order ?? null}
        submitting={submittingAction}
        error={actionError}
        onBack={() => setCodeModalOpen(false)}
        onClose={() => setCodeModalOpen(false)}
        onSubmit={(e) => void handleSubmitCode(e)}
      />

      <RefundConfirmModal
        open={open && refundConfirmOpen}
        submitting={submittingAction}
        error={refundModalError}
        onCancel={() => {
          setRefundConfirmOpen(false);
          setRefundModalError(null);
        }}
        onConfirm={() => void handleConfirmRefund()}
      />

      <RefundSubmittedModal
        open={open && refundSubmittedOpen}
        whatsappSupportUrl={resolvedSettings.store_settings.whatsapp_support_url}
        onClose={() => setRefundSubmittedOpen(false)}
      />

      <SupportTicketModal
        open={open && supportModalOpen && Boolean(bundle)}
        supportContext={supportContext}
        supportSubject={supportSubject}
        supportMessage={supportMessage}
        onChangeContext={setSupportContext}
        onChangeSubject={setSupportSubject}
        onChangeMessage={setSupportMessage}
        submitting={submittingAction}
        error={actionError}
        onClose={() => setSupportModalOpen(false)}
        onSubmit={(e) => void handleCreateSupportTicket(e)}
      />

      <TicketReplyModal
        ticketId={open ? replyModalTicketId : null}
        value={replyModalTicketId ? replyDrafts[replyModalTicketId] ?? '' : ''}
        onChange={(val) => {
          if (!replyModalTicketId) return;
          setReplyDrafts((prev) => ({
            ...prev,
            [replyModalTicketId]: val,
          }));
        }}
        submitting={
          Boolean(replyModalTicketId) &&
          replyingTicketId === replyModalTicketId
        }
        onClose={() => setReplyModalTicketId(null)}
        onSubmit={(e) => {
          e.preventDefault();
          if (replyModalTicketId) {
            void handleReplySupportTicket(replyModalTicketId);
          }
        }}
      />
    </>
  );
}
