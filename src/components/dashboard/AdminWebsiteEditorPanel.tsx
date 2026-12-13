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
      setNotice(
        'Settings were updated elsewhere in Supabase. Click "Reload from Supabase" to view them, or Save Changes to keep your edits.'
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const openWhatsappModal = () => {
    if (!canManageSettings) {
      setError('Administrator access is required to edit support settings.');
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
      setWhatsappModalError(
        'Permission denied: only administrators can save settings.'
      );
      return;
    }
    if (!settingsLoaded && !draft.updated_at) {
      setWhatsappModalError(
        'Live settings have not finished loading from Supabase yet. Close this modal and click "Reload from Supabase" before saving.'
      );
      return;
    }

    const trimmed = whatsappModalUrl.trim();
    const normalized = trimmed || DEFAULT_WHATSAPP_SUPPORT_URL;
    if (!isValidWhatsAppSupportUrl(normalized)) {
      setWhatsappModalError(
        'Customer Support WhatsApp Link must be a valid https:// WhatsApp URL (wa.me, api.whatsapp.com, chat.whatsapp.com, or web.whatsapp.com).'
      );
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
      setNotice('Customer Support WhatsApp Link saved to Supabase.');
    } catch (err) {
      setWhatsappModalError(
        toReadableStoreSettingsError(
          err,
          'Unable to save Customer Support WhatsApp Link.'
        )
      );
    } finally {
      setSavingWhatsappModal(false);
    }
  };

  const handleReload = async () => {
    if (!canManageSettings) {
      setError('Administrator access is required to reload store settings.');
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
      setNotice('Latest settings loaded from Supabase.');
    } catch (err) {
      setError(toReadableStoreSettingsError(err, 'Unable to reload settings.'));
    } finally {
      setReloading(false);
    }
  };

  const handleUploadBanner = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!canManageSettings) {
      setError('Administrator access is required to upload banner images.');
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
      setNotice('Banner image uploaded. Click Save Changes to publish.');
    } catch (err) {
      setError(
        toReadableStoreSettingsError(err, 'Unable to upload banner image.')
      );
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
    setNotice('Banner image cleared. Click Save Changes to confirm.');
  };

  const handleUploadQrImage = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!canManageSettings) {
      setError('Administrator access is required to upload payment QR images.');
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
      setNotice('QR code image uploaded. Click Save Changes to apply.');
    } catch (err) {
      setError(
        toReadableStoreSettingsError(err, 'Unable to upload payment QR image.')
      );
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
    setNotice(
      'QR image staged for removal. Existing QR account details are preserved. Click Save Changes to confirm.'
    );
  };

  const validateBeforeSave = (): string | null => {
    if (!settingsLoaded && !draft.updated_at) {
      return 'Live settings have not finished loading from Supabase yet. Click "Reload from Supabase" before saving so existing payment details are never overwritten.';
    }
    const storeName = draft.store_settings.store_name.trim();
    if (!storeName) {
      return 'Store Display Name is required.';
    }
    if (
      !draft.store_settings.ios_enabled &&
      !draft.store_settings.ios_coming_soon_label.trim()
    ) {
      return 'iOS Status Badge Label is required when iOS orders are disabled.';
    }
    for (const w of draft.payment_settings.wallets) {
      if (w.enabled) {
        if (!w.name.trim() || !w.receiving_number.trim()) {
          return `Enabled payment wallet "${w.id}" must include both display name and receiving number.`;
        }
      }
    }
    const qrImageUrl = (draft.payment_settings.qr_image_url ?? '').trim();
    if (qrImageUrl && !/^(https?:\/\/|\/(?!\/))/i.test(qrImageUrl)) {
      return 'QR Code Image URL must start with https://, http://, or /.';
    }
    if (draft.payment_settings.qr_enabled) {
      const hasNameAndNumber = Boolean(
        draft.payment_settings.qr_account_name.trim() &&
          draft.payment_settings.qr_account_number.trim()
      );
      if (!hasNameAndNumber && !qrImageUrl) {
        return 'Provide QR Account Name and Account Number (or upload a QR image) when QR Code option is enabled.';
      }
    }
    const bannerUrl = draft.website_content.banner_image_url.trim();
    if (bannerUrl && !/^(https?:\/\/|\/(?!\/))/i.test(bannerUrl)) {
      return 'Banner Image URL must start with https://, http://, or /.';
    }
    const whatsappUrl = (draft.store_settings.whatsapp_support_url ?? '').trim();
    if (whatsappUrl && !isValidWhatsAppSupportUrl(whatsappUrl)) {
      return 'Customer Support WhatsApp Link must be a valid https:// WhatsApp URL (wa.me, api.whatsapp.com, chat.whatsapp.com, or web.whatsapp.com).';
    }
    return null;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSettings) {
      setError('Permission denied: only administrators can save settings.');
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
            `QR storage removal failed (${qrPath}): ${toReadableStoreSettingsError(storageErr, 'Unable to remove old QR image from Storage.')}`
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
            `Banner storage removal failed: ${toReadableStoreSettingsError(storageErr, 'Unable to remove old banner image from Storage.')}`
          );
        }
      }

      tempQrPathsRef.current = [];
      tempBannerUrlsRef.current = [];
      lastAppliedSettingsRef.current = saved;
      setDraft(saved);
      onSaved(saved);
      setNotice('Settings saved to Supabase and published.');
      if (cleanupWarnings.length > 0) {
        setError(cleanupWarnings.join(' '));
      }
    } catch (err) {
      setError(toReadableStoreSettingsError(err, 'Unable to save settings.'));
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
      if (key === 'email_field_label' || key === 'player_id_field_label') {
        const normalizedForm = normalizeCheckoutFormConfig(prev.website_content);
        const targetFieldKey =
          key === 'email_field_label' ? 'customer_email' : 'player_id';
        nextWebsite.checkout_form = {
          ...normalizedForm,
          fields: normalizedForm.fields.map((f) =>
            f.key === targetFieldKey
              ? {
                  ...f,
                  label: value,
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
          Administrator Permission Required
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto">
          Only active administrators can view or modify store operating,
          payment, and website settings.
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
              ? 'Operating & Payment Settings'
              : 'Website Content Editor'}
          </h2>
          <p className="text-[11px] text-[#6B7280]">
            {draft.updated_at
              ? `Last saved in Supabase: ${new Date(draft.updated_at).toLocaleString()}`
              : 'Synced with Supabase store_settings'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleReload()}
          disabled={reloading || saving}
          className="min-h-[34px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`}
          />
          <span>{reloading ? 'Refreshing...' : 'Reload from Supabase'}</span>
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
                Store Headings &amp; Presentation Copy
              </h2>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                Editing display labels never changes underlying database columns,
                validation, or order submission logic.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Store Navigation Tab Label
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
              Store Banner (Optional)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Banner Title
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
                  placeholder="Leave empty to hide banner"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Banner Subtitle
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
                  Banner Image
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
                          Preview failed
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B7280] break-all flex-1">
                      {bannerPreviewFailed
                        ? 'Could not load preview from this image URL.'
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
                        ? 'Uploading...'
                        : draft.website_content.banner_image_url.trim()
                          ? 'Replace Image'
                          : 'Upload Image'}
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
                      <span>Remove Image</span>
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
                    placeholder="Or paste image URL"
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
                  Email Label (field key: customer_email)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.email_field_label}
                  onChange={(e) =>
                    updateWeb('email_field_label', e.target.value)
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
                  Player ID Label (field key: player_id)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.player_id_field_label}
                  onChange={(e) =>
                    updateWeb('player_id_field_label', e.target.value)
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
                  Verification Code Label (field key: submitted_code)
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.code_field_label}
                  onChange={(e) =>
                    updateWeb('code_field_label', e.target.value)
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
                  Verify Button Label
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.website_content.verify_button_label}
                  onChange={(e) =>
                    updateWeb('verify_button_label', e.target.value)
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
                Order &amp; Platform Availability
              </h3>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                Enforced server-side during checkout and payment order creation.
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
                    Allow Guest Orders
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    When disabled, customers must sign in before creating new
                    payment orders.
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
                    Enable iOS Storefront &amp; Orders
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    Allow customers to switch to iOS and submit iOS product
                    orders.
                  </span>
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Default Storefront Platform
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
                    iOS {draft.store_settings.ios_enabled ? '' : '(Enable iOS first)'}
                  </option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  iOS Status Badge Label (when disabled)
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
                  placeholder="Coming Soon"
                  className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] text-base sm:text-xs disabled:bg-[#F3F4F6] disabled:text-[#9CA3AF]"
                />
              </div>
            </div>
          </div>

          {/* Store Identity & Customer Support Note */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3 text-xs">
            <h3 className="font-display text-sm font-bold text-[#111827]">
              Store Configuration &amp; Support Note
            </h3>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  Store Display Name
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
                  Customer Support &amp; Fulfillment Note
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
                  placeholder="e.g. Fast manual fulfillment after verification. Support tickets are handled inside Track Order."
                  className="w-full px-3 py-2 rounded-xl border border-black/[0.1] text-base sm:text-xs resize-y"
                />
                <p className="text-[11px] text-[#6B7280]">
                  Shown to customers on the storefront and checkout/tracking
                  modals. Leave blank to hide.
                </p>
              </div>
              <div className="rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#111827] inline-flex items-center gap-1.5">
                        <WhatsAppIcon className="w-4 h-4 text-[#16A34A] shrink-0" />
                        <span>Customer Support WhatsApp Link</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          isCustomWhatsappUrl
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-gray-100 text-[#4B5563] border border-black/[0.06]'
                        }`}
                      >
                        {isCustomWhatsappUrl ? 'Custom URL' : 'Default URL'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6B7280]">
                      Opened by the &ldquo;Contact Customer Support&rdquo;
                      button on submitted, pending, and rejected refund screens.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openWhatsappModal}
                    disabled={saving || reloading}
                    className="min-h-[34px] px-3 rounded-lg border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#D90429]" />
                    <span>Edit WhatsApp Link</span>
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
                    <span>Test Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Wallet Receiving Details & Payment Configuration */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  Wallet Receiving &amp; Payment Configuration
                </h3>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  Receiving numbers are kept private from public settings feeds
                  and only served via checkout RPCs when enabled.
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  enabledWalletsCount > 0
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-800'
                }`}
              >
                {enabledWalletsCount} of {draft.payment_settings.wallets.length}{' '}
                wallets active
              </span>
            </div>

            {enabledWalletsCount === 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
                All payment wallets are currently disabled. New customer payment
                checkouts will be paused until at least one wallet is enabled.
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
                    aria-label={`${w.id} display name`}
                    value={w.name}
                    onChange={(e) =>
                      updateWallet(w.id, { name: e.target.value })
                    }
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    placeholder="Wallet Name"
                    className="sm:col-span-4 min-h-[36px] px-2.5 rounded-lg border border-black/[0.1] bg-white text-base sm:text-xs font-semibold"
                  />
                  <input
                    type="text"
                    inputMode="tel"
                    enterKeyHint="next"
                    aria-label={`${w.id} receiving number`}
                    value={w.receiving_number}
                    onChange={(e) =>
                      updateWallet(w.id, { receiving_number: e.target.value })
                    }
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    placeholder="Receiving Number"
                    className="sm:col-span-4 min-h-[36px] px-2.5 rounded-lg border border-black/[0.1] bg-white font-mono text-base sm:text-xs"
                  />
                  <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs font-medium text-[#374151]">
                    <input
                      type="checkbox"
                      checked={w.enabled}
                      onChange={(e) =>
                        updateWallet(w.id, { enabled: e.target.checked })
                      }
                      className="accent-[#D90429]"
                    />
                    <span>Enabled</span>
                  </label>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[#374151]">
                  QR Account Name
                </label>
                <input
                  type="text"
                  enterKeyHint="next"
                  value={draft.payment_settings.qr_account_name}
                  placeholder="e.g. SOMPLAY Merchant"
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
                  QR Account Number
                </label>
                <input
                  type="text"
                  inputMode="tel"
                  enterKeyHint="done"
                  value={draft.payment_settings.qr_account_number}
                  placeholder="e.g. 25261xxxxxxx"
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
                  <span>Show QR Code Option</span>
                </label>
              </div>
            </div>

            {/* QR Code Image Upload, Preview, Replace & Explicit Removal */}
            <div className="rounded-xl border border-black/[0.08] bg-[#F9FAFB] p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#111827]">
                    Merchant Payment QR Code Image
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    Displayed in customer checkout whenever QR payment is
                    enabled. Uploads are restricted to administrators.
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
                    className="min-h-[34px] px-3 rounded-lg border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {uploadingQr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D90429]" />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5 text-[#D90429]" />
                    )}
                    <span>
                      {uploadingQr
                        ? 'Uploading...'
                        : draft.payment_settings.qr_image_url
                          ? 'Replace QR Image'
                          : 'Upload QR Image'}
                    </span>
                  </button>

                  {draft.payment_settings.qr_image_url &&
                    !confirmingQrRemove && (
                      <button
                        type="button"
                        disabled={uploadingQr || saving}
                        onClick={() => setConfirmingQrRemove(true)}
                        className="min-h-[34px] px-3 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] disabled:opacity-50"
                      >
                        Remove QR Image
                      </button>
                    )}
                </div>
              </div>

              {confirmingQrRemove && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#B91C1C]">
                  <span className="font-medium">
                    Confirm removing the saved QR image? (QR Account Name &amp;
                    Number will stay intact.)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingQrRemove(false)}
                      className="min-h-[28px] px-2.5 rounded-md border border-black/[0.12] bg-white text-[#374151] font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRemoveQrImage}
                      className="min-h-[28px] px-2.5 rounded-md bg-[#D90429] text-white font-semibold"
                    >
                      Confirm Remove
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
                        alt="Saved Merchant Payment QR Code"
                        onError={() => setQrPreviewFailed(true)}
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <span className="text-[10px] text-[#B91C1C] text-center px-2">
                        Preview unavailable
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-semibold text-[#111827]">
                      Saved QR Preview
                    </p>
                    <p className="font-mono text-[11px] text-[#6B7280] break-all">
                      {draft.payment_settings.qr_image_path ||
                        draft.payment_settings.qr_image_url}
                    </p>
                    {qrPreviewFailed && (
                      <p className="text-[11px] text-[#B91C1C]">
                        Could not load the image preview from this URL.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-[#6B7280]">
                  No QR code image saved yet.
                </p>
              )}
            </div>
          </div>

          {/* Backend Schema Scope Notice */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFB] p-3.5 text-[11px] text-[#4B5563] flex items-start gap-2.5">
            <Info className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-[#111827]">
                Backend-Supported Operating Controls
              </p>
              <p>
                Only settings backed by the live <code>store_settings</code>{' '}
                table and RPCs are shown here. Automated business operating-hours
                schedules, global order/shipping freeze switches, structured
                support channels, and configurable refund policy windows are not
                defined in the current database schema and require a future
                migration.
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
        <span>{saving ? 'Saving...' : 'Save Changes'}</span>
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
        ariaLabel="Edit Customer Support WhatsApp Link"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
              <WhatsAppIcon className="w-4 h-4 text-[#16A34A]" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-[#111827]">
                Edit WhatsApp Support Link
              </h3>
              <p className="text-[11px] text-[#6B7280]">
                Used by customer refund support buttons across SOMPLAY.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingWhatsappModal}
            onClick={() => setWhatsappModalOpen(false)}
            aria-label="Close"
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
              WhatsApp Support URL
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
              Enter an <span className="font-mono">https://</span> link on{' '}
              <span className="font-mono">wa.me</span>,{' '}
              <span className="font-mono">api.whatsapp.com</span>,{' '}
              <span className="font-mono">chat.whatsapp.com</span>, or{' '}
              <span className="font-mono">web.whatsapp.com</span>. Leave blank to
              restore the default SOMPLAY link.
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
              <span>Reset to Default</span>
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
                <span>Preview Link</span>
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
              Cancel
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
                {savingWhatsappModal ? 'Saving...' : 'Save WhatsApp Link'}
              </span>
            </button>
          </div>
        </form>
      </CenteredOrderModal>
    </>
  );
}
