export type ShippingUrlBucket =
  | 'active'
  | 'frozen'
  | 'incomplete'
  | 'support'
  | 'closed';

export type AdminUrlSection =
  | 'notifications'
  | 'overview'
  | 'payment_verification'
  | 'shipping_orders'
  | 'refund_requests'
  | 'support_tickets'
  | 'orders'
  | 'products'
  | 'add_product'
  | 'customers'
  | 'employees'
  | 'influencers'
  | 'influencer_purchases'
  | 'verification'
  | 'audit_logs'
  | 'feedback'
  | 'analytics'
  | 'website_editor'
  | 'checkout_form'
  | 'settings';

export type EmployeeUrlTab =
  | 'notifications'
  | 'payment_queue'
  | 'shipping_queue'
  | 'refunds'
  | 'support'
  | 'products'
  | 'performance'
  | 'legacy_orders'
  | 'settings';

export const VALID_ADMIN_SECTIONS: readonly AdminUrlSection[] = [
  'notifications',
  'overview',
  'payment_verification',
  'shipping_orders',
  'refund_requests',
  'support_tickets',
  'orders',
  'products',
  'add_product',
  'customers',
  'employees',
  'influencers',
  'influencer_purchases',
  'verification',
  'audit_logs',
  'feedback',
  'analytics',
  'website_editor',
  'checkout_form',
  'settings',
];

export const VALID_EMPLOYEE_TABS: readonly EmployeeUrlTab[] = [
  'notifications',
  'payment_queue',
  'shipping_queue',
  'refunds',
  'support',
  'products',
  'performance',
  'legacy_orders',
  'settings',
];

export const VALID_SHIPPING_BUCKETS: readonly ShippingUrlBucket[] = [
  'active',
  'frozen',
  'incomplete',
  'support',
  'closed',
];

const OPERATIONAL_ADMIN_SECTIONS = new Set<AdminUrlSection>([
  'payment_verification',
  'shipping_orders',
  'refund_requests',
  'support_tickets',
  'orders',
]);

const OPERATIONAL_EMPLOYEE_TABS = new Set<EmployeeUrlTab>([
  'payment_queue',
  'shipping_queue',
  'refunds',
  'support',
  'legacy_orders',
]);

function isValidAdminSection(value: string | null): value is AdminUrlSection {
  return (
    value !== null &&
    (VALID_ADMIN_SECTIONS as readonly string[]).includes(value)
  );
}

function isValidEmployeeTab(value: string | null): value is EmployeeUrlTab {
  return (
    value !== null &&
    (VALID_EMPLOYEE_TABS as readonly string[]).includes(value)
  );
}

function isValidShippingBucket(
  value: string | null
): value is ShippingUrlBucket {
  return (
    value !== null &&
    (VALID_SHIPPING_BUCKETS as readonly string[]).includes(value)
  );
}

export interface ParsedAdminDashboardUrl {
  section: AdminUrlSection | null;
  hasExplicitSection: boolean;
  recordId: string | null;
  shippingBucket: ShippingUrlBucket | null;
}

export function parseAdminDashboardUrl(
  search: string
): ParsedAdminDashboardUrl {
  const params = new URLSearchParams(search);
  const rawSection = params.get('section')?.trim() ?? null;
  const section = isValidAdminSection(rawSection) ? rawSection : null;
  const rawRecord = params.get('record')?.trim() ?? '';
  const rawBucket = params.get('bucket')?.trim() ?? null;
  const shippingBucket =
    section === 'shipping_orders' && isValidShippingBucket(rawBucket)
      ? rawBucket
      : null;

  return {
    section,
    hasExplicitSection: section !== null,
    recordId:
      section !== null &&
      OPERATIONAL_ADMIN_SECTIONS.has(section) &&
      rawRecord.length > 0
        ? rawRecord
        : null,
    shippingBucket,
  };
}

export interface ParsedEmployeeDashboardUrl {
  tab: EmployeeUrlTab | null;
  hasExplicitTab: boolean;
  recordId: string | null;
  shippingBucket: ShippingUrlBucket | null;
}

export function parseEmployeeDashboardUrl(
  search: string
): ParsedEmployeeDashboardUrl {
  const params = new URLSearchParams(search);
  const rawTab = params.get('tab')?.trim() ?? null;
  const tab = isValidEmployeeTab(rawTab) ? rawTab : null;
  const rawRecord = params.get('record')?.trim() ?? '';
  const rawBucket = params.get('bucket')?.trim() ?? null;
  const shippingBucket =
    tab === 'shipping_queue' && isValidShippingBucket(rawBucket)
      ? rawBucket
      : null;

  return {
    tab,
    hasExplicitTab: tab !== null,
    recordId:
      tab !== null &&
      OPERATIONAL_EMPLOYEE_TABS.has(tab) &&
      rawRecord.length > 0
        ? rawRecord
        : null,
    shippingBucket,
  };
}

export function isEmployeeTabAuthorized(
  tab: EmployeeUrlTab,
  access: {
    canPayment: boolean;
    canShipping: boolean;
    canRefund: boolean;
    canSupport: boolean;
    canAccessProducts: boolean;
    canLegacy: boolean;
  }
): boolean {
  if (tab === 'notifications' || tab === 'performance' || tab === 'settings') {
    return true;
  }
  if (tab === 'payment_queue') return access.canPayment;
  if (tab === 'shipping_queue') return access.canShipping;
  if (tab === 'refunds') return access.canRefund;
  if (tab === 'support') return access.canSupport;
  if (tab === 'products') return access.canAccessProducts;
  if (tab === 'legacy_orders') return access.canLegacy;
  return false;
}

export function buildAdminDashboardSearch(
  currentSearch: string,
  state: {
    section: AdminUrlSection;
    recordId?: string | null;
    shippingBucket?: ShippingUrlBucket | null;
  }
): string {
  const params = new URLSearchParams(currentSearch);
  params.delete('view');
  params.delete('panel');
  params.delete('tab');
  params.set('route', 'admin_dashboard');
  params.set('section', state.section);

  const trimmedRecord = state.recordId?.trim() ?? '';
  if (trimmedRecord && OPERATIONAL_ADMIN_SECTIONS.has(state.section)) {
    params.set('record', trimmedRecord);
  } else {
    params.delete('record');
  }

  if (state.section === 'shipping_orders' && state.shippingBucket) {
    params.set('bucket', state.shippingBucket);
  } else {
    params.delete('bucket');
  }

  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}

export function buildEmployeeDashboardSearch(
  currentSearch: string,
  state: {
    tab: EmployeeUrlTab;
    recordId?: string | null;
    shippingBucket?: ShippingUrlBucket | null;
  }
): string {
  const params = new URLSearchParams(currentSearch);
  params.delete('view');
  params.delete('panel');
  params.delete('section');
  params.set('route', 'employee_dashboard');
  params.set('tab', state.tab);

  const trimmedRecord = state.recordId?.trim() ?? '';
  if (trimmedRecord && OPERATIONAL_EMPLOYEE_TABS.has(state.tab)) {
    params.set('record', trimmedRecord);
  } else {
    params.delete('record');
  }

  if (state.tab === 'shipping_queue' && state.shippingBucket) {
    params.set('bucket', state.shippingBucket);
  } else {
    params.delete('bucket');
  }

  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}

export function commitDashboardSearch(
  nextSearch: string,
  mode: 'push' | 'replace' = 'replace'
): void {
  if (typeof window === 'undefined') return;
  if (window.location.search === nextSearch) return;
  const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
  if (mode === 'push') {
    window.history.pushState({}, '', nextUrl);
  } else {
    window.history.replaceState({}, '', nextUrl);
  }
}
