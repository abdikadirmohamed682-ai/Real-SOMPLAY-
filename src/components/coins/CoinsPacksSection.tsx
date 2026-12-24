import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Coins,
  Info,
  RefreshCw,
  ShieldCheck,
  Tag,
  User,
} from 'lucide-react';
import { ModalLoadingFallback } from '../LoadingFallback';
import { useAuth } from '../../context/AuthContext';
import { useCustomerI18n } from '../../context/LanguageContext';
import { useActiveResumableOrder } from '../../hooks/useActiveResumableOrder';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  formatBadgeCount,
} from '../../services/staffNotifications';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getStoreSettings,
  recordUniqueDailyVisit,
  subscribeToStoreSettings,
} from '../../services/storeManagement';
import type { CustomerOrderBundle } from '../../services/customerOrders';
import {
  markOrderSelectedInUi,
  setOrdersModalOpenSession,
  type PersistedOrderStep,
} from '../../services/orderUiPersistence';
import {
  getStoreProducts,
  subscribeToStoreProducts,
  toReadableStoreError,
} from '../../services/storeProducts';
import type {
  StorePlatform,
  StoreProduct,
  StoreSettingsBundle,
} from '../../types/database';
import { OrderResumeBar } from './OrderResumeBar';
import { StoreProductCard } from './StoreProductCard';
import {
  matchPendingPurchaseForHost,
  toPurchaseModalDraft,
  type PendingPurchaseIntent,
  type PurchaseDraftStep,
  type PurchaseHostRoute,
  type PurchaseModalDraft,
} from '../../lib/purchaseIntent';
import type { WalletId } from '../../services/storeOrders';

const CustomerOrderTrackingModal = lazy(() =>
  import('./CustomerOrderTrackingModal').then((m) => ({
    default: m.CustomerOrderTrackingModal,
  }))
);
const PaymentVerificationWaitingModal = lazy(() =>
  import('./OrderFlowSubModals').then((m) => ({
    default: m.PaymentVerificationWaitingModal,
  }))
);
const StorePurchaseModal = lazy(() =>
  import('./StorePurchaseModal').then((m) => ({
    default: m.StorePurchaseModal,
  }))
);

export interface PurchaseAuthRequestInput {
  product: StoreProduct;
  route: PurchaseHostRoute;
  platform: StorePlatform;
  step?: PurchaseDraftStep;
  walletId?: WalletId;
  senderPhone?: string;
}

interface CoinsPacksSectionProps {
  onOpenCategory?: (category: 'discount' | 'coins' | 'player') => void;
  onOpenAdmin: () => void;
  onOpenEmployeeDashboard?: () => void;
  staffUnreadCount?: number;
  isExternalOrderModalOpen?: boolean;
  externalSettings?: StoreSettingsBundle;
  onRefreshSettings?: (options?: {
    force?: boolean;
  }) => Promise<StoreSettingsBundle | null | void>;
  isActive?: boolean;
  onRequirePurchaseAuth?: (input: PurchaseAuthRequestInput) => void;
  pendingPurchase?: PendingPurchaseIntent | null;
  onConsumePendingPurchase?: (intentId: string) => void;
}

function AndroidLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M17.523 15.341a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5m-11.046 0a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5m11.405-6.02 1.997-3.459a.416.416 0 0 0-.152-.567.416.416 0 0 0-.568.152l-2.022 3.503a12.13 12.13 0 0 0-5.137-1.132c-1.855 0-3.597.409-5.137 1.132L4.841 5.447a.416.416 0 0 0-.568-.152.416.416 0 0 0-.152.567l1.997 3.459C2.688 11.186.343 14.658 0 18.761h24c-.344-4.103-2.688-7.575-6.118-9.44" />
    </svg>
  );
}

function AppleLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.06.62-2.72 1.4-.58.68-1.1 1.78-.96 2.84 1.04.08 2.09-.52 2.72-1.3" />
    </svg>
  );
}

export function CoinsPacksSection({
  onOpenCategory,
  onOpenAdmin,
  onOpenEmployeeDashboard,
  staffUnreadCount = 0,
  isExternalOrderModalOpen = false,
  externalSettings,
  onRefreshSettings,
  isActive = true,
  onRequirePurchaseAuth,
  pendingPurchase = null,
  onConsumePendingPurchase,
}: CoinsPacksSectionProps) {
  const { user, isAdmin, isEmployee } = useAuth();
  const { t } = useCustomerI18n();
  const staffBadgeText = formatBadgeCount(staffUnreadCount);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [internalSettings, setInternalSettings] = useState<StoreSettingsBundle>(
    DEFAULT_SETTINGS_BUNDLE
  );
  const hasExternalSettings = externalSettings !== undefined;
  const settings = externalSettings ?? internalSettings;
  const [selectedPlatform, setSelectedPlatform] =
    useState<StorePlatform>('android');
  const userChosePlatformRef = useRef(false);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<StoreProduct | null>(
    null
  );
  const [restoredPurchaseDraft, setRestoredPurchaseDraft] =
    useState<PurchaseModalDraft | null>(null);
  const consumedPurchaseIdRef = useRef<string | null>(null);
  const [orderTrackerOpen, setOrderTrackerOpen] = useState(false);
  const [resumeOrderRef, setResumeOrderRef] = useState<string | null>(null);
  const [resumeOrderStep, setResumeOrderStep] =
    useState<PersistedOrderStep | null>(null);
  const [preloadedOrderBundle, setPreloadedOrderBundle] =
    useState<CustomerOrderBundle | null>(null);
  const [waitingPaymentOrderRef, setWaitingPaymentOrderRef] = useState<
    string | null
  >(null);
  const [hasOpenedPurchaseModal, setHasOpenedPurchaseModal] = useState(false);
  const [hasOpenedWaitingModal, setHasOpenedWaitingModal] = useState(false);
  const [hasOpenedOrderTracker, setHasOpenedOrderTracker] = useState(false);
  const lastFocusRefreshRef = useRef<number>(0);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const productsDirtyRef = useRef(false);
  const settingsDirtyRef = useRef(false);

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
    enabled: isActive,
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

  const applyPlatformFromSettings = useCallback((cfg: StoreSettingsBundle) => {
    if (!cfg.store_settings.ios_enabled) {
      setSelectedPlatform('android');
      userChosePlatformRef.current = false;
    } else if (!userChosePlatformRef.current) {
      setSelectedPlatform(cfg.store_settings.default_platform);
    }
  }, []);

  const applySettings = useCallback(
    (cfg: StoreSettingsBundle) => {
      setInternalSettings(cfg);
      applyPlatformFromSettings(cfg);
    },
    [applyPlatformFromSettings]
  );

  useEffect(() => {
    if (externalSettings) {
      applyPlatformFromSettings(externalSettings);
    }
  }, [externalSettings, applyPlatformFromSettings]);

  const loadProducts = useCallback(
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
        if (hasExternalSettings) {
          const data = await getStoreProducts({
            includeInactive: false,
          });
          setProducts(data);
        } else {
          const [data, cfg] = await Promise.all([
            getStoreProducts({
              includeInactive: false,
            }),
            getStoreSettings(),
          ]);
          setProducts(data);
          applySettings(cfg);
        }
      } catch (err) {
        setError(
          toReadableStoreError(err, t('storeProductsLoadFailed'))
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [applySettings, hasExternalSettings, t]
  );

  useEffect(() => {
    void loadProducts(false);
    void recordUniqueDailyVisit();
  }, [loadProducts]);

  useEffect(() => {
    const unsubProducts = subscribeToStoreProducts(() => {
      if (!isActiveRef.current) {
        productsDirtyRef.current = true;
        return;
      }
      void loadProducts(true);
    });
    const unsubSettings = hasExternalSettings
      ? null
      : subscribeToStoreSettings(() => {
          if (!isActiveRef.current) {
            settingsDirtyRef.current = true;
            return;
          }
          void getStoreSettings({ force: true }).then(applySettings);
        });
    const handleFocus = () => {
      if (!isActiveRef.current) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 10_000) return;
      lastFocusRefreshRef.current = now;
      if (onRefreshSettings) {
        void onRefreshSettings({ force: true });
      } else {
        void getStoreSettings({ force: true }).then(applySettings);
      }
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      unsubProducts();
      unsubSettings?.();
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadProducts, applySettings, hasExternalSettings, onRefreshSettings]);

  useEffect(() => {
    if (!isActive) return;
    if (productsDirtyRef.current) {
      productsDirtyRef.current = false;
      void loadProducts(true);
    }
    if (!hasExternalSettings && settingsDirtyRef.current) {
      settingsDirtyRef.current = false;
      void getStoreSettings({ force: true }).then(applySettings);
    }
  }, [isActive, hasExternalSettings, loadProducts, applySettings]);

  const webCopy = settings.website_content;
  const storeCfg = settings.store_settings;
  const activePlatform: StorePlatform = storeCfg.ios_enabled
    ? selectedPlatform
    : 'android';

  useEffect(() => {
    const matched = matchPendingPurchaseForHost({
      intent: pendingPurchase,
      expectedRoute: 'home',
      isAuthenticated: Boolean(user),
      consumedIntentId: consumedPurchaseIdRef.current,
    });
    if (!matched) return;

    consumedPurchaseIdRef.current = matched.id;
    userChosePlatformRef.current = true;
    setSelectedPlatform(matched.platform);
    setRestoredPurchaseDraft(toPurchaseModalDraft(matched));
    setSelectedProduct(matched.product);
    onConsumePendingPurchase?.(matched.id);
  }, [user, pendingPurchase, onConsumePendingPurchase]);

  const handleSelectProduct = useCallback(
    (product: StoreProduct) => {
      if (!user) {
        if (onRequirePurchaseAuth) {
          onRequirePurchaseAuth({
            product,
            route: 'home',
            platform: activePlatform,
          });
        }
        return;
      }
      setRestoredPurchaseDraft(null);
      setSelectedProduct(product);
    },
    [user, onRequirePurchaseAuth, activePlatform]
  );

  const platformProducts = useMemo(
    () => products.filter((p) => p.platform === activePlatform),
    [products, activePlatform]
  );

  const discountProducts = useMemo(
    () => platformProducts.filter((p) => p.product_type === 'discount'),
    [platformProducts]
  );
  const coinProducts = useMemo(
    () => platformProducts.filter((p) => p.product_type === 'coins'),
    [platformProducts]
  );
  const playerProducts = useMemo(
    () => platformProducts.filter((p) => p.product_type === 'player'),
    [platformProducts]
  );

  const supportNote = storeCfg.support_note.trim();

  return (
    <div className="flex-1 flex flex-col bg-white px-3 md:px-4 py-2.5 md:py-3 space-y-3.5">
      {/* Compact Platform Selector: Android | iOS (controlled by store_settings) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-0 grid grid-cols-2 bg-[#F1F3F5] rounded-xl p-1 border border-black/[0.06]">
          <button
            type="button"
            aria-pressed={activePlatform === 'android'}
            onClick={() => {
              userChosePlatformRef.current = true;
              setSelectedPlatform('android');
            }}
            className={`relative min-h-[38px] px-2 min-[360px]:px-3 rounded-lg font-display text-[13px] min-[360px]:text-[13.5px] flex items-center justify-center gap-1 min-[360px]:gap-1.5 transition-all ${
              activePlatform === 'android'
                ? 'bg-white text-[#111827] font-bold shadow-[0_1px_3px_rgba(0,0,0,0.06)]'
                : 'text-[#4B5563] font-semibold hover:text-[#111827]'
            }`}
          >
            <AndroidLogo className="w-4 h-4 text-[#68B82E] shrink-0" />
            <span>Android</span>
            {activePlatform === 'android' && (
              <span className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-[#D90429]" />
            )}
          </button>

          <button
            type="button"
            disabled={!storeCfg.ios_enabled}
            aria-disabled={!storeCfg.ios_enabled}
            aria-pressed={activePlatform === 'ios'}
            onClick={() => {
              if (!storeCfg.ios_enabled) return;
              userChosePlatformRef.current = true;
              setSelectedPlatform('ios');
            }}
            className={`relative min-h-[38px] px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
              !storeCfg.ios_enabled
                ? 'cursor-not-allowed select-none text-[#4B5563]'
                : activePlatform === 'ios'
                  ? 'bg-white text-[#111827] font-bold shadow-[0_1px_3px_rgba(0,0,0,0.06)]'
                  : 'text-[#4B5563] font-semibold hover:text-[#111827]'
            }`}
          >
            <AppleLogo className="w-3.5 h-3.5 text-[#111827] shrink-0" />
            <span className="font-display text-[13.5px]">iOS</span>
            {!storeCfg.ios_enabled && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#A3A3A3] text-white text-[9.5px] font-semibold whitespace-nowrap">
                {storeCfg.ios_coming_soon_label || 'Coming Soon'}
              </span>
            )}
            {activePlatform === 'ios' && storeCfg.ios_enabled && (
              <span className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-[#D90429]" />
            )}
          </button>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={onOpenAdmin}
            aria-label={
              staffBadgeText
                ? `Administrator Notification Center (${staffBadgeText} unread)`
                : 'Open Admin Dashboard'
            }
            className="min-h-[40px] px-3 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F8F9FA] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <ShieldCheck className="w-4 h-4 text-[#D90429]" />
            <span className="hidden sm:inline">Admin</span>
            {staffBadgeText && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center leading-none">
                {staffBadgeText}
              </span>
            )}
          </button>
        )}

        {isEmployee && onOpenEmployeeDashboard && (
          <button
            type="button"
            onClick={onOpenEmployeeDashboard}
            aria-label={
              staffBadgeText
                ? `Employee Notification Center (${staffBadgeText} unread)`
                : 'Open Employee Dashboard'
            }
            className="min-h-[40px] px-3 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F8F9FA] text-[#111827] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <Briefcase className="w-4 h-4 text-[#D90429]" />
            <span className="hidden sm:inline">Staff Desk</span>
            {staffBadgeText && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#D90429] text-white text-[10px] font-bold tabular-nums flex items-center justify-center leading-none">
                {staffBadgeText}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Store Support & Fulfillment Note (Configured in Admin Settings) */}
      {supportNote && (
        <div className="rounded-xl border border-black/[0.06] bg-[#FAFAFB] px-3 py-2 flex items-center gap-2 text-[11px] text-[#4B5563]">
          <Info className="w-3.5 h-3.5 text-[#D90429] shrink-0" />
          <span className="truncate sm:whitespace-normal">{supportNote}</span>
        </div>
      )}

      {/* Optional Website Editor Banner (Only shown if Admin configured one) */}
      {(webCopy.banner_title || webCopy.banner_image_url) && (
        <div className="rounded-xl border border-black/[0.06] bg-[#FAFAFB] overflow-hidden flex items-center gap-3 p-2.5">
          {webCopy.banner_image_url && (
            <img
              src={webCopy.banner_image_url}
              alt={webCopy.banner_title || 'Store promotion'}
              className="w-12 h-12 rounded-lg object-cover shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            {webCopy.banner_title && (
              <p className="font-display text-xs sm:text-sm font-bold text-[#111827] truncate">
                {webCopy.banner_title}
              </p>
            )}
            {webCopy.banner_subtitle && (
              <p className="text-[11px] text-[#6B7280] line-clamp-2">
                {webCopy.banner_subtitle}
              </p>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-3.5">
          {[0, 1, 2].map((sectionIdx) => (
            <div key={sectionIdx} className="space-y-1.5">
              <div className="h-4 w-24 rounded-md bg-black/[0.06] animate-pulse" />
              <div className="grid grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5">
                {[0, 1, 2, 3].map((cardIdx) => (
                  <div
                    key={cardIdx}
                    className="h-40 sm:h-44 rounded-xl bg-[#F8F9FA] border border-black/[0.06] animate-pulse"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="bg-[#FAFAFB] rounded-xl border border-black/[0.06] p-5 text-center space-y-2.5">
          <p className="text-sm text-[#B91C1C] font-medium">{error}</p>
          <button
            type="button"
            onClick={() => void loadProducts(false)}
            className="min-h-[38px] px-4 rounded-xl border border-black/[0.1] bg-white text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            <span>Retry</span>
          </button>
        </div>
      ) : (
        <div
          className={`space-y-3.5 ${
            activeOrder && !isAnyOrderModalOpen ? 'pb-16 md:pb-14' : 'pb-2'
          }`}
        >
          {/* 1. Discount Section */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-[#D90429] shrink-0" strokeWidth={2.25} />
                <h2 className="font-display text-[14.5px] sm:text-[15px] font-bold text-[#111827] tracking-[-0.01em]">
                  {webCopy.discount_heading || 'Discount'}
                </h2>
              </div>
              {onOpenCategory && discountProducts.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenCategory('discount')}
                  className="text-xs font-semibold text-[#D90429] hover:underline"
                >
                  View all
                </button>
              )}
            </div>

            {discountProducts.length === 0 ? (
              <div className="bg-[#FAFAFB] rounded-xl border border-black/[0.06] px-3 py-3.5 text-center text-xs text-[#6B7280]">
                {webCopy.discount_empty_text || t('storeDiscountEmpty')}
              </div>
            ) : (
              <div className="grid grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5">
                {discountProducts.map((product) => (
                  <StoreProductCard
                    key={product.id}
                    product={product}
                    onSelect={handleSelectProduct}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 2. Coins Section */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Coins className="w-4 h-4 text-[#D90429] shrink-0" strokeWidth={2.25} />
                <h2 className="font-display text-[14.5px] sm:text-[15px] font-bold text-[#111827] tracking-[-0.01em]">
                  {webCopy.coins_heading || 'Coins'}
                </h2>
              </div>
              {onOpenCategory && coinProducts.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenCategory('coins')}
                  className="text-xs font-semibold text-[#D90429] hover:underline"
                >
                  View all
                </button>
              )}
            </div>

            {coinProducts.length === 0 ? (
              <div className="bg-[#FAFAFB] rounded-xl border border-black/[0.06] px-3 py-3.5 text-center text-xs text-[#6B7280]">
                {webCopy.coins_empty_text || t('storeCoinsEmpty')}
              </div>
            ) : (
              <div className="grid grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5">
                {coinProducts.map((product) => (
                  <StoreProductCard
                    key={product.id}
                    product={product}
                    onSelect={handleSelectProduct}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 3. Player Section */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <User className="w-4 h-4 text-[#D90429] shrink-0" strokeWidth={2.25} />
                <h2 className="font-display text-[14.5px] sm:text-[15px] font-bold text-[#111827] tracking-[-0.01em]">
                  {webCopy.player_heading || 'Player'}
                </h2>
              </div>
              {onOpenCategory && playerProducts.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenCategory('player')}
                  className="text-xs font-semibold text-[#D90429] hover:underline"
                >
                  View all
                </button>
              )}
            </div>

            {playerProducts.length === 0 ? (
              <div className="bg-[#FAFAFB] rounded-xl border border-black/[0.06] px-3 py-3.5 text-center text-xs text-[#6B7280]">
                {webCopy.player_empty_text || t('storePlayerEmpty')}
              </div>
            ) : (
              <div className="grid grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-2.5">
                {playerProducts.map((product) => (
                  <StoreProductCard
                    key={product.id}
                    product={product}
                    onSelect={handleSelectProduct}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <OrderResumeBar
        activeOrder={activeOrder}
        hidden={isAnyOrderModalOpen}
        onResume={handleResumeActiveOrder}
      />

      {/* Unified PRQ -> SHP Checkout Modal */}
      {hasOpenedPurchaseModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <StorePurchaseModal
            product={selectedProduct}
            settings={settings}
            restoredDraft={restoredPurchaseDraft}
            onRequireAuth={(draft) => {
              setSelectedProduct(null);
              onRequirePurchaseAuth?.({
                product: draft.product,
                route: 'home',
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
        </Suspense>
      )}

      {hasOpenedWaitingModal && (
        <Suspense fallback={<ModalLoadingFallback />}>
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
        </Suspense>
      )}

      {/* Canonical Customer Order Tracking & Queue Flow */}
      {hasOpenedOrderTracker && (
        <Suspense fallback={<ModalLoadingFallback />}>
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
        </Suspense>
      )}
    </div>
  );
}
