import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Coins,
  Image as ImageIcon,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
  User,
} from 'lucide-react';
import { StoreOrdersStaffPanel } from '../components/coins/StoreOrdersStaffPanel';
import { PaymentVerificationQueuePanel } from '../components/dashboard/PaymentVerificationQueuePanel';
import { RefundRequestsPanel } from '../components/dashboard/RefundRequestsPanel';
import { ShippingOrdersPanel } from '../components/dashboard/ShippingOrdersPanel';
import { SupportTicketsPanel } from '../components/dashboard/SupportTicketsPanel';
import { useAuth } from '../context/AuthContext';
import {
  removeStoreProductImageByUrl,
  uploadStoreProductImage,
} from '../services/storage';
import {
  calculateDiscountPercentage,
  createStoreProduct,
  deleteStoreProduct,
  formatUsdPrice,
  getStoreProducts,
  toReadableStoreError,
  updateStoreProduct,
  type StoreProductInput,
} from '../services/storeProducts';
import type {
  StorePlatform,
  StoreProduct,
  StoreProductType,
} from '../types/database';

interface CoinsPacksAdminPageProps {
  onBack: () => void;
}

const EMPTY_FORM = {
  name: '',
  description: '',
  product_type: 'coins' as StoreProductType,
  platform: 'android' as StorePlatform,
  image_url: '',
  coin_amount: '',
  original_price: '',
  current_price: '',
  discount_percentage: '',
  is_active: true,
  display_order: '0',
};

export function CoinsPacksAdminPage({ onBack }: CoinsPacksAdminPageProps) {
  const { user, profile, isAdmin, isEmployee, isStaffActive } = useAuth();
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
  const canRefunds = Boolean(
    isAdmin ||
      perms?.can_review_refund === true ||
      perms?.can_handle_refund === true ||
      perms?.can_confirm_refund === true
  );
  const canSupport = Boolean(isAdmin || perms?.can_handle_support === true);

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
  const [filterType, setFilterType] = useState<'all' | StoreProductType>('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imagePreviewFailed, setImagePreviewFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>(
    {}
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginalImageUrl, setEditingOriginalImageUrl] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tempImgUrlsRef = useRef<string[]>([]);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getStoreProducts({ includeInactive: true });
      setProducts(data);
      setFailedThumbIds({});
    } catch (err) {
      setError(
        toReadableStoreError(err, 'Unable to load store products.')
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasStaffAccess && isAdmin) {
      void loadProducts();
    } else {
      setLoading(false);
    }
  }, [hasStaffAccess, isAdmin, loadProducts]);

  if (!hasStaffAccess || !user) {
    return (
      <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-6">
        <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-3">
          <h1 className="font-display text-lg font-bold text-[#111827]">
            Staff Access Required
          </h1>
          <p className="text-sm text-[#6B7280]">
            Only authorized SOMPLAY administrators and employees can manage
            Coins &amp; Packs products.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="min-h-[42px] px-5 rounded-xl bg-[#D90429] text-white text-sm font-semibold"
          >
            Back to Coins &amp; Packs
          </button>
        </div>
      </div>
    );
  }

  const resetForm = () => {
    setEditingId(null);
    setEditingOriginalImageUrl('');
    tempImgUrlsRef.current = [];
    setImagePreviewFailed(false);
    setForm(EMPTY_FORM);
    setError(null);
  };

  const startEdit = (product: StoreProduct) => {
    setEditingId(product.id);
    setEditingOriginalImageUrl(product.image_url);
    tempImgUrlsRef.current = [];
    setImagePreviewFailed(false);
    setForm({
      name: product.name,
      description: product.description ?? '',
      product_type: product.product_type,
      platform: product.platform,
      image_url: product.image_url,
      coin_amount:
        product.coin_amount !== null ? String(product.coin_amount) : '',
      original_price:
        product.original_price !== null ? String(product.original_price) : '',
      current_price: String(product.current_price),
      discount_percentage:
        product.discount_percentage !== null
          ? String(product.discount_percentage)
          : '',
      is_active: product.is_active,
      display_order: String(product.display_order),
    });
    setError(null);
    setNotice(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    setError(null);
    setNotice(null);
    setImagePreviewFailed(false);
    try {
      const publicUrl = await uploadStoreProductImage(user.id, file);
      tempImgUrlsRef.current.push(publicUrl);
      setForm((prev) => ({ ...prev, image_url: publicUrl }));
      setNotice('Product image uploaded. Save changes to apply.');
    } catch (err) {
      setError(
        toReadableStoreError(err, 'Unable to upload product image.')
      );
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleRemoveFormImage = () => {
    setImagePreviewFailed(false);
    setError(null);
    setForm((p) => ({ ...p, image_url: '' }));
    setNotice('Product image cleared. Save changes to confirm.');
  };

  const cleanupUnusedProductImage = async (
    imageUrl: string,
    excludeProductId?: string
  ): Promise<string | null> => {
    const cleanUrl = imageUrl.trim();
    if (!cleanUrl) return null;
    const stillReferenced = products.some(
      (p) => p.id !== excludeProductId && p.image_url.trim() === cleanUrl
    );
    if (stillReferenced) return null;
    try {
      await removeStoreProductImageByUrl(cleanUrl);
      return null;
    } catch (storageErr) {
      return `Old product image could not be removed from Storage: ${toReadableStoreError(storageErr, 'Storage deletion failed.')}`;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const cleanName = form.name.trim();
      if (!cleanName) {
        throw new Error('Product name is required.');
      }
      if (cleanName.length > 120) {
        throw new Error('Product name must be 120 characters or fewer.');
      }

      const currentPriceNum = Number(form.current_price);
      if (!Number.isFinite(currentPriceNum) || currentPriceNum < 0) {
        throw new Error('Enter a valid current price in USD.');
      }

      const originalPriceNum =
        form.original_price.trim() !== '' ? Number(form.original_price) : null;
      if (
        originalPriceNum !== null &&
        (!Number.isFinite(originalPriceNum) || originalPriceNum < 0)
      ) {
        throw new Error('Enter a valid original price.');
      }

      const coinAmountNum =
        form.coin_amount.trim() !== ''
          ? Math.floor(Number(form.coin_amount))
          : null;
      if (
        coinAmountNum !== null &&
        (!Number.isFinite(coinAmountNum) || coinAmountNum <= 0)
      ) {
        throw new Error('Coin amount must be a positive number.');
      }

      const discountPctNum: number | null =
        form.discount_percentage.trim() !== ''
          ? Number(form.discount_percentage)
          : calculateDiscountPercentage(originalPriceNum, currentPriceNum);

      if (
        discountPctNum !== null &&
        (!Number.isFinite(discountPctNum) ||
          discountPctNum < 0 ||
          discountPctNum > 100)
      ) {
        throw new Error('Discount percentage must be between 0 and 100.');
      }

      const displayOrderRaw = form.display_order.trim();
      const displayOrderNum =
        displayOrderRaw === '' ? 0 : Math.floor(Number(displayOrderRaw));
      if (!Number.isFinite(displayOrderNum)) {
        throw new Error('Display order must be a valid integer.');
      }

      const cleanImageUrl = form.image_url.trim();
      if (cleanImageUrl && !/^(https?:\/\/|\/(?!\/))/i.test(cleanImageUrl)) {
        throw new Error(
          'Product image URL must start with https://, http://, or /.'
        );
      }

      const payload: StoreProductInput = {
        name: cleanName,
        description: form.description.trim(),
        product_type: form.product_type,
        platform: form.platform,
        image_url: cleanImageUrl,
        coin_amount: coinAmountNum,
        original_price: originalPriceNum,
        current_price: currentPriceNum,
        discount_percentage: discountPctNum,
        is_active: form.is_active,
        display_order: displayOrderNum,
      };

      const wasEditingId = editingId;
      const previousImageUrl = editingOriginalImageUrl.trim();
      const savedProduct = wasEditingId
        ? await updateStoreProduct(wasEditingId, payload)
        : await createStoreProduct(user.id, payload);

      const cleanupWarnings: string[] = [];
      const urlsToCleanup = new Set<string>();
      if (
        wasEditingId &&
        previousImageUrl &&
        previousImageUrl !== savedProduct.image_url.trim()
      ) {
        urlsToCleanup.add(previousImageUrl);
      }
      for (const tempUrl of tempImgUrlsRef.current) {
        const cleanTemp = tempUrl.trim();
        if (cleanTemp && cleanTemp !== savedProduct.image_url.trim()) {
          urlsToCleanup.add(cleanTemp);
        }
      }
      for (const oldUrl of urlsToCleanup) {
        const warning = await cleanupUnusedProductImage(
          oldUrl,
          savedProduct.id
        );
        if (warning) cleanupWarnings.push(warning);
      }

      resetForm();
      await loadProducts();
      setNotice(wasEditingId ? 'Product updated.' : 'Product created.');
      if (cleanupWarnings.length > 0) {
        setError(cleanupWarnings.join(' '));
      }
    } catch (err) {
      setError(
        toReadableStoreError(err, 'Unable to save store product.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (product: StoreProduct) => {
    setError(null);
    setNotice(null);
    try {
      await updateStoreProduct(product.id, {
        name: product.name,
        description: product.description,
        product_type: product.product_type,
        platform: product.platform,
        image_url: product.image_url,
        coin_amount: product.coin_amount,
        original_price: product.original_price,
        current_price: product.current_price,
        discount_percentage: product.discount_percentage,
        is_active: !product.is_active,
        display_order: product.display_order,
      });
      await loadProducts();
      setNotice(
        `"${product.name}" marked ${!product.is_active ? 'Active' : 'Inactive'}.`
      );
    } catch (err) {
      setError(
        toReadableStoreError(err, 'Unable to update product status.')
      );
    }
  };

  const handleDelete = async (product: StoreProduct) => {
    setError(null);
    setNotice(null);
    try {
      await deleteStoreProduct(product.id);
      if (editingId === product.id) resetForm();
      const storageWarning = await cleanupUnusedProductImage(
        product.image_url,
        product.id
      );
      await loadProducts();
      setNotice(`Deleted "${product.name}".`);
      if (storageWarning) {
        setError(storageWarning);
      }
    } catch (err) {
      setError(toReadableStoreError(err, 'Unable to delete product.'));
    }
  };

  const visibleProducts =
    filterType === 'all'
      ? products
      : products.filter((p) => p.product_type === filterType);

  return (
    <div className="w-full flex-1 flex flex-col px-3 md:px-0 py-3.5 md:py-5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 bg-white rounded-2xl border border-black/[0.06] px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Coins & Packs"
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center transition-colors shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-display text-base sm:text-lg font-bold text-[#111827] truncate">
            Manage Coins &amp; Packs
          </h1>
        </div>

        <button
          type="button"
          onClick={() => void loadProducts()}
          className="min-h-[36px] px-3 rounded-xl border border-black/[0.08] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Staff Section Switcher: Orders | Products (Products Admin-only) */}
      {isAdmin ? (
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
            Customer Orders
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
            Manage Products
          </button>
        </div>
      ) : null}

      {adminTab === 'orders' || !isAdmin ? (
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
                Payment Queue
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
                Shipping Queue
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
                Refund Requests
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
                Support Tickets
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
              Legacy Archive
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
            />
          )}
          {orderQueueTab === 'refunds' && canRefunds && (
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
        <>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800"
        >
          {notice}
        </div>
      )}

      {/* Create / Edit Product Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white rounded-2xl border border-black/[0.06] p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-bold text-[#111827] flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#D90429]" />
            <span>{editingId ? 'Edit Product' : 'Add Product'}</span>
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-[#6B7280] hover:text-[#111827]"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Product Name
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. 550 Coins or Epic Pack"
              className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Section
              </label>
              <select
                value={form.product_type}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    product_type: e.target.value as StoreProductType,
                  }))
                }
                className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
              >
                <option value="discount">Discount</option>
                <option value="coins">Coins</option>
                <option value="player">Player</option>
                {form.product_type === 'packs' && (
                  <option value="packs" disabled>
                    Legacy (choose Discount, Coins, or Player)
                  </option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Platform
              </label>
              <select
                value={form.platform}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    platform: e.target.value as StorePlatform,
                  }))
                }
                className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] bg-white text-sm text-[#111827]"
              >
                <option value="android">Android</option>
                <option value="ios">iOS</option>
              </select>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Description (optional)
            </label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) =>
                setForm((p) => ({ ...p, description: e.target.value }))
              }
              placeholder="Optional product description..."
              className="w-full p-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Current Price (USD)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={form.current_price}
              onChange={(e) =>
                setForm((p) => ({ ...p, current_price: e.target.value }))
              }
              placeholder="4.99"
              className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Coin Amount (optional)
            </label>
            <input
              type="number"
              min="1"
              step="1"
              value={form.coin_amount}
              onChange={(e) =>
                setForm((p) => ({ ...p, coin_amount: e.target.value }))
              }
              placeholder="550"
              className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Original Price (USD, optional)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.original_price}
              onChange={(e) =>
                setForm((p) => ({ ...p, original_price: e.target.value }))
              }
              placeholder="9.99"
              className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Discount % (auto if blank)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={form.discount_percentage}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    discount_percentage: e.target.value,
                  }))
                }
                placeholder="Auto"
                className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Display Order
              </label>
              <input
                type="number"
                step="1"
                value={form.display_order}
                onChange={(e) =>
                  setForm((p) => ({ ...p, display_order: e.target.value }))
                }
                className="w-full min-h-[42px] px-3 rounded-xl border border-black/[0.12] text-sm text-[#111827]"
              />
            </div>
          </div>
        </div>

        {/* Image Upload */}
        <div className="space-y-2">
          <label className="block text-xs font-medium text-[#374151]">
            Product Image
          </label>
          <div className="flex flex-wrap items-center gap-3">
            {form.image_url.trim() && (
              <div className="w-14 h-14 rounded-xl border border-black/[0.08] bg-[#F8F9FA] flex items-center justify-center overflow-hidden shrink-0">
                {!imagePreviewFailed ? (
                  <img
                    src={form.image_url}
                    alt="Product preview"
                    onError={() => setImagePreviewFailed(true)}
                    className="w-full h-full object-contain p-1"
                  />
                ) : (
                  <span className="text-[10px] text-[#B91C1C] text-center px-1">
                    Preview failed
                  </span>
                )}
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => void handleImageUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingImage || saving}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F8F9FA] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <ImageIcon className="w-4 h-4 text-[#D90429]" />
              <span>
                {uploadingImage
                  ? 'Uploading...'
                  : form.image_url.trim()
                    ? 'Replace Image'
                    : 'Upload Image'}
              </span>
            </button>
            {form.image_url.trim() && (
              <button
                type="button"
                disabled={uploadingImage || saving}
                onClick={handleRemoveFormImage}
                className="min-h-[40px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Image</span>
              </button>
            )}
            <input
              type="url"
              value={form.image_url}
              onChange={(e) => {
                setImagePreviewFailed(false);
                setForm((p) => ({ ...p, image_url: e.target.value }));
              }}
              placeholder="Or paste image URL"
              className="flex-1 min-w-[180px] min-h-[40px] px-3 rounded-xl border border-black/[0.12] text-xs text-[#111827]"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) =>
                setForm((p) => ({ ...p, is_active: e.target.checked }))
              }
              className="rounded border-black/20 text-[#D90429] focus:ring-[#D90429]"
            />
            <span>Active (visible to users)</span>
          </label>

          <button
            type="submit"
            disabled={saving || uploadingImage}
            className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white font-display font-semibold text-sm transition-colors disabled:opacity-50"
          >
            {saving
              ? 'Saving...'
              : editingId
                ? 'Save Changes'
                : 'Add Product'}
          </button>
        </div>
      </form>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
        {(
          [
            ['all', 'All'],
            ['discount', 'Discount'],
            ['coins', 'Coins'],
            ['player', 'Player'],
          ] as Array<['all' | StoreProductType, string]>
        ).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilterType(tab)}
            className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold transition-colors shrink-0 ${
              filterType === tab
                ? 'bg-[#111827] text-white'
                : 'bg-white border border-black/[0.08] text-[#4B5563] hover:text-[#111827]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Product List */}
      <div className="bg-white rounded-2xl border border-black/[0.06] divide-y divide-black/[0.06]">
        {loading ? (
          <div className="p-6 text-center text-xs text-[#6B7280]">
            Loading products...
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#6B7280]">
            No products found in this category yet.
          </div>
        ) : (
          visibleProducts.map((product) => (
            <div
              key={product.id}
              className="p-3.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl bg-[#F8F9FA] border border-black/[0.06] flex items-center justify-center shrink-0 overflow-hidden">
                  {product.image_url && !failedThumbIds[product.id] ? (
                    <img
                      src={product.image_url}
                      alt={product.name}
                      onError={() =>
                        setFailedThumbIds((prev) => ({
                          ...prev,
                          [product.id]: true,
                        }))
                      }
                      className="w-full h-full object-contain p-1"
                    />
                  ) : product.product_type === 'discount' ? (
                    <Tag className="w-5 h-5 text-[#D90429]" />
                  ) : product.product_type === 'coins' ? (
                    <Coins className="w-5 h-5 text-[#D90429]" />
                  ) : product.product_type === 'player' ? (
                    <User className="w-5 h-5 text-[#D90429]" />
                  ) : (
                    <Package className="w-5 h-5 text-[#D90429]" />
                  )}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-display text-sm font-bold text-[#111827] truncate">
                      {product.name}
                    </p>
                    <span className="px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[10px] font-semibold uppercase text-[#4B5563]">
                      {product.product_type}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[10px] font-semibold uppercase text-[#4B5563]">
                      {product.platform}
                    </span>
                    {!product.is_active && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-[10px] font-semibold text-amber-800">
                        Inactive
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    {formatUsdPrice(product.current_price)}
                    {product.original_price !== null &&
                    product.original_price > product.current_price
                      ? ` (was ${formatUsdPrice(product.original_price)})`
                      : ''}
                    {product.discount_percentage !== null &&
                    product.discount_percentage > 0
                      ? ` · -${Math.round(product.discount_percentage)}%`
                      : ''}
                    {` · Order #${product.display_order}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleToggleActive(product)}
                  className="min-h-[34px] px-2.5 rounded-lg border border-black/[0.1] text-[11px] font-semibold text-[#374151] hover:bg-[#F3F4F6]"
                >
                  {product.is_active ? 'Disable' : 'Enable'}
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(product)}
                  aria-label={`Edit ${product.name}`}
                  className="min-h-[34px] min-w-[34px] rounded-lg border border-black/[0.1] text-[#374151] hover:bg-[#F3F4F6] flex items-center justify-center"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(product)}
                  aria-label={`Delete ${product.name}`}
                  className="min-h-[34px] min-w-[34px] rounded-lg border border-red-200 text-[#B91C1C] hover:bg-red-50 flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
        </>
      )}
    </div>
  );
}
