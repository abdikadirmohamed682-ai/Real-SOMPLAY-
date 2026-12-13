import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Gamepad2,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DEFAULT_CHECKOUT_FORM_CONFIG,
  getCheckoutFieldLabel,
  getCheckoutFieldPlaceholder,
  normalizeCheckoutFormConfig,
} from '../../lib/checkoutForm';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  getAdminStoreSettings,
  saveStoreSettings,
  toReadableStoreSettingsError,
} from '../../services/storeManagement';
import type {
  CheckoutFieldKey,
  CheckoutFormConfig,
  CheckoutFormFieldConfig,
  StoreSettingsBundle,
} from '../../types/database';

interface AdminCheckoutFormSettingsPanelProps {
  userId: string;
  isAdmin?: boolean;
  settings: StoreSettingsBundle;
  settingsLoaded?: boolean;
  onSaved: (next: StoreSettingsBundle) => void;
}

function cloneCheckoutConfig(config: CheckoutFormConfig): CheckoutFormConfig {
  return {
    fields: config.fields.map((f, index) => ({
      key: f.key,
      label: f.label,
      placeholder: f.placeholder,
      order: index,
      visible: true,
      required: true,
    })),
  };
}

export function AdminCheckoutFormSettingsPanel({
  userId,
  isAdmin: isAdminProp,
  settings,
  settingsLoaded = Boolean(settings.updated_at),
  onSaved,
}: AdminCheckoutFormSettingsPanelProps) {
  const { isAdmin: authIsAdmin } = useAuth();
  const canManageSettings = isAdminProp ?? authIsAdmin;

  const resolvedInitialConfig = useMemo(
    () => normalizeCheckoutFormConfig(settings.website_content),
    [settings.website_content]
  );

  const [draftConfig, setDraftConfig] = useState<CheckoutFormConfig>(() =>
    cloneCheckoutConfig(resolvedInitialConfig)
  );
  const [previewEmail, setPreviewEmail] = useState('');
  const [previewPlayerId, setPreviewPlayerId] = useState('');
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const baselineRef = useRef<CheckoutFormConfig>(
    cloneCheckoutConfig(resolvedInitialConfig)
  );
  const lastUpdatedAtRef = useRef<string>(settings.updated_at);

  useEffect(() => {
    const incoming = normalizeCheckoutFormConfig(settings.website_content);
    const isDirty =
      JSON.stringify(draftConfig) !== JSON.stringify(baselineRef.current);
    const remoteChanged =
      settings.updated_at !== lastUpdatedAtRef.current ||
      JSON.stringify(incoming) !== JSON.stringify(baselineRef.current);

    if (!isDirty) {
      baselineRef.current = cloneCheckoutConfig(incoming);
      lastUpdatedAtRef.current = settings.updated_at;
      setDraftConfig(cloneCheckoutConfig(incoming));
      return;
    }

    if (remoteChanged && settings.updated_at !== lastUpdatedAtRef.current) {
      baselineRef.current = cloneCheckoutConfig(incoming);
      lastUpdatedAtRef.current = settings.updated_at;
      setNotice(
        'Checkout form settings were updated in Supabase. Click "Reload from Supabase" to view them, or Save Changes to keep your edits.'
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const isDirty = useMemo(
    () => JSON.stringify(draftConfig) !== JSON.stringify(baselineRef.current),
    [draftConfig]
  );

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
      const latestConfig = normalizeCheckoutFormConfig(latest.website_content);
      baselineRef.current = cloneCheckoutConfig(latestConfig);
      lastUpdatedAtRef.current = latest.updated_at;
      setDraftConfig(cloneCheckoutConfig(latestConfig));
      onSaved(latest);
      setNotice('Latest Checkout Form Settings loaded from Supabase.');
    } catch (err) {
      setError(toReadableStoreSettingsError(err, 'Unable to reload settings.'));
    } finally {
      setReloading(false);
    }
  };

  const updateField = (
    key: CheckoutFieldKey,
    updater: (prev: CheckoutFormFieldConfig) => CheckoutFormFieldConfig
  ) => {
    setError(null);
    setDraftConfig((prev) => ({
      fields: prev.fields.map((f) =>
        f.key === key
          ? { ...updater(f), visible: true, required: true }
          : f
      ),
    }));
  };

  const moveField = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= draftConfig.fields.length) return;
    setError(null);
    setDraftConfig((prev) => {
      const next = [...prev.fields];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return {
        fields: next.map((f, idx) => ({
          ...f,
          order: idx,
          visible: true,
          required: true,
        })),
      };
    });
  };

  const handleResetDefaults = () => {
    setError(null);
    setDraftConfig(cloneCheckoutConfig(DEFAULT_CHECKOUT_FORM_CONFIG));
    setNotice(
      'Default checkout form settings restored in draft. Click Save Changes to publish to Supabase.'
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSettings) {
      setError('Permission denied: only administrators can save settings.');
      return;
    }
    if (!settingsLoaded && !settings.updated_at) {
      setError(
        'Live settings have not finished loading from Supabase yet. Click "Reload from Supabase" before saving.'
      );
      return;
    }

    for (const field of draftConfig.fields) {
      if (!field.label.trim()) {
        setError(
          `Field label for "${
            field.key === 'customer_email' ? 'Customer Email' : 'Player ID'
          }" is required.`
        );
        return;
      }
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const normalizedConfig = normalizeCheckoutFormConfig({
        ...settings.website_content,
        checkout_form: draftConfig,
      });

      const emailField = normalizedConfig.fields.find(
        (f) => f.key === 'customer_email'
      );
      const playerField = normalizedConfig.fields.find(
        (f) => f.key === 'player_id'
      );

      const saved = await saveStoreSettings(userId, {
        store_settings: settings.store_settings,
        payment_settings: settings.payment_settings,
        website_content: {
          ...settings.website_content,
          email_field_label: emailField
            ? getCheckoutFieldLabel(emailField)
            : settings.website_content.email_field_label,
          player_id_field_label: playerField
            ? getCheckoutFieldLabel(playerField)
            : settings.website_content.player_id_field_label,
          checkout_form: normalizedConfig,
        },
      });

      const savedConfig = normalizeCheckoutFormConfig(saved.website_content);
      baselineRef.current = cloneCheckoutConfig(savedConfig);
      lastUpdatedAtRef.current = saved.updated_at;
      setDraftConfig(cloneCheckoutConfig(savedConfig));
      onSaved(saved);
      setNotice('Checkout Form Settings saved permanently to Supabase.');
    } catch (err) {
      setError(
        toReadableStoreSettingsError(
          err,
          'Unable to save Checkout Form Settings.'
        )
      );
    } finally {
      setSaving(false);
    }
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
          Only active administrators can customize customer checkout form fields.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-black/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-sm font-bold text-[#111827]">
              Checkout Form Settings
            </h2>
            {isDirty && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800">
                Unsaved changes
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#6B7280]">
            {settings.updated_at
              ? `Last saved in Supabase: ${new Date(settings.updated_at).toLocaleString()}`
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Field Label, Placeholder & Order Configuration */}
        <div className="xl:col-span-7 space-y-4">
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-red-50 text-[#D90429] flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-[#111827]">
                Mandatory Checkout Fields
              </h3>
              <p className="text-[11px] text-[#6B7280] mt-0.5 leading-relaxed">
                Both <span className="font-mono font-semibold">customer_email</span>{' '}
                and <span className="font-mono font-semibold">player_id</span>{' '}
                are always visible and mandatory for order processing. You can
                customize their display labels, placeholder text, and display
                order below.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {draftConfig.fields.map((field, index) => {
              const isEmail = field.key === 'customer_email';
              const displayTitle = isEmail
                ? 'Customer Email Field'
                : 'Player ID Field';
              const defaultField = DEFAULT_CHECKOUT_FORM_CONFIG.fields.find(
                (d) => d.key === field.key
              )!;

              return (
                <div
                  key={field.key}
                  className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-xl bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0">
                        {isEmail ? (
                          <Mail className="w-4 h-4 text-[#D90429]" />
                        ) : (
                          <Gamepad2 className="w-4 h-4 text-[#D90429]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="font-display text-sm font-bold text-[#111827]">
                            {displayTitle}
                          </h4>
                          <span className="px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[10px] font-mono font-semibold text-[#4B5563]">
                            key: {field.key}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-[10px] font-bold text-[#D90429]">
                            Always Required
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">
                          Position #{index + 1} · Visible &amp; Mandatory
                        </p>
                      </div>
                    </div>

                    {/* Field Order Controls */}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveField(index, -1)}
                        aria-label={`Move ${displayTitle} up`}
                        title="Move up"
                        className="min-h-[32px] min-w-[32px] rounded-lg border border-black/[0.08] bg-white hover:bg-[#F3F4F6] flex items-center justify-center text-[#374151] disabled:opacity-35"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === draftConfig.fields.length - 1}
                        onClick={() => moveField(index, 1)}
                        aria-label={`Move ${displayTitle} down`}
                        title="Move down"
                        className="min-h-[32px] min-w-[32px] rounded-lg border border-black/[0.08] bg-white hover:bg-[#F3F4F6] flex items-center justify-center text-[#374151] disabled:opacity-35"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <label className="font-semibold text-[#374151] block">
                        Display Label
                      </label>
                      <input
                        type="text"
                        enterKeyHint="next"
                        maxLength={80}
                        value={field.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateField(field.key, (prev) => ({
                            ...prev,
                            label: val,
                          }));
                        }}
                        onKeyDown={(e) =>
                          handleSequentialFieldKeyDown(e, {
                            scopeEl: e.currentTarget.form,
                          })
                        }
                        placeholder={defaultField.label}
                        className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white text-base sm:text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-[#374151] block">
                        Placeholder Text
                      </label>
                      <input
                        type="text"
                        enterKeyHint="next"
                        maxLength={100}
                        value={field.placeholder}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateField(field.key, (prev) => ({
                            ...prev,
                            placeholder: val,
                          }));
                        }}
                        onKeyDown={(e) =>
                          handleSequentialFieldKeyDown(e, {
                            scopeEl: e.currentTarget.form,
                          })
                        }
                        placeholder={defaultField.placeholder}
                        className="w-full min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white text-base sm:text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Save / Reset Actions */}
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={handleResetDefaults}
              className="min-h-[40px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>

            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-xs shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center gap-2 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>{saving ? 'Saving to Supabase...' : 'Save Changes'}</span>
            </button>
          </div>
        </div>

        {/* Right: Real-Time Customer Form Preview */}
        <div className="xl:col-span-5 xl:sticky xl:top-4 space-y-3">
          <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#111827]">
                  Live Customer Preview
                </h3>
                <p className="text-[11px] text-[#6B7280]">
                  English checkout form preview
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#F3F4F6] text-[10px] font-bold text-[#374151]">
                Real-Time
              </span>
            </div>

            <div className="rounded-2xl bg-[#F3F4F6] border border-black/[0.06] p-3.5 sm:p-5">
              <div className="w-full max-w-[340px] mx-auto bg-white rounded-2xl border border-black/[0.08] shadow-[0_12px_32px_rgba(0,0,0,0.08)] px-5 pt-5 pb-6 flex flex-col items-center">
                <div className="mb-2 flex items-center justify-center text-[#D90429]">
                  <User className="w-8 h-8" strokeWidth={2.2} />
                </div>

                <h4 className="font-display text-[17px] font-bold text-[#111827] text-center leading-snug">
                  Enter Your Details
                </h4>

                <p className="mt-1 text-[11px] text-[#6B7280] text-center tabular-nums">
                  Details attempts remaining: 3 of 3
                </p>

                <div className="w-full mt-4 space-y-3">
                  {draftConfig.fields.map((field) => {
                    const isEmail = field.key === 'customer_email';
                    const label = getCheckoutFieldLabel(field);
                    const placeholder = getCheckoutFieldPlaceholder(field);
                    const value = isEmail ? previewEmail : previewPlayerId;

                    return (
                      <div key={field.key} className="space-y-1">
                        <label className="flex items-center gap-1 text-xs font-semibold text-[#374151]">
                          <span>{label}</span>
                          <span aria-hidden="true" className="text-[#D90429]">
                            *
                          </span>
                        </label>
                        <div className="relative">
                          {isEmail ? (
                            <Mail className="w-4 h-4 text-[#6B7280] pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2" />
                          ) : (
                            <Gamepad2 className="w-4 h-4 text-[#6B7280] pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2" />
                          )}
                          <input
                            type={isEmail ? 'email' : 'text'}
                            required
                            value={value}
                            onChange={(e) =>
                              isEmail
                                ? setPreviewEmail(e.target.value)
                                : setPreviewPlayerId(e.target.value)
                            }
                            placeholder={placeholder}
                            className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#D90429]/20 focus:border-[#D90429]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="w-full min-h-[42px] mt-4 rounded-full bg-[#D90429] text-white font-display font-bold text-xs cursor-default"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
