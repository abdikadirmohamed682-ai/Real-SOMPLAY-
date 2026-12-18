import assert from 'node:assert/strict';
import type { WebsiteContentSettings } from '../types/database';
import {
  getCheckoutFieldByKey,
  getCheckoutFieldLabel,
  getCheckoutFieldPlaceholder,
  getVerificationCodeTextConfig,
  getVerificationFieldLabels,
  normalizeCheckoutFormConfig,
} from './checkoutForm';
import {
  canCustomerSubmitAccount,
  canCustomerSubmitCode,
  getAccountInfoAttemptsState,
  getCustomerRefundEligibility,
  getVerificationCodeAttemptsState,
  normalizeCustomerOrderBundle,
  validateShippingAccountInputs,
  type CustomerOrderBundle,
  type CustomerShippingOrder,
} from '../services/customerOrders';
import {
  computeTwoStageVerificationSummary,
  MAX_ACCOUNT_INFO_ATTEMPTS,
  MAX_VERIFICATION_CODE_ATTEMPTS,
  type ShippingQueueItem,
} from '../services/shippingOrders';
import { computeVerificationFlowState } from '../services/verificationFlow';
import {
  buildStaffNotifications,
  isShippingItemNeedsStaffAction,
} from '../services/staffNotifications';
import {
  DEFAULT_WEBSITE_CONTENT,
  normalizeWebsiteContentSettings,
} from '../services/storeManagement';

function makeRawOrderPayload(
  shpOverrides: Record<string, unknown> = {},
  bundleOverrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    payment_request: {
      id: 'PRQ-TEST-1',
      product_id: 'prod-1',
      product_name: '6600 Coins',
      product_type: 'coins',
      product_image_url: '',
      platform: 'android',
      expected_price: 10,
      wallet_id: 'golis_sahal',
      wallet_name: 'SAHAL',
      receiving_number: '+252900000000',
      sender_phone_raw: '0907000000',
      status: 'approved',
      rejection_reason: '',
      verified_at: '2026-01-01T00:00:00Z',
      created_at: '2026-01-01T00:00:00Z',
      ...(bundleOverrides.payment_request as Record<string, unknown> | undefined),
    },
    shipping_order: {
      id: 'SHP-TEST-1',
      daily_order_date: '2026-01-01',
      daily_order_number: 1,
      queue_bucket: 'active',
      queue_position: 1,
      active_queue_total: 1,
      queue_pass_count: 0,
      queue_pass_status: 'none',
      status: 'awaiting_account_email',
      customer_email: null,
      player_id: null,
      email_verification_status: 'not_submitted',
      account_info_attempts: 0,
      verification_code_attempts: 0,
      active_code_round: 1,
      total_code_attempts_used: 0,
      correction_phase: 'none',
      correction_phase_started_at: null,
      correction_phase_expires_at: null,
      timer_expired_flag: false,
      customer_status_note: '',
      completed_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      code_rounds: [
        {
          round_number: 1,
          max_attempts: MAX_VERIFICATION_CODE_ATTEMPTS,
          attempts_used: 0,
          remaining_attempts: MAX_VERIFICATION_CODE_ATTEMPTS,
          status: 'open',
          has_pending_attempt: false,
          has_failed_attempt: false,
          opened_at: '2026-01-01T00:00:00Z',
          closed_at: null,
        },
      ],
      ...shpOverrides,
    },
    refund_requests: [],
    support_tickets: [],
    ...bundleOverrides,
  };
}

function makeBundle(
  shpOverrides: Partial<CustomerShippingOrder> = {},
  bundleOverrides: Partial<CustomerOrderBundle> = {}
): CustomerOrderBundle {
  const normalized = normalizeCustomerOrderBundle(
    makeRawOrderPayload(
      shpOverrides as Record<string, unknown>,
      bundleOverrides as Record<string, unknown>
    )
  );
  assert.ok(normalized);
  return normalized;
}

function makeQueueItem(
  overrides: Partial<ShippingQueueItem> = {}
): ShippingQueueItem {
  return {
    id: 'SHP-Q-1',
    payment_request_id: 'PRQ-Q-1',
    daily_order_date: '2026-01-01',
    daily_order_number: 1,
    queue_bucket: 'active',
    queue_position: 1,
    queue_pass_count: 0,
    queue_pass_status: 'none',
    status: 'awaiting_account_email',
    product_name: '6600 Coins',
    platform: 'android',
    expected_price: 10,
    email_verification_status: 'not_submitted',
    account_info_attempts: 0,
    verification_code_attempts: 0,
    active_code_round: 1,
    total_code_attempts_used: 0,
    assigned_employee_id: null,
    correction_phase: 'none',
    correction_phase_expires_at: null,
    timer_expired_flag: false,
    queue_entered_at: '2026-01-01T00:00:00Z',
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

// 1. Missing Player ID rejected (empty or whitespace)
{
  const emptyId = validateShippingAccountInputs({
    customerEmail: 'player@example.com',
    playerId: '',
  });
  assert.equal(emptyId.ok, false);
  assert.equal(emptyId.reason, 'missing_player_id');

  const whitespaceId = validateShippingAccountInputs({
    customerEmail: 'player@example.com',
    playerId: '   \t\n  ',
  });
  assert.equal(whitespaceId.ok, false);
  assert.equal(whitespaceId.reason, 'missing_player_id');

  const nullId = validateShippingAccountInputs({
    customerEmail: 'player@example.com',
    playerId: null,
  });
  assert.equal(nullId.ok, false);
  assert.equal(nullId.reason, 'missing_player_id');
}

// 2. Missing Email rejected (empty or whitespace)
{
  const emptyEmail = validateShippingAccountInputs({
    customerEmail: '',
    playerId: '12345678',
  });
  assert.equal(emptyEmail.ok, false);
  assert.equal(emptyEmail.reason, 'missing_email');

  const whitespaceEmail = validateShippingAccountInputs({
    customerEmail: '   ',
    playerId: '12345678',
  });
  assert.equal(whitespaceEmail.ok, false);
  assert.equal(whitespaceEmail.reason, 'missing_email');
}

// 3. Valid trimmed inputs accepted & malformed email rejected
{
  const badEmail = validateShippingAccountInputs({
    customerEmail: 'not-an-email',
    playerId: '998877',
  });
  assert.equal(badEmail.ok, false);
  assert.equal(badEmail.reason, 'invalid_email');

  const okInput = validateShippingAccountInputs({
    customerEmail: '  player@example.com  ',
    playerId: '  88990011  ',
  });
  assert.equal(okInput.ok, true);
  assert.equal(okInput.reason, null);
  assert.equal(okInput.cleanEmail, 'player@example.com');
  assert.equal(okInput.cleanPlayerId, '88990011');
}

// 4. Stage 1 consumes up to 5 attempts then blocks 6th (including going back from Stage 2)
{
  const attempt4 = makeBundle({
    status: 'email_not_verified',
    email_verification_status: 'not_verified',
    account_info_attempts: 4,
  });
  assert.equal(canCustomerSubmitAccount(attempt4), true);
  assert.equal(getAccountInfoAttemptsState(attempt4.shipping_order).remaining, 1);

  // Going back from Stage 2 while Stage 1 < 5 and Stage 2 not exhausted is allowed
  const goBackFromStage2 = makeBundle({
    status: 'awaiting_verification_code',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 2,
    verification_code_attempts: 1,
  });
  const goBackFlow = computeVerificationFlowState(goBackFromStage2);
  assert.equal(canCustomerSubmitAccount(goBackFromStage2), true);
  assert.equal(goBackFlow.canEditAccountDetailsFromCodeStage, true);

  // After 5 Stage 1 attempts, cannot submit 6th (even if coming back from Stage 2)
  const stage1ExhaustedAfterRejection = makeBundle({
    status: 'email_not_verified',
    email_verification_status: 'not_verified',
    account_info_attempts: 5,
  });
  assert.equal(canCustomerSubmitAccount(stage1ExhaustedAfterRejection), false);
  const exhaustedFlow = computeVerificationFlowState(stage1ExhaustedAfterRejection);
  assert.equal(exhaustedFlow.isAccountVerificationExhausted, true);
  assert.equal(exhaustedFlow.isVerificationExhausted, true);

  const stage1ExhaustedInStage2 = makeBundle({
    status: 'awaiting_verification_code',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 5,
    verification_code_attempts: 0,
  });
  assert.equal(canCustomerSubmitAccount(stage1ExhaustedInStage2), false);
  assert.equal(
    computeVerificationFlowState(stage1ExhaustedInStage2)
      .canEditAccountDetailsFromCodeStage,
    false
  );
}

// 5. Stage 2 gives exactly 5 code attempts, blocks pending review, and blocks 6th attempt
{
  const attempt5Ready = makeBundle({
    status: 'code_not_verified',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 1,
    verification_code_attempts: 4,
    total_code_attempts_used: 4,
    code_rounds: [
      {
        round_number: 1,
        max_attempts: 5,
        attempts_used: 4,
        remaining_attempts: 1,
        status: 'open',
        has_pending_attempt: false,
        has_failed_attempt: true,
        opened_at: '2026-01-01T00:00:00Z',
        closed_at: null,
      },
    ],
  });
  assert.equal(canCustomerSubmitCode(attempt5Ready).allowed, true);
  assert.equal(getVerificationCodeAttemptsState(attempt5Ready.shipping_order).remaining, 1);

  const pendingReview = makeBundle({
    status: 'verifying_code',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 1,
    verification_code_attempts: 2,
    total_code_attempts_used: 2,
    code_rounds: [
      {
        round_number: 1,
        max_attempts: 5,
        attempts_used: 2,
        remaining_attempts: 3,
        status: 'open',
        has_pending_attempt: true,
        has_failed_attempt: false,
        opened_at: '2026-01-01T00:00:00Z',
        closed_at: null,
      },
    ],
  });
  const pendingRes = canCustomerSubmitCode(pendingReview);
  assert.equal(pendingRes.allowed, false);
  assert.equal(pendingRes.blockedReasonCode, 'pending_review');

  const stage2Exhausted = makeBundle({
    queue_bucket: 'support',
    status: 'escalated_to_support',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 1,
    verification_code_attempts: 5,
    total_code_attempts_used: 5,
    code_rounds: [
      {
        round_number: 1,
        max_attempts: 5,
        attempts_used: 5,
        remaining_attempts: 0,
        status: 'exhausted',
        has_pending_attempt: false,
        has_failed_attempt: true,
        opened_at: '2026-01-01T00:00:00Z',
        closed_at: '2026-01-01T00:05:00Z',
      },
    ],
  });
  const exhaustedCodeRes = canCustomerSubmitCode(stage2Exhausted);
  assert.equal(exhaustedCodeRes.allowed, false);
  assert.equal(exhaustedCodeRes.blockedReasonCode, 'all_attempts_used');
}

// 6. Attempt persistence across simulated reload / bundle re-parse
{
  const rawReloaded = makeRawOrderPayload({
    status: 'code_not_verified',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 3,
    verification_code_attempts: 4,
    total_code_attempts_used: 4,
    code_rounds: [
      {
        round_number: 1,
        max_attempts: 5,
        attempts_used: 4,
        remaining_attempts: 1,
        status: 'open',
        has_pending_attempt: false,
        has_failed_attempt: true,
        opened_at: '2026-01-01T00:00:00Z',
        closed_at: null,
      },
    ],
  });
  const reloaded = normalizeCustomerOrderBundle(rawReloaded);
  assert.ok(reloaded?.shipping_order);
  const flow = computeVerificationFlowState(reloaded);
  assert.equal(flow.accountAttemptsUsed, 3);
  assert.equal(flow.accountAttemptsRemaining, 2);
  assert.equal(flow.codeAttemptsUsed, 4);
  assert.equal(flow.codeAttemptsRemaining, 1);
  assert.equal(flow.isVerificationExhausted, false);
}

// 7. Exhausting Stage 2 escalates to support while preserving refund eligibility
{
  const escalatedOrder = makeBundle({
    queue_bucket: 'support',
    status: 'escalated_to_support',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 2,
    verification_code_attempts: 5,
    total_code_attempts_used: 5,
    code_rounds: [
      {
        round_number: 1,
        max_attempts: 5,
        attempts_used: 5,
        remaining_attempts: 0,
        status: 'exhausted',
        has_pending_attempt: false,
        has_failed_attempt: true,
        opened_at: '2026-01-01T00:00:00Z',
        closed_at: '2026-01-01T00:05:00Z',
      },
    ],
  });
  const escalatedFlow = computeVerificationFlowState(escalatedOrder);
  assert.equal(escalatedFlow.isVerificationExhausted, true);
  assert.equal(escalatedFlow.canShowCodeModal, false);
  assert.equal(canCustomerSubmitCode(escalatedOrder).allowed, false);
  assert.equal(canCustomerSubmitAccount(escalatedOrder), false);

  const refundElig = getCustomerRefundEligibility(escalatedOrder);
  assert.equal(refundElig.eligible, true);
  assert.equal(refundElig.caseType, 'verification_failed');
}

// 8. Admin changing Email label to "VVV" propagates verbatim (with checkout_form or fallback field)
{
  const configViaForm = normalizeCheckoutFormConfig({
    checkout_form: {
      fields: [
        {
          key: 'customer_email',
          label: 'VVV',
          placeholder: 'Enter VVV email',
          order: 0,
          visible: true,
          required: true,
        },
        {
          key: 'player_id',
          label: 'Player ID',
          placeholder: 'Enter ID',
          order: 1,
          visible: true,
          required: true,
        },
      ],
    },
  });
  const emailField = getCheckoutFieldByKey(configViaForm, 'customer_email');
  assert.equal(getCheckoutFieldLabel(emailField), 'VVV');
  assert.equal(getCheckoutFieldPlaceholder(emailField), 'Enter VVV email');

  // Also test email_field_label override when checkout_form still holds default label
  const configViaLegacyOverride = normalizeCheckoutFormConfig({
    email_field_label: 'VVV',
    checkout_form: {
      fields: [
        {
          key: 'customer_email',
          label: 'Email Address',
          placeholder: 'Email Address',
          order: 0,
          visible: true,
          required: true,
        },
      ],
    },
  });
  assert.equal(
    getCheckoutFieldLabel(
      getCheckoutFieldByKey(configViaLegacyOverride, 'customer_email')
    ),
    'VVV'
  );
}

// 9. Admin Verification Code label, placeholder, Player ID placeholder, and Verify button text reflect cleanly
{
  const customWebsiteContent: Partial<WebsiteContentSettings> = {
    code_field_label: 'OTP Code Here',
    code_field_placeholder: '6-digit code',
    verify_button_label: 'Confirm Code Now',
    checkout_form: {
      fields: [
        {
          key: 'customer_email',
          label: 'Game Account Email',
          placeholder: 'name@game.com',
          order: 0,
          visible: true,
          required: true,
        },
        {
          key: 'player_id',
          label: 'Konami ID',
          placeholder: 'e.g. 99887766',
          order: 1,
          visible: true,
          required: true,
        },
      ],
    },
  };

  const formCfg = normalizeCheckoutFormConfig(customWebsiteContent);
  assert.equal(
    getCheckoutFieldLabel(getCheckoutFieldByKey(formCfg, 'player_id')),
    'Konami ID'
  );
  assert.equal(
    getCheckoutFieldPlaceholder(getCheckoutFieldByKey(formCfg, 'player_id')),
    'e.g. 99887766'
  );

  const codeText = getVerificationCodeTextConfig(customWebsiteContent);
  assert.equal(codeText.codeLabel, 'OTP Code Here');
  assert.equal(codeText.codePlaceholder, '6-digit code');
  assert.equal(codeText.verifyButtonLabel, 'Confirm Code Now');

  // Empty admin strings fall back to defaults cleanly
  const fallbackCodeText = getVerificationCodeTextConfig({
    code_field_label: '   ',
    code_field_placeholder: '',
    verify_button_label: '  ',
  });
  assert.equal(fallbackCodeText.codeLabel, 'Enter verification code');
  assert.equal(fallbackCodeText.codePlaceholder, '123456 or 12345678');
  assert.equal(fallbackCodeText.verifyButtonLabel, 'Verify');
}

// 10. Staff Two-Stage summary, action detection, and notifications match 5+5 behavior
{
  const activeStage2Rejected = makeQueueItem({
    status: 'code_not_verified',
    email_verification_status: 'verified_successfully',
    account_info_attempts: 2,
    verification_code_attempts: 5,
    total_code_attempts_used: 5,
  });
  const summary = computeTwoStageVerificationSummary(activeStage2Rejected);
  assert.equal(summary.stage1Used, 2);
  assert.equal(summary.stage1Remaining, 3);
  assert.equal(summary.stage2Used, 5);
  assert.equal(summary.stage2Remaining, 0);
  assert.equal(summary.stage2Exhausted, true);
  assert.equal(isShippingItemNeedsStaffAction(activeStage2Rejected), true);

  const notifs = buildStaffNotifications({
    scope: { isAdmin: true },
    shippingOrders: [activeStage2Rejected],
  });
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].title.includes('5'));
}

// 11. All 7 verification website_content keys normalize with defaults, sync with checkout_form, and preserve extra keys
{
  const defaultsOnly = normalizeWebsiteContentSettings({
    email_field_placeholder: null as unknown as string,
    code_field_placeholder: '   ',
    banner_title: 'Special Promo',
    custom_unlisted_key: 'keep-me',
  } as Partial<WebsiteContentSettings> & { custom_unlisted_key: string });

  assert.equal(
    defaultsOnly.email_field_label,
    DEFAULT_WEBSITE_CONTENT.email_field_label
  );
  assert.equal(defaultsOnly.email_field_placeholder, 'Email Address');
  assert.equal(defaultsOnly.player_id_field_label, 'Player ID');
  assert.equal(defaultsOnly.player_id_field_placeholder, 'Player ID');
  assert.equal(defaultsOnly.code_field_label, 'Enter verification code');
  assert.equal(defaultsOnly.code_field_placeholder, '123456 or 12345678');
  assert.equal(defaultsOnly.verify_button_label, 'Verify');
  assert.equal(defaultsOnly.banner_title, 'Special Promo');
  assert.equal(
    (defaultsOnly as unknown as { custom_unlisted_key: string })
      .custom_unlisted_key,
    'keep-me'
  );

  const customAllSeven = normalizeWebsiteContentSettings({
    store_tab_label: 'Top-Up Shop',
    banner_title: 'Weekend Offer',
    email_field_label: 'Account Email',
    email_field_placeholder: 'player@mail.com',
    player_id_field_label: 'Konami User ID',
    player_id_field_placeholder: 'e.g. 10203040',
    code_field_label: '6-Digit Code',
    code_field_placeholder: 'Enter 6 digits',
    verify_button_label: 'Confirm Code',
  });
  assert.equal(customAllSeven.email_field_label, 'Account Email');
  assert.equal(customAllSeven.email_field_placeholder, 'player@mail.com');
  assert.equal(customAllSeven.player_id_field_label, 'Konami User ID');
  assert.equal(customAllSeven.player_id_field_placeholder, 'e.g. 10203040');
  assert.equal(customAllSeven.code_field_label, '6-Digit Code');
  assert.equal(customAllSeven.code_field_placeholder, 'Enter 6 digits');
  assert.equal(customAllSeven.verify_button_label, 'Confirm Code');
  assert.equal(customAllSeven.store_tab_label, 'Top-Up Shop');
  assert.equal(customAllSeven.banner_title, 'Weekend Offer');

  const syncedForm = customAllSeven.checkout_form!;
  assert.equal(
    getCheckoutFieldPlaceholder(getCheckoutFieldByKey(syncedForm, 'customer_email')),
    'player@mail.com'
  );
  assert.equal(
    getCheckoutFieldPlaceholder(getCheckoutFieldByKey(syncedForm, 'player_id')),
    'e.g. 10203040'
  );
}

// 12. Unified getVerificationFieldLabels resolves all 7 customer/staff labels cleanly with safe loading fallbacks
{
  const defaultResolved = getVerificationFieldLabels(undefined);
  assert.equal(defaultResolved.emailLabel, 'Email Address');
  assert.equal(defaultResolved.emailPlaceholder, 'Email Address');
  assert.equal(defaultResolved.playerIdLabel, 'Player ID');
  assert.equal(defaultResolved.playerIdPlaceholder, 'Player ID');
  assert.equal(defaultResolved.codeLabel, 'Enter verification code');
  assert.equal(defaultResolved.codePlaceholder, '123456 or 12345678');
  assert.equal(defaultResolved.verifyButtonLabel, 'Verify');

  const savedFromSupabase = normalizeWebsiteContentSettings({
    email_field_label: 'Konami ID Email',
    email_field_placeholder: 'name@konami.net',
    player_id_field_label: 'eFootball Player ID',
    player_id_field_placeholder: 'ASAA-123-456',
    code_field_label: 'Konami Security Code',
    code_field_placeholder: 'Enter 6-digit OTP',
    verify_button_label: 'Confirm Ownership',
  });
  const liveResolved = getVerificationFieldLabels(savedFromSupabase);
  assert.equal(liveResolved.emailLabel, 'Konami ID Email');
  assert.equal(liveResolved.emailPlaceholder, 'name@konami.net');
  assert.equal(liveResolved.playerIdLabel, 'eFootball Player ID');
  assert.equal(liveResolved.playerIdPlaceholder, 'ASAA-123-456');
  assert.equal(liveResolved.codeLabel, 'Konami Security Code');
  assert.equal(liveResolved.codePlaceholder, 'Enter 6-digit OTP');
  assert.equal(liveResolved.verifyButtonLabel, 'Confirm Ownership');
  assert.equal(
    getCheckoutFieldLabel(
      getCheckoutFieldByKey(liveResolved.checkoutFormConfig, 'customer_email')
    ),
    'Konami ID Email'
  );
  assert.equal(
    getCheckoutFieldPlaceholder(
      getCheckoutFieldByKey(liveResolved.checkoutFormConfig, 'player_id')
    ),
    'ASAA-123-456'
  );
}

console.log('verificationStages.test.ts: all 12 verification & label tests passed!');
