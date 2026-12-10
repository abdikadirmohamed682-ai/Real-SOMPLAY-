export type PersistedOrderStep =
  | 'inbox'
  | 'detail'
  | 'account'
  | 'waiting'
  | 'code'
  | 'verification_failed'
  | 'queue_missed'
  | 'resubmit'
  | 'queue'
  | 'refund_status'
  | 'support';

export type OrdersInboxFilter = 'all' | 'active' | 'refunds' | 'completed';

export interface PersistedOrdersUiState {
  viewMode: 'inbox' | 'detail';
  selectedOrderRef: string | null;
  activeStep: PersistedOrderStep;
  selectedRefundId: string | null;
  inboxFilter: OrdersInboxFilter;
  updatedAt: string;
}

const VALID_STEPS = new Set<PersistedOrderStep>([
  'inbox',
  'detail',
  'account',
  'waiting',
  'code',
  'verification_failed',
  'queue_missed',
  'resubmit',
  'queue',
  'refund_status',
  'support',
]);

const VALID_FILTERS = new Set<OrdersInboxFilter>([
  'all',
  'active',
  'refunds',
  'completed',
]);

function getCustomerScope(userId: string | null | undefined): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `user:${clean}` : 'guest';
}

function getUiStorageKey(userId: string | null | undefined): string {
  return `somplay_orders_nav_v1:${getCustomerScope(userId)}`;
}

function getModalOpenSessionKey(userId: string | null | undefined): string {
  return `somplay_orders_modal_open_v1:${getCustomerScope(userId)}`;
}

function createDefaultUiState(): PersistedOrdersUiState {
  return {
    viewMode: 'inbox',
    selectedOrderRef: null,
    activeStep: 'inbox',
    selectedRefundId: null,
    inboxFilter: 'all',
    updatedAt: '',
  };
}

function normalizeUiState(raw: unknown): PersistedOrdersUiState {
  const fallback = createDefaultUiState();
  if (!raw || typeof raw !== 'object') return fallback;

  const obj = raw as Record<string, unknown>;
  const rawOrderRef =
    typeof obj.selectedOrderRef === 'string' && obj.selectedOrderRef.trim()
      ? obj.selectedOrderRef.trim()
      : null;

  const viewMode: 'inbox' | 'detail' =
    obj.viewMode === 'detail' && rawOrderRef ? 'detail' : 'inbox';

  const rawStep = String(obj.activeStep ?? '') as PersistedOrderStep;
  let activeStep: PersistedOrderStep = VALID_STEPS.has(rawStep)
    ? rawStep
    : viewMode === 'detail'
      ? 'detail'
      : 'inbox';

  if (viewMode === 'inbox') {
    activeStep = 'inbox';
  } else if (activeStep === 'inbox') {
    activeStep = 'detail';
  }

  const rawFilter = String(obj.inboxFilter ?? '') as OrdersInboxFilter;
  const inboxFilter: OrdersInboxFilter = VALID_FILTERS.has(rawFilter)
    ? rawFilter
    : 'all';

  const selectedRefundId =
    viewMode === 'detail' &&
    activeStep === 'refund_status' &&
    typeof obj.selectedRefundId === 'string' &&
    obj.selectedRefundId.trim()
      ? obj.selectedRefundId.trim()
      : null;

  return {
    viewMode,
    selectedOrderRef: viewMode === 'detail' ? rawOrderRef : null,
    activeStep,
    selectedRefundId,
    inboxFilter,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  };
}

export function readOrdersUiState(
  userId: string | null | undefined
): PersistedOrdersUiState {
  if (typeof window === 'undefined') return createDefaultUiState();
  try {
    const raw = window.localStorage.getItem(getUiStorageKey(userId));
    if (!raw) return createDefaultUiState();
    return normalizeUiState(JSON.parse(raw));
  } catch {
    return createDefaultUiState();
  }
}

export function saveOrdersUiState(
  userId: string | null | undefined,
  patch: Partial<Omit<PersistedOrdersUiState, 'updatedAt'>>
): PersistedOrdersUiState {
  const current = readOrdersUiState(userId);
  const next = normalizeUiState({
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  });

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        getUiStorageKey(userId),
        JSON.stringify(next)
      );
    } catch {
      // Ignore storage quota or private mode failures
    }
  }

  return next;
}

export function clearSelectedOrderInUi(
  userId: string | null | undefined
): PersistedOrdersUiState {
  return saveOrdersUiState(userId, {
    viewMode: 'inbox',
    selectedOrderRef: null,
    activeStep: 'inbox',
    selectedRefundId: null,
  });
}

export function markOrderSelectedInUi(
  userId: string | null | undefined,
  orderRef: string,
  step: PersistedOrderStep = 'detail',
  selectedRefundId: string | null = null
): PersistedOrdersUiState {
  const cleanRef = orderRef.trim();
  if (!cleanRef) return clearSelectedOrderInUi(userId);
  return saveOrdersUiState(userId, {
    viewMode: 'detail',
    selectedOrderRef: cleanRef,
    activeStep: step === 'inbox' ? 'detail' : step,
    selectedRefundId: step === 'refund_status' ? selectedRefundId : null,
  });
}

export function getOrdersModalOpenSession(
  userId: string | null | undefined
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(getModalOpenSessionKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function setOrdersModalOpenSession(
  userId: string | null | undefined,
  open: boolean
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getModalOpenSessionKey(userId);
    if (open) {
      window.sessionStorage.setItem(key, '1');
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore private mode / storage failures
  }
}
