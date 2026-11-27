import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Coins,
  Package,
  RefreshCw,
  Settings2,
  Tag,
  User,
} from 'lucide-react';
import { CustomerOrderTrackingModal } from '../components/coins/CustomerOrderTrackingModal';
import { OrderResumeBar } from '../components/coins/OrderResumeBar';
import { StoreProductCard } from '../components/coins/StoreProductCard';
import { StorePurchaseModal } from '../components/coins/StorePurchaseModal';
import { useAuth } from '../context/AuthContext';
import { useActiveResumableOrder } from '../hooks/useActiveResumableOrder';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getStoreProducts,
  subscribeToStoreProducts,
  toReadableStoreError,
} from '../services/storeProducts';
import type { StoreProduct, StoreProductType } from '../types/database';

interface CoinsPacksCategoryPageProps {
  category: StoreProductType;
  onBack: () => void;
  onOpenAdmin: () => void;
  isExternalOrderModalOpen?: boolean;
}

const CATEGORY_META: Record<
  StoreProductType,
  { title: string; emptyLabel: string }
> = {
  discount: {
    title: 'Discount Offers',
    emptyLabel: 'No discount offers are currently available.',
  },
  coins: {
    title: 'Coins',
    emptyLabel: 'No coin packages are currently available.',
  },
  player: {
    title: 'Player',
    emptyLabel: 'No player offers are currently available.',
  },
  packs: {
    title: 'Packs',
    emptyLabel: 'No packs are currently available.',
  },
};

export function CoinsPacksCategoryPage({
  category,
  onBack,
  onOpenAdmin,
  isExternalOrderModalOpen = false,
}: CoinsPacksCategoryPageProps) {
  const { user, isTrainingStaff } = useAuth();
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderTrackerOpen, setOrderTrackerOpen] = useState(false);
  const [resumeOrderRef, setResumeOrderRef] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<StoreProduct | null>(
    null
  );

  const isAnyOrderModalOpen =
    orderTrackerOpen ||
    Boolean(selectedProduct) ||
    Boolean(isExternalOrderModalOpen);

  const { activeOrder } = useActiveResumableOrder({
    userId: user?.id ?? null,
    isModalOpen: isAnyOrderModalOpen,
  });

  const handleResumeActiveOrder = useCallback(() => {
    if (!activeOrder) return;
    if (activeOrder.kind === 'queue') {
      setResumeOrderRef(activeOrder.orderRef);
      setOrderTrackerOpen(true);
      return;
    }

    const matched = products.find((p) => p.id === activeOrder.productId);
    if (matched) {
      setSelectedProduct(matched);
      return;
    }

    const ord = activeOrder.order;
    const validType: StoreProductType =
      ord.product_type === 'discount' ||
      ord.product_type === 'coins' ||
      ord.product_type === 'player' ||
      ord.product_type === 'packs'
        ? ord.product_type
        : 'coins';

    setSelectedProduct({
      id: ord.product_id || activeOrder.productId,
      name: ord.product_name || 'Top-Up Order',
      description: '',
      product_type: validType,
      platform: ord.platform || 'android',
      image_url: ord.product_image_url || '',
      coin_amount: null,
      original_price: null,
      current_price: ord.expected_price,
      discount_percentage: null,
      is_active: true,
      display_order: 0,
      created_by: null,
      created_at: ord.created_at,
      updated_at: ord.updated_at,
    });
  }, [activeOrder, products]);

  const meta = CATEGORY_META[category];

  const loadCategoryProducts = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured) {
        setProducts([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);

      try {
        const data = await getStoreProducts({
          platform: 'android',
          productType: category,
          includeInactive: false,
        });
        setProducts(data);
      } catch (err) {
        setError(
          toReadableStoreError(
            err,
            `Unable to load ${meta.title.toLowerCase()}.`
          )
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [category, meta.title]
  );

  useEffect(() => {
    void loadCategoryProducts(false);
  }, [loadCategoryProducts]);

  useEffect(() => {
    const unsubscribe = subscribeToStoreProducts(() => {
      void loadCategoryProducts(true);
    });
    return unsubscribe;
  }, [loadCategoryProducts]);

  return (
    <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-4">
      {/* Header with Back Navigation */}
      <div className="flex items-center justify-between gap-2 bg-white rounded-2xl border border-black/[0.06] px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Coins & Player"
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center transition-colors shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2 min-w-0">
            {category === 'discount' ? (
              <Tag className="w-4 h-4 text-[#D90429] shrink-0" />
            ) : category === 'coins' ? (
              <Coins className="w-4 h-4 text-[#D90429] shrink-0" />
            ) : category === 'player' ? (
              <User className="w-4 h-4 text-[#D90429] shrink-0" />
            ) : (
              <Package className="w-4 h-4 text-[#D90429] shrink-0" />
            )}
            <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate">
              {meta.title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-2.5 py-1 rounded-lg bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
            Android
          </span>
          {isTrainingStaff && (
            <button
              type="button"
              onClick={onOpenAdmin}
              aria-label="Manage products"
              className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F8F9FA] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#D90429]" />
              <span className="hidden sm:inline">Manage</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-44 rounded-2xl bg-white border border-black/[0.06] animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-6 text-center space-y-3">
          <p className="text-sm text-[#B91C1C] font-medium">{error}</p>
          <button
            type="button"
            onClick={() => void loadCategoryProducts(false)}
            className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            <span>Retry</span>
          </button>
        </div>
      ) : products.length === 0 ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-3">
          <p className="text-sm text-[#6B7280]">{meta.emptyLabel}</p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors"
          >
            Back to Coins &amp; Packs
          </button>
        </div>
      ) : (
        <div
          className={`grid grid-cols-2 sm:grid-cols-3 gap-3 ${
            activeOrder && !isAnyOrderModalOpen ? 'pb-16 md:pb-14' : ''
          }`}
        >
          {products.map((product) => (
            <StoreProductCard key={product.id} product={product} />
          ))}
        </div>
      )}

      <OrderResumeBar
        activeOrder={activeOrder}
        hidden={isAnyOrderModalOpen}
        onResume={handleResumeActiveOrder}
      />

      <StorePurchaseModal
        product={selectedProduct}
        onClose={() => setSelectedProduct(null)}
      />

      <CustomerOrderTrackingModal
        open={orderTrackerOpen}
        onClose={() => {
          setOrderTrackerOpen(false);
          setResumeOrderRef(null);
        }}
        products={products}
        initialOrderRef={resumeOrderRef}
      />
    </div>
  );
}
