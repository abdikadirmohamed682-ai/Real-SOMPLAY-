import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw, WifiOff } from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { PaymentVerificationQueuePanel } from '../components/dashboard/PaymentVerificationQueuePanel';
import { RefundRequestsPanel } from '../components/dashboard/RefundRequestsPanel';
import { ShippingOrdersPanel } from '../components/dashboard/ShippingOrdersPanel';
import { StoreProductsManagerPanel } from '../components/dashboard/StoreProductsManagerPanel';
import { SupportTicketsPanel } from '../components/dashboard/SupportTicketsPanel';
import { useAuth } from '../context/AuthContext';
import { useDashboardI18n } from '../context/LanguageContext';
import {
  createCoalescedAsyncRunner,
  subscribeToRealtimeCatchUp,
  subscribeToRealtimeConnectionState,
  type RealtimeConnectionState,
} from '../services/dashboardRealtime';
import {
  getStoreProducts,
  subscribeToStoreProducts,
  toReadableStoreError,
} from '../services/storeProducts';
import type { StoreProduct } from '../types/database';

interface CoinsPacksAdminPageProps {
  onBack: () => void;
}

export function CoinsPacksAdminPage({ onBack }: CoinsPacksAdminPageProps) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();
  const { dir, td } = useDashboardI18n(isAdmin ? 'admin' : 'employee');
  const hasStaffAccess = Boolean(user) && (isAdmin || isEmployee) && isStaffActive;
  const perms = profile?.staff_permissions;
  const canPayment = Boolean(isAdmin || perms?.can_verify_payment === true);
  const canShipping = Boolean(
    isAdmin ||
      perms?.can_handle_shipping === true ||
      perms?.can_complete_order === true ||
      perms?.can_verify_email === true ||
      perms?.can_verify_code === true
  );
  const canRefunds = Boolean(isAdmin);
  const canSupport = Boolean(isAdmin || perms?.can_handle_support === true);
  const canManageProducts = Boolean(
    isAdmin || perms?.can_manage_products === true
  );
  const canManageImages = Boolean(
    isAdmin ||
      perms?.can_manage_products === true ||
      perms?.manage_product_images === true
  );
  const canProductsTab = canManageProducts || canManageImages;

  const [adminTab, setAdminTab] = useState<'orders' | 'products'>('orders');
  const [orderQueueTab, setOrderQueueTab] = useState<
    'payment' | 'shipping' | 'refunds' | 'support' | 'legacy'
  >(() =>
    canPayment
      ? 'payment'
      : canShipping
        ? 'shipping'
        : canRefunds
          ? 'refunds'
          : canSupport
            ? 'support'
            : 'legacy'
  );
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realtimeState, setRealtimeState] =
    useState<RealtimeConnectionState>('connected');

  const loadProductsRaw = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await getStoreProducts({ includeInactive: true, force: true });
      setProducts(data);
    } catch (err) {
      setError(
        toReadableStoreError(err, td('coinsErrLoadProducts'))
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, [td]);

  const silentProductsRunnerRef = useRef<ReturnType<
    typeof createCoalescedAsyncRunner
  > | null>(null);
  const loadProductsRef = useRef(loadProductsRaw);
  loadProductsRef.current = loadProductsRaw;

  if (!silentProductsRunnerRef.current) {
    silentProductsRunnerRef.current = createCoalescedAsyncRunner(() =>
      loadProductsRef.current(true)
    );
  }

  useEffect(() => {
    const runner = silentProductsRunnerRef.current;
    return () => runner?.cancel();
  }, []);

  const loadProducts = useCallback(
    () => loadProductsRaw(false),
    [loadProductsRaw]
  );

  useEffect(() => {
    if (!hasStaffAccess) return;
    const unsubConn = subscribeToRealtimeConnectionState(setRealtimeState);
    const unsubProducts = canProductsTab
      ? subscribeToStoreProducts(() => {
          void silentProductsRunnerRef.current?.trigger();
        })
      : () => {};
    const unsubCatchUp = canProductsTab
      ? subscribeToRealtimeCatchUp(() => {
          void silentProductsRunnerRef.current?.trigger();
        })
      : () => {};
    return () => {
      unsubConn();
      unsubProducts();
      unsubCatchUp();
    };
  }, [hasStaffAccess, canProductsTab]);

  useEffect(() => {
    if (hasStaffAccess && canProductsTab) {
      void loadProductsRaw(false);
    } else {
      setLoading(false);
    }
  }, [hasStaffAccess, canProductsTab, loadProductsRaw]);

  if (!hasStaffAccess || !user) {
    return (
      <div dir={dir} className="w-full flex-1 flex flex-col px-3 md:px-0 py-6">
        <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-3">
          <h1 className="font-display text-lg font-bold text-[#111827]">
            {td('coinsUnauthorizedTitle')}
          </h1>
          <p className="text-sm text-[#6B7280]">
            {td('coinsUnauthorizedBody')}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[42px] px-5 rounded-xl bg-[#D90429] text-white text-sm font-semibold"
          >
            {td('coinsBackStore')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      dir={dir}
      className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-black/[0.06] px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={td('coinsBackStore')}
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center transition-colors shrink-0"
          >
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
          </button>
          <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate">
            {td('coinsManageTitle')}
          </h1>
        </div>

        <button
          type="button"
          onClick={() => void loadProductsRaw(false)}
          className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{td('refresh')}</span>
        </button>
      </div>

      {(realtimeState === 'reconnecting' || realtimeState === 'offline') && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 flex items-center gap-2"
        >
          {realtimeState === 'offline' ? (
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          )}
          <span>
            {realtimeState === 'offline'
              ? td('coinsOfflineBanner')
              : td('coinsReconnectingBanner')}
          </span>
        </div>
      )}

      {/* Staff Section Switcher: Orders | Products (Products gated by Admin or product/image staff permissions) */}
      {canProductsTab ? (
        <div className="grid grid-cols-2 bg-[#F1F3F5] rounded-xl p-1 border border-black/[0.06]">
          <button
            type="button"
            onClick={() => setAdminTab('orders')}
            className={`min-h-[38px] rounded-lg font-display text-xs sm:text-sm font-bold transition-colors ${
              adminTab === 'orders'
                ? 'bg-white text-[#D90429] shadow-[0_1px_3px_rgba(0,0,0,0.06)]'
                : 'text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            {td('coinsTabOrders')}
          </button>
          <button
            type="button"
            onClick={() => setAdminTab('products')}
            className={`min-h-[38px] rounded-lg font-display text-xs sm:text-sm font-bold transition-colors ${
              adminTab === 'products'
                ? 'bg-white text-[#D90429] shadow-[0_1px_3px_rgba(0,0,0,0.06)]'
                : 'text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            {td('coinsTabProducts')}
          </button>
        </div>
      ) : null}

      {adminTab === 'orders' || !canProductsTab ? (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {canPayment && (
              <button
                type="button"
                onClick={() => setOrderQueueTab('payment')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                  orderQueueTab === 'payment'
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                {td('coinsTabPayment')}
              </button>
            )}
            {canShipping && (
              <button
                type="button"
                onClick={() => setOrderQueueTab('shipping')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                  orderQueueTab === 'shipping'
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                {td('coinsTabShipping')}
              </button>
            )}
            {canRefunds && (
              <button
                type="button"
                onClick={() => setOrderQueueTab('refunds')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                  orderQueueTab === 'refunds'
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                {td('coinsTabRefund')}
              </button>
            )}
            {canSupport && (
              <button
                type="button"
                onClick={() => setOrderQueueTab('support')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                  orderQueueTab === 'support'
                    ? 'bg-[#D90429] text-white border-[#D90429]'
                    : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
                }`}
              >
                {td('coinsTabSupport')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOrderQueueTab('legacy')}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                orderQueueTab === 'legacy'
                  ? 'bg-[#111827] text-white border-[#111827]'
                  : 'bg-white text-[#374151] border-black/[0.08] hover:bg-[#F3F4F6]'
              }`}
            >
              {td('coinsTabLegacy')}
            </button>
          </div>

          {orderQueueTab === 'payment' && canPayment && (
            <PaymentVerificationQueuePanel
              isAdmin={isAdmin}
              permissions={profile?.staff_permissions}
            />
          )}
          {orderQueueTab === 'shipping' && canShipping && (
            <ShippingOrdersPanel
              isAdmin={isAdmin}
              currentUserId={user.id}
              permissions={profile?.staff_permissions}
              externalProducts={
                canProductsTab && !loading ? products : undefined
              }
            />
          )}
          {orderQueueTab === 'refunds' && isAdmin && canRefunds && (
            <RefundRequestsPanel
              isAdmin={isAdmin}
              currentUserId={user.id}
              permissions={profile?.staff_permissions}
            />
          )}
          {orderQueueTab === 'support' && canSupport && (
            <SupportTicketsPanel
              isAdmin={isAdmin}
              currentUserId={user.id}
              permissions={profile?.staff_permissions}
            />
          )}
          {orderQueueTab === 'legacy' && (
            <StoreOrdersStaffPanel
              isAdmin={isAdmin}
              currentUserId={user.id}
              permissions={profile?.staff_permissions}
            />
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              {error}
            </div>
          )}
          <StoreProductsManagerPanel
            userId={user.id}
            isAdmin={isAdmin}
            canManageProducts={canManageProducts}
            canManageImages={canManageImages}
            canDeleteProducts={isAdmin}
            products={products}
            loading={loading}
            mode="combined"
            onProductsMutated={loadProducts}
          />
        </div>
      )}
    </div>
  );
}
