import assert from 'node:assert/strict';
import {
  buildPurchaseAuthReason,
  createPendingPurchaseIntent,
  getCategoryRouteForType,
  getStoreProductDisplayTitle,
  matchPendingPurchaseForHost,
  toPurchaseModalDraft,
} from './purchaseIntent';
import type { StoreProduct } from '../types/database';

function makeProduct(overrides: Partial<StoreProduct> = {}): StoreProduct {
  return {
    id: 'prod-1',
    name: '',
    description: '',
    product_type: 'coins',
    platform: 'android',
    image_url: '',
    coin_amount: 1040,
    original_price: null,
    current_price: 9.99,
    discount_percentage: null,
    is_active: true,
    display_order: 1,
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// 1. Product display title and auth explanation message
const coinProd = makeProduct();
assert.equal(getStoreProductDisplayTitle(coinProd), '1,040 Coins');
assert.match(
  buildPurchaseAuthReason(coinProd),
  /account is required before purchasing 1,040 Coins/i
);

const namedProd = makeProduct({
  id: 'prod-2',
  name: 'Starter Discount Pack',
  product_type: 'discount',
  coin_amount: null,
});
assert.equal(getStoreProductDisplayTitle(namedProd), 'Starter Discount Pack');

// 2. Category route mapping
assert.equal(getCategoryRouteForType('discount'), 'coins_packs_discount');
assert.equal(getCategoryRouteForType('coins'), 'coins_packs_coins');
assert.equal(getCategoryRouteForType('player'), 'coins_packs_player');

// 3. Preserving exact product, platform, route, and entered checkout draft
const intent = createPendingPurchaseIntent({
  product: namedProd,
  route: 'coins_packs_discount',
  platform: 'ios',
  step: 'sender_phone',
  walletId: 'hormuud_evc',
  senderPhone: '0615550101',
});

assert.equal(intent.route, 'coins_packs_discount');
assert.equal(intent.homeTab, 'coins_packs');
assert.equal(intent.platform, 'ios');
assert.equal(intent.product.id, 'prod-2');

const draft = toPurchaseModalDraft(intent);
assert.deepEqual(draft, {
  intentId: intent.id,
  productId: 'prod-2',
  step: 'sender_phone',
  walletId: 'hormuud_evc',
  senderPhone: '0615550101',
});

// 4. Logged-out visitor never matches host restoration
assert.equal(
  matchPendingPurchaseForHost({
    intent,
    expectedRoute: 'coins_packs_discount',
    isAuthenticated: false,
    consumedIntentId: null,
  }),
  null
);

// 5. Wrong host route never consumes or opens wrong modal
assert.equal(
  matchPendingPurchaseForHost({
    intent,
    expectedRoute: 'home',
    isAuthenticated: true,
    consumedIntentId: null,
  }),
  null
);

// 6. Matching authenticated host restores exact intent once, and consumed ID prevents duplicate triggers
assert.equal(
  matchPendingPurchaseForHost({
    intent,
    expectedRoute: 'coins_packs_discount',
    isAuthenticated: true,
    consumedIntentId: null,
  }),
  intent
);
assert.equal(
  matchPendingPurchaseForHost({
    intent,
    expectedRoute: 'coins_packs_discount',
    isAuthenticated: true,
    consumedIntentId: intent.id,
  }),
  null
);

// 7. Plain product-card tap creates no unnecessary modal draft
const simpleIntent = createPendingPurchaseIntent({
  product: coinProd,
  route: 'home',
  platform: 'android',
});
assert.equal(toPurchaseModalDraft(simpleIntent), null);

console.log('purchaseIntent unit tests passed');
