import { requireSupabase, supabase } from '../lib/supabase';
import { createManagedRealtimeSubscription } from './dashboardRealtime';
import type { StaffPermissions } from '../types/database';

export type StaffSupportTicketStatus =
  | 'queued'
  | 'assigned'
  | 'waiting_on_customer'
  | 'waiting_on_internal_team'
  | 'resolved'
  | 'closed';

export type StaffSupportTicketPriority = 'normal' | 'high' | 'urgent';

export type StaffSupportSourceContext =
  | 'checkout_payment'
  | 'shipping_queue_passed'
  | 'email_verification'
  | 'code_verification'
  | 'refund_dispute'
  | 'general_store';

export type StaffSupportSenderType =
  | 'customer'
  | 'support_staff'
  | 'admin'
  | 'system';

export type StaffSupportAction =
  | 'claim'
  | 'reply_customer'
  | 'internal_note'
  | 'set_status'
  | 'resolve'
  | 'close';

export type StaffSupportSettableStatus =
  | 'assigned'
  | 'waiting_on_customer'
  | 'waiting_on_internal_team'
  | 'resolved'
  | 'closed';

export interface StaffSupportTicketSummary {
  id: string;
  payment_request_id: string | null;
  shipping_order_id: string | null;
  refund_request_id: string | null;
  source_context: StaffSupportSourceContext;
  subject: string;
  status: StaffSupportTicketStatus;
  priority: StaffSupportTicketPriority;
  assigned_support_id: string | null;
  queue_entered_at: string;
  created_at: string;
  updated_at: string;
}

export interface StaffSupportTicketRecord extends StaffSupportTicketSummary {
  customer_user_id: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
}

export interface StaffSupportMessage {
  id: string;
  sender_type: StaffSupportSenderType;
  sender_user_id: string | null;
  sender_display_name: string;
  is_internal_note: boolean;
  body: string;
  created_at: string;
}

export interface StaffSupportTicketDetail {
  ticket: StaffSupportTicketRecord;
  messages: StaffSupportMessage[];
}

export interface SupportCapabilities {
  canHandleSupport: boolean;
  canViewInternalNotes: boolean;
}

export function getSupportCapabilities(
  isAdmin: boolean,
  permissions?: StaffPermissions
): SupportCapabilities {
  if (isAdmin) {
    return {
      canHandleSupport: true,
      canViewInternalNotes: true,
    };
  }
  return {
    canHandleSupport: Boolean(permissions?.can_handle_support === true),
    canViewInternalNotes: false,
  };
}

function normalizeTicketSummary(
  raw: Record<string, unknown>
): StaffSupportTicketSummary {
  return {
    id: String(raw.id ?? ''),
    payment_request_id: raw.payment_request_id
      ? String(raw.payment_request_id)
      : null,
    shipping_order_id: raw.shipping_order_id
      ? String(raw.shipping_order_id)
      : null,
    refund_request_id: raw.refund_request_id
      ? String(raw.refund_request_id)
      : null,
    source_context:
      (raw.source_context as StaffSupportSourceContext) ?? 'general_store',
    subject: String(raw.subject ?? ''),
    status: (raw.status as StaffSupportTicketStatus) ?? 'queued',
    priority: (raw.priority as StaffSupportTicketPriority) ?? 'normal',
    assigned_support_id: raw.assigned_support_id
      ? String(raw.assigned_support_id)
      : null,
    queue_entered_at: String(raw.queue_entered_at ?? ''),
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? ''),
  };
}

function normalizeSupportDetail(
  raw: Record<string, unknown>
): StaffSupportTicketDetail | null {
  const t = (raw.ticket ?? null) as Record<string, unknown> | null;
  if (!t || typeof t !== 'object') return null;
  const msgs = Array.isArray(raw.messages) ? raw.messages : [];

  return {
    ticket: {
      ...normalizeTicketSummary(t),
      customer_user_id: t.customer_user_id ? String(t.customer_user_id) : null,
      resolved_by: t.resolved_by ? String(t.resolved_by) : null,
      resolved_at: t.resolved_at ? String(t.resolved_at) : null,
    },
    messages: msgs.map((item) => {
      const m = item as Record<string, unknown>;
      return {
        id: String(m.id ?? ''),
        sender_type: (m.sender_type as StaffSupportSenderType) ?? 'customer',
        sender_user_id: m.sender_user_id ? String(m.sender_user_id) : null,
        sender_display_name: String(m.sender_display_name ?? 'Customer'),
        is_internal_note: Boolean(m.is_internal_note),
        body: String(m.body ?? ''),
        created_at: String(m.created_at ?? ''),
      };
    }),
  };
}

export function toReadableSupportError(err: unknown, fallback: string): string {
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

    if (code === '42501') {
      return 'You do not have permission to access Customer Support Tickets.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'Support Tickets RPC is unavailable in Supabase. Ensure the order management migration is applied.';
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

export async function listStaffSupportTickets(options?: {
  status?: StaffSupportTicketStatus | null;
  limit?: number;
}): Promise<StaffSupportTicketSummary[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_list_support_tickets', {
    p_status: options?.status ?? null,
    p_limit: options?.limit ?? 150,
  });

  if (error) throw error;
  const list = Array.isArray(data) ? data : [];
  return list
    .map((item) => normalizeTicketSummary(item as Record<string, unknown>))
    .sort((a, b) => {
      const aPrimary = new Date(a.queue_entered_at || a.created_at).getTime();
      const bPrimary = new Date(b.queue_entered_at || b.created_at).getTime();
      const timeDiff =
        (Number.isFinite(aPrimary) ? aPrimary : 0) -
        (Number.isFinite(bPrimary) ? bPrimary : 0);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });
}

export async function getStaffSupportTicketDetail(
  ticketId: string
): Promise<StaffSupportTicketDetail | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_get_support_ticket_detail', {
    p_ticket_id: ticketId,
  });

  if (error) throw error;
  if (!data || typeof data !== 'object') return null;
  return normalizeSupportDetail(data as Record<string, unknown>);
}

export async function processStaffSupportTicket(params: {
  ticketId: string;
  action: StaffSupportAction;
  message?: string | null;
  status?: StaffSupportSettableStatus | null;
}): Promise<{ ticket_id: string; status: StaffSupportTicketStatus }> {
  const cleanMsg = params.message?.trim() ?? '';
  if (
    (params.action === 'reply_customer' || params.action === 'internal_note') &&
    !cleanMsg
  ) {
    throw new Error('Message body is required.');
  }
  if (params.action === 'set_status' && !params.status) {
    throw new Error('Select a target ticket status.');
  }

  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_process_support_ticket', {
    p_ticket_id: params.ticketId,
    p_action: params.action,
    p_message: cleanMsg ? cleanMsg : null,
    p_status: params.action === 'set_status' ? params.status ?? null : null,
  });

  if (error) throw error;
  return data as { ticket_id: string; status: StaffSupportTicketStatus };
}

const supportSyncListeners = new Set<() => void>();
let disposeSupportSyncChannel: (() => void) | null = null;
let supportSyncDebounceTimer: number | null = null;

export function subscribeToSupportSyncSignals(
  onSignal: () => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  supportSyncListeners.add(onSignal);

  if (!disposeSupportSyncChannel) {
    disposeSupportSyncChannel = createManagedRealtimeSubscription(
      'support-sync-signals',
      (channel) =>
        channel.on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'order_sync_signals',
            filter: 'domain=eq.support',
          },
          () => {
            if (supportSyncDebounceTimer !== null) {
              window.clearTimeout(supportSyncDebounceTimer);
            }
            supportSyncDebounceTimer = window.setTimeout(() => {
              supportSyncDebounceTimer = null;
              for (const listener of Array.from(supportSyncListeners)) {
                listener();
              }
            }, 220);
          }
        )
    );
  }

  return () => {
    supportSyncListeners.delete(onSignal);
    if (supportSyncListeners.size === 0) {
      if (supportSyncDebounceTimer !== null) {
        window.clearTimeout(supportSyncDebounceTimer);
        supportSyncDebounceTimer = null;
      }
      if (disposeSupportSyncChannel) {
        disposeSupportSyncChannel();
        disposeSupportSyncChannel = null;
      }
    }
  };
}
