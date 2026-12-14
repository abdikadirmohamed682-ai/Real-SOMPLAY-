import {
  computeCorrectionTimerState,
  getShippingCapabilities,
  type ShippingQueueBucket,
  type ShippingQueueItem,
} from './shippingOrders';
import type { PaymentVerificationRequest } from './paymentVerification';
import { getRefundCapabilities, type StaffRefundRequest } from './staffRefunds';
import {
  getSupportCapabilities,
  type StaffSupportTicketSummary,
} from './staffSupport';
import type { StoreOrder, StoreOrderStatus } from './storeOrders';
import { formatUsdPrice } from './storeProducts';
import type { StaffPermissions } from '../types/database';
import type { DashboardMessageKey } from '../i18n/dashboard';

export type StaffOperationalDomain =
  | 'payment'
  | 'shipping'
  | 'refund'
  | 'support'
  | 'legacy';

export interface StaffSectionBadgeCounts {
  payment: number;
  shipping: number;
  refund: number;
  support: number;
  legacy: number;
}

export interface StaffNotificationItem {
  /** Deterministic state-based event ID (never randomly generated; stable across re-renders/reconnects) */
  id: string;
  domain: StaffOperationalDomain;
  sectionLabel: string;
  sectionKey?: DashboardMessageKey;
  recordId: string;
  targetBucket?: ShippingQueueBucket;
  title: string;
  titleKey?: DashboardMessageKey;
  description: string;
  timestamp: string;
  priority: 'normal' | 'high' | 'urgent';
}

export interface StaffFocusTarget {
  domain: StaffOperationalDomain;
  recordId: string;
  targetBucket?: ShippingQueueBucket;
  nonce: number;
}

function parseTimestampMs(
  primary: string | null | undefined,
  fallback?: string | null | undefined
): number {
  if (primary) {
    const ms = new Date(primary).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  if (fallback) {
    const ms = new Date(fallback).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

/**
 * Deterministic FIFO comparator: oldest record at index 0 (row #1),
 * newest record appended at the bottom, with stable string ID tie-breaker.
 */
export function compareChronologicalFifo(
  aPrimaryTs: string | null | undefined,
  aFallbackTs: string | null | undefined,
  aId: string,
  bPrimaryTs: string | null | undefined,
  bFallbackTs: string | null | undefined,
  bId: string
): number {
  const diff =
    parseTimestampMs(aPrimaryTs, aFallbackTs) -
    parseTimestampMs(bPrimaryTs, bFallbackTs);
  if (diff !== 0) return diff;
  return aId.localeCompare(bId);
}

export function sortPaymentRequestsFifo(
  rows: PaymentVerificationRequest[]
): PaymentVerificationRequest[] {
  return [...rows].sort((a, b) =>
    compareChronologicalFifo(a.created_at, null, a.id, b.created_at, null, b.id)
  );
}

export function sortShippingItemsFifo(
  rows: ShippingQueueItem[]
): ShippingQueueItem[] {
  return [...rows].sort((a, b) =>
    compareChronologicalFifo(
      a.queue_entered_at,
      a.created_at,
      a.id,
      b.queue_entered_at,
      b.created_at,
      b.id
    )
  );
}

export function sortRefundRequestsFifo(
  rows: StaffRefundRequest[]
): StaffRefundRequest[] {
  return [...rows].sort((a, b) =>
    compareChronologicalFifo(a.created_at, null, a.id, b.created_at, null, b.id)
  );
}

export function sortSupportTicketsFifo(
  rows: StaffSupportTicketSummary[]
): StaffSupportTicketSummary[] {
  return [...rows].sort((a, b) =>
    compareChronologicalFifo(
      a.queue_entered_at,
      a.created_at,
      a.id,
      b.queue_entered_at,
      b.created_at,
      b.id
    )
  );
}

export function sortStoreOrdersFifo(rows: StoreOrder[]): StoreOrder[] {
  return [...rows].sort((a, b) =>
    compareChronologicalFifo(a.created_at, null, a.id, b.created_at, null, b.id)
  );
}

export function formatBadgeCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  if (count > 99) return '99+';
  return String(Math.floor(count));
}

export function isPaymentActionRequired(row: PaymentVerificationRequest): boolean {
  return (
    row.status === 'pending_verification' || row.status === 'resubmitted'
  );
}

export function isRefundPendingStatus(status: StaffRefundRequest['status']): boolean {
  return (
    status === 'pending_review' ||
    status === 'escalated_mismatch_review' ||
    status === 'approved_for_manual_payout'
  );
}

export function isSupportTicketOpen(
  status: StaffSupportTicketSummary['status']
): boolean {
  return status !== 'resolved' && status !== 'closed';
}

export function isLegacyOrderActionRequired(status: StoreOrderStatus): boolean {
  return (
    status === 'verifying_payment' ||
    status === 'payment_confirmed' ||
    status === 'awaiting_code' ||
    status === 'verifying_code' ||
    status === 'processing' ||
    status === 'refund_requested' ||
    status === 'refund_not_completed'
  );
}

export function isShippingItemNeedsStaffAction(
  item: ShippingQueueItem,
  nowMs = Date.now()
): boolean {
  if (item.queue_bucket === 'closed' || item.status === 'refund_pending') {
    return false;
  }
  const timer = computeCorrectionTimerState(item, nowMs);
  const waitingPassivelyOnCustomer =
    item.status === 'awaiting_account_email' ||
    item.status === 'awaiting_verification_code' ||
    (timer.isWaitingForCustomer && !timer.isExpired);
  return !waitingPassivelyOnCustomer;
}

export interface StaffAccessScope {
  isAdmin: boolean;
  permissions?: StaffPermissions;
  isStaffActive?: boolean;
}

export function resolveStaffDomainAccess(scope: StaffAccessScope): {
  canPayment: boolean;
  canShipping: boolean;
  canRefund: boolean;
  canSupport: boolean;
  canLegacy: boolean;
} {
  if (scope.isStaffActive === false && !scope.isAdmin) {
    return {
      canPayment: false,
      canShipping: false,
      canRefund: false,
      canSupport: false,
      canLegacy: false,
    };
  }

  const shippingCaps = getShippingCapabilities(scope.isAdmin, scope.permissions);
  const refundCaps = getRefundCapabilities(scope.isAdmin, scope.permissions);
  const supportCaps = getSupportCapabilities(scope.isAdmin, scope.permissions);

  const canPayment = Boolean(
    scope.isAdmin || scope.permissions?.can_verify_payment === true
  );
  const canShipping = shippingCaps.canViewQueue;
  const canRefund = refundCaps.canViewRefunds;
  const canSupport = supportCaps.canHandleSupport;
  const canLegacy = Boolean(
    scope.isAdmin ||
      canPayment ||
      canShipping ||
      scope.permissions?.can_handle_refund === true
  );

  return {
    canPayment,
    canShipping,
    canRefund,
    canSupport,
    canLegacy,
  };
}

function getUnlinkedLegacyOrders(
  legacyOrders: StoreOrder[],
  paymentRequests: PaymentVerificationRequest[]
): StoreOrder[] {
  if (legacyOrders.length === 0) return [];
  const migratedIds = new Set<string>();
  for (const prq of paymentRequests) {
    if (prq.legacy_store_order_id) {
      migratedIds.add(prq.legacy_store_order_id);
    }
  }
  return legacyOrders.filter((ord) => !migratedIds.has(ord.id));
}

export function computeSectionBadgeCounts(params: {
  scope: StaffAccessScope;
  paymentRequests?: PaymentVerificationRequest[];
  shippingOrders?: ShippingQueueItem[];
  refundRequests?: StaffRefundRequest[];
  supportTickets?: StaffSupportTicketSummary[];
  legacyOrders?: StoreOrder[];
}): StaffSectionBadgeCounts {
  const access = resolveStaffDomainAccess(params.scope);
  const paymentRequests = params.paymentRequests ?? [];
  const shippingOrders = params.shippingOrders ?? [];
  const refundRequests = params.refundRequests ?? [];
  const supportTickets = params.supportTickets ?? [];
  const legacyOrders = params.legacyOrders ?? [];

  const payment = access.canPayment
    ? paymentRequests.filter(isPaymentActionRequired).length
    : 0;

  // Matches ShippingOrdersPanel default Active Queue view (avoids double-counting support/refund_pending)
  const shipping = access.canShipping
    ? shippingOrders.filter((row) => row.queue_bucket === 'active').length
    : 0;

  const refund = access.canRefund
    ? refundRequests.filter((row) => isRefundPendingStatus(row.status)).length
    : 0;

  const support = access.canSupport
    ? supportTickets.filter((row) => isSupportTicketOpen(row.status)).length
    : 0;

  const legacy = access.canLegacy
    ? getUnlinkedLegacyOrders(legacyOrders, paymentRequests).filter((ord) => {
        if (!isLegacyOrderActionRequired(ord.status)) return false;
        if (params.scope.isAdmin) return true;
        if (ord.status === 'verifying_payment') return access.canPayment;
        if (
          ord.status === 'refund_requested' ||
          ord.status === 'refund_not_completed'
        ) {
          return Boolean(params.scope.permissions?.can_handle_refund === true);
        }
        return access.canShipping;
      }).length
    : 0;

  return {
    payment,
    shipping,
    refund,
    support,
    legacy,
  };
}

export function buildStaffNotifications(params: {
  scope: StaffAccessScope;
  paymentRequests?: PaymentVerificationRequest[];
  shippingOrders?: ShippingQueueItem[];
  refundRequests?: StaffRefundRequest[];
  supportTickets?: StaffSupportTicketSummary[];
  legacyOrders?: StoreOrder[];
  nowMs?: number;
}): StaffNotificationItem[] {
  const access = resolveStaffDomainAccess(params.scope);
  const paymentRequests = params.paymentRequests ?? [];
  const shippingOrders = params.shippingOrders ?? [];
  const refundRequests = params.refundRequests ?? [];
  const supportTickets = params.supportTickets ?? [];
  const legacyOrders = params.legacyOrders ?? [];
  const nowMs = params.nowMs ?? Date.now();

  const items: StaffNotificationItem[] = [];

  if (access.canPayment) {
    for (const prq of paymentRequests) {
      if (!isPaymentActionRequired(prq)) continue;
      items.push({
        id: `payment:${prq.id}:${prq.status}:${prq.created_at}`,
        domain: 'payment',
        sectionLabel: 'Payment Queue',
        sectionKey: 'notifSectionPayment',
        recordId: prq.id,
        title:
          prq.status === 'resubmitted'
            ? 'Payment claim resubmitted'
            : 'New payment verification request',
        titleKey:
          prq.status === 'resubmitted'
            ? 'notifTitlePayResubmitted'
            : 'notifTitlePayNew',
        description: `${prq.id} · ${prq.product_name} (${formatUsdPrice(
          prq.expected_price
        )}) · ${prq.wallet_name}`,
        timestamp: prq.created_at,
        priority: prq.status === 'resubmitted' ? 'high' : 'normal',
      });
    }
  }

  if (access.canShipping) {
    for (const shp of shippingOrders) {
      if (shp.queue_bucket === 'closed' || shp.status === 'refund_pending') {
        continue;
      }

      const timer = computeCorrectionTimerState(shp, nowMs);
      const isActionableShipping =
        shp.status === 'queued_for_shipping' ||
        shp.status === 'verifying_account_email' ||
        shp.status === 'verifying_code' ||
        shp.status === 'topup_in_progress' ||
        shp.status === 'escalated_to_support' ||
        (timer.isWaitingForCustomer && timer.isExpired);

      if (!isActionableShipping) continue;

      let title = 'Shipping order requires action';
      let titleKey: DashboardMessageKey = 'notifTitleShipAction';
      let priority: StaffNotificationItem['priority'] = 'normal';

      if (timer.isWaitingForCustomer && timer.isExpired) {
        title = 'Correction timer expired';
        titleKey = 'notifTitleShipTimerExpired';
        priority = 'urgent';
      } else if (shp.status === 'verifying_code') {
        title = 'Verification code submitted';
        titleKey = 'notifTitleShipCodeSubmittedAlert';
        priority = 'high';
      } else if (shp.status === 'verifying_account_email') {
        title = 'Customer email submitted';
        titleKey = 'notifTitleShipEmailSubmitted';
        priority = 'high';
      } else if (shp.status === 'topup_in_progress') {
        title = 'Ready to complete top-up';
        titleKey = 'notifTitleShipTopupReady';
      } else if (shp.status === 'queued_for_shipping') {
        title = 'New order in shipping queue';
        titleKey = 'notifTitleShipNewOrder';
      } else if (shp.status === 'escalated_to_support') {
        title = 'Shipping order escalated';
        titleKey = 'notifTitleShipEscalated';
        priority = 'high';
      }

      const eventPhaseKey =
        timer.isWaitingForCustomer && timer.isExpired
          ? 'expired'
          : shp.correction_phase;

      items.push({
        id: `shipping:${shp.id}:${shp.status}:${shp.email_verification_status}:${shp.active_code_round}:${shp.total_code_attempts_used}:${eventPhaseKey}`,
        domain: 'shipping',
        sectionLabel: 'Shipping Queue',
        sectionKey: 'notifSectionShipping',
        recordId: shp.id,
        targetBucket: shp.queue_bucket,
        title,
        titleKey,
        description: `${shp.id} · Daily #${shp.daily_order_number} · ${shp.product_name}`,
        timestamp: shp.queue_entered_at || shp.created_at,
        priority,
      });
    }
  }

  if (access.canRefund) {
    for (const rfd of refundRequests) {
      if (!isRefundPendingStatus(rfd.status)) continue;
      const amountSuffix =
        rfd.refund_amount !== null ? ` (${formatUsdPrice(rfd.refund_amount)})` : '';
      items.push({
        id: `refund:${rfd.id}:${rfd.status}`,
        domain: 'refund',
        sectionLabel: 'Refund Requests',
        sectionKey: 'notifSectionRefund',
        recordId: rfd.id,
        title:
          rfd.status === 'escalated_mismatch_review'
            ? 'Escalated refund review'
            : 'New refund request',
        titleKey:
          rfd.status === 'escalated_mismatch_review'
            ? 'notifTitleRefundEscalated'
            : 'notifTitleRefundNew',
        description: `${rfd.id} · ${
          rfd.shipping_order_id || rfd.payment_request_id
        }${rfd.product_name ? ` · ${rfd.product_name}` : ''}${amountSuffix}`,
        timestamp: rfd.created_at,
        priority: rfd.status === 'escalated_mismatch_review' ? 'urgent' : 'high',
      });
    }
  }

  if (access.canSupport) {
    for (const sup of supportTickets) {
      if (!isSupportTicketOpen(sup.status)) continue;
      if (sup.status === 'waiting_on_customer') continue;

      const linkedRef =
        sup.shipping_order_id || sup.payment_request_id || sup.refund_request_id;
      items.push({
        id: `support:${sup.id}:${sup.status}:${sup.updated_at}`,
        domain: 'support',
        sectionLabel: 'Support Tickets',
        sectionKey: 'notifSectionSupport',
        recordId: sup.id,
        title:
          sup.status === 'queued'
            ? 'New support ticket'
            : sup.status === 'waiting_on_internal_team'
              ? 'Ticket awaiting internal team'
              : 'Support ticket assigned',
        titleKey:
          sup.status === 'queued'
            ? 'notifTitleSupportNew'
            : sup.status === 'waiting_on_internal_team'
              ? 'notifTitleSupportInternal'
              : 'notifTitleSupportAssignedItem',
        description: `${sup.id} · ${sup.subject}${
          linkedRef ? ` (${linkedRef})` : ''
        }`,
        timestamp: sup.updated_at || sup.queue_entered_at || sup.created_at,
        priority: sup.priority,
      });
    }
  }

  if (access.canLegacy) {
    for (const ord of getUnlinkedLegacyOrders(legacyOrders, paymentRequests)) {
      if (!isLegacyOrderActionRequired(ord.status)) continue;
      const allowedForRow =
        params.scope.isAdmin ||
        (ord.status === 'verifying_payment' && access.canPayment) ||
        ((ord.status === 'refund_requested' ||
          ord.status === 'refund_not_completed') &&
          Boolean(params.scope.permissions?.can_handle_refund === true)) ||
        (ord.status !== 'verifying_payment' &&
          ord.status !== 'refund_requested' &&
          ord.status !== 'refund_not_completed' &&
          access.canShipping);

      if (!allowedForRow) continue;

      items.push({
        id: `legacy:${ord.id}:${ord.status}:${ord.updated_at}`,
        domain: 'legacy',
        sectionLabel: params.scope.isAdmin ? 'Orders (Legacy)' : 'Legacy Archive',
        sectionKey: params.scope.isAdmin
          ? 'adminSectionOrdersLegacy'
          : 'notifSectionLegacy',
        recordId: ord.id,
        title: 'Legacy order requires action',
        titleKey: 'notifTitleLegacyAction',
        description: `${ord.id} · ${ord.product_name} (${formatUsdPrice(
          ord.expected_price
        )})`,
        timestamp: ord.updated_at || ord.created_at,
        priority:
          ord.status === 'refund_requested' || ord.status === 'refund_not_completed'
            ? 'high'
            : 'normal',
      });
    }
  }

  return items.sort((a, b) => {
    const timeDiff =
      parseTimestampMs(b.timestamp) - parseTimestampMs(a.timestamp);
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Temporary session-only in-memory read-state store keyed by authenticated user ID.
 * Intentionally NOT stored in localStorage/sessionStorage so cross-device persistence
 * is never faked client-side. A future SQL migration is required for persistent DB reads.
 */
const sessionReadNotificationsByUser = new Map<string, Set<string>>();

export function getSessionReadNotificationIds(
  userId: string | undefined
): Set<string> {
  if (!userId) return new Set();
  return new Set(sessionReadNotificationsByUser.get(userId) ?? []);
}

export function markSessionNotificationRead(
  userId: string | undefined,
  notificationId: string
): Set<string> {
  if (!userId) return new Set();
  const next = new Set(sessionReadNotificationsByUser.get(userId) ?? []);
  next.add(notificationId);
  sessionReadNotificationsByUser.set(userId, next);
  return new Set(next);
}

export function markAllSessionNotificationsRead(
  userId: string | undefined,
  notificationIds: string[]
): Set<string> {
  if (!userId) return new Set();
  const next = new Set(sessionReadNotificationsByUser.get(userId) ?? []);
  for (const id of notificationIds) {
    next.add(id);
  }
  sessionReadNotificationsByUser.set(userId, next);
  return new Set(next);
}

export function formatShortTimestamp(iso: string, locale?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(locale ? [locale] : [], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
