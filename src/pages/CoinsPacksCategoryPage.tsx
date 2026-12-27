import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Coins,
  RefreshCw,
  Settings2,
  Tag,
  User,
} from 'lucide-react';
import { ModalLoadingFallback } from '../components/LoadingFallback';
import { OrderResumeBar } from '../components/coins/OrderResumeBar';
import { StoreProductCard } from '../components/coins/StoreProductCard';

const CustomerOrderTrackingModal = lazy(() =>
  import('../components/coins/CustomerOrderTrackingModal').then((m) => ({
    default: m.CustomerOrderTrackingModal,
  }))
);
const PaymentVerificationWaitingModal = lazy(() =>
  import('../components/coins/OrderFlowSubModals').then((m) => ({
    default: m.PaymentVerificationWaitingModal,
  }))
);
const StorePurchaseModal = lazy(() =>
  import('../components/coins/StorePurchaseModal').then((m) => ({
    default: m.StorePurchaseModal,
  }))
);
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { useActiveResumableOrder } from '../hooks/useActiveResumableOrder';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getStoreSettings,
  subscribeToStoreSettings,
} from '../services/storeManagement';
import type { CustomerOrderBundle } from '../services/customerOrders';
import {
  markOrderSelectedInUi,
  setOrdersModalOpenSession,
  type PersistedOrderStep,
} from '../services/orderUiPersistence';
import {
  getStoreProducts,
  subscribeToStoreProducts,
  toReadableStoreError,
} from '../services/storeProducts';
import type {
  StorePlatform,
  StoreProduct,
  StoreProductType,
  StoreSettingsBundle,
} from '../types/database';
import {
  getCategoryRouteForType,
  matchPendingPurchaseForHost,
  toPurchaseModalDraft,
  type PendingPurchaseIntent,
  type PurchaseModalDraft,
} from '../lib/purchaseIntent';
import {
  buildStoreProductListJsonLd,
  setDynamicJsonLd,
} from '../lib/seo';
import type { PurchaseAuthRequestInput } from '../components/coins/CoinsPacksSection';

type ActiveStoreCategory = Exclude<StoreProductType, 'packs'>;

interface CoinsPacksCategoryPageProps {
  category: ActiveStoreCategory;
  onBack: () => void;
  onOpenAdmin: () => void;
  isExternalOrderModalOpen?: boolean;
  onRequirePurchaseAuth?: (input: PurchaseAuthRequestInput) => void;
  pendingPurchase?: PendingPurchaseIntent | null;
  onConsumePendingPurchase?: (intentId: string) => void;
}

const CATEGORY_META: Record<
  ActiveStoreCategory,
  { title: string; emptyLabel: string; path: string }
> = {
  discount: {
    title: 'Discount Offers',
    emptyLabel: 'No discount offers are currently available.',
    path: '/discounts',
  },
  coins: {
    title: 'eFootball Coins',
    emptyLabel: 'No coin packages are currently available.',
    path: '/coins',
  },
  player: {
    title: 'Players & Offers',
    emptyLabel: 'No player offers are currently available.',
    path: '/players',
  },
};

export function CoinsPacksCategoryPage({
  category,
  onBack,
  onOpenAdmin,
  isExternalOrderModalOpen = false,
  onRequirePurchaseAuth,
  pendingPurchase = null,
  onConsumePendingPurchase,
}: CoinsPacksCategoryPageProps) {
  const { user, isTrainingStaff } = useAuth();
  const { t } = useCustomerI18n();
  const expectedRoute = getCategoryRouteForType(category);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [settings, setSettings] = useState<StoreSettingsBundle>(
    DEFAULT_SETTINGS_BUNDLE
  );
  const [selectedPlatform, setSelectedPlatform] = useState<StorePlatform>(
    () =>
      pendingPurchase && pendingPurchase.route === expectedRoute
        ? pendingPurchase.platform
        : 'android'
  );
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderTrackerOpen, setOrderTrackerOpen] = useState(false);
  const [resumeOrderRef, setResumeOrderRef] = useState<string | null>(null);
  const [resumeOrderStep, setResumeOrderStep] =
    useState<PersistedOrderStep | null>(null);
  const [preloadedOrderBundle, setPreloadedOrderBundle] =
    useState<CustomerOrderBundle | null>(null);
  const [waitingPaymentOrderRef, setWaitingPaymentOrderRef] = useState<
    string | null
  >(null);
  const [selectedProduct, setSelectedProduct] = useState<StoreProduct | null>(
    null
  );
  const [restoredPurchaseDraft, setRestoredPurchaseDraft] =
    useState<PurchaseModalDraft | null>(null);
  const consumedPurchaseIdRef = useRef<string | null>(null);
  const [hasOpenedPurchaseModal, setHasOpenedPurchaseModal] = useState(false);
  const [hasOpenedWaitingModal, setHasOpenedWaitingModal] = useState(false);
  const [hasOpenedOrderTracker, setHasOpenedOrderTracker] = useState(false);

  useEffect(() => {
    if (selectedProduct) setHasOpenedPurchaseModal(true);
  }, [selectedProduct]);

  useEffect(() => {
    if (waitingPaymentOrderRef) setHasOpenedWaitingModal(true);
  }, [waitingPaymentOrderRef]);

  useEffect(() => {
    if (orderTrackerOpen) setHasOpenedOrderTracker(true);
  }, [orderTrackerOpen]);

  const isAnyOrderModalOpen =
    orderTrackerOpen ||
    Boolean(selectedProduct) ||
    Boolean(waitingPaymentOrderRef) ||
    Boolean(isExternalOrderModalOpen);

  const { activeOrder } = useActiveResumableOrder({
    userId: user?.id ?? null,
    isModalOpen: isAnyOrderModalOpen,
  });

  const handleResumeActiveOrder = useCallback(() => {
    if (!activeOrder) return;
    const nextRef = activeOrder.orderRef;
    const nextStep: PersistedOrderStep = 'queue';
    markOrderSelectedInUi(user?.id ?? null, nextRef, nextStep);
    setOrdersModalOpenSession(user?.id ?? null, true);
    setPreloadedOrderBundle(null);
    setResumeOrderStep(nextStep);
    setResumeOrderRef(nextRef);
    setOrderTrackerOpen(true);
  }, [activeOrder, user?.id]);

  const meta = CATEGORY_META[category];
  const localizedEmptyLabel =
    category === 'discount'
      ? t('storeCategoryDiscountEmpty')
      : category === 'coins'
        ? t('storeCategoryCoinsEmpty')
        : t('storeCategoryPlayerEmpty');
  const activePlatform: StorePlatform = settings.store_settings.ios_enabled
    ? selectedPlatform
    : 'android';

  useEffect(() => {
    const matched = matchPendingPurchaseForHost({
      intent: pendingPurchase,
      expectedRoute,
      isAuthenticated: Boolean(user),
      consumedIntentId: consumedPurchaseIdRef.current,
    });
    if (!matched) return;

    consumedPurchaseIdRef.current = matched.id;
    setSelectedPlatform(matched.platform);
    setRestoredPurchaseDraft(toPurchaseModalDraft(matched));
    setSelectedProduct(matched.product);
    onConsumePendingPurchase?.(matched.id);
  }, [user, pendingPurchase, expectedRoute, onConsumePendingPurchase]);

  const handleSelectProduct = useCallback(
    (product: StoreProduct) => {
      if (!user) {
        if (onRequirePurchaseAuth) {
          onRequirePurchaseAuth({
            product,
            route: expectedRoute,
            platform: activePlatform,
          });
        }
        return;
      }
      setRestoredPurchaseDraft(null);
      setSelectedProduct(product);
    },
    [user, onRequirePurchaseAuth, expectedRoute, activePlatform]
  );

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
        const cfg = await getStoreSettings();
        setSettings(cfg);
        const targetPlatform: StorePlatform = cfg.store_settings.ios_enabled
          ? selectedPlatform
          : 'android';
        if (!cfg.store_settings.ios_enabled && selectedPlatform !== 'android') {
          setSelectedPlatform('android');
        }

        const data = await getStoreProducts({
          platform: targetPlatform,
          productType: category,
          includeInactive: false,
        });
        setProducts(data);
      } catch (err) {
        setError(
          toReadableStoreError(
            err,
            t('storeCategoryLoadFailed', { category: meta.title.toLowerCase() })
          )
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [category, meta.title, selectedPlatform, t]
  );

  useEffect(() => {
    void loadCategoryProducts(false);
  }, [loadCategoryProducts]);

  useEffect(() => {
    const unsubscribeProducts = subscribeToStoreProducts(() => {
      void loadCategoryProducts(true);
    });
    const unsubscribeSettings = subscribeToStoreSettings(() => {
      void getStoreSettings()
        .then((cfg) => {
          setSettings(cfg);
          if (!cfg.store_settings.ios_enabled && selectedPlatform !== 'android') {
            setSelectedPlatform('android');
          }
        })
        .catch(() => {});
    });
    return () => {
      unsubscribeProducts();
      unsubscribeSettings();
    };
  }, [loadCategoryProducts, selectedPlatform]);

  useEffect(() => {
    setDynamicJsonLd(
      buildStoreProductListJsonLd(category, products, meta.path)
    );
    return () => {
      setDynamicJsonLd(null);
    };
  }, [category, products, meta.path]);

  return (
    <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-4">
      {/* Header with Back Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-black/[0.06] px-3 py-2.5">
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
            ) : (
              <User className="w-4 h-4 text-[#D90429] shrink-0" />
            )}
            <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate">
              {meta.title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {settings.store_settings.ios_enabled ? (
            <div className="inline-flex rounded-lg bg-[#F3F4F6] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setSelectedPlatform('android')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  activePlatform === 'android'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280]'
                }`}
              >
                Android
              </button>
              <button
                type="button"
                onClick={() => setSelectedPlatform('ios')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  activePlatform === 'ios'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280]'
                }`}
              >
                iOS
              </button>
            </div>
          ) : (
            <span className="px-2.5 py-1 rounded-lg bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
              Android
            </span>
          )}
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
        <div className="grid grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <div
              key={idx}
              className="h-40 sm:h-44 rounded-xl bg-white border border-black/[0.06] animate-pulse"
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
          <p className="text-sm text-[#6B7280]">{localizedEmptyLabel}</p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors"
          >
            Back to Coins &amp; Player
          </button>
        </div>
      ) : (
        <div
          className={`grid grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5 ${
            activeOrder && !isAnyOrderModalOpen ? 'pb-16 md:pb-14' : ''
          }`}
        >
          {products.map((product) => (
            <StoreProductCard
              key={product.id}
              product={product}
              onSelect={handleSelectProduct}
            />
          ))}
        </div>
      )}

      <OrderResumeBar
        activeOrder={activeOrder}
        hidden={isAnyOrderModalOpen}
        onResume={handleResumeActiveOrder}
      />

      {(hasOpenedPurchaseModal ||
        hasOpenedWaitingModal ||
        hasOpenedOrderTracker) && (
        <Suspense fallback={<ModalLoadingFallback />}>
          {hasOpenedPurchaseModal && (
            <StorePurchaseModal
              product={selectedProduct}
              settings={settings}
              restoredDraft={restoredPurchaseDraft}
              onRequireAuth={(draft) => {
                setSelectedProduct(null);
                onRequirePurchaseAuth?.({
                  product: draft.product,
                  route: expectedRoute,
                  platform: activePlatform,
                  step: draft.step,
                  walletId: draft.walletId,
                  senderPhone: draft.senderPhone,
                });
              }}
              onClose={() => {
                setSelectedProduct(null);
                setRestoredPurchaseDraft(null);
              }}
              onOrderCreated={(paymentRequestId) => {
                markOrderSelectedInUi(user?.id ?? null, paymentRequestId, 'queue');
                setSelectedProduct(null);
                setRestoredPurchaseDraft(null);
                setWaitingPaymentOrderRef(paymentRequestId);
              }}
            />
          )}

          {hasOpenedWaitingModal && (
            <PaymentVerificationWaitingModal
              open={Boolean(waitingPaymentOrderRef)}
              orderRef={waitingPaymentOrderRef}
              onAdvanceToOrder={(nextRef, nextBundle) => {
                const targetStep: PersistedOrderStep =
                  !nextBundle.shipping_order &&
                  nextBundle.payment_request.status === 'rejected'
                    ? 'resubmit'
                    : 'queue';
                markOrderSelectedInUi(user?.id ?? null, nextRef, targetStep);
                setOrdersModalOpenSession(user?.id ?? null, true);
                setWaitingPaymentOrderRef(null);
                setPreloadedOrderBundle(nextBundle);
                setResumeOrderStep(targetStep);
                setResumeOrderRef(nextRef);
                setOrderTrackerOpen(true);
              }}
              onClose={() => setWaitingPaymentOrderRef(null)}
            />
          )}

          {hasOpenedOrderTracker && (
            <CustomerOrderTrackingModal
              open={orderTrackerOpen}
              onClose={() => {
                setOrderTrackerOpen(false);
                setResumeOrderRef(null);
                setResumeOrderStep(null);
                setPreloadedOrderBundle(null);
                setOrdersModalOpenSession(user?.id ?? null, false);
              }}
              products={products}
              settings={settings}
              initialOrderRef={resumeOrderRef}
              initialOrderStep={resumeOrderStep}
              initialBundle={preloadedOrderBundle}
            />
          )}
        </Suspense>
      )}
    </div>
  );
}
