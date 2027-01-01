import { requireSupabase } from '../lib/supabase';

export type OrderFeedbackRating = 'very_happy' | 'happy' | 'neutral' | 'unhappy';

export interface AdminOrderFeedbackSummary {
  total: number;
  very_happy: number;
  happy: number;
  neutral: number;
  unhappy: number;
}

export interface AdminOrderFeedbackRecord {
  id: string;
  shipping_order_id: string;
  payment_request_id: string;
  product_type: string;
  product_name: string;
  rating: OrderFeedbackRating;
  comment: string;
  submitted_via: 'authenticated_owner' | 'guest_token' | string;
  customer_user_id: string | null;
  customer_username: string | null;
  customer_full_name: string | null;
  created_at: string;
}

export interface AdminOrderFeedbackPage {
  summary: AdminOrderFeedbackSummary;
  filtered_total: number;
  limit: number;
  offset: number;
  items: AdminOrderFeedbackRecord[];
}

export type AdminFeedbackErrorKind = 'rpc_missing' | 'forbidden' | 'other';

export interface ParsedAdminFeedbackError {
  kind: AdminFeedbackErrorKind;
  message: string;
}

const VALID_RATINGS = new Set<OrderFeedbackRating>([
  'very_happy',
  'happy',
  'neutral',
  'unhappy',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toInt(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.round(parsed));
    }
  }
  return fallback;
}

function normalizeRating(value: unknown): OrderFeedbackRating {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (VALID_RATINGS.has(normalized as OrderFeedbackRating)) {
    return normalized as OrderFeedbackRating;
  }
  return 'neutral';
}

function normalizeFeedbackPage(
  raw: unknown,
  requestedLimit: number,
  requestedOffset: number
): AdminOrderFeedbackPage {
  const r = isPlainRecord(raw) ? raw : {};
  const s = isPlainRecord(r.summary) ? r.summary : {};

  const summary: AdminOrderFeedbackSummary = {
    total: toInt(s.total),
    very_happy: toInt(s.very_happy),
    happy: toInt(s.happy),
    neutral: toInt(s.neutral),
    unhappy: toInt(s.unhappy),
  };

  const rawItems = Array.isArray(r.items) ? r.items : [];
  const items: AdminOrderFeedbackRecord[] = rawItems
    .filter(isPlainRecord)
    .map((item) => ({
      id: String(item.id ?? ''),
      shipping_order_id: String(item.shipping_order_id ?? ''),
      payment_request_id: String(item.payment_request_id ?? ''),
      product_type: String(item.product_type ?? '').trim().toLowerCase(),
      product_name: String(item.product_name ?? '').trim(),
      rating: normalizeRating(item.rating),
      comment: typeof item.comment === 'string' ? item.comment : '',
      submitted_via: String(item.submitted_via ?? '').trim(),
      customer_user_id:
        typeof item.customer_user_id === 'string' && item.customer_user_id.trim()
          ? item.customer_user_id
          : null,
      customer_username:
        typeof item.customer_username === 'string' && item.customer_username.trim()
          ? item.customer_username.trim()
          : null,
      customer_full_name:
        typeof item.customer_full_name === 'string' &&
        item.customer_full_name.trim()
          ? item.customer_full_name.trim()
          : null,
      created_at: String(item.created_at ?? ''),
    }))
    .filter((item) => item.id.length > 0 || item.shipping_order_id.length > 0);

  return {
    summary,
    filtered_total: toInt(r.filtered_total, items.length),
    limit: toInt(r.limit, requestedLimit),
    offset: toInt(r.offset, requestedOffset),
    items,
  };
}

export function classifyAdminFeedbackError(
  err: unknown,
  fallback = 'Unable to load customer feedback.'
): ParsedAdminFeedbackError {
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
      code === 'PGRST202' ||
      code === '42883' ||
      /could not find the function.*admin_list_order_feedback/i.test(message) ||
      /function public\.admin_list_order_feedback.*does not exist/i.test(message)
    ) {
      return {
        kind: 'rpc_missing',
        message:
          'The admin_list_order_feedback RPC is not yet available in Supabase.',
      };
    }

    if (
      code === '42501' ||
      /forbidden|active admin access required|administrator access required|authentication required/i.test(
        message
      )
    ) {
      return {
        kind: 'forbidden',
        message: 'Administrator access is required to view customer feedback.',
      };
    }

    if (message.trim()) {
      return {
        kind: 'other',
        message: message.trim(),
      };
    }
  }

  if (err instanceof Error && err.message.trim()) {
    return {
      kind: 'other',
      message: err.message.trim(),
    };
  }

  return {
    kind: 'other',
    message: fallback,
  };
}

export async function listAdminOrderFeedback(options?: {
  rating?: OrderFeedbackRating | null;
  limit?: number;
  offset?: number;
}): Promise<AdminOrderFeedbackPage> {
  const client = requireSupabase();
  const limit = Math.min(Math.max(Math.round(options?.limit ?? 20), 1), 200);
  const offset = Math.max(Math.round(options?.offset ?? 0), 0);
  const rating = options?.rating ?? null;

  const { data, error } = await client.rpc('admin_list_order_feedback', {
    p_rating: rating,
    p_limit: limit,
    p_offset: offset,
  });

  if (error) throw error;
  return normalizeFeedbackPage(data, limit, offset);
}
