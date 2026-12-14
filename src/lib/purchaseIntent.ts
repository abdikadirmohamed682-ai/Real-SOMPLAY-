import type { CustomerLanguage } from '../i18n/types';
import type { WalletId } from '../services/storeOrders';
import type {
  HomeFeedTab,
  StorePlatform,
  StoreProduct,
} from '../types/database';

export type PurchaseHostRoute =
  | 'home'
  | 'coins_packs_discount'
  | 'coins_packs_coins'
  | 'coins_packs_player';

export type PurchaseDraftStep = 'payment' | 'sender_phone';

export interface PurchaseModalDraft {
  intentId: string;
  productId: string;
  step?: PurchaseDraftStep;
  walletId?: WalletId;
  senderPhone?: string;
}

export interface PendingPurchaseIntent {
  id: string;
  product: StoreProduct;
  route: PurchaseHostRoute;
  homeTab: HomeFeedTab;
  platform: StorePlatform;
  step?: PurchaseDraftStep;
  walletId?: WalletId;
  senderPhone?: string;
  createdAt: number;
}

let intentCounter = 0;

function nextIntentId(): string {
  intentCounter += 1;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `purchase-intent-${Date.now()}-${intentCounter}`;
}

export function getStoreProductDisplayTitle(product: StoreProduct): string {
  if (product.product_type === 'coins' && product.coin_amount && !product.name) {
    return `${product.coin_amount.toLocaleString()} Coins`;
  }
  return product.name;
}

export function buildPurchaseAuthReason(
  product: StoreProduct,
  lang: CustomerLanguage = 'en'
): string {
  const title = getStoreProductDisplayTitle(product);
  if (lang === 'so') {
    return `u samayso iibsi — akoon ayaa loo baahan yahay kahor intaadan iibsan ${title}`;
  }
  return `make purchases — an account is required before purchasing ${title}`;
}

export function createPendingPurchaseIntent(input: {
  product: StoreProduct;
  route: PurchaseHostRoute;
  homeTab?: HomeFeedTab;
  platform: StorePlatform;
  step?: PurchaseDraftStep;
  walletId?: WalletId;
  senderPhone?: string;
}): PendingPurchaseIntent {
  return {
    id: nextIntentId(),
    product: input.product,
    route: input.route,
    homeTab: input.homeTab ?? 'coins_packs',
    platform: input.platform,
    step: input.step,
    walletId: input.walletId,
    senderPhone: input.senderPhone,
    createdAt: Date.now(),
  };
}

export function getCategoryRouteForType(
  category: 'discount' | 'coins' | 'player'
): Exclude<PurchaseHostRoute, 'home'> {
  if (category === 'discount') return 'coins_packs_discount';
  if (category === 'coins') return 'coins_packs_coins';
  return 'coins_packs_player';
}

export function toPurchaseModalDraft(
  intent: PendingPurchaseIntent
): PurchaseModalDraft | null {
  if (!intent.step && !intent.walletId && !intent.senderPhone) {
    return null;
  }
  return {
    intentId: intent.id,
    productId: intent.product.id,
    step: intent.step,
    walletId: intent.walletId,
    senderPhone: intent.senderPhone,
  };
}

export function matchPendingPurchaseForHost(params: {
  intent: PendingPurchaseIntent | null | undefined;
  expectedRoute: PurchaseHostRoute;
  isAuthenticated: boolean;
  consumedIntentId: string | null;
}): PendingPurchaseIntent | null {
  const { intent, expectedRoute, isAuthenticated, consumedIntentId } = params;
  if (!isAuthenticated || !intent) return null;
  if (intent.route !== expectedRoute) return null;
  if (consumedIntentId === intent.id) return null;
  return intent;
}
