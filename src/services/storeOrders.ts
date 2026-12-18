import { requireSupabase, supabase } from '../lib/supabase';
import { createManagedRealtimeSubscription } from './dashboardRealtime';
import type {
  StoreOrderEvent,
  StorePlatform,
  StoreProduct,
} from '../types/database';

export type WalletId = 'golis_sahal' | 'hormuud_evc' | 'zaad_dollar';

export interface WalletOption {
  id: WalletId;
  name: string;
  receivingNumber: string;
  buildUssd: (amount: string, receivingNumber?: string) => string;
}

export const STORE_WALLETS: WalletOption[] = [
  {
    id: 'golis_sahal',
    name: 'Golis Sahal',
    receivingNumber: '',
    buildUssd: (amount, receivingNumber) => {
      const clean = receivingNumber?.trim() || '';
      return clean ? `*883*${clean}*${amount}#` : '';
    },
  },
  {
    id: 'hormuud_evc',
    name: 'Hormuud EVC Plus',
    receivingNumber: '',
    buildUssd: (amount, receivingNumber) => {
      const clean = receivingNumber?.trim() || '';
      return clean ? `*712*${clean}*${amount}#` : '';
    },
  },
  {
    id: 'zaad_dollar',
    name: 'ZAAD Dollar',
    receivingNumber: '',
    buildUssd: (amount, receivingNumber) => {
      const clean = receivingNumber?.trim() || '';
      return clean ? `*880*${clean}*${amount}#` : '';
    },
  },
];

export function getWalletById(id: WalletId): WalletOption {
  return STORE_WALLETS.find((w) => w.id === id) ?? STORE_WALLETS[0];
}

export function formatUssdAmount(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  const [dollars, cents] = price.toFixed(2).split('.');
  if (!cents || cents === '00') {
    return dollars;
  }
  return `${dollars}*${cents}`;
}

export type StoreOrderStatus =
  | 'verifying_payment'
  | 'payment_not_verified'
  | 'payment_confirmed'
  | 'refund_requested'
  | 'refund_completed'
  | 'refund_not_completed'
  | 'awaiting_code'
  | 'verifying_code'
  | 'code_not_verified'
  | 'processing'
  | 'completed';

export interface StoreOrder {
  id: string;
  access_token?: string;
  customer_user_id?: string | null;
  product_id: string | null;
  product_name: string;
  product_type: string;
  product_image_url: string;
  platform: StorePlatform;
  expected_price: number;
  wallet_id: WalletId;
  wallet_name: string;
  receiving_number: string;
  sender_phone: string;
  refund_phone: string | null;
  customer_email: string | null;
  player_id: string | null;
  submitted_code: string | null;
  status: StoreOrderStatus;
  assigned_to?: string | null;
  handled_by?: string | null;
  staff_note?: string;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

const CUSTOMER_TOKEN_KEY = 'somplay_active_customer_orders_v1';

export interface SavedOrderToken {
  orderId: string;
  accessToken: string;
  productId: string;
  updatedAt: string;
}

function readSavedTokens(): Record<string, SavedOrderToken> {
  try {
    const raw = window.localStorage.getItem(CUSTOMER_TOKEN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCustomerOrderToken(
  productId: string,
  orderId: string,
  accessToken: string
): void {
  try {
    const all = readSavedTokens();
    all[productId] = {
      orderId,
      accessToken,
      productId,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CUSTOMER_TOKEN_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage errors
  }
}

export function listSavedStoreOrderTokens(): SavedOrderToken[] {
  const all = readSavedTokens();
  return Object.values(all).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
}

export function getSavedCustomerOrderToken(
  productId: string
): SavedOrderToken | null {
  const all = readSavedTokens();
  return all[productId] ?? null;
}

export function clearSavedCustomerOrderToken(productId: string): void {
  try {
    const all = readSavedTokens();
    if (all[productId]) {
      delete all[productId];
      window.localStorage.setItem(CUSTOMER_TOKEN_KEY, JSON.stringify(all));
    }
  } catch {
    // Ignore storage errors
  }
}

function normalizeOrder(row: Record<string, unknown>): StoreOrder {
  return {
    id: String(row.id),
    access_token: row.access_token ? String(row.access_token) : undefined,
    customer_user_id: row.customer_user_id ? String(row.customer_user_id) : null,
    product_id: row.product_id ? String(row.product_id) : null,
    product_name: String(row.product_name ?? ''),
    product_type: String(row.product_type ?? ''),
    product_image_url: String(row.product_image_url ?? ''),
    platform: (row.platform as StorePlatform) ?? 'android',
    expected_price: Number(row.expected_price ?? 0),
    wallet_id: (row.wallet_id as WalletId) ?? 'golis_sahal',
    wallet_name: String(row.wallet_name ?? ''),
    receiving_number: String(row.receiving_number ?? ''),
    sender_phone: String(row.sender_phone ?? ''),
    refund_phone: row.refund_phone ? String(row.refund_phone) : null,
    customer_email: row.customer_email ? String(row.customer_email) : null,
    player_id: row.player_id ? String(row.player_id) : null,
    submitted_code: row.submitted_code ? String(row.submitted_code) : null,
    status: row.status as StoreOrderStatus,
    assigned_to: row.assigned_to ? String(row.assigned_to) : null,
    handled_by: row.handled_by ? String(row.handled_by) : null,
    staff_note: row.staff_note ? String(row.staff_note) : '',
    completed_at: row.completed_at ? String(row.completed_at) : null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export function toReadableOrderError(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const code =
      'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : '';
    const message =
      'message' in err &&
      typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : '';

    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === 'PGRST202' ||
      (message.includes('store_orders') &&
        (message.includes('does not exist') || message.includes('schema cache')))
    ) {
      return 'Order storage is temporarily unavailable. Please try again shortly or contact support.';
    }

    if (message.trim()) {
      return message;
    }
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export async function fetchCustomerStoreOrder(
  orderId: string,
  accessToken: string
): Promise<StoreOrder | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_customer_store_order', {
    p_order_id: orderId,
    p_access_token: accessToken,
  });

  if (error) throw error;
  if (!data || !(data as Record<string, unknown>).id) return null;
  return normalizeOrder(data as Record<string, unknown>);
}

export async function customerUpdateStoreOrder(params: {
  orderId: string;
  accessToken: string;
  action:
    | 'retry_payment'
    | 'request_refund'
    | 'submit_account_details'
    | 'submit_verification_code';
  walletId?: WalletId;
  walletName?: string;
  receivingNumber?: string;
  senderPhone?: string;
  refundPhone?: string;
  customerEmail?: string;
  playerId?: string;
  submittedCode?: string;
}): Promise<StoreOrder> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('customer_update_store_order', {
    p_order_id: params.orderId,
    p_access_token: params.accessToken,
    p_action: params.action,
    p_wallet_id: params.walletId ?? null,
    p_wallet_name: params.walletName ?? null,
    p_receiving_number: params.receivingNumber ?? null,
    p_sender_phone: params.senderPhone ?? null,
    p_refund_phone: params.refundPhone ?? null,
    p_customer_email: params.customerEmail ?? null,
    p_player_id: params.playerId ?? null,
    p_submitted_code: params.submittedCode ?? null,
  });

  if (error) throw error;
  return normalizeOrder(data as Record<string, unknown>);
}

export async function listStoreOrdersForStaff(): Promise<StoreOrder[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_list_store_orders');

  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>)
    .map((row) => normalizeOrder(row))
    .sort((a, b) => {
      const timeDiff =
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });
}

export async function listStoreOrderEvents(
  orderId?: string
): Promise<StoreOrderEvent[]> {
  const client = requireSupabase();
  let query = client
    .from('store_order_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(300);

  if (orderId) {
    query = query.eq('order_id', orderId);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as StoreOrderEvent[];
}

export type StaffOrderAction =
  | 'confirm_payment'
  | 'reject_payment'
  | 'confirm_refund'
  | 'reject_refund'
  | 'verify_code'
  | 'reject_code'
  | 'complete_order'
  | 'claim_order';

export async function staffProcessStoreOrder(
  orderId: string,
  action: StaffOrderAction,
  note = ''
): Promise<StoreOrder> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_process_store_order', {
    p_order_id: orderId,
    p_action: action,
    p_note: note,
  });

  if (error) throw error;
  return normalizeOrder(data as Record<string, unknown>);
}

export async function adminAssignStoreOrder(
  orderId: string,
  employeeId: string | null
): Promise<StoreOrder> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_assign_store_order', {
    p_order_id: orderId,
    p_employee_id: employeeId,
  });

  if (error) throw error;
  return normalizeOrder(data as Record<string, unknown>);
}

const storeOrdersListeners = new Set<() => void>();
let disposeStoreOrdersChannel: (() => void) | null = null;
let storeOrdersDebounceTimer: number | null = null;

export function subscribeToStoreOrdersRealtime(
  onChange: () => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  storeOrdersListeners.add(onChange);

  if (!disposeStoreOrdersChannel) {
    disposeStoreOrdersChannel = createManagedRealtimeSubscription(
      'public-store-orders-realtime',
      (channel) =>
        channel.on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'store_order_events' },
          () => {
            if (storeOrdersDebounceTimer !== null) {
              window.clearTimeout(storeOrdersDebounceTimer);
            }
            storeOrdersDebounceTimer = window.setTimeout(() => {
              storeOrdersDebounceTimer = null;
              for (const listener of Array.from(storeOrdersListeners)) {
                listener();
              }
            }, 220);
          }
        )
    );
  }

  return () => {
    storeOrdersListeners.delete(onChange);
    if (storeOrdersListeners.size === 0) {
      if (storeOrdersDebounceTimer !== null) {
        window.clearTimeout(storeOrdersDebounceTimer);
        storeOrdersDebounceTimer = null;
      }
      if (disposeStoreOrdersChannel) {
        disposeStoreOrdersChannel();
        disposeStoreOrdersChannel = null;
      }
    }
  };
}
