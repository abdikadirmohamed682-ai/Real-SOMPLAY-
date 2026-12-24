import { createClient } from '@supabase/supabase-js';
import {
  createRealtimeChannelName,
  isSupabaseConfigured,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import { createManagedRealtimeSubscription } from './dashboardRealtime';
import {
  DEFAULT_CHECKOUT_FORM_CONFIG,
  getCheckoutFieldByKey,
  normalizeCheckoutFormConfig,
} from '../lib/checkoutForm';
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
  can_verify_payment: false,
  can_verify_code: false,
  can_complete_order: false,
  can_handle_refund: false,
  can_view_unassigned_orders: false,
  manage_product_images: false,
  can_handle_shipping: false,
  can_verify_email: false,
  can_review_refund: false,
  can_confirm_refund: false,
  can_correct_verified_sender: false,
  can_handle_support: false,
  can_manage_products: false,
  can_view_audit_logs: false,
};

export const CUSTOMER_HELP_WHATSAPP_URL =
  'https://wa.me/message/X4WU6UTJLK2ID1';

export const DEFAULT_WHATSAPP_SUPPORT_URL = CUSTOMER_HELP_WHATSAPP_URL;

export function isValidWhatsAppSupportUrl(value: string): boolean {
  const clean = value.trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'wa.me' ||
      host === 'api.whatsapp.com' ||
      host === 'chat.whatsapp.com' ||
      host === 'web.whatsapp.com'
    );
  } catch {
    return false;
  }
}

export function buildWhatsAppSupportHref(
  configuredUrl?: string | null
): string {
  const clean = typeof configuredUrl === 'string' ? configuredUrl.trim() : '';
  if (clean && isValidWhatsAppSupportUrl(clean)) {
    return clean;
  }
  return DEFAULT_WHATSAPP_SUPPORT_URL;
}

export const DEFAULT_STORE_CONFIG: StoreConfigSettings = {
  store_name: 'SOMPLAY Store',
  support_note: 'Fast manual fulfillment after verification',
  whatsapp_support_url: DEFAULT_WHATSAPP_SUPPORT_URL,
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
      receiving_number: '',
      enabled: false,
    },
    {
      id: 'hormuud_evc',
      name: 'Hormuud EVC Plus',
      receiving_number: '',
      enabled: false,
    },
    {
      id: 'zaad_dollar',
      name: 'ZAAD Dollar',
      receiving_number: '',
      enabled: false,
    },
  ],
  qr_account_name: '',
  qr_account_number: '',
  qr_image_url: '',
  qr_image_path: '',
  qr_enabled: false,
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
  email_field_placeholder: 'Email Address',
  player_id_field_label: 'Player ID',
  player_id_field_placeholder: 'Player ID',
  code_field_label: 'Enter verification code',
  code_field_placeholder: '123456 or 12345678',
  verify_button_label: 'Verify',
  refund_button_label: 'Refund',
  checkout_form: DEFAULT_CHECKOUT_FORM_CONFIG,
};

export const DEFAULT_SETTINGS_BUNDLE: StoreSettingsBundle = {
  id: 'default',
  store_settings: DEFAULT_STORE_CONFIG,
  payment_settings: DEFAULT_PAYMENT_CONFIG,
  website_content: DEFAULT_WEBSITE_CONTENT,
  updated_at: '',
};

export function sanitizeSafeImageUrl(value: unknown): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) return '';
  if (/^(https?:\/\/|\/(?!\/))/i.test(clean)) {
    return clean;
  }
  return '';
}

export function toReadableStoreSettingsError(
  err: unknown,
  fallback: string
): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }

  if (typeof err === 'object' && err !== null) {
    const maybeErr = err as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
      hint?: unknown;
    };
    const code =
      typeof maybeErr.code === 'string' ? maybeErr.code.trim() : '';
    const message =
      typeof maybeErr.message === 'string' ? maybeErr.message.trim() : '';
    const details =
      typeof maybeErr.details === 'string' ? maybeErr.details.trim() : '';
    const hint =
      typeof maybeErr.hint === 'string' ? maybeErr.hint.trim() : '';

    if (
      code === 'PGRST202' ||
      code === '42883' ||
      (message.includes('admin_save_store_settings') &&
        message.includes('could not find'))
    ) {
      return 'Store settings RPC is missing or outdated in Supabase. Apply the latest store management migration in Supabase SQL Editor.';
    }

    if (code === '42501' || /row-level security/i.test(message)) {
      return `Permission denied: administrator access is required to modify store settings or storage objects.${message ? ` (${message})` : ''}`;
    }

    if (message) {
      const meta = [code, details, hint].filter(Boolean).join(' — ');
      return meta ? `${message} (${meta})` : message;
    }
  }

  return fallback;
}

function nonEmptyWebsiteText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function normalizeWebsiteContentSettings(
  rawWebsite?: Partial<WebsiteContentSettings> | null
): WebsiteContentSettings {
  const rawObj =
    rawWebsite && typeof rawWebsite === 'object' ? rawWebsite : {};
  const baseWebsite: WebsiteContentSettings = {
    ...DEFAULT_WEBSITE_CONTENT,
    ...rawObj,
    store_tab_label:
      typeof rawObj.store_tab_label === 'string'
        ? rawObj.store_tab_label
        : DEFAULT_WEBSITE_CONTENT.store_tab_label,
    discount_heading:
      typeof rawObj.discount_heading === 'string'
        ? rawObj.discount_heading
        : DEFAULT_WEBSITE_CONTENT.discount_heading,
    coins_heading:
      typeof rawObj.coins_heading === 'string'
        ? rawObj.coins_heading
        : DEFAULT_WEBSITE_CONTENT.coins_heading,
    player_heading:
      typeof rawObj.player_heading === 'string'
        ? rawObj.player_heading
        : DEFAULT_WEBSITE_CONTENT.player_heading,
    discount_empty_text:
      typeof rawObj.discount_empty_text === 'string'
        ? rawObj.discount_empty_text
        : DEFAULT_WEBSITE_CONTENT.discount_empty_text,
    coins_empty_text:
      typeof rawObj.coins_empty_text === 'string'
        ? rawObj.coins_empty_text
        : DEFAULT_WEBSITE_CONTENT.coins_empty_text,
    player_empty_text:
      typeof rawObj.player_empty_text === 'string'
        ? rawObj.player_empty_text
        : DEFAULT_WEBSITE_CONTENT.player_empty_text,
    banner_title:
      typeof rawObj.banner_title === 'string' ? rawObj.banner_title : '',
    banner_subtitle:
      typeof rawObj.banner_subtitle === 'string' ? rawObj.banner_subtitle : '',
    banner_image_url:
      typeof rawObj.banner_image_url === 'string'
        ? rawObj.banner_image_url
        : '',
    pay_button_label:
      typeof rawObj.pay_button_label === 'string'
        ? rawObj.pay_button_label
        : DEFAULT_WEBSITE_CONTENT.pay_button_label,
    paid_button_label:
      typeof rawObj.paid_button_label === 'string'
        ? rawObj.paid_button_label
        : DEFAULT_WEBSITE_CONTENT.paid_button_label,
    sender_phone_label:
      typeof rawObj.sender_phone_label === 'string'
        ? rawObj.sender_phone_label
        : DEFAULT_WEBSITE_CONTENT.sender_phone_label,
    sender_phone_submit_label:
      typeof rawObj.sender_phone_submit_label === 'string'
        ? rawObj.sender_phone_submit_label
        : DEFAULT_WEBSITE_CONTENT.sender_phone_submit_label,
    refund_button_label:
      typeof rawObj.refund_button_label === 'string'
        ? rawObj.refund_button_label
        : DEFAULT_WEBSITE_CONTENT.refund_button_label,
  };

  const normalizedCheckout = normalizeCheckoutFormConfig(baseWebsite);
  const emailField = getCheckoutFieldByKey(
    normalizedCheckout,
    'customer_email'
  );
  const playerField = getCheckoutFieldByKey(normalizedCheckout, 'player_id');

  const rawEmailLabel = nonEmptyWebsiteText(rawObj.email_field_label);
  const emailFieldLabel =
    rawEmailLabel &&
    !(
      (rawEmailLabel === 'Email' || rawEmailLabel === 'Email Address') &&
      emailField.label !== 'Email Address'
    )
      ? rawEmailLabel
      : emailField.label !== 'Email Address'
        ? emailField.label
        : DEFAULT_WEBSITE_CONTENT.email_field_label;

  const rawEmailPlaceholder = nonEmptyWebsiteText(
    rawObj.email_field_placeholder
  );
  const emailFieldPlaceholder =
    rawEmailPlaceholder &&
    !(
      rawEmailPlaceholder === 'Email Address' &&
      emailField.placeholder !== 'Email Address'
    )
      ? rawEmailPlaceholder
      : emailField.placeholder ||
        DEFAULT_WEBSITE_CONTENT.email_field_placeholder ||
        'Email Address';

  const rawPlayerLabel = nonEmptyWebsiteText(rawObj.player_id_field_label);
  const playerIdFieldLabel =
    rawPlayerLabel &&
    !(rawPlayerLabel === 'Player ID' && playerField.label !== 'Player ID')
      ? rawPlayerLabel
      : playerField.label || DEFAULT_WEBSITE_CONTENT.player_id_field_label;

  const rawPlayerPlaceholder = nonEmptyWebsiteText(
    rawObj.player_id_field_placeholder
  );
  const playerIdFieldPlaceholder =
    rawPlayerPlaceholder &&
    !(
      rawPlayerPlaceholder === 'Player ID' &&
      playerField.placeholder !== 'Player ID'
    )
      ? rawPlayerPlaceholder
      : playerField.placeholder ||
        DEFAULT_WEBSITE_CONTENT.player_id_field_placeholder ||
        'Player ID';

  return {
    ...baseWebsite,
    email_field_label: emailFieldLabel,
    email_field_placeholder: emailFieldPlaceholder,
    player_id_field_label: playerIdFieldLabel,
    player_id_field_placeholder: playerIdFieldPlaceholder,
    code_field_label:
      nonEmptyWebsiteText(rawObj.code_field_label) ??
      DEFAULT_WEBSITE_CONTENT.code_field_label,
    code_field_placeholder:
      nonEmptyWebsiteText(rawObj.code_field_placeholder) ??
      DEFAULT_WEBSITE_CONTENT.code_field_placeholder ??
      '123456 or 12345678',
    verify_button_label:
      nonEmptyWebsiteText(rawObj.verify_button_label) ??
      DEFAULT_WEBSITE_CONTENT.verify_button_label,
    checkout_form: normalizedCheckout,
  };
}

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
        receiving_number: '',
        enabled: false,
      }));

  const rawStore = (raw.store_settings as Partial<StoreConfigSettings>) ?? {};
  const rawWhatsapp = String(rawStore.whatsapp_support_url ?? '').trim();
  const mergedStore: StoreConfigSettings = {
    ...DEFAULT_STORE_CONFIG,
    ...rawStore,
    store_name: String(rawStore.store_name ?? DEFAULT_STORE_CONFIG.store_name),
    support_note: String(
      rawStore.support_note ?? DEFAULT_STORE_CONFIG.support_note
    ),
    whatsapp_support_url:
      rawWhatsapp && isValidWhatsAppSupportUrl(rawWhatsapp)
        ? rawWhatsapp
        : DEFAULT_WHATSAPP_SUPPORT_URL,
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
      qr_image_url: sanitizeSafeImageUrl(paymentRaw?.qr_image_url),
      qr_image_path: String(paymentRaw?.qr_image_path ?? '').trim(),
      qr_enabled: Boolean(paymentRaw?.qr_enabled ?? false),
    },
    website_content: normalizeWebsiteContentSettings(
      (raw.website_content as Partial<WebsiteContentSettings>) ?? null
    ),
    updated_at: String(raw.updated_at ?? ''),
  };
}

const PUBLIC_STORE_SETTINGS_COLUMNS =
  'id, store_settings, website_content, updated_at';

const STORE_SETTINGS_CACHE_TTL_MS = 5000;
let cachedPublicStoreSettings: StoreSettingsBundle | null = null;
let cachedPublicStoreSettingsAt = 0;
let inFlightPublicStoreSettings: Promise<StoreSettingsBundle> | null = null;

export function invalidateStoreSettingsCache(): void {
  cachedPublicStoreSettings = null;
  cachedPublicStoreSettingsAt = 0;
}

export async function getStoreSettings(options?: {
  force?: boolean;
}): Promise<StoreSettingsBundle> {
  if (!isSupabaseConfigured || !supabase) return DEFAULT_SETTINGS_BUNDLE;

  const force = options?.force ?? false;
  if (
    !force &&
    cachedPublicStoreSettings &&
    Date.now() - cachedPublicStoreSettingsAt < STORE_SETTINGS_CACHE_TTL_MS
  ) {
    return cachedPublicStoreSettings;
  }

  if (!force && inFlightPublicStoreSettings) {
    return inFlightPublicStoreSettings;
  }

  const client = supabase;
  const request = (async () => {
    try {
      const { data: rpcData, error: rpcError } = await client.rpc(
        'get_public_store_settings'
      );
      if (!rpcError && rpcData && typeof rpcData === 'object') {
        const bundle = mergeBundle(rpcData as Record<string, unknown>);
        cachedPublicStoreSettings = bundle;
        cachedPublicStoreSettingsAt = Date.now();
        return bundle;
      }

      // Legacy fallback reads only public non-payment columns
      const { data, error } = await client
        .from('store_settings')
        .select(PUBLIC_STORE_SETTINGS_COLUMNS)
        .eq('id', 'default')
        .maybeSingle();

      if (error) return DEFAULT_SETTINGS_BUNDLE;
      const bundle = mergeBundle((data as Record<string, unknown>) ?? null);
      cachedPublicStoreSettings = bundle;
      cachedPublicStoreSettingsAt = Date.now();
      return bundle;
    } catch {
      return cachedPublicStoreSettings ?? DEFAULT_SETTINGS_BUNDLE;
    }
  })().finally(() => {
    if (inFlightPublicStoreSettings === request) {
      inFlightPublicStoreSettings = null;
    }
  });

  inFlightPublicStoreSettings = request;
  return request;
}

export async function getCheckoutPaymentSettings(
  productId: string
): Promise<PaymentConfigSettings> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured. Payment checkout is unavailable.');
  }
  const { data, error } = await supabase.rpc('get_checkout_payment_settings', {
    p_product_id: productId,
  });
  if (error) {
    const code =
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';
    if (code === 'PGRST202' || code === '42883') {
      throw new Error(
        'Payment settings service is unavailable in Supabase right now.'
      );
    }
    throw error;
  }
  if (!data || typeof data !== 'object') {
    return DEFAULT_PAYMENT_CONFIG;
  }
  const raw = data as Partial<PaymentConfigSettings>;
  const wallets = Array.isArray(raw.wallets)
    ? raw.wallets.map((w) => {
        const receivingNumber = String(w.receiving_number ?? '').trim();
        const name = String(w.name ?? '').trim();
        return {
          id: w.id,
          name,
          receiving_number: receivingNumber,
          enabled: Boolean(w.enabled && name && receivingNumber),
        };
      })
    : DEFAULT_PAYMENT_CONFIG.wallets;

  const qrAccountName = String(raw.qr_account_name ?? '').trim();
  const qrAccountNumber = String(raw.qr_account_number ?? '').trim();
  const qrImageUrl = sanitizeSafeImageUrl(raw.qr_image_url);

  return {
    wallets,
    qr_enabled: Boolean(
      raw.qr_enabled && ((qrAccountName && qrAccountNumber) || qrImageUrl)
    ),
    qr_account_name: qrAccountName,
    qr_account_number: qrAccountNumber,
    qr_image_url: qrImageUrl,
  };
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
  const rawWhatsappInput = (
    bundle.store_settings.whatsapp_support_url ?? ''
  ).trim();
  const normalizedWhatsappUrl = rawWhatsappInput
    ? rawWhatsappInput
    : DEFAULT_WHATSAPP_SUPPORT_URL;
  if (!isValidWhatsAppSupportUrl(normalizedWhatsappUrl)) {
    throw new Error(
      'Customer Support WhatsApp Link must be a valid https:// WhatsApp URL (wa.me, api.whatsapp.com, chat.whatsapp.com, or web.whatsapp.com).'
    );
  }

  const normalizedStore: StoreConfigSettings = {
    store_name: bundle.store_settings.store_name.trim(),
    support_note: bundle.store_settings.support_note.trim(),
    whatsapp_support_url: normalizedWhatsappUrl,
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

  const cleanQrImageUrl = sanitizeSafeImageUrl(
    bundle.payment_settings.qr_image_url
  );
  const cleanQrImagePath = String(
    bundle.payment_settings.qr_image_path ?? ''
  ).trim();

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
    qr_image_url: cleanQrImageUrl,
    qr_image_path: cleanQrImageUrl ? cleanQrImagePath : '',
  };

  const normalizedWebsite: WebsiteContentSettings =
    normalizeWebsiteContentSettings(bundle.website_content);

  const { data, error } = await client.rpc('admin_save_store_settings', {
    p_store_settings: normalizedStore,
    p_payment_settings: normalizedPayment,
    p_website_content: normalizedWebsite,
  });

  if (error) throw error;
  invalidateStoreSettingsCache();
  const savedBundle = mergeBundle((data as Record<string, unknown>) ?? null);
  cachedPublicStoreSettings = savedBundle;
  cachedPublicStoreSettingsAt = Date.now();
  for (const listener of Array.from(storeSettingsListeners)) {
    listener();
  }
  return savedBundle;
}

const storeSettingsListeners = new Set<() => void>();
let storeSettingsSharedChannel: ReturnType<
  NonNullable<typeof supabase>['channel']
> | null = null;
let storeSettingsDebounceTimer: number | null = null;

export function subscribeToStoreSettings(onChange: () => void): () => void {
  if (!supabase) return () => {};
  const client = supabase;
  storeSettingsListeners.add(onChange);

  if (!storeSettingsSharedChannel) {
    storeSettingsSharedChannel = client
      .channel(createRealtimeChannelName('public-store-settings'))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'store_settings' },
        () => {
          invalidateStoreSettingsCache();
          if (storeSettingsDebounceTimer !== null) {
            window.clearTimeout(storeSettingsDebounceTimer);
          }
          storeSettingsDebounceTimer = window.setTimeout(() => {
            storeSettingsDebounceTimer = null;
            for (const listener of Array.from(storeSettingsListeners)) {
              listener();
            }
          }, 200);
        }
      )
      .subscribe();
  }

  return () => {
    storeSettingsListeners.delete(onChange);
    if (storeSettingsListeners.size === 0) {
      if (storeSettingsDebounceTimer !== null) {
        window.clearTimeout(storeSettingsDebounceTimer);
        storeSettingsDebounceTimer = null;
      }
      if (storeSettingsSharedChannel) {
        void client.removeChannel(storeSettingsSharedChannel);
        storeSettingsSharedChannel = null;
      }
    }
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

function getMogadishuDateKey(date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Mogadishu',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to UTC+3 offset calculation if Intl timeZone is unavailable
  }
  const eatDate = new Date(date.getTime() + 3 * 60 * 60 * 1000);
  return eatDate.toISOString().slice(0, 10);
}

export async function recordUniqueDailyVisit(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  try {
    const todayMogadishu = getMogadishuDateKey();
    const lastRecorded = window.localStorage.getItem(VISITOR_DAY_STORAGE);
    if (lastRecorded === todayMogadishu) return;

    const visitorKey = getOrCreateVisitorKey();
    if (!visitorKey) return;

    const { error } = await supabase.rpc('record_site_visit', {
      p_visitor_key: visitorKey,
    });
    if (!error) {
      window.localStorage.setItem(VISITOR_DAY_STORAGE, todayMogadishu);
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

const workSessionListeners = new Set<() => void>();
let disposeWorkSessionChannel: (() => void) | null = null;
let workSessionDebounceTimer: number | null = null;

export function subscribeToStaffWorkSessions(onUpdate: () => void): () => void {
  const client = supabase;
  if (!client) return () => {};

  workSessionListeners.add(onUpdate);

  if (!disposeWorkSessionChannel) {
    disposeWorkSessionChannel = createManagedRealtimeSubscription(
      'staff-work-sessions',
      (channel) =>
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'staff_work_sessions' },
          () => {
            if (workSessionDebounceTimer !== null) {
              window.clearTimeout(workSessionDebounceTimer);
            }
            workSessionDebounceTimer = window.setTimeout(() => {
              workSessionDebounceTimer = null;
              for (const listener of Array.from(workSessionListeners)) {
                listener();
              }
            }, 200);
          }
        )
    );
  }

  return () => {
    workSessionListeners.delete(onUpdate);
    if (workSessionListeners.size === 0) {
      if (workSessionDebounceTimer !== null) {
        window.clearTimeout(workSessionDebounceTimer);
        workSessionDebounceTimer = null;
      }
      if (disposeWorkSessionChannel) {
        disposeWorkSessionChannel();
        disposeWorkSessionChannel = null;
      }
    }
  };
}
