import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Info,
  Loader2,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CenteredOrderModal } from './CenteredOrderModal';
import {
  AccountDetailsModal,
  InvalidEmailModal,
  OrderLookupModal,
  PaymentVerificationWaitingModal,
  QueueMissedModal,
  QueueNumberModal,
  RefundConfirmModal,
  RefundStatusModal,
  RefundSubmittedModal,
  ResubmitPaymentModal,
  SupportTicketModal,
  TicketReplyModal,
  VerificationCodeModal,
  VerificationFailedModal,
  VerificationWaitingModal,
  type QueueModalMode,
} from './OrderFlowSubModals';
import {
  completePostEditWaitingStage,
  computeVerificationFlowState,
  ensureVerificationStageTimer,
  recordAccountDetailsSubmissionAttempt,
  resetVerificationFlowForNewQueue,
} from '../../services/verificationFlow';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  REFUND_REJECTION_FALLBACK_MESSAGE,
  canCustomerResubmitPayment,
  canCustomerSubmitAccount,
  canCustomerSubmitCode,
  computeCustomerCorrectionTimer,
  createCustomerSupportTicket,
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
  type CustomerSupportTicket,
  type SavedCustomerOrderRecord,
  type SupportSourceContext,
} from '../../services/customerOrders';
import {
  clearSelectedOrderInUi,
  markOrderSelectedInUi,
  readOrdersUiState,
  saveOrdersUiState,
  type OrdersInboxFilter,
  type PersistedOrderStep,
} from '../../services/orderUiPersistence';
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
  initialOrderStep?: PersistedOrderStep | null;
  initialBundle?: CustomerOrderBundle | null;
  inboxRequestSeq?: number;
}

interface StatusBadgeMeta {
  label: string;
  isEnded: boolean;
  isRefund: boolean;
  badgeClass: string;
}

interface UnifiedInboxRow {
  key: string;
  displayRef: string;
  secondaryRef: string | null;
  productName: string;
  createdAt: string;
  expectedPrice: number | null;
  statusInfo: StatusBadgeMeta;
  accessToken: string | null;
  canForget: boolean;
  savedOrderRef: string | null;
}

const INBOX_FILTER_TABS: Array<{ id: OrdersInboxFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'refunds', label: 'Refunds' },
  { id: 'completed', label: 'Completed' },
];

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
        'Your refund has been completed and returned to your original payment method.',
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

  if (
    isTimerExpired &&
    (shp.status === 'email_not_verified' || shp.status === 'code_not_verified')
  ) {
    return {
      title: 'Correction Window Expired',
      description:
        'The correction time window has expired. Wait for staff to reopen a window, request a refund if eligible, or contact support.',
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
          'The submitted email could not be verified. You can correct your email or request a refund below.',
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
          'That verification code did not work. Submit a fresh 6- or 8-digit code if attempts remain, or request a refund below.',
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

function formatPaymentStatusLabel(
  status: CustomerOrderSummary['payment_status']
): string {
  switch (status) {
    case 'approved':
      return 'Payment Approved';
    case 'pending_verification':
      return 'Verifying Payment';
    case 'resubmitted':
      return 'Payment Resubmitted';
    case 'rejected':
      return 'Payment Not Verified';
    case 'cancelled_by_customer':
      return 'Cancelled';
    default:
      return String(status).replace(/_/g, ' ');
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

function formatOrderSummaryStatus(ord: {
  payment_status: CustomerOrderSummary['payment_status'];
  shipping_status: CustomerOrderSummary['shipping_status'];
  queue_bucket: CustomerOrderSummary['queue_bucket'];
}): StatusBadgeMeta {
  const s = ord.shipping_status;
  if (!s) {
    switch (ord.payment_status) {
      case 'pending_verification':
        return {
          label: 'Verifying Payment',
          isEnded: false,
          isRefund: false,
          badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        };
      case 'resubmitted':
        return {
          label: 'Payment Resubmitted',
          isEnded: false,
          isRefund: false,
          badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        };
      case 'rejected':
        return {
          label: 'Payment Rejected',
          isEnded: false,
          isRefund: false,
          badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
        };
      case 'cancelled_by_customer':
        return {
          label: 'Cancelled',
          isEnded: true,
          isRefund: false,
          badgeClass: 'bg-[#F3F4F6] text-[#4B5563] border-black/[0.08]',
        };
      case 'approved':
        return {
          label: 'Payment Approved',
          isEnded: false,
          isRefund: false,
          badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        };
    }
  }

  switch (s) {
    case 'completed':
      return {
        label: 'Completed',
        isEnded: true,
        isRefund: false,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'refunded':
      return {
        label: 'Refund Completed',
        isEnded: true,
        isRefund: true,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'refund_pending':
      return {
        label: 'Refund Pending',
        isEnded: false,
        isRefund: true,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'refund_rejected':
      return {
        label: 'Refund Rejected',
        isEnded: true,
        isRefund: true,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'queued_for_shipping':
    case 'awaiting_account_email':
      return {
        label: 'Awaiting Email',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'email_not_verified':
      return {
        label: 'Email Rejected',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'verifying_account_email':
      return {
        label: 'Checking Email',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-[#F3F4F6] text-[#111827] border-black/[0.1]',
      };
    case 'awaiting_verification_code':
      return {
        label: 'Awaiting Code',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'verifying_code':
      return {
        label: 'Checking Code',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-[#F3F4F6] text-[#111827] border-black/[0.1]',
      };
    case 'code_not_verified':
      return {
        label: 'Code Rejected',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    case 'topup_in_progress':
      return {
        label: 'Top-Up In Progress',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    case 'frozen_by_staff':
      return {
        label: 'Frozen',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'incomplete_order':
      return {
        label: 'Incomplete',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'escalated_to_support':
      return {
        label: 'Support Review',
        isEnded: false,
        isRefund: false,
        badgeClass: 'bg-red-50 text-[#D90429] border-red-200',
      };
    default:
      return {
        label: String(s).replace(/_/g, ' '),
        isEnded: ord.queue_bucket === 'closed',
        isRefund: false,
        badgeClass: 'bg-[#F3F4F6] text-[#374151] border-black/[0.08]',
      };
  }
}

export function CustomerOrderTrackingModal({
  open,
  onClose,
  settings = DEFAULT_SETTINGS_BUNDLE,
  initialOrderRef = null,
  initialOrderStep = null,
  initialBundle = null,
  inboxRequestSeq = 0,
}: CustomerOrderTrackingModalProps) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [savedOrders, setSavedOrders] = useState<SavedCustomerOrderRecord[]>(
    () => listSavedCustomerOrders()
  );
  const [guestBundles, setGuestBundles] = useState<
    Record<string, CustomerOrderBundle>
  >({});
  const [myOrders, setMyOrders] = useState<CustomerOrderSummary[]>([]);
  const [myTickets, setMyTickets] = useState<CustomerSupportTicket[]>([]);
  const [expandedAccountTicket, setExpandedAccountTicket] =
    useState<CustomerSupportTicket | null>(null);
  const [loadingAccountHistory, setLoadingAccountHistory] = useState(false);
  const [loadingTicketId, setLoadingTicketId] = useState<string | null>(null);

  const [inboxFilter, setInboxFilter] = useState<OrdersInboxFilter>(
    () => readOrdersUiState(userId).inboxFilter
  );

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

  // Dedicated screen & modal visibility state (Inbox and manual-only Order Details are strictly separate)
  const [inboxOpen, setInboxOpen] = useState(false);
  const [detailsWindowOpen, setDetailsWindowOpen] = useState(false);
  const lastInboxRequestSeqRef = useRef(inboxRequestSeq);
  const [returnToQueueOnCloseDetails, setReturnToQueueOnCloseDetails] =
    useState(false);
  const [supportReturnToQueue, setSupportReturnToQueue] = useState(false);
  const [supportReturnToModal, setSupportReturnToModal] = useState<
    'verification_failed' | 'queue_missed' | null
  >(null);
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [queueModalMode, setQueueModalMode] =
    useState<QueueModalMode>('verified');
  const [queueMissedModalOpen, setQueueMissedModalOpen] = useState(false);
  const [queueMissedError, setQueueMissedError] = useState<string | null>(null);
  const shownQueueForShpRef = useRef<Set<string>>(new Set());
  const autoOpenedTurnForShpRef = useRef<Set<string>>(new Set());
  const prevShippingOrderIdRef = useRef<string | null>(null);
  const prevQueuePositionRef = useRef<number | null>(null);
  const prevEmailStatusRef = useRef<string | null>(null);
  const prevCodePendingRef = useRef<boolean>(false);
  const prevQueuePassStatusRef = useRef<string | null>(null);
  const prevExhaustedRef = useRef<boolean>(false);
  const [resubmitModalOpen, setResubmitModalOpen] = useState(false);
  const [paymentWaitingOpen, setPaymentWaitingOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [invalidEmailModalOpen, setInvalidEmailModalOpen] = useState(false);
  const [accountFormError, setAccountFormError] = useState<string | null>(null);
  const [verificationWaitingOpen, setVerificationWaitingOpen] = useState(false);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [verificationFailedOpen, setVerificationFailedOpen] = useState(false);
  const [verificationFailedError, setVerificationFailedError] = useState<
    string | null
  >(null);

  // Payment Resubmit inputs
  const [resubmitWalletId, setResubmitWalletId] =
    useState<WalletId>('golis_sahal');
  const [resubmitSenderPhone, setResubmitSenderPhone] = useState('');

  // Account submission inputs (Email & Player ID together)
  const [accountEmail, setAccountEmail] = useState('');
  const [accountPlayerId, setAccountPlayerId] = useState('');

  // Verification code input
  const [codeInput, setCodeInput] = useState('');

  // Refund Confirmation, Submitted & Status modals state
  const [refundConfirmOpen, setRefundConfirmOpen] = useState(false);
  const [refundReturnToAccount, setRefundReturnToAccount] = useState(false);
  const [refundReturnToFailed, setRefundReturnToFailed] = useState(false);
  const [refundSubmittedOpen, setRefundSubmittedOpen] = useState(false);
  const [selectedRefundId, setSelectedRefundId] = useState<string | null>(null);
  const [refundModalError, setRefundModalError] = useState<string | null>(null);

  // Support centered modal & reply modal state
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportContext, setSupportContext] =
    useState<SupportSourceContext>('general_store');
  const [flowRevision, setFlowRevision] = useState(0);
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
      return {
        orders: [] as CustomerOrderSummary[],
        tickets: [] as CustomerSupportTicket[],
      };
    }
    setLoadingAccountHistory(true);
    try {
      const [ordersList, ticketsList] = await Promise.all([
        listMyCustomerOrders(100).catch(() => [] as CustomerOrderSummary[]),
        listMyCustomerSupportTickets(50).catch(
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
      silent = false,
      options?: {
        restoreStep?: PersistedOrderStep;
        restoreRefundId?: string | null;
        fallbackToInboxOnMissing?: boolean;
        forceVerifiedModal?: boolean;
        preferWaitingIfPendingPayment?: boolean;
      }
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
          if (options?.fallbackToInboxOnMissing) {
            clearSelectedOrderInUi(userId);
            setBundle(null);
            setActiveRef(null);
            setActiveToken(null);
            setLookupRef('');
            setLookupError(null);
            setDetailsWindowOpen(false);
            setInboxOpen(true);
            return;
          }
          if (!silent) {
            setBundle(null);
            setActiveRef(null);
            setDetailsWindowOpen(false);
            setInboxOpen(true);
            setLookupError(
              userId
                ? 'Order not found or you are not authorized to view it.'
                : 'Order not found. For guest orders created on another device, use your guest access token.'
            );
            if (!userId) setLookupModalStep('access_token');
          }
          return;
        }

        const resolvedRef =
          fetched.shipping_order?.id ?? fetched.payment_request.id;

        if (
          options?.restoreStep &&
          options.restoreStep !== 'queue' &&
          fetched.shipping_order?.id
        ) {
          shownQueueForShpRef.current.add(fetched.shipping_order.id);
        }

        if (!silent) {
          setInboxOpen(false);
          setDetailsWindowOpen(false);
          setReturnToQueueOnCloseDetails(false);
        }

        setBundle(fetched);
        setActiveRef(resolvedRef);
        setActiveToken(tokenToUse);
        setLookupRef(resolvedRef);
        setLookupError(null);
        setLookupModalOpen(false);
        refreshSavedList();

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

          // Validate workflow step against authoritative Supabase + local verification state.
          // Order Details NEVER opens automatically from loadOrderBundle.
          const rawDesiredStep = options?.restoreStep ?? 'queue';
          const desiredStep: PersistedOrderStep =
            rawDesiredStep === 'detail' || rawDesiredStep === 'inbox'
              ? 'queue'
              : rawDesiredStep;

          const liveTimer = computeCustomerCorrectionTimer(
            fetched.shipping_order ?? null,
            Date.now()
          );
          const liveFlow = computeVerificationFlowState(fetched, Date.now());
          const liveHasRefund = Boolean(
            fetched.refund_requests.length > 0 ||
              fetched.shipping_order?.status === 'refund_pending' ||
              fetched.shipping_order?.status === 'refunded' ||
              fetched.shipping_order?.status === 'refund_rejected'
          );

          let validatedStep: PersistedOrderStep = 'queue';
          let validatedRefundId: string | null = null;

          if (
            !liveHasRefund &&
            liveFlow.isQueueMissed &&
            desiredStep === 'queue_missed'
          ) {
            validatedStep = 'queue_missed';
            setQueueMissedModalOpen(true);
          } else if (
            !liveHasRefund &&
            liveFlow.isVerificationExhausted &&
            (desiredStep === 'verification_failed' ||
              desiredStep === 'code' ||
              desiredStep === 'waiting' ||
              desiredStep === 'account')
          ) {
            validatedStep = 'verification_failed';
            setVerificationFailedOpen(true);
          } else if (
            !liveHasRefund &&
            liveFlow.isPostEditWaiting &&
            (desiredStep === 'waiting' || desiredStep === 'code')
          ) {
            validatedStep = 'waiting';
            setVerificationWaitingOpen(true);
          } else if (
            desiredStep === 'account' &&
            !liveHasRefund &&
            liveFlow.canSubmitAccountDetails
          ) {
            validatedStep = 'account';
            setAccountModalOpen(true);
          } else if (
            desiredStep === 'code' &&
            !liveHasRefund &&
            (canCustomerSubmitCode(fetched, liveTimer).allowed ||
              liveFlow.isInPostSubmitCodeView ||
              liveFlow.pendingCodeAttempt)
          ) {
            if (fetched.shipping_order) {
              const stageKey =
                liveFlow.codeTimer?.key ??
                (liveFlow.activeCodeAttempt === 3
                  ? 'code_attempt_3'
                  : liveFlow.activeCodeAttempt === 2
                    ? 'code_attempt_2'
                    : 'code_attempt_1');
              ensureVerificationStageTimer(
                fetched.shipping_order.id,
                stageKey,
                Date.now(),
                `${fetched.shipping_order.id}:${fetched.shipping_order.queue_pass_count}`
              );
              setFlowRevision((v) => v + 1);
            }
            validatedStep = 'code';
            setCodeModalOpen(true);
          } else if (
            desiredStep === 'resubmit' &&
            !liveHasRefund &&
            canCustomerResubmitPayment(fetched)
          ) {
            validatedStep = 'resubmit';
            setResubmitModalOpen(true);
          } else if (
            desiredStep === 'refund_status' &&
            fetched.refund_requests.length > 0
          ) {
            const matchedRefund = options?.restoreRefundId
              ? fetched.refund_requests.find(
                  (r) => r.id === options.restoreRefundId
                )
              : null;
            const resolvedRefund = matchedRefund ?? fetched.refund_requests[0];
            validatedStep = 'refund_status';
            validatedRefundId = resolvedRefund.id;
            setSelectedRefundId(resolvedRefund.id);
          } else if (desiredStep === 'support') {
            validatedStep = 'support';
            setSupportModalOpen(true);
          } else if (
            options?.preferWaitingIfPendingPayment &&
            !fetched.shipping_order &&
            (fetched.payment_request.status === 'pending_verification' ||
              fetched.payment_request.status === 'resubmitted')
          ) {
            validatedStep = 'queue';
            setPaymentWaitingOpen(true);
          } else if (
            options?.preferWaitingIfPendingPayment &&
            !fetched.shipping_order &&
            fetched.payment_request.status === 'rejected'
          ) {
            validatedStep = 'resubmit';
            setResubmitModalOpen(true);
          } else if (
            fetched.shipping_order?.queue_bucket === 'active' &&
            !isCustomerOrderTerminal(fetched) &&
            !liveHasRefund &&
            !liveFlow.isQueueMissed &&
            !liveFlow.isVerificationExhausted
          ) {
            validatedStep = 'queue';
            if (fetched.shipping_order) {
              shownQueueForShpRef.current.add(fetched.shipping_order.id);
            }
            const canContinueStep =
              canCustomerSubmitAccount(fetched, liveTimer) ||
              liveFlow.canSubmitAccountDetails ||
              liveFlow.isPostEditWaiting ||
              canCustomerSubmitCode(fetched, liveTimer).allowed ||
              liveFlow.isInPostSubmitCodeView ||
              liveFlow.pendingCodeAttempt;
            const isFrontAndReady =
              !options?.forceVerifiedModal &&
              fetched.shipping_order.queue_position === 1 &&
              canContinueStep;
            setQueueModalMode(isFrontAndReady ? 'your_turn' : 'verified');
            setQueueModalOpen(true);
          } else {
            // Historical / completed / failed / missed / refunded / pending-payment order:
            // always open QueueNumberModal in 'status' mode first (never auto-open Order Details).
            validatedStep = 'queue';
            if (fetched.shipping_order) {
              shownQueueForShpRef.current.add(fetched.shipping_order.id);
            }
            setQueueModalMode('status');
            setQueueModalOpen(true);
          }

          markOrderSelectedInUi(
            userId,
            resolvedRef,
            validatedStep,
            validatedRefundId
          );
        }
      } catch (err) {
        if (options?.fallbackToInboxOnMissing) {
          clearSelectedOrderInUi(userId);
          setBundle(null);
          setActiveRef(null);
          setActiveToken(null);
          setLookupRef('');
          setDetailsWindowOpen(false);
          setInboxOpen(true);
          return;
        }
        if (!silent) {
          setDetailsWindowOpen(false);
          setInboxOpen(true);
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

  // Sync open / user / initialOrderRef / Header My Orders vs Refresh Restoration
  useEffect(() => {
    if (!open) {
      shownQueueForShpRef.current.clear();
      autoOpenedTurnForShpRef.current.clear();
      prevShippingOrderIdRef.current = null;
      prevQueuePositionRef.current = null;
      prevEmailStatusRef.current = null;
      prevCodePendingRef.current = false;
      prevQueuePassStatusRef.current = null;
      prevExhaustedRef.current = false;
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
      setSelectedRefundId(null);
      setInboxOpen(false);
      setDetailsWindowOpen(false);
      setReturnToQueueOnCloseDetails(false);
      setSupportReturnToQueue(false);
      setSupportReturnToModal(null);
      return;
    }

    refreshSavedList();
    setActionError(null);
    setActionSuccess(null);
    setLookupError(null);
    setLookupModalOpen(false);
    setLookupModalStep('order_id');
    setQueueModalOpen(false);
    setQueueModalMode('verified');
    setQueueMissedModalOpen(false);
    setQueueMissedError(null);
    setResubmitModalOpen(false);
    setPaymentWaitingOpen(false);
    setAccountModalOpen(false);
    setInvalidEmailModalOpen(false);
    setAccountFormError(null);
    setVerificationWaitingOpen(false);
    setCodeModalOpen(false);
    setVerificationFailedOpen(false);
    setVerificationFailedError(null);
    setRefundConfirmOpen(false);
    setRefundReturnToAccount(false);
    setRefundReturnToFailed(false);
    setRefundSubmittedOpen(false);
    setSelectedRefundId(null);
    setRefundModalError(null);
    setSupportModalOpen(false);
    setSupportReturnToQueue(false);
    setSupportReturnToModal(null);
    setReturnToQueueOnCloseDetails(false);
    setReplyModalTicketId(null);
    setInboxOpen(false);
    setDetailsWindowOpen(false);

    const explicitInboxTriggered = inboxRequestSeq !== lastInboxRequestSeqRef.current;
    lastInboxRequestSeqRef.current = inboxRequestSeq;

    const persisted = readOrdersUiState(userId);
    const explicitRef = initialOrderRef?.trim() || null;

    if (explicitInboxTriggered) {
      // Header "My Orders" button always opens the complete order-history list
      clearSelectedOrderInUi(userId);
      setInboxFilter('all');
      saveOrdersUiState(userId, { inboxFilter: 'all' });
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
      setLookupRef('');
      setLoadingBundle(false);
      setInboxOpen(true);
    } else if (explicitRef) {
      // Opened from Continue Order or Successful Payment verification -> always target QueueNumberModal directly
      setInboxFilter(persisted.inboxFilter);
      const effectiveStep: PersistedOrderStep =
        !initialOrderStep ||
        initialOrderStep === 'detail' ||
        initialOrderStep === 'inbox'
          ? 'queue'
          : initialOrderStep;
      setLookupRef(explicitRef);

      const matchesInitialBundle = Boolean(
        initialBundle &&
          (initialBundle.shipping_order?.id === explicitRef ||
            initialBundle.payment_request.id === explicitRef)
      );
      const initialLiveHasRefund = Boolean(
        initialBundle &&
          (initialBundle.refund_requests.length > 0 ||
            initialBundle.shipping_order?.status === 'refund_pending' ||
            initialBundle.shipping_order?.status === 'refunded' ||
            initialBundle.shipping_order?.status === 'refund_rejected')
      );

      if (matchesInitialBundle && initialBundle) {
        const shp = initialBundle.shipping_order;
        const resolvedRef = shp?.id ?? initialBundle.payment_request.id;
        const saved =
          getSavedCustomerOrder(resolvedRef) ??
          getSavedCustomerOrder(explicitRef);
        const tokenToUse =
          saved?.accessToken && isValidUuidToken(saved.accessToken)
            ? saved.accessToken
            : null;
        if (shp) {
          shownQueueForShpRef.current.add(shp.id);
          prevShippingOrderIdRef.current = shp.id;
          prevQueuePositionRef.current = shp.queue_position;
          prevEmailStatusRef.current = shp.email_verification_status;
        }
        setBundle(initialBundle);
        setActiveRef(resolvedRef);
        setActiveToken(tokenToUse);
        setLookupRef(resolvedRef);
        setLoadingBundle(false);
        setSupportContext(resolveSupportSourceContext(initialBundle));
        setResubmitWalletId(initialBundle.payment_request.wallet_id);
        setResubmitSenderPhone(initialBundle.payment_request.sender_phone_raw);
        if (shp?.customer_email) {
          setAccountEmail(shp.customer_email);
        }
        if (shp?.player_id) {
          setAccountPlayerId(shp.player_id);
        }

        const now = Date.now();
        const liveTimer = computeCustomerCorrectionTimer(shp ?? null, now);
        const liveFlow = computeVerificationFlowState(initialBundle, now);
        const isActiveEligible = Boolean(
          shp &&
            shp.queue_bucket === 'active' &&
            !isCustomerOrderTerminal(initialBundle) &&
            !initialLiveHasRefund &&
            !liveFlow.isQueueMissed &&
            !liveFlow.isVerificationExhausted
        );

        if (effectiveStep === 'resubmit' && !initialLiveHasRefund && canCustomerResubmitPayment(initialBundle)) {
          setResubmitModalOpen(true);
          markOrderSelectedInUi(userId, resolvedRef, 'resubmit');
        } else if (isActiveEligible && shp) {
          const canContinueStep =
            canCustomerSubmitAccount(initialBundle, liveTimer) ||
            liveFlow.canSubmitAccountDetails ||
            liveFlow.isPostEditWaiting ||
            canCustomerSubmitCode(initialBundle, liveTimer).allowed ||
            liveFlow.isInPostSubmitCodeView ||
            liveFlow.pendingCodeAttempt;
          setQueueModalMode(
            shp.queue_position === 1 && canContinueStep ? 'your_turn' : 'verified'
          );
          setQueueModalOpen(true);
          markOrderSelectedInUi(userId, resolvedRef, 'queue');
        } else {
          setQueueModalMode('status');
          setQueueModalOpen(true);
          markOrderSelectedInUi(userId, resolvedRef, 'queue');
        }

        void loadOrderBundle(resolvedRef, tokenToUse, true);
      } else {
        setBundle(null);
        setActiveRef(null);
        setActiveToken(null);
        setLoadingBundle(true);
        void loadOrderBundle(explicitRef, null, false, {
          restoreStep: effectiveStep,
          restoreRefundId: null,
          fallbackToInboxOnMissing: false,
          preferWaitingIfPendingPayment: true,
        });
      }
    } else if (persisted.viewMode === 'detail' && persisted.selectedOrderRef) {
      // Browser refresh / persisted session restoration: never auto-open Order Details
      setInboxFilter(persisted.inboxFilter);
      const restoredStep: PersistedOrderStep =
        persisted.activeStep === 'detail' ||
        persisted.activeStep === 'inbox' ||
        persisted.activeStep === 'support'
          ? 'queue'
          : persisted.activeStep;
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
      setLookupRef(persisted.selectedOrderRef);
      setLoadingBundle(true);
      void loadOrderBundle(persisted.selectedOrderRef, null, false, {
        restoreStep: restoredStep,
        restoreRefundId: persisted.selectedRefundId,
        fallbackToInboxOnMissing: true,
        preferWaitingIfPendingPayment: true,
      });
    } else {
      // Default Inbox view: complete customer order history
      setInboxFilter('all');
      setBundle(null);
      setActiveRef(null);
      setActiveToken(null);
      setLookupRef('');
      setLoadingBundle(false);
      setInboxOpen(true);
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
    inboxRequestSeq,
    initialOrderRef,
    initialOrderStep,
    initialBundle,
    userId,
    loadOrderBundle,
    refreshAccountHistory,
    refreshSavedList,
  ]);

  // Show Verification Successful -> Your Turn -> Details -> Code (5m/5m/2m) -> Failed / Queue Missed transitions
  useEffect(() => {
    if (!open || !bundle) return;
    const shp = bundle.shipping_order;
    const prevShpId = prevShippingOrderIdRef.current;
    const prevPos = prevQueuePositionRef.current;
    const prevEmailStatus = prevEmailStatusRef.current;
    const prevCodePending = prevCodePendingRef.current;
    const prevPassStatus = prevQueuePassStatusRef.current;
    const prevExhausted = prevExhaustedRef.current;

    const liveFlow = computeVerificationFlowState(bundle, Date.now());
    const hasPendingCode = liveFlow.pendingCodeAttempt;

    prevShippingOrderIdRef.current = shp?.id ?? null;
    prevQueuePositionRef.current = shp?.queue_position ?? null;
    prevEmailStatusRef.current = shp?.email_verification_status ?? null;
    prevCodePendingRef.current = hasPendingCode;
    prevQueuePassStatusRef.current = shp?.queue_pass_status ?? null;
    prevExhaustedRef.current = liveFlow.isVerificationExhausted;

    if (!shp) return;
    if (
      shp.status === 'completed' ||
      shp.status === 'refunded' ||
      shp.status === 'refund_pending' ||
      shp.status === 'refund_rejected' ||
      bundle.refund_requests.length > 0
    ) {
      return;
    }

    // Separate standalone 2-option modal when queue number is missed
    const queueJustPassed =
      liveFlow.isQueueMissed &&
      prevPassStatus !== shp.queue_pass_status;
    if (queueJustPassed) {
      setQueueModalOpen(false);
      setAccountModalOpen(false);
      setVerificationWaitingOpen(false);
      setCodeModalOpen(false);
      setVerificationFailedOpen(false);
      setDetailsWindowOpen(false);
      setQueueMissedError(null);
      setQueueMissedModalOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'queue_missed');
      return;
    }

    if (shp.queue_bucket !== 'active') return;

    // Close code modal and show standalone 3-option modal when all attempts fail
    if (liveFlow.isVerificationExhausted && !prevExhausted) {
      setAccountModalOpen(false);
      setVerificationWaitingOpen(false);
      setCodeModalOpen(false);
      setQueueModalOpen(false);
      setDetailsWindowOpen(false);
      setVerificationFailedError(null);
      setVerificationFailedOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'verification_failed');
      return;
    }

    // If staff rejected code (Attempt 1 -> Attempt 2 [5m], Attempt 2 -> Attempt 3 [2m]),
    // keep customer inside the SAME VerificationCodeModal and start that attempt's independent timer.
    const codeJustRejectedWhileAttemptsRemain =
      prevShpId === shp.id &&
      prevCodePending &&
      !hasPendingCode &&
      shp.status === 'code_not_verified' &&
      !liveFlow.isVerificationExhausted;

    if (codeJustRejectedWhileAttemptsRemain) {
      const nextTimerKey =
        liveFlow.activeCodeAttempt === 3 ? 'code_attempt_3' : 'code_attempt_2';
      ensureVerificationStageTimer(
        shp.id,
        nextTimerKey,
        Date.now(),
        `${shp.id}:${shp.queue_pass_count}`
      );
      setFlowRevision((v) => v + 1);
      setCodeInput('');
      setActionError(
        `Verification code for Attempt ${liveFlow.activeCodeAttempt - 1} did not match. Enter a new code below.`
      );
      setAccountModalOpen(false);
      setVerificationWaitingOpen(false);
      setCodeModalOpen(true);
      setDetailsWindowOpen(false);
      markOrderSelectedInUi(userId, shp.id, 'code');
      return;
    }

    // If verification succeeded into top-up, close verification modals and show Queue status (never auto-open Order Details)
    if (liveFlow.isCodeVerified && (codeModalOpen || verificationWaitingOpen || accountModalOpen)) {
      setCodeModalOpen(false);
      setVerificationWaitingOpen(false);
      setAccountModalOpen(false);
      setDetailsWindowOpen(false);
      setQueueModalMode('status');
      setQueueModalOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'queue');
      return;
    }

    // Surface Invalid Email modal if staff explicitly marks email as not_verified
    const emailJustRejected =
      prevShpId === shp.id &&
      prevEmailStatus !== 'not_verified' &&
      shp.email_verification_status === 'not_verified' &&
      shp.status === 'email_not_verified';

    if (emailJustRejected) {
      setAccountModalOpen(false);
      setVerificationWaitingOpen(false);
      setCodeModalOpen(false);
      setQueueModalOpen(false);
      setDetailsWindowOpen(false);
      setInvalidEmailModalOpen(true);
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
      !autoOpenedTurnForShpRef.current.has(shp.id);

    if (reachedFrontFromQueue) {
      autoOpenedTurnForShpRef.current.add(shp.id);
      shownQueueForShpRef.current.add(shp.id);
      setActionError(null);
      setDetailsWindowOpen(false);
      setReturnToQueueOnCloseDetails(false);
      setQueueModalMode('your_turn');
      setQueueModalOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'queue');
      return;
    }

    const justVerifiedIntoQueue =
      !prevShpId &&
      Boolean(shp.id) &&
      shp.email_verification_status === 'not_submitted';
    const waitingBehindOthers =
      awaitingEmailEntry && currentPos !== null && currentPos > 1;

    if (
      !shownQueueForShpRef.current.has(shp.id) &&
      (justVerifiedIntoQueue || (waitingBehindOthers && !detailsWindowOpen))
    ) {
      shownQueueForShpRef.current.add(shp.id);
      if (justVerifiedIntoQueue) {
        setDetailsWindowOpen(false);
        setReturnToQueueOnCloseDetails(false);
      }
      setQueueModalMode('verified');
      setQueueModalOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'queue');
    }
  }, [open, bundle, userId, codeModalOpen, verificationWaitingOpen, accountModalOpen, detailsWindowOpen]);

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
    const shp = bundle.shipping_order;
    const advanced =
      Boolean(shp) ||
      (bundle.payment_request.status !== 'pending_verification' &&
        bundle.payment_request.status !== 'resubmitted');
    if (!advanced) return;

    setPaymentWaitingOpen(false);
    setDetailsWindowOpen(false);

    if (!shp) {
      if (bundle.payment_request.status === 'rejected') {
        setResubmitModalOpen(true);
        markOrderSelectedInUi(userId, bundle.payment_request.id, 'resubmit');
      } else {
        setQueueModalMode('status');
        setQueueModalOpen(true);
        markOrderSelectedInUi(userId, bundle.payment_request.id, 'queue');
      }
    } else if (shp.email_verification_status !== 'not_submitted') {
      shownQueueForShpRef.current.add(shp.id);
      setQueueModalMode(shp.queue_bucket === 'active' ? 'verified' : 'status');
      setQueueModalOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'queue');
    }
  }, [paymentWaitingOpen, bundle, userId]);

  // Exact-deadline expiry refresh + 1s live countdown tick for verification & waiting modals
  const isTerminal = isCustomerOrderTerminal(bundle);
  const hasShippingOrder = Boolean(bundle?.shipping_order);
  const correctionExpiresAt =
    bundle?.shipping_order?.correction_phase_expires_at ?? null;
  const correctionPhase = bundle?.shipping_order?.correction_phase ?? 'none';

  useEffect(() => {
    if (!open || !hasShippingOrder) return;
    const now = Date.now();
    setNowMs(now);

    const shouldLiveTick =
      verificationWaitingOpen || codeModalOpen || accountModalOpen;
    if (!shouldLiveTick) return;

    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [open, hasShippingOrder, verificationWaitingOpen, codeModalOpen, accountModalOpen]);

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

  // Live synchronization for active order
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

  // Deduplicated guest orders saved on this device
  const uniqueSavedOrders = useMemo(() => {
    const seenRefs = new Set<string>();
    for (const ord of myOrders) {
      seenRefs.add(ord.payment_request_id);
      if (ord.shipping_order_id) seenRefs.add(ord.shipping_order_id);
    }
    return savedOrders.filter((rec) => {
      if (seenRefs.has(rec.orderRef)) return false;
      if (rec.shippingOrderId && seenRefs.has(rec.shippingOrderId)) {
        return false;
      }
      return true;
    });
  }, [myOrders, savedOrders]);

  // Fetch live status for saved guest orders while viewing Inbox
  const enrichGuestInbox = useCallback(async () => {
    if (!isSupabaseConfigured || uniqueSavedOrders.length === 0) return;
    const targets = uniqueSavedOrders.slice(0, 20);
    const entries = await Promise.all(
      targets.map(async (rec) => {
        const ref = rec.shippingOrderId || rec.orderRef;
        try {
          const fetched = await getCustomerOrderBundle(ref, rec.accessToken);
          return fetched ? ([rec.orderRef, fetched] as const) : null;
        } catch {
          return null;
        }
      })
    );
    const nextMap: Record<string, CustomerOrderBundle> = {};
    for (const entry of entries) {
      if (entry) {
        nextMap[entry[0]] = entry[1];
      }
    }
    if (Object.keys(nextMap).length > 0) {
      setGuestBundles((prev) => ({ ...prev, ...nextMap }));
    }
  }, [uniqueSavedOrders]);

  useEffect(() => {
    if (!open || bundle || uniqueSavedOrders.length === 0) return;
    void enrichGuestInbox();
  }, [open, bundle, uniqueSavedOrders.length, enrichGuestInbox]);

  // Build unified Inbox rows (Account orders + Guest device orders)
  const inboxRows = useMemo<UnifiedInboxRow[]>(() => {
    const accountRows: UnifiedInboxRow[] = myOrders.map((ord) => {
      const displayRef = ord.shipping_order_id || ord.payment_request_id;
      return {
        key: ord.payment_request_id,
        displayRef,
        secondaryRef: ord.shipping_order_id ? ord.payment_request_id : null,
        productName: ord.product_name,
        createdAt: ord.created_at,
        expectedPrice: ord.expected_price,
        statusInfo: formatOrderSummaryStatus(ord),
        accessToken: null,
        canForget: false,
        savedOrderRef: null,
      };
    });

    const guestRows: UnifiedInboxRow[] = uniqueSavedOrders
      .slice(0, 20)
      .map((rec) => {
        const live = guestBundles[rec.orderRef] ?? null;
        const displayRef =
          live?.shipping_order?.id || rec.shippingOrderId || rec.orderRef;
        const secondaryRef =
          live?.shipping_order?.id || rec.shippingOrderId
            ? live?.payment_request.id || rec.orderRef
            : null;
        const statusInfo: StatusBadgeMeta = live
          ? formatOrderSummaryStatus({
              payment_status: live.payment_request.status,
              shipping_status: live.shipping_order?.status ?? null,
              queue_bucket: live.shipping_order?.queue_bucket ?? null,
            })
          : {
              label: 'Saved Order',
              isEnded: false,
              isRefund: false,
              badgeClass: 'bg-[#F3F4F6] text-[#374151] border-black/[0.08]',
            };
        return {
          key: `saved:${rec.orderRef}`,
          displayRef,
          secondaryRef:
            secondaryRef && secondaryRef !== displayRef ? secondaryRef : null,
          productName:
            live?.payment_request.product_name || rec.productName || 'Order',
          createdAt: live?.payment_request.created_at || rec.updatedAt,
          expectedPrice:
            live?.payment_request.expected_price ??
            (rec.expectedPrice > 0 ? rec.expectedPrice : null),
          statusInfo,
          accessToken: rec.accessToken,
          canForget: true,
          savedOrderRef: rec.orderRef,
        };
      });

    return [...accountRows, ...guestRows].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [myOrders, uniqueSavedOrders, guestBundles]);

  const filterCounts = useMemo<Record<OrdersInboxFilter, number>>(() => {
    const counts: Record<OrdersInboxFilter, number> = {
      all: inboxRows.length,
      active: 0,
      refunds: 0,
      completed: 0,
    };
    for (const row of inboxRows) {
      if (!row.statusInfo.isEnded) counts.active += 1;
      if (row.statusInfo.isRefund) counts.refunds += 1;
      if (row.statusInfo.isEnded) counts.completed += 1;
    }
    return counts;
  }, [inboxRows]);

  const filteredInboxRows = useMemo(() => {
    return inboxRows.filter((row) => {
      if (inboxFilter === 'active') return !row.statusInfo.isEnded;
      if (inboxFilter === 'refunds') return row.statusInfo.isRefund;
      if (inboxFilter === 'completed') return row.statusInfo.isEnded;
      return true;
    });
  }, [inboxRows, inboxFilter]);

  const handleSelectInboxFilter = (filter: OrdersInboxFilter) => {
    setInboxFilter(filter);
    saveOrdersUiState(userId, { inboxFilter: filter });
  };

  const timerState = computeCustomerCorrectionTimer(
    bundle?.shipping_order ?? null,
    nowMs
  );
  const verificationFlow = useMemo(() => {
    void flowRevision;
    return computeVerificationFlowState(bundle, nowMs);
  }, [bundle, nowMs, flowRevision]);

  // Automatically move from finished 5-minute Waiting Modal to 2-minute Code Entry Modal
  useEffect(() => {
    if (
      !open ||
      !bundle?.shipping_order ||
      !verificationFlow.isPostEditWaiting ||
      !verificationFlow.waitingTimer?.isExpired
    ) {
      return;
    }
    const shp = bundle.shipping_order;
    completePostEditWaitingStage(
      shp.id,
      nowMs,
      `${shp.id}:${shp.queue_pass_count}`
    );
    setFlowRevision((v) => v + 1);
    setVerificationWaitingOpen(false);
    setActionError(null);
    setCodeModalOpen(true);
    setDetailsWindowOpen(false);
    markOrderSelectedInUi(userId, shp.id, 'code');
  }, [
    open,
    bundle,
    verificationFlow.isPostEditWaiting,
    verificationFlow.waitingTimer?.isExpired,
    nowMs,
    userId,
  ]);

  // Automatically open standalone 3-option modal if final 2m timer expires while Code Modal is open
  useEffect(() => {
    if (
      !open ||
      !bundle?.shipping_order ||
      !verificationFlow.isVerificationExhausted ||
      !codeModalOpen
    ) {
      return;
    }
    const shp = bundle.shipping_order;
    setCodeModalOpen(false);
    setVerificationWaitingOpen(false);
    setAccountModalOpen(false);
    setDetailsWindowOpen(false);
    setVerificationFailedError(null);
    setVerificationFailedOpen(true);
    markOrderSelectedInUi(userId, shp.id, 'verification_failed');
  }, [open, bundle, verificationFlow.isVerificationExhausted, codeModalOpen, userId]);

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
    !hasRefundHistory &&
    (canCustomerSubmitAccount(bundle, timerState) ||
      verificationFlow.canSubmitAccountDetails);
  const codeEligibility = canCustomerSubmitCode(bundle, timerState);
  const canShowCodeModal = Boolean(
    !hasRefundHistory &&
      !verificationFlow.isVerificationExhausted &&
      !verificationFlow.isQueueMissed &&
      !verificationFlow.isCodeVerified &&
      !verificationFlow.isPostEditWaiting &&
      (codeEligibility.allowed ||
        verificationFlow.isInPostSubmitCodeView ||
        verificationFlow.pendingCodeAttempt)
  );
  const canContinueFromQueue = Boolean(
    canSubmitAccount || canShowCodeModal || verificationFlow.isPostEditWaiting
  );
  const isFrontReadyForQueue = Boolean(
    bundle?.shipping_order?.queue_bucket === 'active' &&
      bundle.shipping_order.queue_position === 1 &&
      canContinueFromQueue
  );
  const refundEligibility = getCustomerRefundEligibility(bundle);
  const canRefund = refundEligibility.eligible;

  useEffect(() => {
    if (
      !open ||
      !codeModalOpen ||
      !canShowCodeModal ||
      !bundle?.shipping_order ||
      verificationFlow.codeTimer
    ) {
      return;
    }
    const shp = bundle.shipping_order;
    const stageKey =
      verificationFlow.activeCodeAttempt === 3
        ? 'code_attempt_3'
        : verificationFlow.activeCodeAttempt === 2
          ? 'code_attempt_2'
          : 'code_attempt_1';
    ensureVerificationStageTimer(
      shp.id,
      stageKey,
      Date.now(),
      `${shp.id}:${shp.queue_pass_count}`
    );
    setFlowRevision((v) => v + 1);
  }, [
    open,
    codeModalOpen,
    canShowCodeModal,
    bundle?.shipping_order,
    verificationFlow.codeTimer,
    verificationFlow.activeCodeAttempt,
  ]);

  const selectedRefund = useMemo(
    () =>
      selectedRefundId && bundle
        ? bundle.refund_requests.find((r) => r.id === selectedRefundId) ?? null
        : null,
    [bundle, selectedRefundId]
  );

  const isActiveQueueOrder = Boolean(
    bundle?.shipping_order &&
      bundle.shipping_order.queue_bucket === 'active' &&
      !isTerminal &&
      !hasRefundHistory &&
      !verificationFlow.isQueueMissed &&
      !verificationFlow.isVerificationExhausted
  );

  const effectiveQueueModalMode: QueueModalMode =
    queueModalMode === 'status' || !isActiveQueueOrder
      ? 'status'
      : queueModalMode;

  const isQueueModalEligible = Boolean(bundle);

  const hasVisibleSubModal = Boolean(
    lookupModalOpen ||
      (queueModalOpen && isQueueModalEligible) ||
      (queueMissedModalOpen && verificationFlow.isQueueMissed) ||
      (resubmitModalOpen && canResubmitPayment) ||
      paymentWaitingOpen ||
      (accountModalOpen && canSubmitAccount) ||
      invalidEmailModalOpen ||
      (verificationWaitingOpen && verificationFlow.isPostEditWaiting) ||
      (codeModalOpen && canShowCodeModal) ||
      (verificationFailedOpen && !hasRefundHistory && !verificationFlow.isCodeVerified) ||
      refundConfirmOpen ||
      refundSubmittedOpen ||
      selectedRefund ||
      (supportModalOpen && Boolean(bundle)) ||
      replyModalTicketId
  );

  const hasOpenSubModal = hasVisibleSubModal;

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
    setInboxOpen(false);
    setDetailsWindowOpen(false);
    void loadOrderBundle(ref, token, false, {
      restoreStep: 'queue',
    });
  };

  const handleForgetSaved = (orderRef: string, e: React.MouseEvent) => {
    e.stopPropagation();
    removeSavedCustomerOrder(orderRef);
    refreshSavedList();
    setGuestBundles((prev) => {
      const next = { ...prev };
      delete next[orderRef];
      return next;
    });
    if (
      bundle &&
      (bundle.payment_request.id === orderRef ||
        bundle.shipping_order?.id === orderRef)
    ) {
      clearSelectedOrderInUi(userId);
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
      markOrderSelectedInUi(
        userId,
        updated.shipping_order?.id ?? updated.payment_request.id,
        'queue'
      );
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
    setAccountFormError(null);
    setInvalidEmailModalOpen(false);
    setQueueModalOpen(false);
    setQueueMissedModalOpen(false);
    setVerificationWaitingOpen(false);
    setCodeModalOpen(false);
    setVerificationFailedOpen(false);
    if (bundle?.shipping_order) {
      setAccountEmail(bundle.shipping_order.customer_email ?? '');
      setAccountPlayerId(bundle.shipping_order.player_id ?? '');
    }
    setAccountModalOpen(true);
    if (activeRef) {
      markOrderSelectedInUi(userId, activeRef, 'account');
    }
  }, [activeRef, bundle, userId]);

  const handleSubmitAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle?.shipping_order || submittingAction) return;
    setActionError(null);
    setAccountFormError(null);
    setActionSuccess(null);

    if (!isValidEmail(accountEmail)) {
      setAccountModalOpen(false);
      setInvalidEmailModalOpen(true);
      return;
    }

    const shp = bundle.shipping_order;
    const now = Date.now();
    const flowSnapshot = computeVerificationFlowState(bundle, now);

    if (flowSnapshot.emailAttemptsRemaining <= 0) {
      setAccountFormError(
        'Maximum of 3 account details submission attempts reached.'
      );
      return;
    }

    setSubmittingAction(true);
    try {
      let latestBundle = bundle;
      const backendAllowsAccountSubmit = canCustomerSubmitAccount(
        bundle,
        timerState
      );

      if (backendAllowsAccountSubmit) {
        try {
          latestBundle = await submitCustomerShippingAccount({
            shippingOrderId: shp.id,
            accessToken: activeToken,
            customerEmail: accountEmail,
            playerId: accountPlayerId || null,
          });
          setBundle(latestBundle);
        } catch (err) {
          const readable = toReadableCustomerOrderError(
            err,
            'Could not submit account email.'
          );
          if (/invalid email|valid email/i.test(readable)) {
            setAccountModalOpen(false);
            setInvalidEmailModalOpen(true);
            return;
          }
          // If backend rejects stage because DB is awaiting staff email verification/migration,
          // surface clear error if no code failure flow is active yet; otherwise allow UI stage preparation.
          if (
            !flowSnapshot.hasCodeFailure &&
            shp.email_verification_status === 'not_submitted'
          ) {
            setAccountFormError(readable);
            return;
          }
        }
      }

      const recorded = recordAccountDetailsSubmissionAttempt(
        shp.id,
        latestBundle.shipping_order ?? shp,
        flowSnapshot.hasCodeFailure,
        now
      );
      if (!recorded.allowed) {
        setAccountFormError(
          'Maximum of 3 account details submission attempts reached.'
        );
        return;
      }
      setFlowRevision((v) => v + 1);

      const nextRef =
        latestBundle.shipping_order?.id ?? latestBundle.payment_request.id;
      setAccountModalOpen(false);
      setInvalidEmailModalOpen(false);
      setDetailsWindowOpen(false);

      if (recorded.nextMode === 'waiting_5m') {
        setCodeModalOpen(false);
        setVerificationWaitingOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'waiting');
      } else {
        ensureVerificationStageTimer(
          shp.id,
          'code_attempt_1',
          now,
          `${shp.id}:${shp.queue_pass_count}`
        );
        setFlowRevision((v) => v + 1);
        setVerificationWaitingOpen(false);
        setCodeModalOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'code');
      }
      refreshSavedList();
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle?.shipping_order || submittingAction) return;
    setActionError(null);
    setActionSuccess(null);

    const shp = bundle.shipping_order;
    const liveFlow = computeVerificationFlowState(bundle, Date.now());
    if (liveFlow.codeTimer?.isExpired) {
      setActionError(
        'This verification code window has expired. Please use the recovery options.'
      );
      return;
    }

    const trimmedCode = codeInput.trim();
    if (!/^\d{6}$|^\d{8}$/.test(trimmedCode)) {
      setActionError(
        'Please enter a valid 6-digit or 8-digit numeric verification code.'
      );
      return;
    }

    if (!codeEligibility.allowed) {
      setActionError(
        codeEligibility.blockedReason ||
          'Account details are saved, but live code submission requires backend verification readiness (Migration 016 / staff email approval).'
      );
      return;
    }

    setSubmittingAction(true);
    try {
      const updated = await submitCustomerVerificationCode({
        shippingOrderId: shp.id,
        accessToken: activeToken,
        code: trimmedCode,
      });
      setBundle(updated);
      setCodeInput('');
      setDetailsWindowOpen(false);
      setCodeModalOpen(true);
      setActionSuccess(
        'Verification code submitted for review.'
      );
      markOrderSelectedInUi(
        userId,
        updated.shipping_order?.id ?? updated.payment_request.id,
        'code'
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

  const handleRequestNewQueue = async (
    source: 'queue_missed' | 'verification_failed' = 'queue_missed'
  ) => {
    if (!bundle?.shipping_order || submittingAction) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setQueueMissedError(null);
    setVerificationFailedError(null);
    setSubmittingAction(true);
    try {
      const updated = await requestNewQueueNumber(
        bundle.shipping_order.id,
        activeToken
      );
      const nextRef = updated.shipping_order?.id ?? updated.payment_request.id;
      if (updated.shipping_order) {
        resetVerificationFlowForNewQueue(
          updated.shipping_order.id,
          `${updated.shipping_order.id}:${updated.shipping_order.queue_pass_count}`
        );
        setFlowRevision((v) => v + 1);
      }
      setBundle(updated);
      setQueueMissedModalOpen(false);
      setVerificationFailedOpen(false);
      setDetailsWindowOpen(false);
      const assignedPos = updated.shipping_order?.queue_position;
      setActionSuccess(
        assignedPos
          ? `New queue number assigned: #${assignedPos}. You are back in the active queue.`
          : 'You have been placed back in the active queue.'
      );
      if (assignedPos) {
        const updatedTimer = computeCustomerCorrectionTimer(
          updated.shipping_order ?? null,
          Date.now()
        );
        setQueueModalMode(
          assignedPos === 1 && canCustomerSubmitAccount(updated, updatedTimer)
            ? 'your_turn'
            : 'verified'
        );
        setQueueModalOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'queue');
      } else {
        setQueueModalMode('status');
        setQueueModalOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'queue');
      }
      refreshSavedList();
    } catch (err) {
      const readable = toReadableCustomerOrderError(
        err,
        'Could not request a new queue number.'
      );
      const friendlyMsg = /queue turn has passed|passed_once/i.test(readable)
        ? 'Reassigning a new queue number after verification failure requires the database update (Migration 016). Your payment and order data remain safely preserved.'
        : readable;
      if (source === 'queue_missed') {
        setQueueMissedError(friendlyMsg);
      } else if (source === 'verification_failed') {
        setVerificationFailedError(friendlyMsg);
      } else {
        setActionError(friendlyMsg);
      }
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
      setRefundReturnToAccount(false);
      setRefundReturnToFailed(false);
      // Never persist confirmation/success steps — restoring always opens live order detail
      markOrderSelectedInUi(
        userId,
        updated.shipping_order?.id ?? updated.payment_request.id,
        'queue'
      );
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
      const nextRef = bundle.shipping_order?.id ?? bundle.payment_request.id;
      const shouldReturnToQueue =
        supportReturnToQueue && !detailsWindowOpen;
      const returnModal = supportReturnToModal;
      setSupportReturnToQueue(false);
      setSupportReturnToModal(null);
      if (returnModal === 'verification_failed') {
        setVerificationFailedOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'verification_failed');
      } else if (returnModal === 'queue_missed') {
        setQueueMissedModalOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'queue_missed');
      } else if (shouldReturnToQueue) {
        setQueueModalMode(
          isActiveQueueOrder
            ? isFrontReadyForQueue
              ? 'your_turn'
              : 'verified'
            : 'status'
        );
        setQueueModalOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'queue');
      } else {
        setDetailsWindowOpen(true);
        markOrderSelectedInUi(userId, nextRef, 'detail');
      }
      setActionSuccess(`Support ticket ${res.ticket_id} opened.`);
      await loadOrderBundle(nextRef, activeToken, true);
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
    clearSelectedOrderInUi(userId);
    setInboxFilter('all');
    setBundle(null);
    setActiveRef(null);
    setActiveToken(null);
    setLookupError(null);
    setActionError(null);
    setActionSuccess(null);
    setDetailsWindowOpen(false);
    setInboxOpen(true);
    setReturnToQueueOnCloseDetails(false);
    setSupportReturnToQueue(false);
    setSupportReturnToModal(null);
    setQueueModalOpen(false);
    setQueueModalMode('verified');
    setQueueMissedModalOpen(false);
    setQueueMissedError(null);
    setResubmitModalOpen(false);
    setPaymentWaitingOpen(false);
    setAccountModalOpen(false);
    setInvalidEmailModalOpen(false);
    setAccountFormError(null);
    setVerificationWaitingOpen(false);
    setCodeModalOpen(false);
    setVerificationFailedOpen(false);
    setVerificationFailedError(null);
    setRefundConfirmOpen(false);
    setRefundReturnToAccount(false);
    setRefundReturnToFailed(false);
    setRefundSubmittedOpen(false);
    setSelectedRefundId(null);
    setRefundModalError(null);
    setSupportModalOpen(false);
    setReplyModalTicketId(null);
    prevShippingOrderIdRef.current = null;
    prevQueuePositionRef.current = null;
    prevEmailStatusRef.current = null;
    prevCodePendingRef.current = false;
    prevQueuePassStatusRef.current = null;
    prevExhaustedRef.current = false;
    if (user && isSupabaseConfigured) {
      void refreshAccountHistory();
    }
    refreshSavedList();
  };

  const activeOrderRef =
    bundle?.shipping_order?.id ?? bundle?.payment_request.id ?? null;

  const canReturnToQueueFromDetails = Boolean(
    bundle && returnToQueueOnCloseDetails
  );

  const handleCloseDetailsModal = () => {
    if (canReturnToQueueFromDetails && activeRef) {
      setDetailsWindowOpen(false);
      setReturnToQueueOnCloseDetails(false);
      setQueueModalMode(
        isActiveQueueOrder
          ? isFrontReadyForQueue
            ? 'your_turn'
            : 'verified'
          : 'status'
      );
      setQueueModalOpen(true);
      markOrderSelectedInUi(userId, activeRef, 'queue');
      return;
    }
    onClose();
  };

  const statusPrimaryAction = useMemo<{
    label: string;
    action: () => void;
  } | null>(() => {
    if (!bundle) return null;
    if (hasRefundHistory && bundle.refund_requests.length > 0) {
      const targetRefundId = bundle.refund_requests[0].id;
      return {
        label: 'View Refund Status',
        action: () => {
          setQueueModalOpen(false);
          setSelectedRefundId(targetRefundId);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'refund_status', targetRefundId);
          }
        },
      };
    }
    if (!bundle.shipping_order && canResubmitPayment) {
      return {
        label: 'Update Payment',
        action: () => {
          setQueueModalOpen(false);
          setResubmitModalOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'resubmit');
          }
        },
      };
    }
    if (verificationFlow.isQueueMissed) {
      return {
        label: 'Get a New Number',
        action: () => {
          setQueueModalOpen(false);
          setQueueMissedError(null);
          setQueueMissedModalOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'queue_missed');
          }
        },
      };
    }
    if (verificationFlow.isVerificationExhausted) {
      return {
        label: 'Verification Options',
        action: () => {
          setQueueModalOpen(false);
          setVerificationFailedError(null);
          setVerificationFailedOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'verification_failed');
          }
        },
      };
    }
    return null;
  }, [
    bundle,
    hasRefundHistory,
    canResubmitPayment,
    verificationFlow.isQueueMissed,
    verificationFlow.isVerificationExhausted,
    activeRef,
    userId,
  ]);

  const canContinueInQueueModal =
    effectiveQueueModalMode === 'status'
      ? Boolean(statusPrimaryAction) || canContinueFromQueue
      : canContinueFromQueue;

  const handleContinueFromQueueModal = () => {
    if (effectiveQueueModalMode === 'status' && statusPrimaryAction) {
      statusPrimaryAction.action();
      return;
    }
    if (!bundle?.shipping_order) {
      setQueueModalOpen(false);
      onClose();
      return;
    }
    const shp = bundle.shipping_order;
    setQueueModalOpen(false);
    setActionError(null);
    if (verificationFlow.isPostEditWaiting) {
      setVerificationWaitingOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'waiting');
      return;
    }
    if (canShowCodeModal) {
      const stageKey =
        verificationFlow.codeTimer?.key ??
        (verificationFlow.activeCodeAttempt === 3
          ? 'code_attempt_3'
          : verificationFlow.activeCodeAttempt === 2
            ? 'code_attempt_2'
            : 'code_attempt_1');
      ensureVerificationStageTimer(
        shp.id,
        stageKey,
        Date.now(),
        `${shp.id}:${shp.queue_pass_count}`
      );
      setFlowRevision((v) => v + 1);
      setCodeModalOpen(true);
      markOrderSelectedInUi(userId, shp.id, 'code');
      return;
    }
    if (canSubmitAccount) {
      openAccountModal();
      return;
    }
    setReturnToQueueOnCloseDetails(true);
    setDetailsWindowOpen(true);
    markOrderSelectedInUi(userId, shp.id, 'detail');
  };

  return (
    <>
      <CenteredOrderModal
        open={
          open &&
          !inboxOpen &&
          !detailsWindowOpen &&
          !hasOpenSubModal &&
          loadingBundle &&
          !bundle
        }
        onClose={onClose}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-[350px]"
        backdropClassName="bg-black/50"
        panelClassName="bg-white overflow-hidden"
        ariaLabel="Loading order status"
      >
        <div className="px-6 py-10 text-center flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#D90429]" />
          <p className="text-sm font-medium text-[#4B5563]">
            Loading your order…
          </p>
        </div>
      </CenteredOrderModal>

      {/* Complete My Orders History Window (Strictly Separate from Order Details) */}
      <CenteredOrderModal
        open={open && inboxOpen && !bundle}
        onClose={hasOpenSubModal ? undefined : onClose}
        closeOnBackdrop={!hasOpenSubModal}
        closeOnEscape={!hasOpenSubModal}
        zIndexClass="z-50"
        maxWidthClass="max-w-2xl"
        backdropClassName="bg-black/65 backdrop-blur-[2px]"
        panelClassName="h-[85dvh] max-h-[680px] bg-[#F8F9FA]"
        ariaLabelledBy="customer-order-inbox-title"
      >
        <div className="bg-white text-[#111827] px-4 sm:px-6 py-4 border-b border-black/[0.07] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-100 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4 text-[#D90429]" />
            </div>
            <div className="min-w-0">
              <h2
                id="customer-order-inbox-title"
                className="font-display text-base sm:text-lg font-bold text-[#111827] truncate"
              >
                My Orders
              </h2>
              <p className="text-xs text-[#6B7280] truncate tabular-nums">
                Track your purchases, verification steps, and refund requests
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setLookupError(null);
                setLookupModalStep('order_id');
                setLookupModalOpen(true);
              }}
              className="min-h-[38px] px-3 rounded-xl border border-black/[0.08] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-[#6B7280]" />
              <span className="hidden sm:inline">Find Order</span>
            </button>

            {(user || uniqueSavedOrders.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  if (user) void refreshAccountHistory();
                  if (uniqueSavedOrders.length > 0) void enrichGuestInbox();
                }}
                disabled={loadingAccountHistory}
                aria-label="Refresh orders"
                title="Refresh"
                className="min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-4 h-4 ${
                    loadingAccountHistory ? 'animate-spin' : ''
                  }`}
                />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="min-h-[38px] min-w-[38px] rounded-full text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-4">
          {resolvedSettings.store_settings.support_note.trim() && (
            <div className="rounded-xl border border-black/[0.08] bg-white px-3.5 py-2.5 flex items-start gap-2 text-xs text-[#4B5563]">
              <Info className="w-4 h-4 text-[#D90429] shrink-0 mt-0.5" />
              <span>{resolvedSettings.store_settings.support_note.trim()}</span>
            </div>
          )}

          {!isSupabaseConfigured && (
            <div className="rounded-xl border border-black/[0.08] bg-white p-4 text-xs text-[#4B5563]">
              Store database connection is not configured in this environment.
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3.5 py-3 flex items-start gap-2.5 text-xs text-[#991B1B]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}

          <div className="space-y-4">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {INBOX_FILTER_TABS.map((tab) => {
                const active = inboxFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectInboxFilter(tab.id)}
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border transition-colors ${
                      active
                        ? 'bg-[#D90429] text-white border-[#D90429] shadow-[0_2px_8px_rgba(217,4,41,0.2)]'
                        : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`tabular-nums ${
                        active ? 'text-white/90' : 'text-[#6B7280]'
                      }`}
                    >
                      ({filterCounts[tab.id]})
                    </span>
                  </button>
                );
              })}
            </div>

            {loadingAccountHistory && inboxRows.length === 0 ? (
              <div className="py-14 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280]">
                <Loader2 className="w-5 h-5 animate-spin text-[#D90429]" />
                <span>Loading your orders...</span>
              </div>
            ) : filteredInboxRows.length > 0 ? (
              <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] bg-white overflow-hidden shadow-xs">
                {filteredInboxRows.map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between gap-2 hover:bg-[#FAFAFB] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setLookupRef(row.displayRef);
                        setInboxOpen(false);
                        setDetailsWindowOpen(false);
                        setReturnToQueueOnCloseDetails(false);
                        void loadOrderBundle(row.displayRef, row.accessToken, false, {
                          restoreStep: 'queue',
                        });
                      }}
                      className="flex-1 min-w-0 px-4 py-3.5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono font-bold text-[#111827] tabular-nums">
                            {row.displayRef}
                          </span>
                          {row.secondaryRef && (
                            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                              ({row.secondaryRef})
                            </span>
                          )}
                          <span className="text-[#D1D5DB]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-semibold text-[#111827] truncate">
                            {row.productName}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6B7280] tabular-nums">
                          {formatShortTime(row.createdAt)}
                        </p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <div className="flex items-center sm:flex-col sm:items-end gap-2 sm:gap-1">
                          <span className="font-display text-xs sm:text-sm font-extrabold text-[#111827] tabular-nums">
                            {row.expectedPrice !== null
                              ? `${formatUsdPrice(row.expectedPrice)} USD`
                              : '—'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${row.statusInfo.badgeClass}`}
                          >
                            {row.statusInfo.label}
                          </span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                      </div>
                    </button>

                    {row.canForget && row.savedOrderRef && (
                      <button
                        type="button"
                        onClick={(e) => handleForgetSaved(row.savedOrderRef!, e)}
                        aria-label={`Remove ${row.displayRef} from saved list`}
                        className="mr-2 min-h-[36px] min-w-[36px] rounded-lg text-[#9CA3AF] hover:text-[#D90429] hover:bg-[#FEF2F2] flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-black/[0.12] bg-white py-12 px-6 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-full bg-[#F8F9FA] border border-black/[0.06] text-[#6B7280] flex items-center justify-center mx-auto">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <p className="font-display text-sm font-bold text-[#111827]">
                  {inboxRows.length === 0
                    ? 'No orders yet'
                    : `No ${inboxFilter} orders`}
                </p>
                <p className="text-xs text-[#6B7280] max-w-xs mx-auto leading-relaxed">
                  {inboxRows.length === 0
                    ? 'Your coin and top-up orders placed in Coins & Packs will appear here.'
                    : 'Switch filter tabs above or look up an order by its ID.'}
                </p>
              </div>
            )}

            <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setLookupError(null);
                  setLookupModalStep('order_id');
                  setLookupModalOpen(true);
                }}
                className="text-xs font-semibold text-[#D90429] hover:underline inline-flex items-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Track an order by Order ID or Guest Token</span>
              </button>
            </div>

            {user && myTickets.length > 0 && (
              <div className="pt-2 border-t border-black/[0.08] space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowTicketsList((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-[#4B5563] hover:text-[#111827]"
                >
                  <span>Support Tickets ({myTickets.length})</span>
                  <span>{showTicketsList ? 'Hide' : 'Show'}</span>
                </button>

                {showTicketsList && (
                  <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] bg-white overflow-hidden">
                    {myTickets.map((ticket) => {
                      const isExpanded = expandedAccountTicket?.id === ticket.id;
                      const activeTicketData = isExpanded
                        ? expandedAccountTicket
                        : ticket;
                      const linkedRef =
                        ticket.shipping_order_id || ticket.payment_request_id;
                      return (
                        <div key={ticket.id} className="p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void handleOpenAccountTicket(ticket)}
                              className="text-left min-w-0 flex-1"
                            >
                              <p className="text-xs font-bold text-[#111827] truncate">
                                {ticket.subject}
                              </p>
                              <p className="text-[11px] text-[#6B7280] tabular-nums">
                                {ticket.id} · {formatTicketStatusLabel(ticket.status)} ·{' '}
                                {formatShortTime(ticket.updated_at)}
                              </p>
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              {linkedRef && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLookupRef(linkedRef);
                                    setInboxOpen(false);
                                    setDetailsWindowOpen(false);
                                    setReturnToQueueOnCloseDetails(false);
                                    void loadOrderBundle(linkedRef, null, false, {
                                      restoreStep: 'queue',
                                    });
                                  }}
                                  className="text-[11px] font-semibold text-[#D90429] hover:underline whitespace-nowrap"
                                >
                                  Open {linkedRef}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleOpenAccountTicket(ticket)}
                                className="min-h-[32px] px-2.5 rounded-lg border border-black/[0.1] bg-[#F8F9FA] text-[11px] font-semibold text-[#111827]"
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
                                          ? 'bg-[#F8F9FA] border border-black/[0.06]'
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
                                    onClick={() => setReplyModalTicketId(ticket.id)}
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
        </div>
      </CenteredOrderModal>

      {/* Secondary Manual-Only Order Details Modal (Strictly Separate from Inbox) */}
      <CenteredOrderModal
        open={open && detailsWindowOpen && Boolean(bundle)}
        onClose={hasOpenSubModal ? undefined : handleCloseDetailsModal}
        closeOnBackdrop={!hasOpenSubModal}
        closeOnEscape={!hasOpenSubModal}
        zIndexClass="z-50"
        maxWidthClass="max-w-md"
        backdropClassName="bg-black/65 backdrop-blur-[2px]"
        panelClassName="max-h-[85dvh] bg-white"
        ariaLabelledBy="customer-order-tracker-title"
      >
        {/* Clean White Modal Header (no brand logo inside modal) */}
        <div className="bg-white text-[#111827] px-4 sm:px-6 py-4 border-b border-black/[0.07] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {!returnToQueueOnCloseDetails && (
              <button
                type="button"
                onClick={handleBackToInbox}
                aria-label="Back to Orders"
                className="min-h-[38px] px-2.5 sm:px-3 -ml-1 rounded-xl border border-black/[0.08] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Orders</span>
              </button>
            )}

            <div className="min-w-0">
              <h2
                id="customer-order-tracker-title"
                className="font-display text-base sm:text-lg font-bold text-[#111827] truncate"
              >
                Order Details
              </h2>
              <p className="text-xs text-[#6B7280] truncate tabular-nums">
                {activeOrderRef} ·{' '}
                {formatShortTime(bundle?.payment_request.created_at ?? null)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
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
              className="min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.08] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-[#374151] flex items-center justify-center transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={handleCloseDetailsModal}
              aria-label="Close"
              className="min-h-[38px] min-w-[38px] rounded-full text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-4">
          {resolvedSettings.store_settings.support_note.trim() && (
            <div className="rounded-xl border border-black/[0.08] bg-white px-3.5 py-2.5 flex items-start gap-2 text-xs text-[#4B5563]">
              <Info className="w-4 h-4 text-[#D90429] shrink-0 mt-0.5" />
              <span>{resolvedSettings.store_settings.support_note.trim()}</span>
            </div>
          )}

          {!isSupabaseConfigured && (
            <div className="rounded-xl border border-black/[0.08] bg-white p-4 text-xs text-[#4B5563]">
              Store database connection is not configured in this environment.
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="rounded-xl border border-[#DC2626]/25 bg-[#FEF2F2] px-3.5 py-3 flex items-start gap-2.5 text-xs text-[#991B1B]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}

          {actionSuccess && (
            <div
              role="status"
              className="rounded-xl border border-[#16A34A]/25 bg-[#F0FDF4] px-3.5 py-3 flex items-start gap-2.5 text-xs text-[#166534]"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {bundle && stage ? (
            /* Compact, Secondary, Info-Only Order Details View (no secrets or action panels) */
            <div className="space-y-4">
              <div
                className={`rounded-xl border px-4 py-3.5 space-y-1 ${
                  stage.tone === 'danger'
                    ? 'border-[#DC2626]/25 bg-[#FEF2F2]'
                    : stage.tone === 'warning'
                      ? 'border-[#D97706]/25 bg-[#FFFBEB]'
                      : stage.tone === 'success'
                        ? 'border-[#16A34A]/25 bg-[#F0FDF4]'
                        : 'border-black/[0.08] bg-[#F8F9FA]'
                }`}
              >
                <p className="font-display text-sm font-bold text-[#111827]">
                  {stage.title}
                </p>
                <p className="text-xs text-[#374151] leading-relaxed">
                  {stage.description}
                </p>
              </div>

              <dl className="divide-y divide-black/[0.06] text-xs sm:text-sm">
                <div className="py-2.5 flex items-start justify-between gap-4">
                  <dt className="text-[#6B7280] shrink-0">Product</dt>
                  <dd className="font-semibold text-[#111827] text-right">
                    {bundle.payment_request.product_name}
                  </dd>
                </div>

                <div className="py-2.5 flex items-start justify-between gap-4">
                  <dt className="text-[#6B7280] shrink-0">Order Reference</dt>
                  <dd className="text-right tabular-nums">
                    <span className="font-mono font-semibold text-[#111827] block">
                      {bundle.shipping_order
                        ? bundle.shipping_order.id
                        : bundle.payment_request.id}
                    </span>
                    {bundle.shipping_order && (
                      <span className="text-[11px] font-mono text-[#6B7280] block">
                        Payment Ref: {bundle.payment_request.id}
                      </span>
                    )}
                  </dd>
                </div>

                <div className="py-2.5 flex items-start justify-between gap-4">
                  <dt className="text-[#6B7280] shrink-0">Date</dt>
                  <dd className="font-medium text-[#111827] text-right tabular-nums">
                    {formatShortTime(bundle.payment_request.created_at)}
                  </dd>
                </div>

                <div className="py-2.5 flex items-start justify-between gap-4">
                  <dt className="text-[#6B7280] shrink-0">Amount &amp; Payment</dt>
                  <dd className="text-right tabular-nums">
                    <span className="font-bold text-[#111827] block">
                      {formatUsdPrice(bundle.payment_request.expected_price)} USD
                    </span>
                    <span className="text-[11px] text-[#6B7280] block">
                      {formatPaymentStatusLabel(bundle.payment_request.status)} ·{' '}
                      {bundle.payment_request.wallet_name}
                    </span>
                  </dd>
                </div>

                {bundle.shipping_order && (
                  <div className="py-2.5 flex items-start justify-between gap-4">
                    <dt className="text-[#6B7280] shrink-0">Queue Number</dt>
                    <dd className="font-semibold text-[#D90429] text-right tabular-nums">
                      {bundle.shipping_order.queue_bucket === 'active' &&
                      bundle.shipping_order.queue_position !== null
                        ? `#${bundle.shipping_order.queue_position}${
                            bundle.shipping_order.active_queue_total
                              ? ` of ${bundle.shipping_order.active_queue_total}`
                              : ''
                          }`
                        : `Daily #${bundle.shipping_order.daily_order_number} · ${formatQueueBucketLabel(
                            bundle.shipping_order.queue_bucket
                          )}`}
                    </dd>
                  </div>
                )}

                {bundle.shipping_order?.player_id?.trim() && (
                  <div className="py-2.5 flex items-start justify-between gap-4">
                    <dt className="text-[#6B7280] shrink-0">Player ID</dt>
                    <dd className="font-mono font-semibold text-[#111827] text-right tabular-nums break-all">
                      {bundle.shipping_order.player_id}
                    </dd>
                  </div>
                )}

                {bundle.shipping_order?.customer_email?.trim() && (
                  <div className="py-2.5 flex items-start justify-between gap-4">
                    <dt className="text-[#6B7280] shrink-0">Linked Email</dt>
                    <dd className="font-medium text-[#111827] text-right break-all">
                      {bundle.shipping_order.customer_email}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          ) : null}
        </div>

        {bundle && (
          <div className="bg-white px-4 sm:px-6 py-3.5 border-t border-black/[0.07] shrink-0">
            <button
              type="button"
              onClick={handleCloseDetailsModal}
              className={`w-full min-h-[44px] rounded-full font-display text-sm font-bold transition-colors ${
                canReturnToQueueFromDetails
                  ? 'bg-[#D90429] hover:bg-[#B80322] text-white'
                  : 'border border-black/[0.15] bg-white hover:bg-[#F3F4F6] text-[#111827]'
              }`}
            >
              {canReturnToQueueFromDetails ? 'Back to Queue Number' : 'Close'}
            </button>
          </div>
        )}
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
        open={open && queueModalOpen && isQueueModalEligible}
        mode={effectiveQueueModalMode}
        bundle={bundle}
        shippingOrder={bundle?.shipping_order ?? null}
        statusTitle={stage?.title ?? null}
        statusDescription={stage?.description ?? null}
        primaryActionLabel={statusPrimaryAction?.label ?? null}
        canContinue={canContinueInQueueModal}
        onClose={() => {
          setQueueModalOpen(false);
          if (detailsWindowOpen) {
            if (activeRef) {
              markOrderSelectedInUi(userId, activeRef, 'detail');
            }
          } else {
            onClose();
          }
        }}
        onAcknowledgeVerified={() => {
          setQueueModalOpen(false);
          setReturnToQueueOnCloseDetails(true);
          setDetailsWindowOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
        onOpenHelp={() => {
          setQueueModalOpen(false);
          setActionError(null);
          setSupportReturnToQueue(!detailsWindowOpen);
          setSupportReturnToModal(null);
          setSupportModalOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'support');
          }
        }}
        onContinue={handleContinueFromQueueModal}
      />

      <QueueMissedModal
        open={open && queueMissedModalOpen && verificationFlow.isQueueMissed}
        queuePassCount={bundle?.shipping_order?.queue_pass_count ?? 1}
        submitting={submittingAction}
        error={queueMissedError}
        onRequestNewNumber={() => void handleRequestNewQueue('queue_missed')}
        onOpenHelp={() => {
          setQueueMissedModalOpen(false);
          setActionError(null);
          setSupportContext('shipping_queue_passed');
          setSupportReturnToModal('queue_missed');
          setSupportModalOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'support');
          }
        }}
        onClose={() => {
          setQueueMissedModalOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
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
        onClose={() => {
          setResubmitModalOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
        onSubmit={(e) => void handleResubmitPayment(e)}
      />

      <PaymentVerificationWaitingModal
        open={open && paymentWaitingOpen}
        orderRef={bundle?.payment_request.id ?? null}
        onClose={() => {
          setPaymentWaitingOpen(false);
          if (!detailsWindowOpen) onClose();
        }}
      />

      <AccountDetailsModal
        open={open && accountModalOpen && canSubmitAccount}
        accountEmail={accountEmail}
        accountPlayerId={accountPlayerId}
        onChangeEmail={(val) => {
          setAccountEmail(val);
          setAccountFormError(null);
        }}
        onChangePlayerId={setAccountPlayerId}
        shippingOrder={bundle?.shipping_order ?? null}
        attemptsUsed={verificationFlow.emailAttemptsUsed}
        attemptsRemaining={verificationFlow.emailAttemptsRemaining}
        hasCodeFailure={verificationFlow.hasCodeFailure}
        submitting={submittingAction}
        error={accountFormError}
        canRequestRefund={canRefund}
        onRequestRefund={() => {
          if (!canRefund || submittingAction) return;
          setRefundModalError(null);
          setRefundReturnToAccount(true);
          setRefundReturnToFailed(false);
          setAccountModalOpen(false);
          setRefundConfirmOpen(true);
        }}
        onClose={() => {
          setAccountModalOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
        onSubmit={(e) => void handleSubmitAccount(e)}
      />

      <InvalidEmailModal
        open={open && invalidEmailModalOpen}
        onClose={() => {
          setInvalidEmailModalOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
        onTryAgain={() => {
          setInvalidEmailModalOpen(false);
          openAccountModal();
        }}
      />

      <VerificationWaitingModal
        open={
          open && verificationWaitingOpen && verificationFlow.isPostEditWaiting
        }
        timer={verificationFlow.waitingTimer}
        customerEmail={accountEmail || bundle?.shipping_order?.customer_email}
        onBackToDetails={
          verificationFlow.canSubmitAccountDetails
            ? () => {
                setVerificationWaitingOpen(false);
                openAccountModal();
              }
            : undefined
        }
        onClose={() => {
          setVerificationWaitingOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
      />

      <VerificationCodeModal
        open={open && codeModalOpen && canShowCodeModal}
        codeInput={codeInput}
        onChangeCode={setCodeInput}
        activeAttempt={verificationFlow.activeCodeAttempt}
        stageTimer={verificationFlow.codeTimer}
        isPendingStaffReview={verificationFlow.pendingCodeAttempt}
        isPostEditTwoMin={
          verificationFlow.codeTimer?.key === 'post_edit_code'
        }
        backendRequiresEmailApproval={Boolean(
          bundle?.shipping_order &&
            bundle.shipping_order.email_verification_status !==
              'verified_successfully'
        )}
        activeCodeRound={null}
        shippingOrder={bundle?.shipping_order ?? null}
        submitting={submittingAction}
        error={actionError}
        onBack={() => {
          setCodeModalOpen(false);
          openAccountModal();
        }}
        onClose={() => {
          setCodeModalOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
        onSubmit={(e) => void handleSubmitCode(e)}
      />

      <VerificationFailedModal
        open={
          open &&
          verificationFailedOpen &&
          !hasRefundHistory &&
          !verificationFlow.isCodeVerified
        }
        reason={verificationFlow.exhaustedReason}
        submitting={submittingAction}
        error={verificationFailedError}
        onRequestNewQueue={() =>
          void handleRequestNewQueue('verification_failed')
        }
        onRequestRefund={() => {
          setVerificationFailedError(null);
          setRefundModalError(null);
          setRefundReturnToAccount(false);
          setRefundReturnToFailed(true);
          setVerificationFailedOpen(false);
          setRefundConfirmOpen(true);
        }}
        onOpenHelp={() => {
          setVerificationFailedOpen(false);
          setActionError(null);
          setSupportContext('code_verification');
          setSupportReturnToModal('verification_failed');
          setSupportModalOpen(true);
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'support');
          }
        }}
        onClose={() => {
          setVerificationFailedOpen(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
      />

      <RefundConfirmModal
        open={open && refundConfirmOpen}
        submitting={submittingAction}
        error={refundModalError}
        onCancel={() => {
          setRefundConfirmOpen(false);
          setRefundModalError(null);
          if (refundReturnToFailed) {
            setRefundReturnToFailed(false);
            setVerificationFailedOpen(true);
            if (activeRef) {
              markOrderSelectedInUi(userId, activeRef, 'verification_failed');
            }
          } else if (refundReturnToAccount) {
            setRefundReturnToAccount(false);
            setAccountModalOpen(true);
            if (activeRef) {
              markOrderSelectedInUi(userId, activeRef, 'account');
            }
          } else if (!detailsWindowOpen) {
            onClose();
          }
        }}
        onConfirm={() => void handleConfirmRefund()}
      />

      <RefundSubmittedModal
        open={open && refundSubmittedOpen}
        whatsappSupportUrl={resolvedSettings.store_settings.whatsapp_support_url}
        onClose={() => {
          setRefundSubmittedOpen(false);
          if (!detailsWindowOpen) {
            onClose();
          }
        }}
      />

      <RefundStatusModal
        open={open && Boolean(selectedRefund)}
        refund={selectedRefund}
        whatsappSupportUrl={resolvedSettings.store_settings.whatsapp_support_url}
        onClose={() => {
          setSelectedRefundId(null);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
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
        onClose={() => {
          setSupportModalOpen(false);
          const returnTarget = supportReturnToModal;
          setSupportReturnToModal(null);
          if (returnTarget === 'verification_failed') {
            setVerificationFailedOpen(true);
            if (activeRef) {
              markOrderSelectedInUi(userId, activeRef, 'verification_failed');
            }
            return;
          }
          if (returnTarget === 'queue_missed') {
            setQueueMissedModalOpen(true);
            if (activeRef) {
              markOrderSelectedInUi(userId, activeRef, 'queue_missed');
            }
            return;
          }
          if (
            supportReturnToQueue &&
            !detailsWindowOpen &&
            bundle
          ) {
            setSupportReturnToQueue(false);
            setQueueModalMode(
              isActiveQueueOrder
                ? isFrontReadyForQueue
                  ? 'your_turn'
                  : 'verified'
                : 'status'
            );
            setQueueModalOpen(true);
            if (activeRef) {
              markOrderSelectedInUi(userId, activeRef, 'queue');
            }
            return;
          }
          setSupportReturnToQueue(false);
          if (!detailsWindowOpen) {
            onClose();
            return;
          }
          if (activeRef) {
            markOrderSelectedInUi(userId, activeRef, 'detail');
          }
        }}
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
