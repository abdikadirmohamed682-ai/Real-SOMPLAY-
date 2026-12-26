import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  Coins,
  Crop,
  Image as ImageIcon,
  Info,
  Loader2,
  Package,
  Pencil,
  Plus,
  Tag,
  Trash2,
  User,
} from 'lucide-react';
import { StoreProductCard } from '../coins/StoreProductCard';
import { ModalLoadingFallback } from '../LoadingFallback';
import type { CropConfirmResult, CropState } from '../SquareImageCropModal';
import { useDashboardI18n } from '../../context/LanguageContext';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';

const SquareImageCropModal = lazy(() =>
  import('../SquareImageCropModal').then((m) => ({
    default: m.SquareImageCropModal,
  }))
);
import {
  removeStoreProductImageByUrl,
  uploadStoreProductImage,
} from '../../services/storage';
import {
  calculateDiscountPercentage,
  createStoreProduct,
  deleteStoreProduct,
  formatUsdPrice,
  toReadableStoreError,
  updateStoreProduct,
  type StoreProductInput,
} from '../../services/storeProducts';
import type {
  StorePlatform,
  StoreProduct,
  StoreProductType,
} from '../../types/database';

interface StoreProductsManagerPanelProps {
  userId: string;
  isAdmin: boolean;
  canManageProducts: boolean;
  canManageImages: boolean;
  canDeleteProducts: boolean;
  products: StoreProduct[];
  loading?: boolean;
  mode?: 'combined' | 'split';
  splitView?: 'list' | 'form';
  onSplitViewChange?: (view: 'list' | 'form') => void;
  resetFormTrigger?: number;
  onProductsMutated: () => Promise<void> | void;
}

const EMPTY_PRODUCT_FORM = {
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

async function fetchImageUrlAsFile(url: string): Promise<File> {
  const cleanUrl = url.trim();
  const response = await fetch(cleanUrl, { mode: 'cors' });
  if (!response.ok) {
    throw new Error(`Image could not be loaded (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) {
    throw new Error('The URL did not return a supported image file.');
  }
  const ext =
    blob.type === 'image/png'
      ? 'png'
      : blob.type === 'image/webp'
        ? 'webp'
        : blob.type === 'image/gif'
          ? 'gif'
          : 'jpg';
  return new File([blob], `existing-product-image.${ext}`, {
    type: blob.type || 'image/jpeg',
  });
}

export function StoreProductsManagerPanel({
  userId,
  isAdmin,
  canManageProducts,
  canManageImages,
  canDeleteProducts,
  products,
  loading = false,
  mode = 'combined',
  splitView = 'list',
  onSplitViewChange,
  resetFormTrigger = 0,
  onProductsMutated,
}: StoreProductsManagerPanelProps) {
  const { td } = useDashboardI18n();
  const [productFilter, setProductFilter] = useState<'all' | StoreProductType>(
    'all'
  );
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [editingOriginalImageUrl, setEditingOriginalImageUrl] = useState('');
  const [productForm, setProductForm] = useState(EMPTY_PRODUCT_FORM);
  const [savingProduct, setSavingProduct] = useState(false);
  const [uploadingProductImg, setUploadingProductImg] = useState(false);
  const [preparingCrop, setPreparingCrop] = useState(false);
  const [productImgPreviewFailed, setProductImgPreviewFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>(
    {}
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cropper modal state
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropTargetFile, setCropTargetFile] = useState<File | null>(null);
  const [cropInitialState, setCropInitialState] = useState<CropState | null>(
    null
  );
  const [rawSourceFile, setRawSourceFile] = useState<File | null>(null);
  const [lastCropState, setLastCropState] = useState<CropState | null>(null);

  const productFileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const tempProductImgUrlsRef = useRef<string[]>([]);
  const lastResetTriggerRef = useRef<number>(resetFormTrigger);

  useEffect(() => {
    setFailedThumbIds({});
  }, [products]);

  useEffect(() => {
    if (resetFormTrigger === lastResetTriggerRef.current) return;
    lastResetTriggerRef.current = resetFormTrigger;
    setEditingProductId(null);
    setEditingOriginalImageUrl('');
    tempProductImgUrlsRef.current = [];
    setRawSourceFile(null);
    setLastCropState(null);
    setProductImgPreviewFailed(false);
    setProductForm(EMPTY_PRODUCT_FORM);
    setError(null);
    setNotice(null);
  }, [resetFormTrigger]);

  const showList = mode === 'combined' || splitView === 'list';
  const showForm = mode === 'combined' || splitView === 'form';
  const isImageOnlyMode = canManageImages && !canManageProducts && !isAdmin;

  const visibleProducts =
    productFilter === 'all'
      ? products
      : products.filter((p) => p.product_type === productFilter);

  const previewProduct: StoreProduct = useMemo(() => {
    const parsedCurrent =
      productForm.current_price.trim() !== '' &&
      Number.isFinite(Number(productForm.current_price))
        ? Math.max(0, Number(productForm.current_price))
        : 0;
    const parsedOriginal =
      productForm.original_price.trim() !== '' &&
      Number.isFinite(Number(productForm.original_price))
        ? Math.max(0, Number(productForm.original_price))
        : null;
    const parsedCoin =
      productForm.coin_amount.trim() !== '' &&
      Number.isFinite(Number(productForm.coin_amount))
        ? Math.max(1, Math.floor(Number(productForm.coin_amount)))
        : null;

    return {
      id: editingProductId ?? 'preview-product',
      name: productForm.name.trim() || 'Sample Product',
      description: productForm.description.trim(),
      product_type: productForm.product_type,
      platform: productForm.platform,
      image_url: productForm.image_url.trim(),
      coin_amount: parsedCoin,
      original_price: parsedOriginal,
      current_price: parsedCurrent,
      discount_percentage: null,
      is_active: productForm.is_active,
      display_order: 0,
      created_by: userId,
      created_at: '',
      updated_at: '',
    };
  }, [editingProductId, productForm, userId]);

  const resetFormState = () => {
    setEditingProductId(null);
    setEditingOriginalImageUrl('');
    tempProductImgUrlsRef.current = [];
    setRawSourceFile(null);
    setLastCropState(null);
    setProductImgPreviewFailed(false);
    setProductForm(EMPTY_PRODUCT_FORM);
    setError(null);
  };

  const startEditProduct = (product: StoreProduct) => {
    setEditingProductId(product.id);
    setEditingOriginalImageUrl(product.image_url);
    tempProductImgUrlsRef.current = [];
    setRawSourceFile(null);
    setLastCropState(null);
    setProductImgPreviewFailed(false);
    setProductForm({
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
    if (mode === 'split') {
      onSplitViewChange?.('form');
      window.setTimeout(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }, 40);
    } else {
      window.setTimeout(() => {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const handleSelectProductImage = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canManageImages) return;

    if (!file.type.startsWith('image/')) {
      setError(td('prodErrImageType'));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError(td('prodErrImageSize'));
      return;
    }

    setError(null);
    setNotice(null);
    setCropTargetFile(file);
    setCropInitialState(null);
    setCropModalOpen(true);
  };

  const handleAdjustExistingCrop = async () => {
    if (!canManageImages || preparingCrop || uploadingProductImg) return;
    setError(null);
    setNotice(null);

    if (rawSourceFile) {
      setCropTargetFile(rawSourceFile);
      setCropInitialState(lastCropState);
      setCropModalOpen(true);
      return;
    }

    const currentUrl = productForm.image_url.trim();
    if (!currentUrl) return;

    setPreparingCrop(true);
    try {
      const existingFile = await fetchImageUrlAsFile(currentUrl);
      setRawSourceFile(existingFile);
      setLastCropState(null);
      setCropTargetFile(existingFile);
      setCropInitialState(null);
      setCropModalOpen(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} ${td('prodErrCropOpenFailed')}`
          : td('prodErrCropOpenFailed')
      );
    } finally {
      setPreparingCrop(false);
    }
  };

  const handleConfirmCrop = async (result: CropConfirmResult) => {
    const sourceForState = cropTargetFile;
    setCropModalOpen(false);
    setCropTargetFile(null);
    setCropInitialState(null);
    URL.revokeObjectURL(result.previewUrl);

    if (!canManageImages) return;

    setUploadingProductImg(true);
    setError(null);
    setNotice(null);
    setProductImgPreviewFailed(false);
    try {
      const url = await uploadStoreProductImage(userId, result.croppedFile);
      if (sourceForState) {
        setRawSourceFile(sourceForState);
      }
      setLastCropState(result.cropState);
      tempProductImgUrlsRef.current.push(url);
      setProductForm((prev) => ({ ...prev, image_url: url }));
      setNotice(
        canManageProducts || isAdmin
          ? td('prodNoticeCroppedWithSave')
          : td('prodNoticeCropped')
      );
    } catch (err) {
      setError(toReadableStoreError(err, td('prodErrUploadFailed')));
    } finally {
      setUploadingProductImg(false);
    }
  };

  const handleCancelCrop = () => {
    setCropModalOpen(false);
    setCropTargetFile(null);
    setCropInitialState(null);
  };

  const handleRemoveProductImage = () => {
    setProductImgPreviewFailed(false);
    setRawSourceFile(null);
    setLastCropState(null);
    setError(null);
    setProductForm((f) => ({ ...f, image_url: '' }));
    setNotice(td('prodNoticeImageCleared'));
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

  const handleSubmitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageProducts && !isAdmin) {
      setError(td('prodErrNoCreatePerm'));
      return;
    }
    setSavingProduct(true);
    setError(null);
    setNotice(null);
    try {
      const cleanName = productForm.name.trim();
      if (!cleanName) {
        throw new Error(td('prodErrNameRequired'));
      }
      if (cleanName.length > 120) {
        throw new Error(td('prodErrNameMax'));
      }

      const currentPriceNum = Number(productForm.current_price);
      if (!Number.isFinite(currentPriceNum) || currentPriceNum < 0) {
        throw new Error(td('prodErrPriceValid'));
      }

      const originalPriceNum =
        productForm.original_price.trim() !== ''
          ? Number(productForm.original_price)
          : null;
      if (
        originalPriceNum !== null &&
        (!Number.isFinite(originalPriceNum) || originalPriceNum < 0)
      ) {
        throw new Error(td('prodErrOrigPriceValid'));
      }

      const coinAmountNum =
        productForm.coin_amount.trim() !== ''
          ? Math.floor(Number(productForm.coin_amount))
          : null;
      if (
        coinAmountNum !== null &&
        (!Number.isFinite(coinAmountNum) || coinAmountNum <= 0)
      ) {
        throw new Error(td('prodErrCoinWhole'));
      }

      const discountPctNum =
        productForm.discount_percentage.trim() !== ''
          ? Number(productForm.discount_percentage)
          : calculateDiscountPercentage(originalPriceNum, currentPriceNum);
      if (
        discountPctNum !== null &&
        (!Number.isFinite(discountPctNum) ||
          discountPctNum < 0 ||
          discountPctNum > 100)
      ) {
        throw new Error(td('prodErrDiscountRange'));
      }

      const displayOrderRaw = productForm.display_order.trim();
      const displayOrderNum =
        displayOrderRaw === '' ? 0 : Math.floor(Number(displayOrderRaw));
      if (!Number.isFinite(displayOrderNum)) {
        throw new Error(td('prodErrDisplayOrderInt'));
      }

      const cleanImageUrl = productForm.image_url.trim();
      if (cleanImageUrl && !/^(https?:\/\/|\/(?!\/))/i.test(cleanImageUrl)) {
        throw new Error(td('prodErrImageUrlPrefix'));
      }

      const payload: StoreProductInput = {
        name: cleanName,
        description: productForm.description.trim(),
        product_type: productForm.product_type,
        platform: productForm.platform,
        image_url: cleanImageUrl,
        coin_amount: coinAmountNum,
        original_price: originalPriceNum,
        current_price: currentPriceNum,
        discount_percentage: discountPctNum,
        is_active: productForm.is_active,
        display_order: displayOrderNum,
      };

      const wasEditingId = editingProductId;
      const previousImageUrl = editingOriginalImageUrl.trim();
      const savedProduct = wasEditingId
        ? await updateStoreProduct(wasEditingId, payload)
        : await createStoreProduct(userId, payload);

      const cleanupWarnings: string[] = [];
      const urlsToCleanup = new Set<string>();
      if (
        wasEditingId &&
        previousImageUrl &&
        previousImageUrl !== savedProduct.image_url.trim()
      ) {
        urlsToCleanup.add(previousImageUrl);
      }
      for (const tempUrl of tempProductImgUrlsRef.current) {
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

      resetFormState();
      await onProductsMutated();
      if (mode === 'split') {
        onSplitViewChange?.('list');
      }
      setNotice(
        wasEditingId
          ? td('prodNoticeUpdatedShort')
          : td('prodNoticeAdded')
      );
      if (cleanupWarnings.length > 0) {
        setError(cleanupWarnings.join(' '));
      }
    } catch (err) {
      setError(toReadableStoreError(err, td('prodErrSaveFailed')));
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProductActive = async (product: StoreProduct) => {
    if (!canManageProducts && !isAdmin) return;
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
      await onProductsMutated();
      setNotice(
        !product.is_active
          ? td('prodNoticeMarkedActive', { name: product.name })
          : td('prodNoticeMarkedInactive', { name: product.name })
      );
    } catch (err) {
      setError(toReadableStoreError(err, td('prodErrToggleStatus')));
    }
  };

  const handleDeleteProduct = async (product: StoreProduct) => {
    if (!canDeleteProducts) return;
    setError(null);
    setNotice(null);
    try {
      await deleteStoreProduct(product.id);
      if (editingProductId === product.id) {
        resetFormState();
      }
      const storageWarning = await cleanupUnusedProductImage(
        product.image_url,
        product.id
      );
      await onProductsMutated();
      setNotice(td('prodNoticeDeleted', { name: product.name }));
      if (storageWarning) {
        setError(storageWarning);
      }
    } catch (err) {
      setError(toReadableStoreError(err, td('prodErrDeleteFailed')));
    }
  };

  return (
    <div className="space-y-4">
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

      {isImageOnlyMode && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2 text-xs text-amber-900">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <span>{td('prodImageOnlyBanner')}</span>
        </div>
      )}

      {showForm && (
        <form
          ref={formRef}
          onSubmit={(e) => void handleSubmitProduct(e)}
          className="bg-white rounded-2xl border border-black/[0.06] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              {editingProductId ? 'Edit Product' : 'Add New Product'}
            </h2>
            {editingProductId && (
              <button
                type="button"
                onClick={() => {
                  resetFormState();
                  if (mode === 'split') {
                    onSplitViewChange?.('list');
                  }
                }}
                className="text-xs font-semibold text-[#6B7280] hover:text-[#111827]"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Product Name
              </label>
              <input
                type="text"
                enterKeyHint="next"
                required
                disabled={!canManageProducts && !isAdmin}
                value={productForm.name}
                onChange={(e) =>
                  setProductForm((f) => ({ ...f, name: e.target.value }))
                }
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    scopeEl: e.currentTarget.form,
                  })
                }
                placeholder={td('prodPlaceholderNameExample')}
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">Category</label>
              <select
                disabled={!canManageProducts && !isAdmin}
                value={productForm.product_type}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    product_type: e.target.value as StoreProductType,
                  }))
                }
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] bg-white text-base sm:text-xs disabled:bg-[#F9FAFB]"
              >
                <option value="discount">Discount</option>
                <option value="coins">Coins</option>
                <option value="player">Player</option>
                {productForm.product_type === 'packs' && (
                  <option value="packs" disabled>
                    Legacy (choose Discount, Coins, or Player)
                  </option>
                )}
              </select>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="font-semibold text-[#374151]">
                Description
              </label>
              <textarea
                rows={2}
                disabled={!canManageProducts && !isAdmin}
                value={productForm.description}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    description: e.target.value,
                  }))
                }
                placeholder={td('prodPlaceholderOptionalDesc')}
                className="w-full p-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Price (USD)
              </label>
              <input
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.01"
                min="0"
                required
                disabled={!canManageProducts && !isAdmin}
                value={productForm.current_price}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    current_price: e.target.value,
                  }))
                }
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    scopeEl: e.currentTarget.form,
                  })
                }
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Original Price (for Discount strikethrough)
              </label>
              <input
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.01"
                min="0"
                disabled={!canManageProducts && !isAdmin}
                value={productForm.original_price}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    original_price: e.target.value,
                  }))
                }
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    scopeEl: e.currentTarget.form,
                  })
                }
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">Platform</label>
              <select
                disabled={!canManageProducts && !isAdmin}
                value={productForm.platform}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    platform: e.target.value as StorePlatform,
                  }))
                }
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] bg-white text-base sm:text-xs disabled:bg-[#F9FAFB]"
              >
                <option value="android">Android</option>
                <option value="ios">iOS</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Coin Amount (optional)
              </label>
              <input
                type="number"
                inputMode="numeric"
                enterKeyHint="next"
                min="1"
                disabled={!canManageProducts && !isAdmin}
                value={productForm.coin_amount}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    coin_amount: e.target.value,
                  }))
                }
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    scopeEl: e.currentTarget.form,
                  })
                }
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Display Order
              </label>
              <input
                type="number"
                inputMode="numeric"
                enterKeyHint="next"
                step="1"
                disabled={!canManageProducts && !isAdmin}
                value={productForm.display_order}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    display_order: e.target.value,
                  }))
                }
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    scopeEl: e.currentTarget.form,
                  })
                }
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Discount % (auto if blank)
              </label>
              <input
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.01"
                min="0"
                max="100"
                disabled={!canManageProducts && !isAdmin}
                value={productForm.discount_percentage}
                onChange={(e) =>
                  setProductForm((f) => ({
                    ...f,
                    discount_percentage: e.target.value,
                  }))
                }
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    scopeEl: e.currentTarget.form,
                  })
                }
                placeholder="Auto"
                className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F9FAFB]"
              />
            </div>

            {/* Product Image Upload, Crop & Live Customer Card Preview */}
            <div className="space-y-2.5 sm:col-span-2 pt-1">
              <label className="font-semibold text-[#374151] block">
                Product Image (1:1 Edge-to-Edge Card Framing)
              </label>

              <div className="rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3 flex flex-col sm:flex-row items-start gap-4">
                {/* Live Customer Card Preview */}
                <div className="w-[min(136px,100%)] shrink-0 mx-auto sm:mx-0 space-y-1.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#6B7280] text-center">
                    Live Card Preview
                  </p>
                  <StoreProductCard product={previewProduct} />
                </div>

                {/* Upload, Crop & URL Controls */}
                <div className="flex-1 min-w-0 w-full space-y-2.5">
                  <p className="text-[11px] text-[#6B7280] leading-relaxed">
                    {td('prodImageCropGuide')}
                  </p>

                  <input
                    ref={productFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleSelectProductImage}
                    className="hidden"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        !canManageImages ||
                        uploadingProductImg ||
                        preparingCrop ||
                        savingProduct
                      }
                      onClick={() => productFileRef.current?.click()}
                      className="min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {uploadingProductImg ? (
                        <Loader2 className="w-4 h-4 text-[#D90429] animate-spin" />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-[#D90429]" />
                      )}
                      <span>
                        {uploadingProductImg
                          ? 'Uploading...'
                          : productForm.image_url.trim()
                            ? 'Replace Image'
                            : 'Upload Image'}
                      </span>
                    </button>

                    {productForm.image_url.trim() && canManageImages && (
                      <button
                        type="button"
                        disabled={
                          uploadingProductImg || preparingCrop || savingProduct
                        }
                        onClick={() => void handleAdjustExistingCrop()}
                        className="min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {preparingCrop ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D90429]" />
                        ) : (
                          <Crop className="w-3.5 h-3.5 text-[#D90429]" />
                        )}
                        <span>
                          {preparingCrop ? 'Loading...' : 'Adjust Crop'}
                        </span>
                      </button>
                    )}

                    {productForm.image_url.trim() && canManageImages && (
                      <button
                        type="button"
                        disabled={
                          uploadingProductImg || preparingCrop || savingProduct
                        }
                        onClick={handleRemoveProductImage}
                        className="min-h-[38px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Image</span>
                      </button>
                    )}
                  </div>

                  <input
                    type="url"
                    inputMode="url"
                    enterKeyHint="done"
                    disabled={!canManageImages}
                    value={productForm.image_url}
                    onChange={(e) => {
                      setProductImgPreviewFailed(false);
                      setRawSourceFile(null);
                      setLastCropState(null);
                      setProductForm((f) => ({
                        ...f,
                        image_url: e.target.value,
                      }));
                    }}
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                        onSubmitLast: () => {
                          if (canManageProducts || isAdmin) {
                            formRef.current?.requestSubmit();
                          }
                        },
                      })
                    }
                    placeholder={td('webPasteImageUrlPlaceholder')}
                    className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white text-base sm:text-xs disabled:bg-[#F3F4F6]"
                  />

                  {productImgPreviewFailed && productForm.image_url.trim() && (
                    <p className="text-[11px] text-[#B91C1C]">
                      {td('prodImageUrlLoadError')}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 pt-1 sm:col-span-2">
              <label className="inline-flex items-center gap-2 font-semibold text-[#374151] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManageProducts && !isAdmin}
                  checked={productForm.is_active}
                  onChange={(e) =>
                    setProductForm((f) => ({
                      ...f,
                      is_active: e.target.checked,
                    }))
                  }
                  className="accent-[#D90429]"
                />
                <span>Active (Visible in Store)</span>
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="submit"
              disabled={
                (!canManageProducts && !isAdmin) ||
                savingProduct ||
                uploadingProductImg ||
                preparingCrop
              }
              className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {savingProduct && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {editingProductId ? 'Update Product' : 'Create Product'}
              </span>
            </button>
            {editingProductId && (
              <button
                type="button"
                onClick={() => {
                  resetFormState();
                  if (mode === 'split') {
                    onSplitViewChange?.('list');
                  }
                }}
                className="min-h-[42px] px-4 rounded-xl border border-black/[0.1] text-xs font-semibold text-[#374151]"
              >
                Cancel Edit
              </button>
            )}
          </div>
        </form>
      )}

      {showList && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl border border-black/[0.06] p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['discount', 'Discount'],
                  ['coins', 'Coins'],
                  ['player', 'Player'],
                ] as Array<['all' | StoreProductType, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProductFilter(key)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                    productFilter === key
                      ? 'bg-[#D90429] text-white'
                      : 'bg-[#F3F4F6] text-[#374151]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'split' && (canManageProducts || isAdmin) && (
              <button
                type="button"
                onClick={() => {
                  resetFormState();
                  onSplitViewChange?.('form');
                }}
                className="min-h-[40px] sm:min-h-[36px] px-3.5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Product</span>
              </button>
            )}
          </div>

          {loading ? (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center text-xs text-[#6B7280]">
              {td('prodLoadingList')}
            </div>
          ) : visibleProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-black/[0.08] p-8 text-center text-xs text-[#6B7280]">
              {td('prodEmptyCategory')}
            </div>
          ) : (
            <div className="space-y-2">
              {visibleProducts.map((p) => (
                <div
                  key={p.id}
                  className="bg-white rounded-2xl border border-black/[0.08] p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3"
                >
                  {canManageProducts || canManageImages || isAdmin ? (
                    <button
                      type="button"
                      onClick={() => startEditProduct(p)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-start rounded-xl hover:bg-[#F9FAFB] -m-1 p-1 transition-colors cursor-pointer"
                    >
                      <div className="w-12 h-12 rounded-xl bg-[#F8F9FA] border border-black/[0.05] flex items-center justify-center shrink-0 overflow-hidden">
                        {p.image_url && !failedThumbIds[p.id] ? (
                          <img
                            src={p.image_url}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedThumbIds((prev) => ({
                                ...prev,
                                [p.id]: true,
                              }))
                            }
                            className="w-full h-full object-cover block"
                          />
                        ) : p.product_type === 'discount' ? (
                          <Tag className="w-5 h-5 text-[#D90429]" />
                        ) : p.product_type === 'coins' ? (
                          <Coins className="w-5 h-5 text-[#D90429]" />
                        ) : p.product_type === 'packs' ? (
                          <Package className="w-5 h-5 text-[#D90429]" />
                        ) : (
                          <User className="w-5 h-5 text-[#D90429]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-[#111827] truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] text-[#6B7280] capitalize">
                          {p.product_type} · {p.platform} ·{' '}
                          <span className="font-bold text-[#D90429]">
                            {formatUsdPrice(p.current_price)}
                          </span>
                        </p>
                      </div>
                    </button>
                  ) : (
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-xl bg-[#F8F9FA] border border-black/[0.05] flex items-center justify-center shrink-0 overflow-hidden">
                        {p.image_url && !failedThumbIds[p.id] ? (
                          <img
                            src={p.image_url}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedThumbIds((prev) => ({
                                ...prev,
                                [p.id]: true,
                              }))
                            }
                            className="w-full h-full object-cover block"
                          />
                        ) : p.product_type === 'discount' ? (
                          <Tag className="w-5 h-5 text-[#D90429]" />
                        ) : p.product_type === 'coins' ? (
                          <Coins className="w-5 h-5 text-[#D90429]" />
                        ) : p.product_type === 'packs' ? (
                          <Package className="w-5 h-5 text-[#D90429]" />
                        ) : (
                          <User className="w-5 h-5 text-[#D90429]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-display text-sm font-bold text-[#111827] truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] text-[#6B7280] capitalize">
                          {p.product_type} · {p.platform} ·{' '}
                          <span className="font-bold text-[#D90429]">
                            {formatUsdPrice(p.current_price)}
                          </span>
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 shrink-0">
                    {(canManageProducts || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => void handleToggleProductActive(p)}
                        className={`min-h-[40px] sm:min-h-[34px] px-3 rounded-xl text-[11px] font-bold border transition-colors ${
                          p.is_active
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-gray-100 text-gray-600 border-gray-200'
                        }`}
                      >
                        {p.is_active ? 'Active' : 'Inactive'}
                      </button>
                    )}
                    {(canManageProducts || canManageImages || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => startEditProduct(p)}
                        aria-label={`Edit ${p.name}`}
                        className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-black/[0.1] flex items-center justify-center text-[#374151] hover:bg-[#F3F4F6] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDeleteProducts && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteProduct(p)}
                        aria-label={`Delete ${p.name}`}
                        className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-red-200 flex items-center justify-center text-[#B91C1C] hover:bg-red-50 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {cropModalOpen && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <SquareImageCropModal
            open={cropModalOpen}
            sourceFile={cropTargetFile}
            initialState={cropInitialState}
            title={td('prodCropAdjustTitle')}
            subtitle={td('prodCropFixedSubtitle')}
            confirmLabel={td('prodCropConfirmBtn')}
            defaultOutputName="somplay-product"
            onCancel={handleCancelCrop}
            onConfirm={(res) => void handleConfirmCrop(res)}
          />
        </Suspense>
      )}
    </div>
  );
}
