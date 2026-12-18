import type {
  CheckoutFieldKey,
  CheckoutFormConfig,
  CheckoutFormFieldConfig,
  WebsiteContentSettings,
} from '../types/database';

export const DEFAULT_CHECKOUT_FORM_CONFIG: CheckoutFormConfig = {
  fields: [
    {
      key: 'customer_email',
      label: 'Email Address',
      placeholder: 'Email Address',
      order: 0,
      visible: true,
      required: true,
    },
    {
      key: 'player_id',
      label: 'Player ID',
      placeholder: 'Player ID',
      order: 1,
      visible: true,
      required: true,
    },
  ],
};

interface LegacyCheckoutFieldShape {
  key?: unknown;
  label?: unknown;
  placeholder?: unknown;
  order?: unknown;
  labels?: { en?: unknown };
  placeholders?: { en?: unknown };
}

export function normalizeCheckoutFormConfig(
  websiteContent?: Partial<WebsiteContentSettings> | null
): CheckoutFormConfig {
  const rawForm = websiteContent?.checkout_form as
    | { fields?: LegacyCheckoutFieldShape[] }
    | undefined;
  const rawFields = Array.isArray(rawForm?.fields) ? rawForm.fields : [];
  const hasSavedCheckoutForm = rawFields.length > 0;

  const customEmailFallback =
    typeof websiteContent?.email_field_label === 'string' &&
    websiteContent.email_field_label.trim() &&
    websiteContent.email_field_label.trim() !== 'Email' &&
    websiteContent.email_field_label.trim() !== 'Email Address'
      ? websiteContent.email_field_label.trim()
      : undefined;

  const customPlayerIdFallback =
    typeof websiteContent?.player_id_field_label === 'string' &&
    websiteContent.player_id_field_label.trim() &&
    websiteContent.player_id_field_label.trim() !== 'Player ID'
      ? websiteContent.player_id_field_label.trim()
      : undefined;

  const customEmailPlaceholderFallback =
    typeof websiteContent?.email_field_placeholder === 'string' &&
    websiteContent.email_field_placeholder.trim() &&
    websiteContent.email_field_placeholder.trim() !== 'Email Address'
      ? websiteContent.email_field_placeholder.trim()
      : undefined;

  const customPlayerIdPlaceholderFallback =
    typeof websiteContent?.player_id_field_placeholder === 'string' &&
    websiteContent.player_id_field_placeholder.trim() &&
    websiteContent.player_id_field_placeholder.trim() !== 'Player ID'
      ? websiteContent.player_id_field_placeholder.trim()
      : undefined;

  const normalizedFields: CheckoutFormFieldConfig[] =
    DEFAULT_CHECKOUT_FORM_CONFIG.fields.map((def) => {
      const matched = rawFields.find((f) => f && f.key === def.key);
      const customOverride =
        def.key === 'customer_email' ? customEmailFallback : customPlayerIdFallback;
      const customPlaceholderOverride =
        def.key === 'customer_email'
          ? customEmailPlaceholderFallback
          : customPlayerIdPlaceholderFallback;

      const rawLabel =
        typeof matched?.label === 'string'
          ? matched.label.trim()
          : typeof matched?.labels?.en === 'string'
            ? matched.labels.en.trim()
            : '';

      const rawPlaceholder =
        typeof matched?.placeholder === 'string'
          ? matched.placeholder.trim()
          : typeof matched?.placeholders?.en === 'string'
            ? matched.placeholders.en.trim()
            : '';

      const effectiveLabel =
        !rawLabel
          ? customOverride || def.label
          : !hasSavedCheckoutForm || rawLabel === def.label
            ? customOverride || rawLabel
            : rawLabel;

      const effectivePlaceholder =
        !rawPlaceholder
          ? customPlaceholderOverride || def.placeholder
          : !hasSavedCheckoutForm || rawPlaceholder === def.placeholder
            ? customPlaceholderOverride || rawPlaceholder
            : rawPlaceholder;

      return {
        key: def.key,
        label: effectiveLabel,
        placeholder: effectivePlaceholder,
        order:
          typeof matched?.order === 'number' && Number.isFinite(matched.order)
            ? matched.order
            : def.order,
        visible: true,
        required: true,
      };
    });

  normalizedFields.sort((a, b) => a.order - b.order);
  return {
    fields: normalizedFields.map((field, idx) => ({
      ...field,
      order: idx,
      visible: true,
      required: true,
    })),
  };
}

export function getCheckoutFieldLabel(field: CheckoutFormFieldConfig): string {
  return (
    field.label.trim() ||
    (field.key === 'customer_email' ? 'Email Address' : 'Player ID')
  );
}

export function getCheckoutFieldPlaceholder(
  field: CheckoutFormFieldConfig
): string {
  return field.placeholder.trim() || getCheckoutFieldLabel(field);
}

export function getCheckoutFieldByKey(
  config: CheckoutFormConfig,
  key: CheckoutFieldKey
): CheckoutFormFieldConfig {
  return (
    config.fields.find((f) => f.key === key) ??
    DEFAULT_CHECKOUT_FORM_CONFIG.fields.find((f) => f.key === key)!
  );
}

export function getVerificationCodeTextConfig(
  websiteContent?: Partial<WebsiteContentSettings> | null
): {
  codeLabel: string;
  codePlaceholder: string;
  verifyButtonLabel: string;
} {
  const codeLabel =
    typeof websiteContent?.code_field_label === 'string' &&
    websiteContent.code_field_label.trim()
      ? websiteContent.code_field_label.trim()
      : 'Enter verification code';
  const codePlaceholder =
    typeof websiteContent?.code_field_placeholder === 'string' &&
    websiteContent.code_field_placeholder.trim()
      ? websiteContent.code_field_placeholder.trim()
      : '123456 or 12345678';
  const verifyButtonLabel =
    typeof websiteContent?.verify_button_label === 'string' &&
    websiteContent.verify_button_label.trim()
      ? websiteContent.verify_button_label.trim()
      : 'Verify';

  return {
    codeLabel,
    codePlaceholder,
    verifyButtonLabel,
  };
}

export interface VerificationFieldLabels {
  checkoutFormConfig: CheckoutFormConfig;
  emailLabel: string;
  emailPlaceholder: string;
  playerIdLabel: string;
  playerIdPlaceholder: string;
  codeLabel: string;
  codePlaceholder: string;
  verifyButtonLabel: string;
}

export function getVerificationFieldLabels(
  websiteContent?: Partial<WebsiteContentSettings> | null
): VerificationFieldLabels {
  const checkoutFormConfig = normalizeCheckoutFormConfig(websiteContent);
  const emailField = getCheckoutFieldByKey(checkoutFormConfig, 'customer_email');
  const playerField = getCheckoutFieldByKey(checkoutFormConfig, 'player_id');
  const codeText = getVerificationCodeTextConfig(websiteContent);

  return {
    checkoutFormConfig,
    emailLabel: getCheckoutFieldLabel(emailField),
    emailPlaceholder: getCheckoutFieldPlaceholder(emailField),
    playerIdLabel: getCheckoutFieldLabel(playerField),
    playerIdPlaceholder: getCheckoutFieldPlaceholder(playerField),
    codeLabel: codeText.codeLabel,
    codePlaceholder: codeText.codePlaceholder,
    verifyButtonLabel: codeText.verifyButtonLabel,
  };
}
