import { createClient } from '@supabase/supabase-js';
import {
  createRealtimeChannelName,
  isSupabaseConfigured,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type {
  EmployeeAccount,
  PaymentConfigSettings,
  SiteVisitRecord,
  StaffPermissions,
  StaffWorkSession,
  StoreConfigSettings,
  StoreSettingsBundle,
  WebsiteContentSettings,
} from '../types/database';

export const DEFAULT_STAFF_PERMISSIONS: StaffPermissions = {
  can_verify_payment: true,
  can_verify_code: true,
  can_complete_order: true,
  can_handle_refund: true,
  can_view_unassigned_orders: true,
  manage_product_images: true,
  can_view_internal_notes: false,
};

export const DEFAULT_STORE_CONFIG: StoreConfigSettings = {
  store_name: 'SOMPLAY Store',
  support_note: 'Fast manual fulfillment after verification',
  default_platform: 'android',
  ios_coming_soon_label: 'Coming Soon',
  ios_enabled: false,
  allow_guest_orders: true,
};

export const DEFAULT_PAYMENT_CONFIG: PaymentConfigSettings = {
  wallets: [
    {
      id: 'golis_sahal',
      name: 'Golis Sahal',
      receiving_number: '0610560702',
      enabled: true,
    },
    {
      id: 'hormuud_evc',
      name: 'Hormuud EVC Plus',
      receiving_number: '610560702',
      enabled: true,
    },
    {
      id: 'zaad_dollar',
      name: 'ZAAD Dollar',
      receiving_number: '610560702',
      enabled: true,
    },
  ],
  qr_account_name: 'Abdikadir Mohamed',
  qr_account_number: '252610560702',
  qr_enabled: true,
};

export const DEFAULT_WEBSITE_CONTENT: WebsiteContentSettings = {
  store_tab_label: 'Coins & Player',
  discount_heading: 'Discount',
  coins_heading: 'Coins',
  player_heading: 'Player',
  discount_empty_text: 'No discount offers available right now.',
  coins_empty_text: 'No coin packages available right now.',
  player_empty_text: 'No player items available right now.',
  banner_title: '',
  banner_subtitle: '',
  banner_image_url: '',
  pay_button_label: 'Pay',
  paid_button_label: 'I Have Paid',
  sender_phone_label: 'Enter Sender Phone Number',
  sender_phone_submit_label: 'Submit',
  email_field_label: 'Email',
  player_id_field_label: 'Player ID',
  code_field_label: 'Enter verification code',
  verify_button_label: 'Verify',
  refund_button_label: 'Refund',
};

export const DEFAULT_SETTINGS_BUNDLE: StoreSettingsBundle = {
  id: 'default',
  store_settings: DEFAULT_STORE_CONFIG,
  payment_settings: DEFAULT_PAYMENT_CONFIG,
  website_content: DEFAULT_WEBSITE_CONTENT,
  updated_at: '',
};

function mergeBundle(raw: Record<string, unknown> | null): StoreSettingsBundle {
  if (!raw) return DEFAULT_SETTINGS_BUNDLE;
  const paymentRaw =
    (raw.payment_settings as Partial<PaymentConfigSettings> | undefined) ??
    (raw.payment_options as Partial<PaymentConfigSettings> | undefined);

  const mergedWallets = Array.isArray(paymentRaw?.wallets)
    ? paymentRaw.wallets.map((w) => {
        const fallback = DEFAULT_PAYMENT_CONFIG.wallets.find(
          (d) => d.id === w.id
        );
        return {
          id: w.id,
          name: String(w.name ?? fallback?.name ?? ''),
          receiving_number: String(w.receiving_number ?? ''),
          enabled: Boolean(w.enabled ?? false),
        };
      })
    : DEFAULT_PAYMENT_CONFIG.wallets.map((w) => ({
        ...w,
        receiving_number: raw.payment_settings ? w.receiving_number : '',
      }));

  const rawStore = (raw.store_settings as Partial<StoreConfigSettings>) ?? {};
  const mergedStore: StoreConfigSettings = {
    ...DEFAULT_STORE_CONFIG,
    ...rawStore,
    store_name: String(rawStore.store_name ?? DEFAULT_STORE_CONFIG.store_name),
    support_note: String(
      rawStore.support_note ?? DEFAULT_STORE_CONFIG.support_note
    ),
    ios_coming_soon_label: String(
      rawStore.ios_coming_soon_label ??
        DEFAULT_STORE_CONFIG.ios_coming_soon_label
    ),
    ios_enabled: Boolean(
      rawStore.ios_enabled ?? DEFAULT_STORE_CONFIG.ios_enabled
    ),
    allow_guest_orders: Boolean(
      rawStore.allow_guest_orders ?? DEFAULT_STORE_CONFIG.allow_guest_orders
    ),
    default_platform:
      Boolean(rawStore.ios_enabled ?? DEFAULT_STORE_CONFIG.ios_enabled) &&
      rawStore.default_platform === 'ios'
        ? 'ios'
        : 'android',
  };

  return {
    id: String(raw.id ?? 'default'),
    store_settings: mergedStore,
    payment_settings: {
      wallets: mergedWallets,
      qr_account_name: String(paymentRaw?.qr_account_name ?? ''),
      qr_account_number: String(paymentRaw?.qr_account_number ?? ''),
      qr_enabled: Boolean(
        paymentRaw?.qr_enabled ?? DEFAULT_PAYMENT_CONFIG.qr_enabled
      ),
    },
    website_content: {
      ...DEFAULT_WEBSITE_CONTENT,
      ...((raw.website_content as Partial<WebsiteContentSettings>) ?? {}),
    },
    updated_at: String(raw.updated_at ?? ''),
  };
}

const PUBLIC_STORE_SETTINGS_COLUMNS =
  'id, store_settings, website_content, updated_at';

export async function getStoreSettings(): Promise<StoreSettingsBundle> {
  if (!isSupabaseConfigured || !supabase) return DEFAULT_SETTINGS_BUNDLE;
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'get_public_store_settings'
    );
    if (!rpcError && rpcData && typeof rpcData === 'object') {
      return mergeBundle(rpcData as Record<string, unknown>);
    }

    // Legacy fallback reads only public non-payment columns
    const { data, error } = await supabase
      .from('store_settings')
      .select(PUBLIC_STORE_SETTINGS_COLUMNS)
      .eq('id', 'default')
      .maybeSingle();

    if (error) return DEFAULT_SETTINGS_BUNDLE;
    return mergeBundle((data as Record<string, unknown>) ?? null);
  } catch {
    return DEFAULT_SETTINGS_BUNDLE;
  }
}

export async function getCheckoutPaymentSettings(
  productId: string
): Promise<PaymentConfigSettings> {
  if (!isSupabaseConfigured || !supabase) return DEFAULT_PAYMENT_CONFIG;
  try {
    const { data, error } = await supabase.rpc('get_checkout_payment_settings', {
      p_product_id: productId,
    });
    if (error) {
      const code =
        typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : '';
      if (code === 'PGRST202' || code === '42883') {
        return DEFAULT_PAYMENT_CONFIG;
      }
      throw error;
    }
    if (!data || typeof data !== 'object') return DEFAULT_PAYMENT_CONFIG;
    const raw = data as Partial<PaymentConfigSettings>;
    return {
      wallets: Array.isArray(raw.wallets)
        ? raw.wallets
        : DEFAULT_PAYMENT_CONFIG.wallets,
      qr_enabled: Boolean(raw.qr_enabled ?? false),
      qr_account_name: String(raw.qr_account_name ?? ''),
      qr_account_number: String(raw.qr_account_number ?? ''),
    };
  } catch (err) {
    if (err instanceof Error && err.message.trim()) {
      throw err;
    }
    return DEFAULT_PAYMENT_CONFIG;
  }
}

export async function getAdminStoreSettings(): Promise<StoreSettingsBundle> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_store_settings');
  if (error) throw error;
  return mergeBundle((data as Record<string, unknown>) ?? null);
}

export async function saveStoreSettings(
  _userId: string,
  bundle: Pick<
    StoreSettingsBundle,
    'store_settings' | 'payment_settings' | 'website_content'
  >
): Promise<StoreSettingsBundle> {
  const client = requireSupabase();
  const normalizedStore: StoreConfigSettings = {
    store_name: bundle.store_settings.store_name.trim(),
    support_note: bundle.store_settings.support_note.trim(),
    ios_enabled: Boolean(bundle.store_settings.ios_enabled),
    ios_coming_soon_label:
      bundle.store_settings.ios_coming_soon_label.trim() || 'Coming Soon',
    allow_guest_orders: Boolean(bundle.store_settings.allow_guest_orders),
    default_platform:
      bundle.store_settings.ios_enabled &&
      bundle.store_settings.default_platform === 'ios'
        ? 'ios'
        : 'android',
  };

  const normalizedPayment: PaymentConfigSettings = {
    wallets: bundle.payment_settings.wallets.map((w) => ({
      id: w.id,
      name: w.name.trim(),
      receiving_number: w.receiving_number.trim(),
      enabled: Boolean(w.enabled),
    })),
    qr_enabled: Boolean(bundle.payment_settings.qr_enabled),
    qr_account_name: bundle.payment_settings.qr_account_name.trim(),
    qr_account_number: bundle.payment_settings.qr_account_number.trim(),
  };

  const { data, error } = await client.rpc('admin_save_store_settings', {
    p_store_settings: normalizedStore,
    p_payment_settings: normalizedPayment,
    p_website_content: bundle.website_content,
  });

  if (error) throw error;
  return mergeBundle((data as Record<string, unknown>) ?? null);
}

export function subscribeToStoreSettings(onChange: () => void): () => void {
  if (!supabase) return () => {};
  const client = supabase;
  const channel = client
    .channel(createRealtimeChannelName('public-store-settings'))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'store_settings' },
      () => onChange()
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

// Privacy-conscious visitor tracking (does not recount page refreshes)
const VISITOR_KEY_STORAGE = 'somplay_visitor_anon_key';
const VISITOR_DAY_STORAGE = 'somplay_visitor_last_date';

function getOrCreateVisitorKey(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_KEY_STORAGE);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(VISITOR_KEY_STORAGE, generated);
    return generated;
  } catch {
    return '';
  }
}

export async function recordUniqueDailyVisit(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  try {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const lastRecorded = window.localStorage.getItem(VISITOR_DAY_STORAGE);
    if (lastRecorded === todayUtc) return;

    const visitorKey = getOrCreateVisitorKey();
    if (!visitorKey) return;

    const { error } = await supabase.rpc('record_site_visit', {
      p_visitor_key: visitorKey,
    });
    if (!error) {
      window.localStorage.setItem(VISITOR_DAY_STORAGE, todayUtc);
    }
  } catch {
    // Silent non-blocking analytics call
  }
}

export async function getSiteVisitsForAdmin(): Promise<SiteVisitRecord[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('site_visits')
    .select('id, visitor_key, visit_date, created_at')
    .order('visit_date', { ascending: false })
    .limit(5000);

  if (error) throw error;
  return (data ?? []) as SiteVisitRecord[];
}

// Admin Employee Management
export async function adminListEmployees(): Promise<EmployeeAccount[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_list_employees');
  if (error) throw error;

  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    email: String(row.email ?? ''),
    username: String(row.username ?? ''),
    full_name: String(row.full_name ?? ''),
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
    role: (row.role as EmployeeAccount['role']) ?? 'employee',
    is_staff_active: Boolean(row.is_staff_active ?? true),
    staff_permissions: {
      ...DEFAULT_STAFF_PERMISSIONS,
      ...((row.staff_permissions as Partial<StaffPermissions>) ?? {}),
      ...(row.role === 'admin' ? { can_view_internal_notes: true } : {}),
    },
    staff_notes: String(row.staff_notes ?? ''),
    last_seen_at: row.last_seen_at ? String(row.last_seen_at) : null,
    created_at: String(row.created_at ?? ''),
  }));
}

export async function adminCreateOrGrantEmployee(params: {
  email: string;
  password?: string;
  fullName?: string;
  permissions?: StaffPermissions;
}): Promise<string> {
  const client = requireSupabase();
  const cleanEmail = params.email.trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid employee email address.');
  }

  // If password is provided, create the auth user using an isolated non-persisted client
  // so the Admin's own logged-in session is never overwritten.
  if (params.password && params.password.trim().length > 0) {
    if (params.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    const url = (import.meta.env.VITE_SUPABASE_URL as string).trim();
    const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string).trim();
    const isolatedClient = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data: signUpData, error: signUpError } =
      await isolatedClient.auth.signUp({
        email: cleanEmail,
        password: params.password,
        options: {
          data: {
            full_name: params.fullName?.trim() || undefined,
          },
        },
      });
    if (signUpError) {
      throw signUpError;
    }
    if (
      signUpData.user &&
      Array.isArray(signUpData.user.identities) &&
      signUpData.user.identities.length === 0
    ) {
      throw new Error(
        'An account with this email already exists. Leave Password blank to grant Employee access to the existing account.'
      );
    }
  }

  const { data, error } = await client.rpc('admin_grant_employee_role', {
    p_email: cleanEmail,
    p_full_name: params.fullName?.trim() ?? '',
    p_permissions: params.permissions ?? DEFAULT_STAFF_PERMISSIONS,
  });

  if (error) throw error;
  return String(data);
}

export async function adminUpdateEmployeeAccount(params: {
  employeeId: string;
  isActive: boolean;
  permissions?: StaffPermissions;
  staffNotes?: string;
  revokeRole?: boolean;
}): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('admin_update_employee', {
    p_employee_id: params.employeeId,
    p_is_active: params.isActive,
    p_permissions: params.permissions ?? null,
    p_staff_notes: params.staffNotes ?? null,
    p_revoke_role: params.revokeRole ?? false,
  });
  if (error) throw error;
}

// Working Hours (Explicit Clock-In / Clock-Out)
export async function listWorkSessions(
  staffId?: string
): Promise<StaffWorkSession[]> {
  const client = requireSupabase();
  let query = client
    .from('staff_work_sessions')
    .select('*')
    .order('clock_in', { ascending: false })
    .limit(500);

  if (staffId) {
    query = query.eq('staff_id', staffId);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as StaffWorkSession[];
}

export async function clockInStaff(): Promise<StaffWorkSession> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_clock_in');
  if (error) throw error;
  return data as StaffWorkSession;
}

export async function clockOutStaff(notes = ''): Promise<StaffWorkSession> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_clock_out', {
    p_notes: notes,
  });
  if (error) throw error;
  return data as StaffWorkSession;
}

export function formatDurationMs(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}
