import type { PaymentVerificationRequest } from './paymentVerification';
import type { ShippingQueueItem } from './shippingOrders';
import type { StaffRefundRequest } from './staffRefunds';
import type { StoreOrder } from './storeOrders';
import type { StoreProductType } from '../types/database';

export type UnifiedMetricBucket =
  | 'completed'
  | 'pending'
  | 'refund_requested'
  | 'refund_completed'
  | 'failed'
  | 'cancelled';

export interface UnifiedOrderMetricRow {
  id: string;
  source: 'canonical' | 'legacy';
  payment_request_id: string | null;
  shipping_order_id: string | null;
  legacy_store_order_id: string | null;
  product_name: string;
  product_type: StoreProductType;
  expected_price: number;
  wallet_name: string;
  sender_phone: string;
  customer_user_id: string | null;
  customer_email: string | null;
  player_id: string | null;
  assigned_employee_id: string | null;
  handled_by: string | null;
  bucket: UnifiedMetricBucket;
  created_at: string;
  completed_at: string | null;
}

function mapLegacyStoreOrderBucket(order: StoreOrder): UnifiedMetricBucket {
  switch (order.status) {
    case 'completed':
      return 'completed';
    case 'refund_completed':
      return 'refund_completed';
    case 'refund_requested':
    case 'refund_not_completed':
      return 'refund_requested';
    case 'payment_not_verified':
    case 'code_not_verified':
      return 'failed';
    default:
      return 'pending';
  }
}

export function buildUnifiedOrderMetrics(params: {
  paymentRequests?: PaymentVerificationRequest[];
  shippingOrders?: ShippingQueueItem[];
  refundRequests?: StaffRefundRequest[];
  storeOrders?: StoreOrder[];
}): UnifiedOrderMetricRow[] {
  const paymentRequests = params.paymentRequests ?? [];
  const shippingOrders = params.shippingOrders ?? [];
  const refundRequests = params.refundRequests ?? [];
  const storeOrders = params.storeOrders ?? [];

  const legacyById = new Map<string, StoreOrder>();
  for (const ord of storeOrders) {
    legacyById.set(ord.id, ord);
  }

  const shpByPrqId = new Map<string, ShippingQueueItem>();
  for (const shp of shippingOrders) {
    shpByPrqId.set(shp.payment_request_id, shp);
  }

  const latestRefundByPrqId = new Map<string, StaffRefundRequest>();
  for (const rfd of refundRequests) {
    const existing = latestRefundByPrqId.get(rfd.payment_request_id);
    if (
      !existing ||
      new Date(rfd.created_at).getTime() >=
        new Date(existing.created_at).getTime()
    ) {
      latestRefundByPrqId.set(rfd.payment_request_id, rfd);
    }
  }

  const migratedLegacyIds = new Set<string>();
  const seenPrqIds = new Set<string>();
  const rows: UnifiedOrderMetricRow[] = [];

  for (const prq of paymentRequests) {
    seenPrqIds.add(prq.id);
    if (prq.legacy_store_order_id) {
      migratedLegacyIds.add(prq.legacy_store_order_id);
    }

    const legacy = prq.legacy_store_order_id
      ? legacyById.get(prq.legacy_store_order_id)
      : undefined;
    const shp = shpByPrqId.get(prq.id);
    const refund = latestRefundByPrqId.get(prq.id);

    let bucket: UnifiedMetricBucket;
    if (
      refund?.status === 'refund_confirmed_completed' ||
      shp?.status === 'refunded'
    ) {
      bucket = 'refund_completed';
    } else if (
      refund?.status === 'rejected' ||
      shp?.status === 'refund_rejected'
    ) {
      bucket = 'cancelled';
    } else if (
      (refund && refund.status !== 'refund_failed') ||
      shp?.status === 'refund_pending'
    ) {
      bucket = 'refund_requested';
    } else if (shp?.status === 'completed') {
      bucket = 'completed';
    } else if (prq.status === 'rejected') {
      bucket = 'failed';
    } else if (prq.status === 'cancelled_by_customer') {
      bucket = 'cancelled';
    } else {
      bucket = 'pending';
    }

    const completedAt =
      bucket === 'completed'
        ? legacy?.completed_at ??
          shp?.queue_entered_at ??
          prq.verified_at ??
          prq.created_at
        : null;

    rows.push({
      id: prq.id,
      source: 'canonical',
      payment_request_id: prq.id,
      shipping_order_id: shp?.id ?? null,
      legacy_store_order_id: prq.legacy_store_order_id,
      product_name: prq.product_name || legacy?.product_name || '',
      product_type: prq.product_type ?? 'coins',
      expected_price: Number.isFinite(prq.expected_price)
        ? prq.expected_price
        : (legacy?.expected_price ?? 0),
      wallet_name: prq.wallet_name || legacy?.wallet_name || 'Unknown Wallet',
      sender_phone:
        prq.verified_sender_phone_raw ||
        prq.sender_phone_raw ||
        legacy?.sender_phone ||
        '—',
      customer_user_id: legacy?.customer_user_id ?? null,
      customer_email: legacy?.customer_email ?? null,
      player_id: legacy?.player_id ?? null,
      assigned_employee_id:
        shp?.assigned_employee_id ??
        prq.verified_by ??
        legacy?.assigned_to ??
        null,
      handled_by:
        shp?.assigned_employee_id ??
        prq.verified_by ??
        refund?.confirmed_by ??
        refund?.reviewed_by ??
        legacy?.handled_by ??
        null,
      bucket,
      created_at: prq.created_at,
      completed_at: completedAt,
    });
  }

  // Handle shipping orders whose PRQ was outside the PRQ fetch window (e.g. >300 or permission-scoped)
  for (const shp of shippingOrders) {
    if (seenPrqIds.has(shp.payment_request_id)) continue;
    const refund = latestRefundByPrqId.get(shp.payment_request_id);

    let bucket: UnifiedMetricBucket = 'pending';
    if (
      refund?.status === 'refund_confirmed_completed' ||
      shp.status === 'refunded'
    ) {
      bucket = 'refund_completed';
    } else if (
      refund?.status === 'rejected' ||
      shp.status === 'refund_rejected'
    ) {
      bucket = 'cancelled';
    } else if (
      (refund && refund.status !== 'refund_failed') ||
      shp.status === 'refund_pending'
    ) {
      bucket = 'refund_requested';
    } else if (shp.status === 'completed') {
      bucket = 'completed';
    }

    rows.push({
      id: shp.id,
      source: 'canonical',
      payment_request_id: shp.payment_request_id,
      shipping_order_id: shp.id,
      legacy_store_order_id: null,
      product_name: shp.product_name,
      product_type: shp.product_type ?? 'coins',
      expected_price: shp.expected_price ?? 0,
      wallet_name: 'Configured Wallet',
      sender_phone: 'Restricted',
      customer_user_id: null,
      customer_email: null,
      player_id: null,
      assigned_employee_id: shp.assigned_employee_id,
      handled_by:
        shp.assigned_employee_id ??
        refund?.confirmed_by ??
        refund?.reviewed_by ??
        null,
      bucket,
      created_at: shp.created_at,
      completed_at: bucket === 'completed' ? shp.queue_entered_at : null,
    });
  }

  // Deduplicated fallback for any legacy store_orders rows not present in migrated PRQ set
  for (const ord of storeOrders) {
    if (migratedLegacyIds.has(ord.id)) continue;
    const bucket = mapLegacyStoreOrderBucket(ord);
    rows.push({
      id: ord.id,
      source: 'legacy',
      payment_request_id: null,
      shipping_order_id: null,
      legacy_store_order_id: ord.id,
      product_name: ord.product_name,
      product_type: 'coins',
      expected_price: ord.expected_price,
      wallet_name: ord.wallet_name,
      sender_phone: ord.sender_phone,
      customer_user_id: ord.customer_user_id ?? null,
      customer_email: ord.customer_email ?? null,
      player_id: ord.player_id ?? null,
      assigned_employee_id: ord.assigned_to ?? null,
      handled_by: ord.handled_by ?? null,
      bucket,
      created_at: ord.created_at,
      completed_at:
        bucket === 'completed' ? (ord.completed_at ?? ord.updated_at) : null,
    });
  }

  return rows.sort(
    (a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}
