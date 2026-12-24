import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Info,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDashboardI18n } from '../../context/LanguageContext';
import { CenteredOrderModal } from '../coins/CenteredOrderModal';
import { WhatsAppIcon } from '../coins/OrderFlowSubModals';
import { normalizeCheckoutFormConfig } from '../../lib/checkoutForm';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  removePaymentQrImage,
  removeStoreProductImageByUrl,
  uploadPaymentQrImage,
  uploadStoreProductImage,
} from '../../services/storage';
import {
  DEFAULT_WEBSITE_CONTENT,
  DEFAULT_WHATSAPP_SUPPORT_URL,
  buildWhatsAppSupportHref,
  getAdminStoreSettings,
  isValidWhatsAppSupportUrl,
  saveStoreSettings,
  toReadableStoreSettingsError,
} from '../../services/storeManagement';
import type {
  StorePlatform,
  StoreSettingsBundle,
  WalletSettingItem,
} from '../../types/database';

interface AdminWebsiteEditorPanelProps {
  mode: 'website_editor' | 'settings';
  userId: string;
  isAdmin?: boolean;
  settings: StoreSettingsBundle;
  settingsLoaded?: boolean;
  onSaved: (next: StoreSettingsBundle) => void;
}

export function AdminWebsiteEditorPanel({
  mode,
  userId,
  isAdmin: isAdminProp,
  settings,
  settingsLoaded = Boolean(settings.updated_at),
  onSaved,
}: AdminWebsiteEditorPanelProps) {
  const { isAdmin: authIsAdmin } = useAuth();
  const { td, locale } = useDashboardI18n('admin');
  const canManageSettings = isAdminProp ?? authIsAdmin;

  const [draft, setDraft] = useState<StoreSettingsBundle>(settings);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [bannerPreviewFailed, setBannerPreviewFailed] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [confirmingQrRemove, setConfirmingQrRemove] = useState(false);
  const [qrPreviewFailed, setQrPreviewFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
  const [whatsappModalUrl, setWhatsappModalUrl] = useState('');
  const [whatsappModalError, setWhatsappModalError] = useState<string | null>(
    null
  );
  const [savingWhatsappModal, setSavingWhatsappModal] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const qrFileRef = useRef<HTMLInputElement>(null);
  const tempQrPathsRef = useRef<string[]>([]);
  const tempBannerUrlsRef = useRef<string[]>([]);
  const lastAppliedSettingsRef = useRef<StoreSettingsBundle>(settings);

  useEffect(() => {
    const serializeEditable = (bundle: StoreSettingsBundle) =>
      JSON.stringify({
        store_settings: bundle.store_settings,
        payment_settings: bundle.payment_settings,
        website_content: bundle.website_content,
      });

    const baseline = lastAppliedSettingsRef.current;
    const isDirty = serializeEditable(draft) !== serializeEditable(baseline);
    const remoteUpdated =
      settings.updated_at !== baseline.updated_at ||
      serializeEditable(settings) !== serializeEditable(baseline);

    if (!isDirty) {
      lastAppliedSettingsRef.current = settings;
      setDraft(settings);
      setConfirmingQrRemove(false);
      setQrPreviewFailed(false);
      setBannerPreviewFailed(false);
      tempQrPathsRef.current = [];
      tempBannerUrlsRef.current = [];
      return;
    }

    if (remoteUpdated && settings.updated_at !== baseline.updated_at) {
      lastAppliedSettingsRef.current = settings;
      setNotice(td('webRemoteUpdatedNotice'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const openWhatsappModal = () => {
    if (!canManageSettings) {
      setError(td('webErrEditSupportPerm'));
      return;
    }
    setWhatsappModalError(null);
    setWhatsappModalUrl(
      (draft.store_settings.whatsapp_support_url ?? '').trim() ||
        DEFAULT_WHATSAPP_SUPPORT_URL
    );
    setWhatsappModalOpen(true);
  };

  const handleSaveWhatsappModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSettings) {
      setWhatsappModalError(td('webErrSavePerm'));
      return;
    }
    if (!settingsLoaded && !draft.updated_at) {
      setWhatsappModalError(td('webErrNotLoadedModal'));
      return;
    }

    const trimmed = whatsappModalUrl.trim();
    const normalized = trimmed || DEFAULT_WHATSAPP_SUPPORT_URL;
    if (!isValidWhatsAppSupportUrl(normalized)) {
      setWhatsappModalError(td('webErrInvalidWhatsappUrl'));
      return;
    }

    setSavingWhatsappModal(true);
    setWhatsappModalError(null);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveStoreSettings(userId, {
        store_settings: {
          ...settings.store_settings,
          whatsapp_support_url: normalized,
        },
        payment_settings: settings.payment_settings,
        website_content: settings.website_content,
      });

      lastAppliedSettingsRef.current = saved;
      setDraft((prev) => ({
        ...prev,
        store_settings: {
          ...prev.store_settings,
          whatsapp_support_url: saved.store_settings.whatsapp_support_url,
        },
        updated_at: saved.updated_at,
      }));
      onSaved(saved);
      setWhatsappModalOpen(false);
      setNotice(td('webNoticeWhatsappSavedToSupabase'));
    } catch (err) {
      setWhatsappModalError(
        toReadableStoreSettingsError(err, td('webErrSaveWhatsappToSupabase'))
      );
    } finally {
      setSavingWhatsappModal(false);
    }
  };

  const handleReload = async () => {
    if (!canManageSettings) {
      setError(td('webErrReloadPerm'));
      return;
    }
    setReloading(true);
    setError(null);
    setNotice(null);
    try {
      const latest = await getAdminStoreSettings();
      lastAppliedSettingsRef.current = latest;
      setDraft(latest);
      setConfirmingQrRemove(false);
      setQrPreviewFailed(false);
      setBannerPreviewFailed(false);
      tempQrPathsRef.current = [];
      tempBannerUrlsRef.current = [];
      onSaved(latest);
      setNotice(td('webNoticeLoadedLatest'));
    } catch (err) {
      setError(toReadableStoreSettingsError(err, td('webErrReloadSettings')));
    } finally {
      setReloading(false);
    }
  };

  const handleUploadBanner = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!canManageSettings) {
      setError(td('webErrUploadBannerPerm'));
      return;
    }
    setUploadingBanner(true);
    setError(null);
    setNotice(null);
    setBannerPreviewFailed(false);
    try {
      const url = await uploadStoreProductImage(userId, file);
      tempBannerUrlsRef.current.push(url);
      setDraft((prev) => ({
        ...prev,
        website_content: { ...prev.website_content, banner_image_url: url },
      }));
      setNotice(td('webNoticeBannerUploaded'));
    } catch (err) {
      setError(toReadableStoreSettingsError(err, td('webErrUploadBanner')));
    } finally {
      setUploadingBanner(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleRemoveBannerImage = () => {
    if (!canManageSettings) return;
    setBannerPreviewFailed(false);
    setError(null);
    setDraft((prev) => ({
      ...prev,
      website_content: { ...prev.website_content, banner_image_url: '' },
    }));
    setNotice(td('webNoticeBannerCleared'));
  };

  const handleUploadQrImage = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!canManageSettings) {
      setError(td('webErrUploadQrPerm'));
      return;
    }
    setUploadingQr(true);
    setError(null);
    setNotice(null);
    setConfirmingQrRemove(false);
    setQrPreviewFailed(false);
    try {
      const uploaded = await uploadPaymentQrImage(userId, file);
      tempQrPathsRef.current.push(uploaded.path);
      setDraft((prev) => ({
        ...prev,
        payment_settings: {
          ...prev.payment_settings,
          qr_image_url: uploaded.publicUrl,
          qr_image_path: uploaded.path,
        },
      }));
      setNotice(td('webNoticeQrStaged'));
    } catch (err) {
      setError(toReadableStoreSettingsError(err, td('webErrUploadQr')));
    } finally {
      setUploadingQr(false);
      if (qrFileRef.current) qrFileRef.current.value = '';
    }
  };

  const handleConfirmRemoveQrImage = () => {
    if (!canManageSettings) return;
    setConfirmingQrRemove(false);
    setQrPreviewFailed(false);
    setError(null);
    setDraft((prev) => ({
      ...prev,
      payment_settings: {
        ...prev.payment_settings,
        qr_image_url: '',
        qr_image_path: '',
      },
    }));
    setNotice(td('webNoticeQrRemovedStaged'));
  };

  const validateBeforeSave = (): string | null => {
    if (!settingsLoaded && !draft.updated_at) {
      return td('webErrNotLoadedSave');
    }
    const storeName = draft.store_settings.store_name.trim();
    if (!storeName) {
      return td('webValStoreNameReq');
    }
    if (
      !draft.store_settings.ios_enabled &&
      !draft.store_settings.ios_coming_soon_label.trim()
    ) {
      return td('webValIosBadgeReq');
    }
    for (const w of draft.payment_settings.wallets) {
      if (w.enabled) {
        if (!w.name.trim() || !w.receiving_number.trim()) {
          return td('webValWalletMissing', { id: w.id });
        }
      }
    }
    const qrImageUrl = (draft.payment_settings.qr_image_url ?? '').trim();
    if (qrImageUrl && !/^(https?:\/\/|\/(?!\/))/i.test(qrImageUrl)) {
      return td('webValQrUrlPrefix');
    }
    if (draft.payment_settings.qr_enabled) {
      const hasNameAndNumber = Boolean(
        draft.payment_settings.qr_account_name.trim() &&
          draft.payment_settings.qr_account_number.trim()
      );
      if (!hasNameAndNumber && !qrImageUrl) {
        return td('webValQrAccountReq');
      }
    }
    const bannerUrl = draft.website_content.banner_image_url.trim();
    if (bannerUrl && !/^(https?:\/\/|\/(?!\/))/i.test(bannerUrl)) {
      return td('webValBannerUrlPrefix');
    }
    const whatsappUrl = (draft.store_settings.whatsapp_support_url ?? '').trim();
    if (whatsappUrl && !isValidWhatsAppSupportUrl(whatsappUrl)) {
      return td('webErrInvalidWhatsappUrl');
    }
    return null;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSettings) {
      setError(td('webErrSavePerm'));
      return;
    }
    const validationError = validateBeforeSave();
    if (validationError) {
      setError(validationError);
      setNotice(null);
      return;
    }

    const prevQrPath = (settings.payment_settings.qr_image_path ?? '').trim();
    const prevBannerUrl = settings.website_content.banner_image_url.trim();

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveStoreSettings(userId, {
        store_settings: draft.store_settings,
        payment_settings: draft.payment_settings,
        website_content: draft.website_content,
      });

      const savedQrPath = (saved.payment_settings.qr_image_path ?? '').trim();
      const savedBannerUrl = saved.website_content.banner_image_url.trim();

      const cleanupWarnings: string[] = [];
      const qrPathsToDelete = new Set<string>();
      if (prevQrPath && prevQrPath !== savedQrPath) {
        qrPathsToDelete.add(prevQrPath);
      }
      for (const tempPath of tempQrPathsRef.current) {
        const cleanTemp = tempPath.trim();
        if (cleanTemp && cleanTemp !== savedQrPath) {
          qrPathsToDelete.add(cleanTemp);
        }
      }
      for (const qrPath of qrPathsToDelete) {
        try {
          await removePaymentQrImage(qrPath);
        } catch (storageErr) {
          cleanupWarnings.push(
            td('webQrStorageRemoveWarn', {
              path: qrPath,
              err: toReadableStoreSettingsError(
                storageErr,
                td('webErrSaveSettings')
              ),
            })
          );
        }
      }

      const bannerUrlsToDelete = new Set<string>();
      if (prevBannerUrl && prevBannerUrl !== savedBannerUrl) {
        bannerUrlsToDelete.add(prevBannerUrl);
      }
      for (const tempUrl of tempBannerUrlsRef.current) {
        const cleanTemp = tempUrl.trim();
        if (cleanTemp && cleanTemp !== savedBannerUrl) {
          bannerUrlsToDelete.add(cleanTemp);
        }
      }
      for (const bannerUrl of bannerUrlsToDelete) {
        try {
          await removeStoreProductImageByUrl(bannerUrl);
        } catch (storageErr) {
          cleanupWarnings.push(
            td('webBannerStorageRemoveWarn', {
              err: toReadableStoreSettingsError(
                storageErr,
                td('webErrSaveSettings')
              ),
            })
          );
        }
      }

      tempQrPathsRef.current = [];
      tempBannerUrlsRef.current = [];
      lastAppliedSettingsRef.current = saved;
      setDraft(saved);
      onSaved(saved);
      setNotice(td('webNoticeSettingsPublished'));
      if (cleanupWarnings.length > 0) {
        setError(cleanupWarnings.join(' '));
      }
    } catch (err) {
      setError(toReadableStoreSettingsError(err, td('webErrSaveSettings')));
    } finally {
      setSaving(false);
    }
  };

  const updateWeb = (
    key: Exclude<keyof StoreSettingsBundle['website_content'], 'checkout_form'>,
    value: string
  ) => {
    setDraft((prev) => {
      const nextWebsite = { ...prev.website_content, [key]: value };
      if (
        key === 'email_field_label' ||
        key === 'email_field_placeholder' ||
        key === 'player_id_field_label' ||
        key === 'player_id_field_placeholder'
      ) {
        const normalizedForm = normalizeCheckoutFormConfig(prev.website_content);
        const targetFieldKey =
          key === 'email_field_label' || key === 'email_field_placeholder'
            ? 'customer_email'
            : 'player_id';
        const isPlaceholderKey =
          key === 'email_field_placeholder' ||
          key === 'player_id_field_placeholder';
        nextWebsite.checkout_form = {
          ...normalizedForm,
          fields: normalizedForm.fields.map((f) =>
            f.key === targetFieldKey
              ? {
                  ...f,
                  ...(isPlaceholderKey
                    ? { placeholder: value }
                    : { label: value }),
                }
              : f
          ),
        };
      }
      return {
        ...prev,
        website_content: nextWebsite,
      };
    });
  };

  const updateWallet = (
    id: WalletSettingItem['id'],
    patch: Partial<WalletSettingItem>
  ) => {
    setDraft((prev) => ({
      ...prev,
      payment_settings: {
        ...prev.payment_settings,
        wallets: prev.payment_settings.wallets.map((w) =>
          w.id === id ? { ...w, ...patch } : w
        ),
      },
    }));
  };

  if (!canManageSettings) {
    return (
      <div
        role="alert"
        className="bg-white rounded-2xl border border-red-200 p-6 text-center space-y-2.5"
      >
        <ShieldAlert className="w-8 h-8 text-[#D90429] mx-auto" />
        <h2 className="font-display text-sm font-bold text-[#111827]">
          {td('webPermReqTitle')}
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto">
          {td('webPermReqDesc')}
        </p>
      </div>
    );
  }

  const enabledWalletsCount = draft.payment_settings.wallets.filter(
    (w) => w.enabled
  ).length;
  const activeWhatsappUrl = buildWhatsAppSupportHref(
    draft.store_settings.whatsapp_support_url
  );
  const isCustomWhatsappUrl =
    activeWhatsappUrl !== DEFAULT_WHATSAPP_SUPPORT_URL;

  return (
    <>
      <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
      <div className="bg-white rounded-2xl border border-black/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-bold text-[#111827]">
            {mode === 'settings'
              ? td('webTitleSettings')
              : td('webTitleEditor')}
          </h2>
          <p className="text-[11px] text-[#6B7280]">
            {draft.updated_at
              ? td('webLastSavedAt', {
                  dt: new Date(draft.updated_at).toLocaleString(locale),
                })
              : td('webSyncedWithSupabase')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleReload()}
          disabled={reloading || saving}
          className="min-h-[40px] sm:min-h-[36px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`}
          />
          <span>
            {reloading ? td('refreshing') : td('webReloadFromSupabase')}
          </span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C] flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800 flex items-start gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {mode === 'website_editor' ? (
        <>
          {/* Store Section Headings & Empty Texts */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
            <div>
              <h2 className="font-display text-sm font-bold text-[#111827]">
                {td('webStoreHeadingsTitle')}
              </h2>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                {td('webStoreHeadingsDesc')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblStoreNavTab')}
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.store_tab_label}
                  onChange={(e) => updateWeb('store_tab_label', e.target.value)}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Discount Section Heading
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.discount_heading}
                  onChange={(e) =>
                    updateWeb('discount_heading', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Coins Section Heading
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.coins_heading}
                  onChange={(e) => updateWeb('coins_heading', e.target.value)}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Player Section Heading
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.player_heading}
                  onChange={(e) => updateWeb('player_heading', e.target.value)}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold text-[#374151]">
                  Discount Empty Message
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.discount_empty_text}
                  onChange={(e) =>
                    updateWeb('discount_empty_text', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold text-[#374151]">
                  Coins Empty Message
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.coins_empty_text}
                  onChange={(e) =>
                    updateWeb('coins_empty_text', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="font-semibold text-[#374151]">
                  Player Empty Message
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.player_empty_text}
                  onChange={(e) =>
                    updateWeb('player_empty_text', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
            </div>
          </div>

          {/* Optional Store Banner */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              {td('webBannerOptionalTitle')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblBannerTitle')}
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.banner_title}
                  onChange={(e) => updateWeb('banner_title', e.target.value)}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={td('webBannerLeaveEmptyHint')}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblBannerSubtitle')}
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.banner_subtitle}
                  onChange={(e) => updateWeb('banner_subtitle', e.target.value)}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <label className="font-semibold text-[#374151]">
                  {td('webBannerImageLabel')}
                </label>
                {draft.website_content.banner_image_url.trim() && (
                  <div className="flex items-center gap-3 rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-2.5">
                    <div className="w-24 h-14 rounded-lg border border-black/[0.08] bg-white flex items-center justify-center overflow-hidden shrink-0">
                      {!bannerPreviewFailed ? (
                        <img
                          src={draft.website_content.banner_image_url}
                          alt="Store banner preview"
                          onError={() => setBannerPreviewFailed(true)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-[#B91C1C] text-center px-1">
                          {td('webBannerPreviewFailed')}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B7280] break-all flex-1">
                      {bannerPreviewFailed
                        ? td('webBannerPreviewLoadError')
                        : draft.website_content.banner_image_url}
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => void handleUploadBanner(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingBanner || saving}
                    onClick={() => fileRef.current?.click()}
                    className="min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#D90429]" />
                    <span>
                      {uploadingBanner
                        ? td('webQrUploadingBtn')
                        : draft.website_content.banner_image_url.trim()
                          ? td('webBtnReplaceImage')
                          : td('webBtnUploadImage')}
                    </span>
                  </button>
                  {draft.website_content.banner_image_url.trim() && (
                    <button
                      type="button"
                      disabled={uploadingBanner || saving}
                      onClick={handleRemoveBannerImage}
                      className="min-h-[38px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{td('webBtnRemoveImage')}</span>
                    </button>
                  )}
                  <input
                    type="url"
                    inputMode="url"
                    enterKeyHint="next"
                    value={draft.website_content.banner_image_url}
                    onChange={(e) => {
                      setBannerPreviewFailed(false);
                      updateWeb('banner_image_url', e.target.value);
                    }}
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    placeholder={td('webPasteImageUrlPlaceholder')}
                    className="w-full sm:w-auto sm:flex-1 min-w-0 min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Purchase Flow Button & Field Labels */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              Purchase Modal Button &amp; Field Labels
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Pay Button Label
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.pay_button_label}
                  onChange={(e) =>
                    updateWeb('pay_button_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  I Have Paid Button Label
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.paid_button_label}
                  onChange={(e) =>
                    updateWeb('paid_button_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Sender Phone Heading (field key: sender_phone)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.sender_phone_label}
                  onChange={(e) =>
                    updateWeb('sender_phone_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Sender Phone Submit Button
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.sender_phone_submit_label}
                  onChange={(e) =>
                    updateWeb('sender_phone_submit_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Email Field Label (key: email_field_label)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.email_field_label ?? ''}
                  onChange={(e) =>
                    updateWeb('email_field_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={DEFAULT_WEBSITE_CONTENT.email_field_label}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Email Field Placeholder (key: email_field_placeholder)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.email_field_placeholder ?? ''}
                  onChange={(e) =>
                    updateWeb('email_field_placeholder', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={DEFAULT_WEBSITE_CONTENT.email_field_placeholder}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Player ID Field Label (key: player_id_field_label)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.player_id_field_label ?? ''}
                  onChange={(e) =>
                    updateWeb('player_id_field_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={DEFAULT_WEBSITE_CONTENT.player_id_field_label}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Player ID Field Placeholder (key: player_id_field_placeholder)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.player_id_field_placeholder ?? ''}
                  onChange={(e) =>
                    updateWeb('player_id_field_placeholder', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={
                    DEFAULT_WEBSITE_CONTENT.player_id_field_placeholder
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Verification Code Field Label (key: code_field_label)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.code_field_label ?? ''}
                  onChange={(e) =>
                    updateWeb('code_field_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={DEFAULT_WEBSITE_CONTENT.code_field_label}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Verification Code Field Placeholder (key: code_field_placeholder)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.code_field_placeholder ?? ''}
                  onChange={(e) =>
                    updateWeb('code_field_placeholder', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={DEFAULT_WEBSITE_CONTENT.code_field_placeholder}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Verify Button Label (key: verify_button_label)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.verify_button_label ?? ''}
                  onChange={(e) =>
                    updateWeb('verify_button_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={DEFAULT_WEBSITE_CONTENT.verify_button_label}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Refund Button Label
                </label>
                <input
                  type="text"
                  enterKeyHint="done"
                  value={draft.website_content.refund_button_label}
                  onChange={(e) =>
                    updateWeb('refund_button_label', e.target.value)
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                      onSubmitLast: () => e.currentTarget.form?.requestSubmit(),
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Order Processing & Platform Availability */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3 text-xs">
            <div>
              <h3 className="font-display text-sm font-bold text-[#111827]">
                {td('webOpsSectionTitle')}
              </h3>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                {td('webOpsSectionDesc')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-start gap-2.5 rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.store_settings.allow_guest_orders}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      store_settings: {
                        ...prev.store_settings,
                        allow_guest_orders: e.target.checked,
                      },
                    }))
                  }
                  className="accent-[#D90429] mt-0.5"
                />
                <span>
                  <span className="font-semibold text-[#111827] block">
                    {td('webAllowGuestTitle')}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {td('webAllowGuestDesc')}
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.store_settings.ios_enabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft((prev) => ({
                      ...prev,
                      store_settings: {
                        ...prev.store_settings,
                        ios_enabled: checked,
                        default_platform: checked
                          ? prev.store_settings.default_platform
                          : 'android',
                      },
                    }));
                  }}
                  className="accent-[#D90429] mt-0.5"
                />
                <span>
                  <span className="font-semibold text-[#111827] block">
                    {td('webEnableIosTitle')}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {td('webEnableIosDesc')}
                  </span>
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblDefaultStorePlatform')}
                </label>
                <select
                  value={
                    draft.store_settings.ios_enabled
                      ? draft.store_settings.default_platform
                      : 'android'
                  }
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      store_settings: {
                        ...prev.store_settings,
                        default_platform: e.target.value as StorePlatform,
                      },
                    }))
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white text-base sm:text-xs"
                >
                  <option value="android">Android</option>
                  <option
                    value="ios"
                    disabled={!draft.store_settings.ios_enabled}
                  >
                    {draft.store_settings.ios_enabled
                      ? 'iOS'
                      : td('webOptIosEnableFirst')}
                  </option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblIosBadgeDisabled')}
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.store_settings.ios_coming_soon_label}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      store_settings: {
                        ...prev.store_settings,
                        ios_coming_soon_label: e.target.value,
                      },
                    }))
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  disabled={draft.store_settings.ios_enabled}
                  placeholder={td('webComingSoonPlaceholder')}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F3F4F6] disabled:text-[#9CA3AF]"
                />
              </div>
            </div>
          </div>

          {/* Store Identity & Customer Support Note */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3 text-xs">
            <h3 className="font-display text-sm font-bold text-[#111827]">
              {td('webStoreConfigTitle')}
            </h3>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblStoreDisplayName')}
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.store_settings.store_name}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      store_settings: {
                        ...prev.store_settings,
                        store_name: e.target.value,
                      },
                    }))
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webLblFulfillmentNote')}
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={draft.store_settings.support_note}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      store_settings: {
                        ...prev.store_settings,
                        support_note: e.target.value,
                      },
                    }))
                  }
                  placeholder={td('webSupportNotePlaceholder')}
                  className="w-full px-3 py-2 rounded-xl border border-black/[0.1] text-base sm:text-xs resize-y"
                />
                <p className="text-[11px] text-[#6B7280]">
                  {td('webSupportNoteHint')}
                </p>
              </div>
              <div className="rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#111827] inline-flex items-center gap-1.5">
                        <WhatsAppIcon className="w-4 h-4 text-[#16A34A] shrink-0" />
                        <span>{td('webWhatsappTitle')}</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          isCustomWhatsappUrl
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-gray-100 text-[#4B5563] border border-black/[0.06]'
                        }`}
                      >
                        {isCustomWhatsappUrl
                          ? td('webWhatsappCustomBadge')
                          : td('webWhatsappDefaultBadge')}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6B7280]">
                      {td('webWhatsappDesc')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openWhatsappModal}
                    disabled={saving || reloading}
                    className="min-h-[40px] sm:min-h-[34px] px-3 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#D90429]" />
                    <span>{td('webWhatsappEditBtn')}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-black/[0.06] px-3 py-2">
                  <span className="font-mono text-[11px] text-[#111827] break-all">
                    {activeWhatsappUrl}
                  </span>
                  <a
                    href={activeWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16A34A] hover:text-[#15803D] shrink-0"
                  >
                    <span>{td('webWhatsappTestLink')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Wallet Receiving Details & Payment Configuration */}
          <div className="bg-white rounded-2xl border border-black/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  {td('webWalletCardTitle')}
                </h3>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  {td('webWalletCardDesc')}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  enabledWalletsCount > 0
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-800'
                }`}
              >
                {td('webWalletActiveCount', {
                  enabled: enabledWalletsCount,
                  total: draft.payment_settings.wallets.length,
                })}
              </span>
            </div>

            {enabledWalletsCount === 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
                {td('webAllWalletsDisabledBanner')}
              </div>
            )}

            <div className="space-y-2.5">
              {draft.payment_settings.wallets.map((w) => (
                <div
                  key={w.id}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-[#F9FAFB] rounded-xl border border-black/[0.05] p-2.5 text-xs"
                >
                  <span className="sm:col-span-2 font-mono text-[11px] text-[#6B7280] truncate">
                    {w.id}
                  </span>
                  <input
                    type="text"
                    enterKeyHint="next"
                    aria-label={td('webWalletNameAria', { id: w.id })}
                    value={w.name}
                    onChange={(e) =>
                      updateWallet(w.id, { name: e.target.value })
                    }
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    placeholder={td('webWalletNamePlaceholder')}
                    className="sm:col-span-4 min-h-[42px] sm:min-h-[38px] px-3 rounded-lg border border-black/[0.1] bg-white text-base sm:text-xs font-semibold"
                  />
                  <input
                    type="text"
                    inputMode="tel"
                    enterKeyHint="next"
                    aria-label={td('webWalletNumberAria', { id: w.id })}
                    value={w.receiving_number}
                    onChange={(e) =>
                      updateWallet(w.id, { receiving_number: e.target.value })
                    }
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    placeholder={td('webWalletNumberPlaceholder')}
                    className="sm:col-span-4 min-h-[42px] sm:min-h-[38px] px-3 rounded-lg border border-black/[0.1] bg-white font-mono text-base sm:text-xs"
                  />
                  <label className="sm:col-span-2 min-h-[36px] inline-flex items-center gap-2 text-xs font-medium text-[#374151] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={w.enabled}
                      onChange={(e) =>
                        updateWallet(w.id, { enabled: e.target.checked })
                      }
                      className="accent-[#D90429]"
                    />
                    <span>{td('webWalletEnabled')}</span>
                  </label>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webQrAccountName')}
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.payment_settings.qr_account_name}
                  placeholder={td('webQrAccountNamePlaceholder')}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      payment_settings: {
                        ...prev.payment_settings,
                        qr_account_name: e.target.value,
                      },
                    }))
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  {td('webQrAccountNumber')}
                </label>
                <input
                  type="text"
                  inputMode="tel"
                  enterKeyHint="done"
                  value={draft.payment_settings.qr_account_number}
                  placeholder={td('webQrAccountNumberPlaceholder')}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      payment_settings: {
                        ...prev.payment_settings,
                        qr_account_number: e.target.value,
                      },
                    }))
                  }
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                      onSubmitLast: () => e.currentTarget.form?.requestSubmit(),
                    })
                  }
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] font-mono text-base sm:text-xs"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#374151]">
                  <input
                    type="checkbox"
                    checked={draft.payment_settings.qr_enabled}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        payment_settings: {
                          ...prev.payment_settings,
                          qr_enabled: e.target.checked,
                        },
                      }))
                    }
                    className="accent-[#D90429]"
                  />
                  <span>{td('webShowQrOption')}</span>
                </label>
              </div>
            </div>

            {/* QR Code Image Upload, Preview, Replace & Explicit Removal */}
            <div className="rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#111827]">
                    {td('webQrImageTitle')}
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    {td('webQrImageDesc')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={qrFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => void handleUploadQrImage(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingQr || saving}
                    onClick={() => qrFileRef.current?.click()}
                    className="min-h-[40px] sm:min-h-[34px] px-3 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    {uploadingQr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D90429]" />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5 text-[#D90429]" />
                    )}
                    <span>
                      {uploadingQr
                        ? td('webQrUploadingBtn')
                        : draft.payment_settings.qr_image_url
                          ? td('webQrReplaceBtn')
                          : td('webQrUploadBtn')}
                    </span>
                  </button>

                  {draft.payment_settings.qr_image_url &&
                    !confirmingQrRemove && (
                      <button
                        type="button"
                        disabled={uploadingQr || saving}
                        onClick={() => setConfirmingQrRemove(true)}
                        className="min-h-[40px] sm:min-h-[34px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] disabled:opacity-50 transition-colors"
                      >
                        {td('webQrRemoveBtn')}
                      </button>
                    )}
                </div>
              </div>

              {confirmingQrRemove && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#B91C1C]">
                  <span className="font-medium">
                    {td('webQrConfirmRemovePrompt')}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingQrRemove(false)}
                      className="min-h-[36px] sm:min-h-[30px] px-3 rounded-lg border border-black/[0.12] bg-white text-[#374151] font-semibold"
                    >
                      {td('cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRemoveQrImage}
                      className="min-h-[36px] sm:min-h-[30px] px-3 rounded-lg bg-[#D90429] text-white font-semibold"
                    >
                      {td('webQrConfirmRemoveBtn')}
                    </button>
                  </div>
                </div>
              )}

              {draft.payment_settings.qr_image_url ? (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-white rounded-xl border border-black/[0.06] p-3">
                  <div className="w-28 h-28 rounded-lg border border-black/[0.08] bg-white flex items-center justify-center overflow-hidden shrink-0">
                    {!qrPreviewFailed ? (
                      <img
                        src={draft.payment_settings.qr_image_url}
                        alt={td('webQrPreviewAlt')}
                        onError={() => setQrPreviewFailed(true)}
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <span className="text-[10px] text-[#B91C1C] text-center px-2">
                        {td('webQrPreviewUnavailable')}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-semibold text-[#111827]">
                      {td('webQrSavedPreviewTitle')}
                    </p>
                    <p className="font-mono text-[11px] text-[#6B7280] break-all">
                      {draft.payment_settings.qr_image_path ||
                        draft.payment_settings.qr_image_url}
                    </p>
                    {qrPreviewFailed && (
                      <p className="text-[11px] text-[#B91C1C]">
                        {td('webQrPreviewLoadError')}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-[#6B7280]">
                  {td('webQrNoSavedImage')}
                </p>
              )}
            </div>
          </div>

          {/* Backend Schema Scope Notice */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFB] p-3.5 text-[11px] text-[#4B5563] flex items-start gap-2.5">
            <Info className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-[#111827]">
                {td('webBackendControlsTitle')}
              </p>
              <p>
                {td('webBackendControlsBodyPrefix')}
                <code>store_settings</code>
                {td('webBackendControlsBodySuffix')}
              </p>
            </div>
          </div>
        </>
      )}

      <button
        type="submit"
        disabled={saving}
        className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
      >
        {saving ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Save className="w-4 h-4" />
        )}
        <span>{saving ? td('saving') : td('saveChanges')}</span>
      </button>
    </form>

      <CenteredOrderModal
        open={whatsappModalOpen}
        onClose={() => {
          if (!savingWhatsappModal) setWhatsappModalOpen(false);
        }}
        zIndexClass="z-[60]"
        maxWidthClass="max-w-md"
        panelClassName="p-5 sm:p-6 space-y-4"
        ariaLabel={td('webModalEditWhatsappAria')}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
              <WhatsAppIcon className="w-4 h-4 text-[#16A34A]" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-[#111827]">
                {td('webModalEditWhatsappTitle')}
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                {td('webModalEditWhatsappDesc')}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingWhatsappModal}
            onClick={() => setWhatsappModalOpen(false)}
            aria-label={td('close')}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSaveWhatsappModal(e)}
          className="space-y-4"
        >
          <div className="space-y-1.5 text-xs">
            <label
              htmlFor="whatsapp-support-modal-url"
              className="font-semibold text-[#374151] block"
            >
              {td('webModalWhatsappUrlLabel')}
            </label>
            <input
              id="whatsapp-support-modal-url"
              type="url"
              inputMode="url"
              enterKeyHint="done"
              value={whatsappModalUrl}
              onChange={(e) => {
                setWhatsappModalUrl(e.target.value);
                if (whatsappModalError) setWhatsappModalError(null);
              }}
              placeholder={DEFAULT_WHATSAPP_SUPPORT_URL}
              disabled={savingWhatsappModal}
              className="w-full min-h-[40px] px-3 rounded-xl border border-black/[0.12] bg-white font-mono text-base sm:text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/25 focus:border-[#D90429]"
            />
            <p className="text-[11px] text-[#6B7280]">
              {td('webModalWhatsappHintPrefix')}
              <span className="font-mono">https://</span>
              {td('webModalWhatsappHintMiddle')}
              <span className="font-mono">wa.me</span>,{' '}
              <span className="font-mono">api.whatsapp.com</span>,{' '}
              <span className="font-mono">chat.whatsapp.com</span>,{' '}
              <span className="font-mono">web.whatsapp.com</span>
              {td('webModalWhatsappHintSuffix')}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={savingWhatsappModal}
              onClick={() => {
                setWhatsappModalUrl(DEFAULT_WHATSAPP_SUPPORT_URL);
                setWhatsappModalError(null);
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{td('webModalResetDefaultBtn')}</span>
            </button>

            {isValidWhatsAppSupportUrl(
              whatsappModalUrl.trim() || DEFAULT_WHATSAPP_SUPPORT_URL
            ) && (
              <a
                href={whatsappModalUrl.trim() || DEFAULT_WHATSAPP_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16A34A] hover:text-[#15803D]"
              >
                <span>{td('webModalPreviewLink')}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          {whatsappModalError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{whatsappModalError}</span>
            </div>
          )}

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={savingWhatsappModal}
              onClick={() => setWhatsappModalOpen(false)}
              className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              {td('cancel')}
            </button>
            <button
              type="submit"
              disabled={savingWhatsappModal}
              className="flex-[1.2] min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-xs shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {savingWhatsappModal && (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              )}
              <span>
                {savingWhatsappModal
                  ? td('saving')
                  : td('webModalSaveWhatsappBtn')}
              </span>
            </button>
          </div>
        </form>
      </CenteredOrderModal>
    </>
  );
}
