import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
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
      (message.includes('store_products') &&
        (message.includes('does not exist') ||
          message.includes('schema cache')))
    ) {
      return 'Store products table is not set up in Supabase yet. Run migration 009_coins_packs_store.sql in Supabase SQL Editor.';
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

export async function getStoreProducts(options?: {
  platform?: StorePlatform;
  productType?: StoreProductType;
  includeInactive?: boolean;
}): Promise<StoreProduct[]> {
  const client = requireSupabase();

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

  return (data ?? []).map((row) =>
    normalizeProduct(row as Record<string, unknown>)
  );
}

function isMissingDescriptionColumn(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const msg =
    'message' in err && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : '';
  return msg.includes('description') && (msg.includes('column') || msg.includes('schema cache'));
}

export async function createStoreProduct(
  userId: string,
  input: StoreProductInput
): Promise<StoreProduct> {
  const client = requireSupabase();
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('Product name is required.');
  }

  const basePayload = {
    name: cleanName,
    product_type: input.product_type,
    platform: input.platform,
    image_url: input.image_url.trim(),
    coin_amount: input.coin_amount,
    original_price: input.original_price,
    current_price: input.current_price,
    discount_percentage: input.discount_percentage,
    is_active: input.is_active,
    display_order: input.display_order,
    created_by: userId,
  };

  let res = await client
    .from('store_products')
    .insert({ ...basePayload, description: (input.description ?? '').trim() })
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
  return normalizeProduct(res.data as Record<string, unknown>);
}

export async function updateStoreProduct(
  productId: string,
  input: StoreProductInput
): Promise<StoreProduct> {
  const client = requireSupabase();
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('Product name is required.');
  }

  const basePayload = {
    name: cleanName,
    product_type: input.product_type,
    platform: input.platform,
    image_url: input.image_url.trim(),
    coin_amount: input.coin_amount,
    original_price: input.original_price,
    current_price: input.current_price,
    discount_percentage: input.discount_percentage,
    is_active: input.is_active,
    display_order: input.display_order,
  };

  let res = await client
    .from('store_products')
    .update({ ...basePayload, description: (input.description ?? '').trim() })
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
  return normalizeProduct(res.data as Record<string, unknown>);
}

export async function deleteStoreProduct(productId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('store_products')
    .delete()
    .eq('id', productId);
  if (error) throw error;
}

export function subscribeToStoreProducts(onUpdate: () => void): () => void {
  const client = supabase;
  if (!client) return () => {};

  const channel = client
    .channel(createRealtimeChannelName('public-store-products'))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'store_products' },
      () => onUpdate()
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
