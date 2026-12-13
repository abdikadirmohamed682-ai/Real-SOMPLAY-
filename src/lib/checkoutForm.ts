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

  const legacyEmailLabel =
    !hasSavedCheckoutForm &&
    typeof websiteContent?.email_field_label === 'string' &&
    websiteContent.email_field_label.trim() &&
    websiteContent.email_field_label.trim() !== 'Email'
      ? websiteContent.email_field_label.trim()
      : undefined;

  const legacyPlayerIdLabel =
    !hasSavedCheckoutForm &&
    typeof websiteContent?.player_id_field_label === 'string' &&
    websiteContent.player_id_field_label.trim() &&
    websiteContent.player_id_field_label.trim() !== 'Player ID'
      ? websiteContent.player_id_field_label.trim()
      : undefined;

  const normalizedFields: CheckoutFormFieldConfig[] =
    DEFAULT_CHECKOUT_FORM_CONFIG.fields.map((def) => {
      const matched = rawFields.find((f) => f && f.key === def.key);
      const legacyOverride =
        def.key === 'customer_email' ? legacyEmailLabel : legacyPlayerIdLabel;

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

      return {
        key: def.key,
        label: rawLabel || legacyOverride || def.label,
        placeholder: rawPlaceholder || def.placeholder,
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
