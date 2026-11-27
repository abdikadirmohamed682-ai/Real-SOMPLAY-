import { requireSupabase } from '../lib/supabase';

export type SystemAuditEntityType =
  | 'payment_request'
  | 'shipping_order'
  | 'email_verification'
  | 'code_attempt'
  | 'refund_request'
  | 'support_ticket'
  | 'store_product'
  | 'employee_profile'
  | 'store_settings';

export const AUDIT_ENTITY_TYPE_OPTIONS: Array<{
  value: '' | SystemAuditEntityType;
  label: string;
}> = [
  { value: '', label: 'All Entity Types' },
  { value: 'payment_request', label: 'Payment Requests (PRQ)' },
  { value: 'shipping_order', label: 'Shipping Orders (SHP)' },
  { value: 'email_verification', label: 'Email Verification' },
  { value: 'code_attempt', label: 'Code Attempts' },
  { value: 'refund_request', label: 'Refund Requests (RFD)' },
  { value: 'support_ticket', label: 'Support Tickets (SUP)' },
  { value: 'store_product', label: 'Store Products' },
  { value: 'employee_profile', label: 'Employee Profiles' },
  { value: 'store_settings', label: 'Store Settings' },
];

export interface SystemAuditLogRecord {
  id: string;
  entity_type: SystemAuditEntityType | string;
  entity_id: string;
  actor_id: string | null;
  actor_role: string;
  actor_name: string;
  action: string;
  previous_status: string | null;
  new_status: string | null;
  reason_note: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

function normalizeAuditLog(
  raw: Record<string, unknown>
): SystemAuditLogRecord {
  const metadata =
    raw.metadata &&
    typeof raw.metadata === 'object' &&
    !Array.isArray(raw.metadata)
      ? (raw.metadata as Record<string, unknown>)
      : {};

  return {
    id: String(raw.id ?? ''),
    entity_type: String(raw.entity_type ?? ''),
    entity_id: String(raw.entity_id ?? ''),
    actor_id: raw.actor_id ? String(raw.actor_id) : null,
    actor_role: String(raw.actor_role ?? 'system'),
    actor_name: String(raw.actor_name ?? 'System'),
    action: String(raw.action ?? ''),
    previous_status: raw.previous_status ? String(raw.previous_status) : null,
    new_status: raw.new_status ? String(raw.new_status) : null,
    reason_note:
      raw.reason_note !== null && raw.reason_note !== undefined
        ? String(raw.reason_note)
        : '',
    metadata,
    created_at: String(raw.created_at ?? ''),
  };
}

export function toReadableAuditError(err: unknown, fallback: string): string {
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
      return 'Administrator permission is required to view System Audit Logs.';
    }
    if (code === 'PGRST202' || code === '42883') {
      return 'System Audit Logs RPC is unavailable in Supabase. Ensure the order management migration is applied.';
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

export async function listSystemAuditLogs(options?: {
  entityType?: SystemAuditEntityType | null;
  entityId?: string | null;
  limit?: number;
}): Promise<SystemAuditLogRecord[]> {
  const client = requireSupabase();
  const cleanEntityId = options?.entityId?.trim() || null;
  const clampedLimit = Math.max(1, Math.min(options?.limit ?? 100, 500));

  const { data, error } = await client.rpc('admin_list_system_audit_logs', {
    p_entity_type: options?.entityType || null,
    p_entity_id: cleanEntityId,
    p_limit: clampedLimit,
  });

  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row) => normalizeAuditLog(row as Record<string, unknown>));
}
