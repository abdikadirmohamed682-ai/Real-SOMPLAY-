import { requireSupabase, supabase } from '../lib/supabase';
import { createManagedRealtimeSubscription } from './dashboardRealtime';
import type {
  StorePlatform,
  StoreProduct,
  StoreProductType,
} from '../types/database';

export interface StoreProductInput {
  name: string;
  description?: string;
  product_type: StoreProductType;
  platform: StorePlatform;
  image_url: string;
  coin_amount: number | null;
  original_price: number | null;
  current_price: number;
  discount_percentage: number | null;
  is_active: boolean;
  display_order: number;
}

function normalizeProduct(row: Record<string, unknown>): StoreProduct {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    description: String(row.description ?? ''),
    product_type: row.product_type as StoreProductType,
    platform: row.platform as StorePlatform,
    image_url: String(row.image_url ?? ''),
    coin_amount:
      row.coin_amount === null || row.coin_amount === undefined
        ? null
        : Number(row.coin_amount),
    original_price:
      row.original_price === null || row.original_price === undefined
        ? null
        : Number(row.original_price),
    current_price: Number(row.current_price ?? 0),
    discount_percentage:
      row.discount_percentage === null || row.discount_percentage === undefined
        ? null
        : Number(row.discount_percentage),
    is_active: Boolean(row.is_active),
    display_order: Number(row.display_order ?? 0),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export function formatUsdPrice(price: number): string {
  return `$${price.toFixed(2)}`;
}

export function toReadableStoreError(err: unknown, fallback: string): string {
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
      code === '42P01' ||
      code === 'PGRST205' ||
      (message.includes('store_products') &&
        (message.includes('does not exist') ||
          message.includes('schema cache')))
    ) {
      return 'Store products table is not set up in Supabase yet. Run migration 009_coins_packs_store.sql in Supabase SQL Editor.';
    }

    if (code === '23503') {
      return 'Cannot delete this product because it is referenced by existing customer orders. Mark it Inactive instead.';
    }

    if (code === '42501' || /row-level security/i.test(message)) {
      return `Permission denied: your account does not have permission to modify store products or images.${message ? ` (${message})` : ''}`;
    }

    if (code === '23514') {
      const extra = [message, details, hint].filter(Boolean).join(' — ');
      return `Product values failed database validation: ${extra || 'check category, prices, coin amount, and discount percentage.'}`;
    }

    if (code === 'PGRST116') {
      return 'Product record was not found or could not be updated.';
    }

    if (message) {
      const meta = [code, details, hint].filter(Boolean).join(' — ');
      return meta ? `${message} (${meta})` : message;
    }
  }

  return fallback;
}

export function calculateDiscountPercentage(
  originalPrice: number | null,
  currentPrice: number
): number | null {
  if (
    originalPrice === null ||
    !Number.isFinite(originalPrice) ||
    originalPrice <= 0 ||
    currentPrice >= originalPrice
  ) {
    return null;
  }
  const pct = ((originalPrice - currentPrice) / originalPrice) * 100;
  return Math.round(pct * 100) / 100;
}

const STORE_PRODUCTS_CACHE_TTL_MS = 3000;
const cachedProductsByKey = new Map<
  string,
  { data: StoreProduct[]; cachedAt: number }
>();
const inFlightProductsByKey = new Map<string, Promise<StoreProduct[]>>();

export function invalidateStoreProductsCache(): void {
  cachedProductsByKey.clear();
}

export async function getStoreProducts(options?: {
  platform?: StorePlatform;
  productType?: StoreProductType;
  includeInactive?: boolean;
  force?: boolean;
}): Promise<StoreProduct[]> {
  const client = requireSupabase();
  const cacheKey = `${options?.platform ?? 'all'}:${options?.productType ?? 'all'}:${options?.includeInactive ? 'all' : 'active'}`;

  if (!options?.force) {
    const cached = cachedProductsByKey.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < STORE_PRODUCTS_CACHE_TTL_MS) {
      return cached.data;
    }
    const existingFlight = inFlightProductsByKey.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const request = (async () => {
    let query = client
      .from('store_products')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (options?.platform) {
      query = query.eq('platform', options.platform);
    }
    if (options?.productType) {
      query = query.eq('product_type', options.productType);
    }
    if (!options?.includeInactive) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) throw error;

    const normalized = (data ?? []).map((row) =>
      normalizeProduct(row as Record<string, unknown>)
    );
    cachedProductsByKey.set(cacheKey, {
      data: normalized,
      cachedAt: Date.now(),
    });
    return normalized;
  })().finally(() => {
    if (inFlightProductsByKey.get(cacheKey) === request) {
      inFlightProductsByKey.delete(cacheKey);
    }
  });

  inFlightProductsByKey.set(cacheKey, request);
  return request;
}

function isMissingDescriptionColumn(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const msg =
    'message' in err && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : '';
  return msg.includes('description') && (msg.includes('column') || msg.includes('schema cache'));
}

function validateStoreProductInput(input: StoreProductInput): {
  cleanName: string;
  cleanImageUrl: string;
  cleanDescription: string;
  coinAmount: number | null;
  originalPrice: number | null;
  currentPrice: number;
  discountPercentage: number | null;
  displayOrder: number;
} {
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('Product name is required.');
  }
  if (cleanName.length > 120) {
    throw new Error('Product name must be 120 characters or fewer.');
  }

  const cleanImageUrl = input.image_url.trim();
  if (cleanImageUrl && !/^(https?:\/\/|\/(?!\/))/i.test(cleanImageUrl)) {
    throw new Error('Product image URL must start with https://, http://, or /.');
  }

  if (!Number.isFinite(input.current_price) || input.current_price < 0) {
    throw new Error('Current price must be 0 or higher.');
  }

  if (
    input.original_price !== null &&
    (!Number.isFinite(input.original_price) || input.original_price < 0)
  ) {
    throw new Error('Original price must be 0 or higher.');
  }

  const coinAmount =
    input.coin_amount !== null ? Math.floor(input.coin_amount) : null;
  if (coinAmount !== null && (!Number.isFinite(coinAmount) || coinAmount <= 0)) {
    throw new Error('Coin amount must be greater than 0.');
  }

  if (
    input.discount_percentage !== null &&
    (!Number.isFinite(input.discount_percentage) ||
      input.discount_percentage < 0 ||
      input.discount_percentage > 100)
  ) {
    throw new Error('Discount percentage must be between 0 and 100.');
  }

  const displayOrder = Number.isFinite(input.display_order)
    ? Math.floor(input.display_order)
    : 0;

  return {
    cleanName,
    cleanImageUrl,
    cleanDescription: (input.description ?? '').trim(),
    coinAmount,
    originalPrice: input.original_price,
    currentPrice: Math.round(input.current_price * 100) / 100,
    discountPercentage:
      input.discount_percentage !== null
        ? Math.round(input.discount_percentage * 100) / 100
        : null,
    displayOrder,
  };
}

export async function createStoreProduct(
  userId: string,
  input: StoreProductInput
): Promise<StoreProduct> {
  const client = requireSupabase();
  const validated = validateStoreProductInput(input);

  const basePayload = {
    name: validated.cleanName,
    product_type: input.product_type,
    platform: input.platform,
    image_url: validated.cleanImageUrl,
    coin_amount: validated.coinAmount,
    original_price: validated.originalPrice,
    current_price: validated.currentPrice,
    discount_percentage: validated.discountPercentage,
    is_active: input.is_active,
    display_order: validated.displayOrder,
    created_by: userId,
  };

  let res = await client
    .from('store_products')
    .insert({ ...basePayload, description: validated.cleanDescription })
    .select('*')
    .single();

  if (res.error && isMissingDescriptionColumn(res.error)) {
    res = await client
      .from('store_products')
      .insert(basePayload)
      .select('*')
      .single();
  }

  if (res.error) throw res.error;
  invalidateStoreProductsCache();
  return normalizeProduct(res.data as Record<string, unknown>);
}

export async function updateStoreProduct(
  productId: string,
  input: StoreProductInput
): Promise<StoreProduct> {
  const client = requireSupabase();
  const validated = validateStoreProductInput(input);

  const basePayload = {
    name: validated.cleanName,
    product_type: input.product_type,
    platform: input.platform,
    image_url: validated.cleanImageUrl,
    coin_amount: validated.coinAmount,
    original_price: validated.originalPrice,
    current_price: validated.currentPrice,
    discount_percentage: validated.discountPercentage,
    is_active: input.is_active,
    display_order: validated.displayOrder,
  };

  let res = await client
    .from('store_products')
    .update({ ...basePayload, description: validated.cleanDescription })
    .eq('id', productId)
    .select('*')
    .single();

  if (res.error && isMissingDescriptionColumn(res.error)) {
    res = await client
      .from('store_products')
      .update(basePayload)
      .eq('id', productId)
      .select('*')
      .single();
  }

  if (res.error) throw res.error;
  invalidateStoreProductsCache();
  return normalizeProduct(res.data as Record<string, unknown>);
}

export async function deleteStoreProduct(productId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('store_products')
    .delete()
    .eq('id', productId);
  if (error) throw error;
  invalidateStoreProductsCache();
}

const storeProductsListeners = new Set<() => void>();
let disposeStoreProductsChannel: (() => void) | null = null;
let storeProductsDebounceTimer: number | null = null;

export function subscribeToStoreProducts(onUpdate: () => void): () => void {
  const client = supabase;
  if (!client) return () => {};

  storeProductsListeners.add(onUpdate);

  if (!disposeStoreProductsChannel) {
    disposeStoreProductsChannel = createManagedRealtimeSubscription(
      'public-store-products',
      (channel) =>
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'store_products' },
          () => {
            invalidateStoreProductsCache();
            if (storeProductsDebounceTimer !== null) {
              window.clearTimeout(storeProductsDebounceTimer);
            }
            storeProductsDebounceTimer = window.setTimeout(() => {
              storeProductsDebounceTimer = null;
              for (const listener of Array.from(storeProductsListeners)) {
                listener();
              }
            }, 200);
          }
        )
    );
  }

  return () => {
    storeProductsListeners.delete(onUpdate);
    if (storeProductsListeners.size === 0) {
      if (storeProductsDebounceTimer !== null) {
        window.clearTimeout(storeProductsDebounceTimer);
        storeProductsDebounceTimer = null;
      }
      if (disposeStoreProductsChannel) {
        disposeStoreProductsChannel();
        disposeStoreProductsChannel = null;
      }
    }
  };
}
