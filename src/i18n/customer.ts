import type { CustomerLanguage } from './types';

export const CUSTOMER_MESSAGES = {
  en: {
    // Common / Shared Explanations
    loadingApp: 'Loading SOMPLAY...',
    loadingSection: 'Loading...',
    connectingWorkspace: 'Connecting to your SOMPLAY workspace...',
    unexpectedErrorTitle: 'Something went wrong',
    unexpectedErrorBody:
      'An unexpected error occurred while loading your account. Please try again.',
    supabaseNotConfiguredBody:
      'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment settings to enable accounts, database sync, and live features.',
    networkErrorTryAgain:
      'Network error. Please check your internet connection and try again.',
    genericActionFailed: 'Unable to complete this action. Please try again.',
    noResultsFound: 'No results found.',
    copiedToClipboard: 'Copied to clipboard.',
    guestBrowsingHint:
      'You are browsing as a visitor. Sign in or create an account anytime to post, chat, or make purchases.',

    // Navigation & Shell
    navFeedSubtitle: 'Community feed, polls, and updates from SOMPLAY players',
    navRightPanelTitle: 'Quick Access',
    navRightPanelSubtitle:
      'Jump straight to Coin packages, Player Training, or live order tracking.',
    navStoreCardBody:
      'Top up Coins or unlock Player items with instant local wallet support.',
    navTrainingCardBody:
      'Browse trained player builds, attribute boosts, and tactical guides.',
    navTournamentCardBody:
      'Check tournament brackets, schedules, and registration status.',

    // Settings Modal
    settingsDescription:
      'Manage your language preference and account controls.',
    settingsLanguageTitle: 'Website Language',
    settingsLanguageDesc:
      'Choose how explanations, instructions, and status descriptions appear across SOMPLAY. Navigation labels, buttons, field names, and gaming terms stay in English.',
    settingsLanguageSavedHint:
      'Your language preference is saved on this device.',
    settingsGuestNote:
      'You are currently browsing as a visitor. Sign in to manage your password or account session.',
    settingsSignedInAs: 'Signed in with email:',
    settingsPasswordHint:
      'Choose a strong password with at least 6 characters.',
    settingsPasswordMismatch: 'New password and confirmation do not match.',
    settingsPasswordTooShort:
      'Password must be at least 6 characters long.',
    settingsPasswordUpdated: 'Your password has been updated successfully.',
    settingsPasswordPlaceholderNew: 'Enter new password',
    settingsPasswordPlaceholderConfirm: 'Re-enter new password',
    settingsLogoutDesc:
      'Signing out ends your current session on this device.',

    // Auth Page & Auth Prompt Modal
    authWelcomeSubtitle: 'Welcome back to SOMPLAY.',
    authSignupSubtitle: 'Enter your email and password to get started.',
    authCreateSubtitle:
      'Create your SOMPLAY account to join the community and store.',
    authResetSubtitle:
      'Enter your account email to receive a recovery link.',
    authRecoverySubtitle:
      'Choose a new password for your SOMPLAY account.',
    authRecoverySubtitleWithEmail: 'Choose a new password for {email}.',
    authRecoverySignedInAs: 'Signed in as {email}.',
    authRecoverySignedInGeneric: 'Signed in.',
    authNotConfiguredError: 'Authentication is not configured.',
    authInvalidEmailError: 'Please enter a valid email address.',
    authPasswordTooShort: 'Password must be at least 6 characters.',
    authNewPasswordTooShort: 'New password must be at least 6 characters.',
    authPasswordsMismatch: 'Passwords do not match.',
    authInvalidLoginFailed: 'Authentication failed. Try again.',
    authEmailPlaceholder: 'name@example.com',
    authPasswordPlaceholder: 'Minimum 6 characters',
    authConfirmPasswordPlaceholder: 'Re-enter new password',
    authRecoverySentNotice:
      'Password recovery link sent to {email}. Open the link in your inbox (or Spam folder) to set a new password.',
    authRecoverySuccess:
      'Your password has been updated on your existing account and you are now signed in.',
    authEmailConfirmationNotice:
      'Account created! Please check your email inbox to confirm your address before signing in.',
    authNoAccountPrompt: "Don't have an account?",
    authHasAccountPrompt: 'Already have an account?',
    authPromptSubtitle: 'Log in or create a SOMPLAY account to {reason}.',
    authPromptPurchasePreserved:
      'Your selected item will remain ready as soon as you sign in.',
    authPromptDefaultReason: 'continue with this action',
    authReasonCreatePost: 'create and publish posts',
    authReasonLikePost: 'like and react to posts',
    authReasonCommentPost: 'comment on posts',
    authReasonSavePost: 'save posts to your profile',
    authReasonRepost: 'repost posts',
    authReasonFollow: 'follow other players',
    authReasonFriends: 'manage your friends list',
    authReasonViewFriends: 'view your friends',
    authReasonSendFriendRequest: 'send friend requests',
    authReasonVotePoll: 'vote in polls',
    authReasonAccessProfile: 'access your profile',
    authReasonMessages: 'send and read private messages',
    authReasonPublicChat: 'send messages in Public Chat',
    authReasonEditProfile: 'edit your profile',
    authReasonNotifications: 'view your notifications',
    authReasonTournament: 'submit a tournament registration',
    authReasonPurchaseGeneric: 'make a purchase',
    authReasonPurchaseProduct: 'purchase "{product}"',
    authReasonSettings: 'access account settings',
    authReasonAccessAccount: 'access your personal SOMPLAY account',
    desktopPendingRequests: '{count} pending {noun}',
    desktopPendingRequestSingular: 'request',
    desktopPendingRequestPlural: 'requests',
    desktopLoadProfileErrorTitle: 'Unable to load your profile',
    desktopLoadProfileErrorBody:
      'Check your connection and retry to continue into SOMPLAY.',
    loadingProfileSetup: 'Loading profile setup...',

    // Profile Setup & Editing
    completeProfileSubtitle:
      'Set up your SOMPLAY display name, unique username, and profile picture before entering the community.',
    completeProfileAvatarMeta: 'Optional · Circular 1:1 crop · Up to 5 MB',
    completeProfileAvatarInvalidType:
      'Please select a JPEG, PNG, WebP, or GIF image.',
    completeProfileAvatarTooLarge: 'Profile picture must be 5 MB or smaller.',
    completeProfileDisplayNameRequired: 'Please enter your display name.',
    completeProfileDisplayNamePlaceholder: 'How players see you on SOMPLAY',
    completeProfileBioOptional: '(Optional)',
    completeProfileBioPlaceholder:
      'Tell players about your squad, rank, or playstyle',
    completeProfileSaveFailed:
      'Unable to save your profile right now. Please try again.',
    completeProfileAvatarHint:
      'Upload a square photo and adjust it inside the circle frame.',
    completeProfileNameHint:
      'This name appears on your profile, posts, and messages.',
    completeProfileBioHint:
      'Tell other players a little bit about your team or playstyle (optional).',
    completeProfileRequiredError:
      'Please enter both a display name and an available username.',
    editProfileSubtitle:
      'Update your profile photo, display name, username, or bio.',
    profileCropSubtitle:
      'Fixed circular frame · Drag and zoom to fit',
    postCropSubtitle:
      'Fixed 1:1 square community post frame',
    squareCropSubtitle:
      'Fixed 1:1 square frame',
    cropDragPinchHint: 'Drag to move · Pinch or slide to zoom',
    cropSizeError:
      'Cropped image exceeds 5 MB limit. Try zooming or another image.',
    cropUnableToInit: 'Unable to initialize image cropper.',
    cropUnableToRead:
      'Unable to read this image. Please choose a JPEG, PNG, WebP, or GIF file.',
    cropGenericFailed: 'Unable to crop image. Try again.',

    // Username Validation & Availability
    usernameRuleHint:
      '3–30 characters: lowercase letters, numbers, and underscores (_).',
    usernameChecking: 'Checking availability...',
    usernameVerifying: 'Verifying username availability...',
    usernameAvailable: '@{username} is available.',
    usernameCurrentOwn: 'Keeping your current username @{username}.',
    usernameTaken:
      '@{username} is already taken. Try one of these available alternatives:',
    usernameTakenNoAlts:
      '@{username} is already taken. Please try a different username.',
    usernameTakenFallback:
      '@{username} is already taken. Try another username.',
    usernameTakenRace:
      '@{username} was just claimed by another player. Pick an available alternative below:',
    usernameTakenRaceNoAlts:
      '@{username} was just claimed by another player. Please enter another username.',
    usernameSuggestionsHeading: 'Available suggestions',
    usernameRequired: 'Please enter a username.',
    usernameTooShort: 'Username must be at least 3 characters.',
    usernameTooLong: 'Username must be 30 characters or fewer.',
    usernameInvalidChars:
      'Only lowercase letters, numbers, and underscores are allowed.',
    usernameNoSuggestions: 'No suggestions available right now. Try adding numbers.',
    usernameVerifyFailed:
      'Unable to check username availability right now. Please try again.',

    // Home, Posts, Comments, Friends, Messages, Notifications, Search
    homeComposerPlaceholder: 'What’s on your mind?',
    homeFeedLoading: 'Loading community feed...',
    homeFeedLoadFailed: 'Unable to load community feed.',
    homeFeedEmpty: 'No posts yet. Be the first player to share an update!',
    homeFeedEmptyBody:
      'Be the first player to share a squad, match update, or tactical poll with the SOMPLAY community.',
    homeFeedCaughtUp: 'You’re all caught up',
    homeFeedLoadMoreFailed: 'Unable to load more posts right now.',
    homeChatSubtitle:
      'Live community room for SOMPLAY players. Keep conversations respectful.',
    homeChatEmpty: 'No chat messages yet. Start the conversation!',
    homeChatPlaceholder: 'Write a message to Public Chat...',
    createPostSubtitle:
      'Share an update, match screenshot, or community poll with SOMPLAY players.',
    createPostPlaceholder: 'What’s on your mind?',
    createPostUploadHint: 'Tap to upload image',
    createPostPollHint:
      'Add at least 2 options so players can vote in your poll.',
    createPostPollMissingQuestion: 'Enter a poll question.',
    createPostPollQuestionPlaceholder: 'Ask a poll question...',
    createPostPollOptionPlaceholder: 'Option {num}',
    createPostMissingContent:
      'Write something or upload an image before posting.',
    createPostPollMinOptions:
      'Provide at least 2 poll answer options.',
    createPostImageInvalid:
      'Only image files (JPEG, PNG, WebP, GIF) are allowed.',
    createPostImageTooLarge: 'Selected image must be 20 MB or smaller.',
    createPostPublishFailed: 'Unable to publish post. Try again.',
    postImageUnavailable: 'Image unavailable',
    postPollLoginHint: 'Log in to vote',
    postPollTapHint: 'Tap an option to vote',
    postDeleteConfirm:
      'Are you sure you want to permanently delete this post? This action cannot be undone.',
    postDeleteAdminConfirm:
      'As an administrator, you are about to permanently delete this post along with its comments, likes, and poll data. This action cannot be undone.',
    postDeleteFailed: 'Unable to delete this post right now.',
    postDeletedNotice: 'Post deleted successfully.',
    postCopyLinkSuccess: 'Post link copied to clipboard.',
    postLightboxError: 'Unable to load full-resolution image',
    commentsEmpty: 'No comments yet. Start the discussion.',
    commentsPlaceholder: 'Write a comment...',
    commentsLoading: 'Loading comments...',
    commentsLoadFailed: 'Unable to load comments.',
    commentsLoadOlderFailed: 'Unable to load older comments.',
    commentsSendFailed: 'Unable to post comment.',
    commentsDeleteFailed: 'Unable to delete comment.',
    commentsLoginPrompt: 'Log in or create an account to join the discussion.',
    friendsSubtitle:
      'Connect with players, accept friend requests, and discover active members.',
    friendsLoadFailed: 'Unable to load friends.',
    friendsRespondFailed: 'Unable to respond to request.',
    friendsCancelFailed: 'Unable to cancel request.',
    friendsGuestDesc:
      'Log in to see players you follow back or chat with privately.',
    friendsPendingCount: '{count} pending {noun}',
    friendsSentYouRequest: 'Sent a friend request',
    friendsRequestsEmpty: 'You have no pending friend requests right now.',
    friendsListEmpty: 'No friends yet',
    friendsEmptyDesc:
      'Players appear here when you follow each other or exchange private messages.',
    friendsDiscoverEmpty: 'No suggested players found right now.',
    messagesSubtitle:
      'Private one-to-one conversations with your friends and contacts.',
    messagesLoadFailed: 'Unable to load conversations.',
    messagesLoadMoreFailed: 'Unable to load more conversations.',
    messagesLoadThreadFailed: 'Unable to load messages.',
    messagesLoadOlderFailed: 'Unable to load older messages.',
    messagesSendFailed: 'Failed to send message.',
    messagesGuestDesc:
      'Private conversations and direct messages are available only to signed-in players.',
    messagesGuestRightDesc:
      'Sign in to message friends and view your private conversations.',
    messagesSelectThreadHint:
      'Choose a player from your inbox to read messages or send a reply.',
    messagesEmpty: 'No messages yet',
    messagesUnreadEmpty: 'No unread conversations',
    messagesEmptyHint:
      'Open a player’s profile or tap Message on the Friends page to start a private chat.',
    messagesStartConversation: 'Start the conversation',
    messagesLoading: 'Loading messages...',
    messagesSayHello: 'Say hello to {username}',
    messagesThreadPrivacyHint:
      'Messages in this conversation are private and delivered in real time.',
    messagesPlaceholder: 'Message...',
    notifLikedPost: 'liked your post',
    notifCommentedPost: 'commented on your post',
    notifStartedFollowing: 'started following you',
    notifSentFriendRequest: 'sent you a friend request',
    notifAcceptedFriendRequest: 'accepted your friend request',
    notifInteracted: 'interacted with you',
    notifLoading: 'Loading notifications...',
    notificationsEmpty: 'No notifications yet',
    notificationsEmptyHint:
      'Likes, comments, new followers, and platform updates appear here.',
    notificationsUnreadEmpty: 'You are all caught up on unread notifications.',
    searchSubtitle:
      'Find players by name or username and explore community posts.',
    searchPlaceholder: 'Search players or posts...',
    searchEmptyPrompt:
      'Search SOMPLAY players by username or browse community posts.',
    searchLoading: 'Searching...',
    searchNoMatches: 'No matching players or posts found.',
    supabaseBannerDesc:
      'Authentication, posts, media uploads, friendships, and real-time messaging require a connected Supabase project. Set these environment variables before signing in:',
    supabaseBannerMigrationHint:
      'Apply SQL migrations in supabase/migrations/001–003 to provision tables, storage buckets, RLS policies, and Realtime.',
    profileLoadFailed: 'Unable to load profile.',
    profileGuestDesc:
      'Log in or create an account to manage your profile, publish posts, and track your followers.',
    profileNotFound: 'Player profile not found.',
    profilePostsEmpty: 'No posts published yet.',
    profileRepostsEmpty: 'No reposts yet.',
    profileLikesEmpty: 'No liked posts yet.',
    profileSavedEmpty: 'No saved posts yet.',
    profileRepostMigrationHint:
      "Reposting other players' posts appears here once database support (`post_reposts`, Migration 016) is enabled.",
    profileEndOfPosts: 'End of posts',
    profileFriendRequestSent: 'Friend request sent',
    profileRepostFailed: 'Unable to update repost right now.',
    profileEditNameRequired: 'Display name is required.',
    profileEditSaveFailed: 'Unable to save profile. Please try again.',
    profileEditCropHint: 'Fixed circular 1:1 crop frame',
    profileEditNamePlaceholder: 'Your display name',
    profileEditBioPlaceholder: 'eFootball Player. Play. Connect. Grow.',
    profileOrdersEmpty:
      'You have not placed any store orders under this account yet.',
    profileOrdersHint:
      'Track your active and past Coins & Player orders from one place.',

    // Player Training & Tournament
    trainingSectionSubtitle:
      'Explore optimized player progression builds, tactical stats, and manager setups.',
    trainingEmpty: 'No player builds match your current search or filter.',
    trainingDetailSubtitle:
      'Recommended progression points and key gameplay strengths for this player.',
    tournamentOverviewSubtitle:
      'Follow tournament rules, prize structure, and current competition status.',
    tournamentBracketSubtitle:
      'Live knockout progression across every tournament round.',
    tournamentMatchesSubtitle:
      'Scheduled fixtures, scores, and match results.',
    tournamentRegistrationSubtitle:
      'Submit your team and player details to enter the upcoming competition.',
    tournamentRegistrationSuccess:
      'Your tournament registration has been submitted successfully.',
    tournamentRegistrationEmpty:
      'Registration details are currently unavailable.',

    // Store & Checkout & Order Tracking
    storeLoadFailed: 'Unable to load store items right now. Please try again.',
    storeCheckoutStep1Hint:
      'Select your preferred local mobile money wallet and follow the payment instructions below.',
    storeCheckoutStep2Hint:
      'Dial the USSD code or send the exact amount to the receiving number, then tap confirm.',
    storeCheckoutStep3Hint:
      'Enter the sender phone number you used for the transfer so staff can verify it.',
    storeIosNotice:
      'iOS packages are currently unavailable. Switch to Android or check back later.',
    storeNoWalletsConfigured:
      'No payment wallets are configured right now. Please contact support.',
    storeSenderPhoneInvalid:
      'Please enter a valid sender phone number (7–15 digits).',
    storeTransferRefHint: 'Optional transaction reference or note for staff.',
    storeGuestDisabledNote:
      'An active account is required to submit a store order.',
    orderResumeActiveNotice:
      'You have an active order in progress. Open it anytime to continue verification.',
    orderLookupSubtitle:
      'Enter your Order ID (PRQ or SHP) to check live payment, queue, and shipping updates.',
    orderLookupNotFound:
      'No matching order was found for that ID on your session or account.',
    orderPaymentPendingDesc:
      'Our payment team is verifying your mobile transfer. This page updates automatically.',
    orderPaymentRejectedDesc:
      'Your transfer could not be matched. Check the sender phone number and submit an updated payment claim.',
    orderPaymentApprovedDesc:
      'Payment confirmed! Your order is in the live fulfillment queue.',
    orderQueueWaitingDesc:
      'Please stay ready on this screen. When you reach position #1, submit your account details promptly.',
    orderQueuePassedOnceDesc:
      'Your queue turn expired while waiting. You can request a new queue number or request a refund.',
    orderQueuePassedTwiceDesc:
      'Your second queue turn has expired. You may request a refund or contact support.',
    orderAccountSubmitHint:
      'Enter your account details accurately so staff can verify and begin top-up.',
    orderEmailVerifyingDesc:
      'Staff are checking your submitted account details now. Please keep this page open.',
    orderEmailRejectedDesc:
      'The account details could not be verified. Please double-check and re-submit within the timer window.',
    orderCodePromptDesc:
      'Enter the latest security verification code sent to your account email/authenticator.',
    orderCodeVerifyingDesc:
      'Staff are checking the verification code you submitted. Wait a moment for the result.',
    orderCodeRejectedDesc:
      'That verification code was not accepted. Submit a fresh code before the active round or timer closes.',
    orderTopupInProgressDesc:
      'Verification succeeded! Our team is completing the top-up on your account now.',
    orderCompletedDesc:
      'Your order is completed! Thank you for choosing SOMPLAY.',
    orderTimerHiddenDesc:
      'Correction check active. Staff are waiting for your updated details.',
    orderTimerVisibleDesc:
      'Time remaining in the current correction window before staff decide the next action.',
    orderTimerExpiredDesc:
      'The correction timer has expired. Wait for staff action or contact support for assistance.',
    orderRefundFeeNotice:
      'Note: Approved refunds are sent back to the original verified sender phone number (mobile transfer fees may apply).',
    orderRefundEligibilityHint:
      'Refunds are available only when verification fails or your queue turn is missed.',
    orderRefundSubmittedDesc:
      'Your refund request is under review by an administrator. Updates will appear here automatically.',
    orderRefundCompletedDesc:
      'Your refund has been sent to the verified original sender number.',
    orderSupportDesc:
      'Send a message to our support team about this order and track replies right here.',
    orderSupportPlaceholder: 'Describe your question or issue clearly...',
    orderSupportSubjectPlaceholder: 'Short summary of your issue',
    orderCancelledDesc: 'This order was cancelled.',
    trainingEmptyDesc:
      'Player training profiles published by SOMPLAY staff will appear here.',
    trainingLoadFailed: 'Unable to load Player Training gallery.',
    trainingDetailLoadFailed: 'Unable to load player details.',
    tournamentLoadFailed: 'Unable to load tournament data.',
    tournamentComingSoonBody:
      'We’re preparing exciting tournaments for the SOMPLAY community. This section will be available soon.',
    tournamentNoActiveDbError:
      'Resolve the database error above and click Retry.',
    tournamentNoActiveSetupHint:
      'Run supabase/migrations/007_tournament_system.sql in Supabase SQL Editor to initialize the tournament schema.',
    tournamentRuleKnockoutDesc:
      'Round of 32 → Round of 16 → Quarter-Finals → Semi-Finals → Final. Left and right bracket sides meet in one Final.',
    tournamentRuleTwoLegDesc:
      'Every round features First Leg and Second Leg on the same matchday with a scheduled break between legs.',
    tournamentRuleScheduleDesc:
      'Maximum of 8 two-leg matchups scheduled per day across Days 1–8, concluding with the Championship Final on Day 9.',
    tournamentRuleVerifiedDesc:
      'Winners advance by aggregate score, or recorded staff tie-break / walkover decision in cases of withdrawal or absence.',
    tournamentStaffControlsDesc:
      'Manage registration capacity, execute the 32-player draw, or update edition details.',
    tournamentDrawConfirmDesc:
      'This randomly pairs all 32 active registered players into 16 Round-of-32 matchups and locks the knockout bracket for this tournament. This action runs once and cannot be re-randomized.',
    tournamentTitlePlaceholder: 'e.g. SOMPLAY Autumn Cup',
    tournamentDescPlaceholder: 'Tournament summary and rules...',
    tournamentRegOpenSuccess: 'Registration is now open.',
    tournamentRegCloseSuccess: 'Registration is now closed.',
    tournamentRegStatusFailed: 'Unable to update registration status.',
    tournamentDrawSuccess:
      'Random 32-player draw completed. All 31 knockout matchups are scheduled.',
    tournamentDrawFailed: 'Unable to start tournament draw.',
    tournamentDetailsUpdated: 'Tournament details updated.',
    tournamentDetailsSaveFailed: 'Unable to save tournament details.',
    tournamentCreateFailed: 'Unable to create tournament.',
    tournamentBracketEmptyDesc:
      'Once 32 active players are registered and authorized staff start the random draw, all 31 matchups across the left and right bracket sides will appear here.',
    tournamentBracketExpandedHint:
      'Scroll horizontally or zoom to inspect all 31 matchups.',
    tournamentMatchesEmptyDesc:
      'Matchdays 1–8 and the Day 9 Final are generated when all 32 active players are registered and staff execute the tournament draw.',
    tournamentMatchesNoFilterMatch:
      'No matchups match the selected day and round filter.',
    tournamentSaveLeg1First: 'Save First Leg first',
    tournamentBothPlayersRequired:
      'Both players must qualify into this matchup before scores or a winner can be recorded.',
    tournamentMatchResultLocked: 'Match result is confirmed and locked.',
    tournamentScheduleUpdated: 'Match schedule updated.',
    tournamentScheduleSaveFailed: 'Unable to save match schedule.',
    tournamentScoresSaved: 'Leg scores saved.',
    tournamentScoresSaveFailed: 'Unable to save match scores.',
    tournamentWinnerConfirmed: 'Winner confirmed and advanced to next round.',
    tournamentWinnerConfirmFailed: 'Unable to confirm match winner.',
    tournamentDecisionReasonPlaceholder: 'Record decision reason...',
    tournamentWalkoverReasonPlaceholder: 'Record withdrawal or absence reason...',
    tournamentGuestRegHint:
      'Guests can browse registered players. Sign in with your SOMPLAY account to claim a place.',
    tournamentOncePerAccountHint:
      'Registration is verified once per account and closes automatically at 32 active players.',
    tournamentClosedDrawCompleted:
      'Registration is permanently closed because the 32-player draw has been completed.',
    tournamentClosedFull: 'All 32 tournament places are filled.',
    tournamentClosedByStaff: 'Tournament registration is currently closed by staff.',
    tournamentNoPlayersEmptyDesc:
      'Player entries will appear here in real time as authenticated SOMPLAY players register.',
    tournamentWalkoverHint:
      'Withdrawals and absences for players in active matchups must be resolved through the Walkover process in Matches so the reason is recorded and the opponent advances automatically.',
    tournamentStatusLockedAfterDraw:
      'Registration statuses are locked after the draw. Active matchups are resolved via Walkover in Matches.',
    tournamentRegSuccess: 'You are now registered for the tournament.',
    tournamentRegFailed: 'Unable to complete tournament registration.',
    tournamentStatusUpdateFailed: 'Unable to update player status.',
    tournamentReasonPlaceholder: 'Record reason...',
    storeProductsLoadFailed: 'Unable to load Coins & Player products.',
    storeCategoryLoadFailed: 'Unable to load {category}.',
    storeDiscountEmpty: 'No discount offers available right now.',
    storeCoinsEmpty: 'No coin packages available right now.',
    storePlayerEmpty: 'No player items available right now.',
    storeCategoryDiscountEmpty: 'No discount offers are currently available.',
    storeCategoryCoinsEmpty: 'No coin packages are currently available.',
    storeCategoryPlayerEmpty: 'No player offers are currently available.',
    storeAuthRequiredAction:
      'An account is required to make purchases. Please log in or create an account.',
    storeAuthRequiredBuyItem:
      'An account is required to make purchases on SOMPLAY. Log in or create an account to continue buying {item}.',
    storeIosOrdersUnavailable: 'iOS orders are not available right now.',
    storeIosProductOrdersUnavailable: 'iOS product orders are currently unavailable.',
    storeSelectedWalletUnavailable: 'Selected payment wallet is unavailable.',
    storeLoadingWallets: 'Loading live payment wallets...',
    storeWalletsPausedNotice:
      'Online wallet payments are temporarily paused in store settings. Please check back once an administrator enables a receiving wallet.',
    storePaymentConfigLoadFailed:
      'Unable to load payment configuration from Supabase.',
    storePaymentCodeCopied: 'Payment code copied to clipboard.',
    storeWaafiMerchantHint: 'Paying via WAAFI Merchant Account?',
    storePleaseWaitMoment: 'Please wait a moment.',
    storeQrUnavailable: 'QR code image is temporarily unavailable.',
    storeGuestTokenMissingBrowser:
      'Order {orderId} was already submitted, and the guest tracking token is not available in this browser. Contact support with your order ID and sender phone number.',
    storeSubmitPaymentFailed:
      'Unable to submit your payment verification request.',
    storeEnterSenderPhoneHint:
      'Enter the phone number you used to send {amount} via {wallet}.',
    storeSenderPhonePlaceholder: 'Sender phone number (e.g. 061xxxxxxx)',
    storeQrSendInstruction:
      'Send exact amount {amount} to the merchant account above, then return and press {button}.',
    orderWaitingTurnLine: "You're next in line",
    orderAccountAttemptsRemaining:
      'Details attempts remaining: {remaining} of {max}',
    orderPostEditWaitHint:
      'Updating your details starts a 5-minute processing wait before your next 2-minute verification code step.',
    orderAccountLimitReached:
      'All {used} of {max} account details submissions have been used.',
    orderInvalidEmailBody: 'Please enter a valid email address',
    orderRefundConfirmBody:
      'Are you sure you want to request a refund? Your payment provider or wallet may deduct a transfer fee when the money is returned. SOMPLAY cannot determine the exact fee in advance.',
    orderRefundSubmittedBody:
      'We’re working to return your money. Your refund should be processed within 24 hours. If your refund is delayed or you experience any issue, please contact our support team.',
    orderRefundCompletedBody: 'Your refund has been processed successfully.',
    orderRefundFailedBody:
      'There was an issue processing this refund. Please contact our support team.',
    orderRefundPendingBody: 'Your refund is under review by our team.',
    orderPostEditWaitingModalBody:
      'We’re processing your updated account details before your 2-minute verification code window opens.',
    orderCodeExpiredError:
      'This verification code window has expired. Please use the available recovery options.',
    orderCodeFormatError:
      'Please enter a valid 6-digit or 8-digit numeric verification code.',
    orderCodeEntryInstruction:
      'Enter the 6-digit or 8-digit verification code sent to your account.',
    orderCodeAttemptSubtitle: 'Attempt {attempt} of {max}',
    orderCodeUpdatedAttemptSubtitle: 'Updated Account · Attempt {attempt} of {max}',
    orderCodePendingReviewBody:
      'Checking submitted code for Attempt {attempt}. If another code is requested, enter it below.',
    orderCodePlaceholder: '123456 or 12345678',
    orderCodeBackendApprovalNote:
      'Account details saved. Live code submission requires backend email approval (Migration 016).',
    orderVerificationFailedDefault:
      'Verification attempts did not succeed. Your verified payment and order details remain safely saved. Choose how you would like to continue:',
    orderQueueMissedBody:
      'Your queue turn has passed. Your verified payment and order details are saved—request a new queue number or contact support for help.',
    orderResubmitWalletsPaused:
      'Online wallet payments are temporarily paused in store settings. Please check back soon or contact support.',
    orderPhoneExamplePlaceholder: 'e.g. 061xxxxxxx',
    orderLookupIdPlaceholder: 'SHP-123456 or PRQ-123456',
    orderLookupOtherDeviceHint: 'Order from another device?',
    orderLookupTokenPlaceholder: 'Paste guest access token (UUID)',
    orderSupportSubjectRequired: 'Please enter a subject.',
    orderSupportMessagePlaceholder: 'Describe how our support team can help...',
    orderReplyPlaceholder: 'Write your reply...',
    orderLoadingYourOrder: 'Loading your order…',
    orderLoadingOrdersList: 'Loading your orders...',
    orderInboxSubtitle:
      'Track your purchases, verification steps, and refund requests',
    orderInboxNoOrdersTitle: 'No orders yet',
    orderInboxNoFilteredTitle: 'No {filter} orders',
    orderInboxEmptyHint:
      'Your coin and top-up orders placed in Coins & Packs will appear here.',
    orderInboxFilterEmptyHint:
      'Switch filter tabs above or look up an order by its ID.',
    orderDbNotConfigured:
      'Store database connection is not configured in this environment.',
    orderNotFoundAuth: 'Order not found or you are not authorized to view it.',
    orderNotFoundGuest:
      'Order not found. For guest orders created on another device, use your guest access token.',
    orderDetailsLoadFailed: 'Unable to load order details.',
    orderLookupIdRequired: 'Enter your SHP ID or PRQ ID to track an order.',
    orderLookupInvalidToken: 'Guest access token must be a valid UUID.',
    orderResubmitSuccess:
      'Updated payment claim submitted for staff verification.',
    orderResubmitFailed: 'Could not update payment claim.',
    orderEnterPlayerIdRequired: 'Please enter {label}.',
    orderMaxAccountAttemptsReached:
      'Maximum of 3 account details submission attempts reached.',
    orderAccountSubmitFailed: 'Could not submit account email.',
    orderCodeExpiredTrackingError:
      'This verification code window has expired. Please use the recovery options.',
    orderCodeRequiresBackendApproval:
      'Account details are saved, but live code submission requires backend verification readiness (Migration 016 / staff email approval).',
    orderCodeSubmittedSuccess: 'Verification code submitted for review.',
    orderCodeSubmitFailed: 'Could not submit verification code.',
    orderNewQueueAssigned:
      'New queue number assigned: #{pos}. You are back in the active queue.',
    orderNewQueuePlacedBack: 'You have been placed back in the active queue.',
    orderNewQueueFailed: 'Could not request a new queue number.',
    orderNewQueueNeedsMigration:
      'Reassigning a new queue number after verification failure requires the database update (Migration 016). Your payment and order data remain safely preserved.',
    orderRefundSubmitFailed: 'Could not submit refund request.',
    orderTicketLoadFailed: 'Could not load support ticket details.',
    orderReplySentSuccess: 'Reply sent to support.',
    orderReplySendFailed: 'Could not send reply.',
    orderTicketNoMessagesYet: 'No messages loaded yet.',
    orderTrackByIdLink: 'Track an order by Order ID or Guest Token',
    orderRefundPromptQuestion: 'Do you want to request a refund?',
    orderCodeAttemptMismatch:
      'Verification code for Attempt {attempt} did not match. Enter a new code below.',
    orderStagePaymentPendingDesc:
      'Our staff is verifying your transfer claim. Your shipping queue ID (SHP) will be issued as soon as payment is approved.',
    orderStagePaymentResubmittedDesc:
      'Your updated sender details were received and are waiting for payment verification.',
    orderStagePaymentRejectedDesc:
      'Your payment claim could not be verified. Check your sender phone and wallet, then resubmit below.',
    orderStagePaymentCancelledDesc: 'This payment request has been cancelled.',
    orderStagePaymentApprovedDesc:
      'Payment has been confirmed. Refresh shortly if your shipping queue entry has not appeared yet.',
    orderStageCompletedDesc: 'Your top-up order has been completed successfully.',
    orderStageRefundedDesc:
      'Your refund has been completed and returned to your original payment method.',
    orderStageFrozenDesc:
      'Your order is currently in the Frozen list while keeping its SHP ID and Daily Number. Wait for staff or open support.',
    orderStageIncompleteDesc:
      'This order is in the Incomplete list while keeping its SHP ID and Daily Number. Contact support to continue.',
    orderStageSupportDesc:
      'Your order has been forwarded to customer support for review.',
    orderStageCorrectionExpiredDesc:
      'The correction time window has expired. Wait for staff to reopen a window, request a refund if eligible, or contact support.',
    orderStageQueueWaitingDesc:
      'Please wait until your number is called. Your position will update automatically as previous sessions are completed.',
    orderStageSubmitDetailsDesc:
      'Enter your {emailLabel} (and {playerIdLabel} if applicable) so staff can verify the destination account.',
    orderStageEmailRejectedDesc:
      'The submitted email could not be verified. You can correct your email or request a refund below.',
    orderStageVerifyingEmailDesc:
      'Your account email has been submitted and is waiting for manual employee verification.',
    orderStageAwaitingCodeDesc:
      'Your email is verified. Enter the 6-digit or 8-digit verification code requested for your account.',
    orderStageVerifyingCodeDesc:
      'Your verification code is awaiting manual staff check.',
    orderStageCodeRejectedDesc:
      'That verification code did not work. Submit a fresh 6- or 8-digit code if attempts remain, or request a refund below.',
    orderStageTopupDesc:
      'Your code has been verified and staff is completing the delivery.',
    orderStageFallbackDesc: 'Tracking your order updates.',
    orderRefundRejectedFallbackDesc:
      'Your refund request could not be approved. Please contact customer support if you need further assistance.',
    orderExhaustedCodeAttemptsDesc:
      'All 12 verification code attempts (5 + 5 + 2) did not succeed.',
    orderExhaustedFinalWindowDesc:
      'The final 2-minute verification code window expired.',
    orderExhaustedAccountAttemptsDesc:
      'All 3 account details submission attempts have been used.',
    orderEmailWaitingModalBody:
      'Your account email and Player ID have been submitted and are waiting for staff verification. The verification code step will open automatically once verified.',
    orderCodeRoundSubtitle:
      'Round {round} of 3 · {used} of {max} used ({remaining} left) · Total {totalUsed} of {totalMax}',
    orderCodeRoundPendingReviewBody:
      'Checking submitted code for Round {round} of 3 (total attempts used: {totalUsed} of {totalMax}).',
    orderCodeRoundExhaustedWaitBody:
      'All {max} attempts in Round {round} of 3 have been used. Please wait for staff to open Round {nextRound} ({nextMax} attempts), or request a refund below.',
    orderCodeRoundMismatch:
      'That verification code did not match. Enter a new code below ({remaining} of {max} left in Round {round}).',
    orderWindowExpiredRecoveryNote:
      'This correction window has expired. Wait for staff to reopen a window, request a refund if eligible, or contact support.',
    orderCodeBlockedPendingReview:
      'Your latest verification code is currently being reviewed by staff.',
    orderCodeBlockedWindowExpired:
      'The code entry window has expired. Please wait for staff to reopen a window or request support.',
    orderCodeBlockedAllAttemptsUsed:
      'All 12 verification code attempts (5 + 5 + 2) have been used.',
    orderCodeBlockedRoundClosed:
      'This code round is closed. Please wait for staff to allow the next round.',
    orderCodeBlockedRoundMaxReached:
      'Maximum attempts for the current round have been reached. Please wait for staff action.',
    postRepostedBy: 'Reposted by {name}',
  },

  so: {
    // Common / Shared Explanations (STRICTLY EXPLANATIONS ONLY — labels/buttons/tabs/gaming terms stay English!)
    loadingApp: 'Waxaa la soo raraya SOMPLAY...',
    loadingSection: 'Waxaa la soo raraya...',
    connectingWorkspace: 'Waxaa lagu xirayaa boggagaaga SOMPLAY...',
    unexpectedErrorTitle: 'Khalad lama filaan ah ayaa dhacay',
    unexpectedErrorBody:
      'Khalad lama filaan ah ayaa dhacay intii la soo rarayay akoonkaaga. Fadlan isku day mar kale.',
    supabaseNotConfiguredBody:
      'Xiriirka Supabase weli lama dejin. Ku dar VITE_SUPABASE_URL iyo VITE_SUPABASE_ANON_KEY si akoonnada iyo xogta dhabta ahi u shaqeeyaan.',
    networkErrorTryAgain:
      'Khalad dhanka internet-ka ah ayaa dhacay. Fadlan hubi khadkaaga oo isku day mar kale.',
    genericActionFailed:
      'Hawshan lama dhammaystiri karin hadda. Fadlan isku day mar kale.',
    noResultsFound: 'Wax natiijo ah lama helin.',
    copiedToClipboard: 'Xogta waa la koobiyeeyay.',
    guestBrowsingHint:
      'Waxaad hadda ku jirtaa booqasho caadi ah. Soo gal akoonkaaga ama mid cusub samee markasta oo aad rabto inaad wax qorto, sheekaysato, ama wax iibsato.',

    // Navigation & Shell
    navFeedSubtitle:
      'Qoraallada bulshada, codbixinnada, iyo wararka ciyaartoyda SOMPLAY',
    navRightPanelTitle: 'Quick Access',
    navRightPanelSubtitle:
      'Si degdeg ah u aad xirmooyinka Coins, Player Training, ama la socodka dalabaadkaaga.',
    navStoreCardBody:
      'Ku shubo Coins ama fur alaabta Player adigoo adeegsanaya hababka lacag-bixinta maxalliga ah.',
    navTrainingCardBody:
      'Baadh qaababka tababarka ciyaartoyda, awoodaha la kordhiyay, iyo tilmaamaha xeeladda.',
    navTournamentCardBody:
      'Eeg jadwalka tartamada, kulamada socda, iyo xaaladda isdiiwaangelinta.',

    // Settings Modal
    settingsDescription:
      'Maamul doorashada luqadda iyo dejinta akoonkaaga.',
    settingsLanguageTitle: 'Website Language',
    settingsLanguageDesc:
      'Dooro luqadda ay ku soo baxaan sharraxaadaha, tilmaamaha, iyo farriimaha xaaladda ee SOMPLAY. Magacyada boggaga, badhannada, meelaha xogta la geliyo, iyo ereyada ciyaaruhu waxay ku sii jirayaan Ingiriisi.',
    settingsLanguageSavedHint:
      'Doorashada luqaddaada waxaa lagu kaydiyaa qalabkan.',
    settingsGuestNote:
      'Waxaad hadda ku jirtaa booqasho aan akoon lahayn. Soo gal akoonkaaga si aad u beddesho erayga sirta ah ama u maamusho fadhigaaga.',
    settingsSignedInAs: 'Waxaad ku soo gashay email-ka:',
    settingsPasswordHint:
      'Dooro eray sir ah oo adag oo ka kooban ugu yaraan 6 xaraf.',
    settingsPasswordMismatch:
      'Erayga sirta ah ee cusub iyo xaqiijintiisu isma waafaqsana.',
    settingsPasswordTooShort:
      'Erayga sirta ah waa inuu noqdaa ugu yaraan 6 xaraf.',
    settingsPasswordUpdated:
      'Eraygaaga sirta ah si guul leh ayaa loo cusboonaysiiyay.',
    settingsPasswordPlaceholderNew: 'Geli erayga sirta ah ee cusub',
    settingsPasswordPlaceholderConfirm: 'Ku celi erayga sirta ah ee cusub',
    settingsLogoutDesc:
      'Ka bixitaanku wuxuu xirayaa akoonkaaga ka furan qalabkan.',

    // Auth Page & Auth Prompt Modal
    authWelcomeSubtitle:
      'Ku soo dhawoow SOMPLAY mar kale. Soo gal si aad u sii wadato.',
    authSignupSubtitle: 'Geli email-kaaga iyo eraygaaga sirta ah si aad u bilowdo.',
    authCreateSubtitle:
      'Samee akoonkaaga SOMPLAY si aad ugu biirto bulshada iyo dukaanka.',
    authResetSubtitle:
      'Geli email-kaaga si laguu soo diro xiriiriyaha dib u dejinta erayga sirta ah.',
    authRecoverySubtitle:
      'Dooro eray sir ah oo cusub oo loogu talagalay akoonkaaga SOMPLAY.',
    authRecoverySubtitleWithEmail: 'Dooro eray sir ah oo cusub oo loogu talagalay {email}.',
    authRecoverySignedInAs: 'Waxaad ku soo gashay {email}.',
    authRecoverySignedInGeneric: 'Waad soo gashay.',
    authNotConfiguredError: 'Nidaamka gelitaanka weli lama dejin.',
    authInvalidEmailError: 'Fadlan geli cinwaan email ah oo sax ah.',
    authPasswordTooShort: 'Erayga sirta ah waa inuu noqdaa ugu yaraan 6 xaraf.',
    authNewPasswordTooShort:
      'Erayga sirta ah ee cusub waa inuu noqdaa ugu yaraan 6 xaraf.',
    authPasswordsMismatch: 'Erayada sirta ahi isma waafaqsana.',
    authInvalidLoginFailed: 'Gelitaanku wuu fashilmay. Isku day mar kale.',
    authEmailPlaceholder: 'name@example.com',
    authPasswordPlaceholder: 'Ugu yaraan 6 xaraf',
    authConfirmPasswordPlaceholder: 'Ku celi erayga sirta ah ee cusub',
    authRecoverySentNotice:
      'Xiriiriyaha soo celinta erayga sirta ah waxaa loo diray {email}. Ka fur sanduuqa email-kaaga (ama Spam) si aad u dejiso eray sir ah oo cusub.',
    authRecoverySuccess:
      'Eraygaaga sirta ah waa lagu cusboonaysiiyay akoonkaaga hadda jira, waadna soo gashay.',
    authEmailConfirmationNotice:
      'Akoonka waa la abuuray! Fadlan hubi sanduuqa email-kaaga si aad u xaqiijiso cinwaankaaga kahor intaadan soo gelin.',
    authNoAccountPrompt: 'Akoon ma lihid miyaa?',
    authHasAccountPrompt: 'Hore ma u lahayd akoon?',
    authPromptSubtitle:
      'Fadlan soo gal akoonkaaga ama mid cusub samee si aad {reason}.',
    authPromptPurchasePreserved:
      'Alaabtii aad dooratay way kuu diyaarsanaan doontaa isla marka aad soo gasho.',
    authPromptDefaultReason: 'u sii wadato hawshan',
    authReasonCreatePost: 'u abuurto oo aad u daabacdo qoraallo',
    authReasonLikePost: 'u jeclaato qoraallada',
    authReasonCommentPost: 'faallo uga bixiso qoraallada',
    authReasonSavePost: 'ugu kaydsato qoraallada profile-kaaga',
    authReasonRepost: 'dib ugu wadaagto qoraallada',
    authReasonFollow: 'u raacdo ciyaartoyda kale',
    authReasonFriends: 'u maamusho liiska saaxiibbadaada',
    authReasonViewFriends: 'u aragto saaxiibbadaada',
    authReasonSendFriendRequest: 'u dirto codsiyo saaxiibtinimo',
    authReasonVotePoll: 'uga codeyso codbixinta',
    authReasonAccessProfile: 'u gasho profile-kaaga',
    authReasonMessages: 'u dirto oo aad u akhrido farriimaha gaarka ah',
    authReasonPublicChat: 'farriimo ugu dirto Public Chat',
    authReasonEditProfile: 'u wax ka beddesho profile-kaaga',
    authReasonNotifications: 'u aragto ogeysiisyadaada',
    authReasonTournament: 'u gudbiso isdiiwaangelinta tartanka',
    authReasonPurchaseGeneric: 'u samayso iibsi',
    authReasonPurchaseProduct: 'u iibsato "{product}"',
    authReasonSettings: 'u gasho dejinta akoonkaaga',
    authReasonAccessAccount: 'u gasho akoonkaaga gaarka ah ee SOMPLAY',
    desktopPendingRequests: '{count} {noun} oo sugaya',
    desktopPendingRequestSingular: 'codsi',
    desktopPendingRequestPlural: 'codsiyo',
    desktopLoadProfileErrorTitle: 'Lama soo rari karin profile-kaaga',
    desktopLoadProfileErrorBody:
      'Hubi xiriirka internet-ka oo isku day mar kale si aad ugu sii socoto SOMPLAY.',
    loadingProfileSetup: 'Waxaa la soo raraya dejinta profile-ka...',

    // Profile Setup & Editing
    completeProfileSubtitle:
      'Deji magacaaga muuqda, username-kaaga gaarka ah, iyo sawirka profile-kaaga ee SOMPLAY kahor intaadan gelin bulshada.',
    completeProfileAvatarMeta: 'Ikhtiyaari · Goobin 1:1 ah · Ugu badnaan 5 MB',
    completeProfileAvatarInvalidType:
      'Fadlan dooro sawir ah nooca JPEG, PNG, WebP, ama GIF.',
    completeProfileAvatarTooLarge:
      'Sawirka profile-ku waa inuu ahaadaa 5 MB ama ka yar.',
    completeProfileDisplayNameRequired: 'Fadlan geli magacaaga muuqda.',
    completeProfileDisplayNamePlaceholder:
      'Sida ay ciyaartoydu kuugu arkaan SOMPLAY',
    completeProfileBioOptional: '(Ikhtiyaari)',
    completeProfileBioPlaceholder:
      'U sheeg ciyaartoyda kooxdaada, darajadaada, ama habka ciyaartaada',
    completeProfileSaveFailed:
      'Profile-kaaga hadda lama kaydin karin. Fadlan isku day mar kale.',
    completeProfileAvatarHint:
      'Soo geli sawir labajibbaaran kadibna ku hagaaji gudaha wareegga.',
    completeProfileNameHint:
      'Magacan wuxuu ka soo muuqanayaa profile-kaaga, qoraalladaada, iyo farriimahaaga.',
    completeProfileBioHint:
      'U sheeg ciyaartoyda kale wax yar oo ku saabsan kooxdaada ama habka ciyaartaada (ikhtiyaari).',
    completeProfileRequiredError:
      'Fadlan geli magaca muuqda iyo username bannaan.',
    editProfileSubtitle:
      'Cusboonaysii sawirka profile-kaaga, magaca muuqda, username-kaaga, ama bio-gaaga.',
    profileCropSubtitle:
      'Qaab goobin ah · Jiid oo weynee si uu u buuxiyo wareegga',
    postCropSubtitle:
      'Qaab labajibbaaran 1:1 ah oo loogu talagalay qoraallada bulshada',
    squareCropSubtitle:
      'Qaab labajibbaaran oo 1:1 ah',
    cropDragPinchHint:
      'Jiid si aad u dhaqaajiso · Qabo ama jiid si aad u weynayso',
    cropSizeError:
      'Sawirka la jaray wuu ka weyn yahay xadka 5 MB. Isku day inaad yarayso ama sawir kale doorato.',
    cropUnableToInit: 'Lama bilaabi karin qalabka jarista sawirka.',
    cropUnableToRead:
      'Sawirkan lama akhrin karin. Fadlan dooro fayl JPEG, PNG, WebP, ama GIF ah.',
    cropGenericFailed: 'Sawirka lama jari karin. Isku day mar kale.',

    // Username Validation & Availability
    usernameRuleHint:
      '3–30 xaraf oo ka kooban xarfaha yaryar, tirooyinka, iyo calaamadda hoose (_) oo keliya.',
    usernameChecking: 'Waxaa la hubinayaa in username-kan uu bannaan yahay...',
    usernameVerifying: 'Waxaa la xaqiijinayaa helitaanka username-ka...',
    usernameAvailable: '@{username} wuu bannaan yahay.',
    usernameCurrentOwn: 'Waxaad haysataa username-kaaga hadda @{username}.',
    usernameTaken:
      '@{username} hore ayaa loo qaatay. Isku day mid ka mid ah xulashooyinkan bannaan:',
    usernameTakenNoAlts:
      '@{username} hore ayaa loo qaatay. Fadlan isku day username kale.',
    usernameTakenFallback:
      '@{username} hore ayaa loo qaatay. Isku day username kale.',
    usernameTakenRace:
      '@{username} waxaa hadda qaatay ciyaaryahan kale. Hoosta ka dooro mid bannaan:',
    usernameTakenRaceNoAlts:
      '@{username} waxaa hadda qaatay ciyaaryahan kale. Fadlan geli username kale.',
    usernameSuggestionsHeading: 'Available suggestions',
    usernameRequired: 'Fadlan geli username.',
    usernameTooShort: 'Username-ku waa inuu noqdaa ugu yaraan 3 xaraf.',
    usernameTooLong: 'Username-ku waa inuu ka badnaan 30 xaraf.',
    usernameInvalidChars:
      'Waxaa la oggol yahay oo keliya xarfaha yaryar, tirooyinka, iyo calaamadda hoose (_).',
    usernameNoSuggestions:
      'Wax talooyin ah hadda lama heli karo. Isku day inaad ku darto tirooyin.',
    usernameVerifyFailed:
      'Lama hubin karin helitaanka username-ka hadda. Fadlan isku day mar kale.',

    // Home, Posts, Comments, Friends, Messages, Notifications, Search
    homeComposerPlaceholder: 'Maxaa maskaxdaada ku jira?',
    homeFeedLoading: 'Waxaa la soo raraya qoraallada bulshada...',
    homeFeedLoadFailed: 'Lama soo rari karin qoraallada bulshada.',
    homeFeedEmpty:
      'Weli wax qoraal ah ma jiraan. Noqo ciyaaryahankii ugu horreeyay ee wax wadaaga!',
    homeFeedEmptyBody:
      'Noqo ciyaaryahankii ugu horreeyay ee bulshada SOMPLAY la wadaaga koox, war ciyaar, ama codbixin xeeladaysan.',
    homeFeedCaughtUp: 'Dhammaan qoraallada cusub waad aragtay',
    homeFeedLoadMoreFailed: 'Lama soo rari karin qoraallo dheeraad ah hadda.',
    homeChatSubtitle:
      'Qolka sheekada tooska ah ee ciyaartoyda SOMPLAY. Ilaali ixtiraamka wadahadalka.',
    homeChatEmpty: 'Weli wax farriimo ah ma jiraan. Bilow wadahadalka!',
    homeChatPlaceholder: 'Ku qor farriin Public Chat...',
    createPostSubtitle:
      'La wadaag ciyaartoyda SOMPLAY warar, sawirro ciyaar, ama codbixin.',
    createPostPlaceholder: 'Maxaa maskaxdaada ku jira?',
    createPostUploadHint: 'Taabo si aad sawir u soo geliso',
    createPostPollHint:
      'Ku dar ugu yaraan 2 doorasho si ciyaartoydu ugu codeeyaan.',
    createPostPollMissingQuestion: 'Geli su’aasha codbixinta.',
    createPostPollQuestionPlaceholder: 'Weydii su’aasha codbixinta...',
    createPostPollOptionPlaceholder: 'Doorashada {num}',
    createPostMissingContent:
      'Wax qor ama soo geli sawir kahor intaadan daabicin.',
    createPostPollMinOptions:
      'Fadlan geli ugu yaraan 2 doorasho oo jawaab codbixin ah.',
    createPostImageInvalid:
      'Faylasha sawirrada (JPEG, PNG, WebP, GIF) oo keliya ayaa la oggol yahay.',
    createPostImageTooLarge:
      'Sawirka la doortay waa inuu ahaadaa 20 MB ama ka yar.',
    createPostPublishFailed: 'Qoraalka lama daabici karin. Isku day mar kale.',
    postImageUnavailable: 'Sawirka lama heli karo',
    postPollLoginHint: 'Soo gal si aad u codeyso',
    postPollTapHint: 'Taabo doorasho si aad u codeyso',
    postDeleteConfirm:
      'Ma hubtaa inaad si joogto ah u tirtirto qoraalkan? Tallaabadan dib looma celin karo.',
    postDeleteAdminConfirm:
      'Maamule ahaan, waxaad si joogto ah u tirtiraysaa qoraalkan iyo dhammaan faallooyinka, jeclaanshaha, iyo xogta codbixinta. Tallaabadan dib looma celin karo.',
    postDeleteFailed: 'Qoraalkan hadda lama tirtiri karin.',
    postDeletedNotice: 'Qoraalka si guul leh ayaa loo tirtiray.',
    postCopyLinkSuccess: 'Xiriiriyaha qoraalka waa la koobiyeeyay.',
    postLightboxError: 'Lama soo rari karin sawirka buuxa',
    commentsEmpty: 'Weli wax faallo ah ma jiraan. Bilow doodda.',
    commentsPlaceholder: 'Qor faallo...',
    commentsLoading: 'Waxaa la soo raraya faallooyinka...',
    commentsLoadFailed: 'Lama soo rari karin faallooyinka.',
    commentsLoadOlderFailed: 'Lama soo rari karin faallooyinkii hore.',
    commentsSendFailed: 'Faallada lama daabici karin.',
    commentsDeleteFailed: 'Faallada lama tirtiri karin.',
    commentsLoginPrompt:
      'Soo gal ama akoon samee si aad uga qayb qaadato doodda.',
    friendsSubtitle:
      'La xiriir ciyaartoyda, aqbal codsiyada saaxiibtinimada, oo hel xubnaha firfircoon.',
    friendsLoadFailed: 'Lama soo rari karin saaxiibbada.',
    friendsRespondFailed: 'Lagama jawaabi karin codsiga.',
    friendsCancelFailed: 'Lama joojin karin codsiga.',
    friendsGuestDesc:
      'Soo gal si aad u aragto ciyaartoyda aad is-raacdaan ama si gaar ah ula sheekaysato.',
    friendsPendingCount: '{count} {noun} oo sugaya',
    friendsSentYouRequest: 'Wuxuu soo diray codsi saaxiibtinimo',
    friendsRequestsEmpty: 'Ma jiraan codsiyo saaxiibtinimo oo sugaya hadda.',
    friendsListEmpty: 'Weli wax saaxiibbo ah ma jiraan',
    friendsEmptyDesc:
      'Ciyaartoydu waxay halkan ka soo muuqdaan marka aad is-raacdaan ama farriimo gaar ah is-dhaafsataan.',
    friendsDiscoverEmpty: 'Wax ciyaartoy la soo jeediyay hadda lama helin.',
    messagesSubtitle:
      'Sheekooyin gaar ah oo dhexmara adiga iyo saaxiibbadaada.',
    messagesLoadFailed: 'Lama soo rari karin wadahadallada.',
    messagesLoadMoreFailed: 'Lama soo rari karin wadahadallo dheeraad ah.',
    messagesLoadThreadFailed: 'Lama soo rari karin farriimaha.',
    messagesLoadOlderFailed: 'Lama soo rari karin farriimo hore.',
    messagesSendFailed: 'Farriinta lama diri karin.',
    messagesGuestDesc:
      'Sheekooyinka gaarka ah iyo farriimaha tooska ah waxaa heli kara oo keliya ciyaartoyda soo galay akoonkooda.',
    messagesGuestRightDesc:
      'Soo gal si aad farriimo ugu dirto saaxiibbadaada oo aad u aragto wadahadalladaada gaarka ah.',
    messagesSelectThreadHint:
      'Ka dooro ciyaaryahan liiska farriimaha si aad u akhrido farriimaha ama jawaab u dirto.',
    messagesEmpty: 'Weli wax farriimo ah ma jiraan',
    messagesUnreadEmpty: 'Ma jiraan wadahadallo aan la akhrin',
    messagesEmptyHint:
      'Fur profile-ka ciyaaryahan ama taabo Message bogga Friends si aad u bilowdo sheeko gaar ah.',
    messagesStartConversation: 'Bilow wadahadalka',
    messagesLoading: 'Waxaa la soo raraya farriimaha...',
    messagesSayHello: 'Salaan {username}',
    messagesThreadPrivacyHint:
      'Farriimaha wadahadalkan ku jira waa kuwo gaar ah oo si toos ah loo gaarsiiyo.',
    messagesPlaceholder: 'Farriin...',
    notifLikedPost: 'ayaa ka helay qoraalkaaga',
    notifCommentedPost: 'ayaa faallo ka bixiyay qoraalkaaga',
    notifStartedFollowing: 'ayaa bilaabay inuu ku raaco',
    notifSentFriendRequest: 'ayaa kuu soo diray codsi saaxiibtinimo',
    notifAcceptedFriendRequest: 'ayaa aqbalay codsigaagii saaxiibtinimada',
    notifInteracted: 'ayaa kula falgalay',
    notifLoading: 'Waxaa la soo raraya ogeysiisyada...',
    notificationsEmpty: 'Weli ma jiraan wax ogeysiis ah',
    notificationsEmptyHint:
      'Jeclaanshaha, faallooyinka, dadka cusub ee ku raaca, iyo wararka madashu waxay ka soo muuqdaan halkan.',
    notificationsUnreadEmpty: 'Dhammaan ogeysiisyada aan la akhrin waad aragtay.',
    searchSubtitle:
      'Ka raadi ciyaartoyda magaca ama username-ka oo baadh qoraallada bulshada.',
    searchPlaceholder: 'Raadi ciyaartoy ama qoraallo...',
    searchEmptyPrompt:
      'Ka raadi ciyaartoyda SOMPLAY username-kooda ama baadh qoraallada bulshada.',
    searchLoading: 'Waxaa la raadinayaa...',
    searchNoMatches: 'Wax ciyaartoy ah ama qoraallo ah oo u dhigma lama helin.',
    supabaseBannerDesc:
      'Gelitaanka, qoraallada, soo gelinta sawirrada, saaxiibtinimada, iyo farriimaha tooska ah waxay u baahan yihiin mashruuc Supabase ah oo ku xiran. Deji doorsoomayaashan deegaanka kahor intaadan soo gelin:',
    supabaseBannerMigrationHint:
      'Hirgeli SQL migrations-ka ku jira supabase/migrations/001–003 si loo diyaariyo miisaska, kaydinta sawirrada, xeerarka RLS, iyo Realtime.',
    profileLoadFailed: 'Lama soo rari karin profile-ka.',
    profileGuestDesc:
      'Soo gal ama akoon samee si aad u maamusho profile-kaaga, u daabacdo qoraallo, oo aad ula socoto dadka ku raaca.',
    profileNotFound: 'Profile-ka ciyaaryahankan lama helin.',
    profilePostsEmpty: 'Weli wax qoraallo ah lama daabicin.',
    profileRepostsEmpty: 'Weli wax dib loo wadaagay ma jiraan.',
    profileLikesEmpty: 'Weli wax qoraallo la jecel yahay ma jiraan.',
    profileSavedEmpty: 'Weli wax qoraallo la kaydiyay ma jiraan.',
    profileRepostMigrationHint:
      'Dib-u-wadaagista qoraallada ciyaartoyda kale waxay halkan ka soo muuqan doontaa marka taageerada xogta (`post_reposts`, Migration 016) la hawlgeliyo.',
    profileEndOfPosts: 'Dhammaadka qoraallada',
    profileFriendRequestSent: 'Codsiga saaxiibtinimada waa la diray',
    profileRepostFailed: 'Dib-u-wadaagista hadda lama cusboonaysiin karin.',
    profileEditNameRequired: 'Magaca muuqda waa lagama maarmaan.',
    profileEditSaveFailed: 'Profile-ka lama kaydin karin. Fadlan isku day mar kale.',
    profileEditCropHint: 'Qaab goobin ah oo 1:1 ah',
    profileEditNamePlaceholder: 'Magacaaga muuqda',
    profileEditBioPlaceholder: 'Ciyaaryahan eFootball. Ciyaar. Xiriir. Horumar.',
    profileOrdersEmpty:
      'Weli ma aadan samayn wax dalab dukaan ah adigoo adeegsanaya akoonkan.',
    profileOrdersHint:
      'Ka la soco meel keliya dalabaadkaaga Coins & Player ee socda iyo kuwii hore.',

    // Player Training & Tournament
    trainingSectionSubtitle:
      'Sahmi qaababka ugu fiican ee horumarinta ciyaartoyda, tirakoobka xeeladda, iyo tababarayaasha.',
    trainingEmpty:
      'Ma jiraan ciyaartoy u dhigma raadintaada ama shaandhayntaada hadda.',
    trainingDetailSubtitle:
      'Dhibcaha horumarinta ee lagula talinayo iyo awoodaha ugu muhiimsan ee ciyaaryahankan.',
    tournamentOverviewSubtitle:
      'Raac xeerarka tartanka, qaabka abaalmarinnada, iyo xaaladda tartanka hadda.',
    tournamentBracketSubtitle:
      'Horumarka tooska ah ee wareegyada kala baxa ee tartanka.',
    tournamentMatchesSubtitle:
      'Kulamada la qorsheeyay, dhibcaha, iyo natiijooyinka ciyaaraha.',
    tournamentRegistrationSubtitle:
      'Gudbi faahfaahinta kooxdaada iyo ciyaaryahankaaga si aad uga qaybgasho tartanka soo socda.',
    tournamentRegistrationSuccess:
      'Isdiiwaangelintaada tartanka si guul leh ayaa loo gudbiyay.',
    tournamentRegistrationEmpty:
      'Faahfaahinta isdiiwaangelintu hadda lama heli karo.',

    // Store & Checkout & Order Tracking
    storeLoadFailed:
      'Alaabta dukaanka lama soo rari karin hadda. Fadlan isku day mar kale.',
    storeCheckoutStep1Hint:
      'Dooro jeebka lacag-bixinta ee aad rabto kadibna raac tilmaamaha hoose.',
    storeCheckoutStep2Hint:
      'Garaac koodhka USSD ama u dir lacagta saxda ah lambarka qabashada, kadibna taabo xaqiijinta.',
    storeCheckoutStep3Hint:
      'Geli lambarka taleefanka ee aad lacagta ka soo dirtay si shaqaaluhu u hubiyaan.',
    storeIosNotice:
      'Xirmooyinka iOS hadda diyaar ma aha. U wareeg Android ama dib u hubi mar dambe.',
    storeNoWalletsConfigured:
      'Ma jiraan habab lacag-bixin oo diyaar ah hadda. Fadlan la xiriir taageerada.',
    storeSenderPhoneInvalid:
      'Fadlan geli lambar taleefan oo sax ah (7–15 lambar).',
    storeTransferRefHint:
      'Tixraaca lacag-dirista ama farriin gaaban oo loogu talagalay shaqaalaha (ikhtiyaari).',
    storeGuestDisabledNote:
      'Waxaa loo baahan yahay akoon furan si aad u gudbiso dalab dukaan.',
    orderResumeActiveNotice:
      'Waxaad leedahay dalab firfircoon oo socda. Fur wakhti kasta si aad u sii wadato xaqiijinta.',
    orderLookupSubtitle:
      'Geli lambarka dalabkaaga (PRQ ama SHP) si aad u aragto xaaladda lacag-bixinta, safka, iyo dirista.',
    orderLookupNotFound:
      'Lama helin dalab u dhigma lambarkaas gudaha fadhigaaga ama akoonkaaga.',
    orderPaymentPendingDesc:
      'Kooxdayada lacag-bixinta ayaa hubinaysa lacag-diristaada. Boggan si toos ah ayuu isu cusboonaysiinayaa.',
    orderPaymentRejectedDesc:
      'Lacag-diristaada lama xaqiijin karin. Hubi lambarka diraha oo dib u gudbi xogta lacag-bixinta.',
    orderPaymentApprovedDesc:
      'Lacag-bixinta waa la xaqiijiyay! Dalabkaagu hadda wuxuu ku jiraa safka fulinta tooska ah.',
    orderQueueWaitingDesc:
      'Fadlan diyaar ku noqo shaashaddan. Marka aad gaarto booska #1, si degdeg ah u gudbi xogta akoonkaaga.',
    orderQueuePassedOnceDesc:
      'Waqtigaagii safka wuu dhacay intii la sugayay. Waad dalban kartaa lambar saf oo cusub ama celin lacag.',
    orderQueuePassedTwiceDesc:
      'Wareeggaagii labaad ee safka wuu dhacay. Waxaad codsan kartaa celin lacag ama la xiriir taageerada.',
    orderAccountSubmitHint:
      'Si sax ah u geli xogta akoonkaaga si shaqaaluhu u hubiyaan oo ay u bilaabaan ku shubista.',
    orderEmailVerifyingDesc:
      'Shaqaaluhu waxay hadda hubinayaan xogta akoonka aad soo dirtay. Fadlan boggan ha xirin.',
    orderEmailRejectedDesc:
      'Xogta akoonka lama xaqiijin karin. Fadlan dib u hubi oo mar kale dir inta uusan dhamaan waqtiga sixitaanku.',
    orderCodePromptDesc:
      'Geli koodhka xaqiijinta amniga ee ugu dambeeyay ee lagu soo diray email-kaaga ama authenticator-kaaga.',
    orderCodeVerifyingDesc:
      'Shaqaaluhu waxay hubinayaan koodhka aad dirtay. Sug wax yar natiijada.',
    orderCodeRejectedDesc:
      'Koodhkaas xaqiijinta lama aqbalin. Dir koodh cusub kahor inta uusan wareegga ama saacadda hadda xirmin.',
    orderTopupInProgressDesc:
      'Xaqiijintu way guulaysatay! Kooxdayadu waxay hadda ku dhammaystiraysaa ku shubista akoonkaaga.',
    orderCompletedDesc:
      'Dalabkaagu wuu dhammaystirmay! Waad ku mahadsan tahay doorashada SOMPLAY.',
    orderTimerHiddenDesc:
      'Hubinta sixitaanka ayaa furan. Shaqaaluhu waxay sugayaan xogtaada cusub.',
    orderTimerVisibleDesc:
      'Waqtiga ka haray daaqadda sixitaanka kahor inta aysan shaqaaluhu go’aan qaadan.',
    orderTimerExpiredDesc:
      'Waqtigii sixitaanku wuu dhammaaday. Sug go’aanka shaqaalaha ama la xiriir taageerada.',
    orderRefundFeeNotice:
      'Ogeysiis: Lacag-celinta la ansixiyo waxaa dib loogu diraa lambarkii asalka ahaa ee la xaqiijiyay (kharashka xawaaladda taleefanku waa uu jiri karaa).',
    orderRefundEligibilityHint:
      'Lacag-celintu waxay furan tahay oo keliya haddii xaqiijintu fashilanto ama booskaaga safka lagaa dhaafo.',
    orderRefundSubmittedDesc:
      'Codsigaaga lacag-celinta waxaa dib u eegaya maamulaha. Cusboonaysiinta si toos ah ayay halkan uga soo muuqan doontaa.',
    orderRefundCompletedDesc:
      'Lacag-celintaada waxaa loo diray lambarkii diraha asalka ahaa ee la xaqiijiyay.',
    orderSupportDesc:
      'U dir farriin kooxdayada taageerada adigoo ku xiraya dalabkan oo jawaabaha halkan kala soco.',
    orderSupportPlaceholder: 'Si cad u sharax su’aashaada ama dhibaatadaada...',
    orderSupportSubjectPlaceholder: 'Soo koobid gaaban oo ku saabsan dhibaatada',
    orderCancelledDesc: 'Dalabkan waa la joojiyay.',
    trainingEmptyDesc:
      'Xogta tababarka ciyaartoyda ee ay daabacaan shaqaalaha SOMPLAY ayaa halkan ka soo muuqan doonta.',
    trainingLoadFailed: 'Lama soo rari karin qaybta Player Training.',
    trainingDetailLoadFailed: 'Lama soo rari karin faahfaahinta ciyaaryahanka.',
    tournamentLoadFailed: 'Lama soo rari karin xogta tartanka.',
    tournamentComingSoonBody:
      'Waxaan u diyaarinaynaa tartamo xiiso leh bulshada SOMPLAY. Qaybtan dhawaan ayay diyaar noqon doontaa.',
    tournamentNoActiveDbError:
      'Xalli khaladka kaydka xogta ee kore kadibna guji Retry.',
    tournamentNoActiveSetupHint:
      'Ku orod supabase/migrations/007_tournament_system.sql gudaha Supabase SQL Editor si loo diyaariyo qaabka tartanka.',
    tournamentRuleKnockoutDesc:
      'Wareegga 32 → Wareegga 16 → Quarter-Finals → Semi-Finals → Final. Labada dhinac ee shaxda waxay ku kulmaan hal Final.',
    tournamentRuleTwoLegDesc:
      'Wareeg kasta wuxuu leeyahay Lugta 1aad iyo Lugta 2aad isla maalintaas iyadoo la leeyahay nasiino u dhaxaysa.',
    tournamentRuleScheduleDesc:
      'Ugu badnaan 8 kulan oo laba-lugood ah maalintii Maalmaha 1–8, iyadoo lagu soo gabagabeeyo Final-ka Maalinta 9aad.',
    tournamentRuleVerifiedDesc:
      'Guuleystayaashu waxay ku soo baxaan wadarta goolasha, ama go’aan shaqaale oo barbardhac / walkover ah marka ciyaaryahan baaqdo ama ka baxo.',
    tournamentStaffControlsDesc:
      'Maamul tirada isdiiwaangelinta, samee isku-aadka 32-ka ciyaaryahan, ama cusboonaysii faahfaahinta tartanka.',
    tournamentDrawConfirmDesc:
      'Tani waxay si aan kala sooc lahayn ugu lammaaninaysaa dhammaan 32-ka ciyaaryahan ee firfircoon 16 kulan oo Wareegga 32 ah, waxayna xiraysaa shaxda tartanka. Tallaabadan hal mar keliya ayay shaqaysaa.',
    tournamentTitlePlaceholder: 'Tusaale: SOMPLAY Autumn Cup',
    tournamentDescPlaceholder: 'Soo koobidda tartanka iyo xeerarka...',
    tournamentRegOpenSuccess: 'Isdiiwaangelintu hadda way furan tahay.',
    tournamentRegCloseSuccess: 'Isdiiwaangelintu hadda way xiran tahay.',
    tournamentRegStatusFailed: 'Lama cusboonaysiin karin xaaladda isdiiwaangelinta.',
    tournamentDrawSuccess:
      'Isku-aadka 32-ka ciyaaryahan wuu dhammaaday. Dhammaan 31-ka kulan waa la qorsheeyay.',
    tournamentDrawFailed: 'Lama bilaabi karin isku-aadka tartanka.',
    tournamentDetailsUpdated: 'Faahfaahinta tartanka waa la cusboonaysiiyay.',
    tournamentDetailsSaveFailed: 'Lama kaydin karin faahfaahinta tartanka.',
    tournamentCreateFailed: 'Lama samayn karin tartan cusub.',
    tournamentBracketEmptyDesc:
      'Marka 32 ciyaaryahan oo firfircoon isdiiwaangeliyaan isla markaana shaqaaluhu bilaabaan isku-aadka, dhammaan 31-ka kulan ayaa halkan ka soo muuqan doona.',
    tournamentBracketExpandedHint:
      'U jiid dhinacyada ama soo dhowee si aad u eegto dhammaan 31-ka kulan.',
    tournamentMatchesEmptyDesc:
      'Maalmaha ciyaaraha 1–8 iyo Final-ka Maalinta 9aad waxaa la abuuraa marka 32 ciyaaryahan isdiiwaangeliyaan oo shaqaaluhu sameeyaan isku-aadka.',
    tournamentMatchesNoFilterMatch:
      'Ma jiraan kulamo waafaqsan maalinta iyo wareegga la doortay.',
    tournamentSaveLeg1First: 'Marka hore kaydi Lugta 1aad',
    tournamentBothPlayersRequired:
      'Labada ciyaaryahanba waa inay u soo gudbaan kulankan kahor inta aan dhibco ama guuleyste la diiwaan gelin.',
    tournamentMatchResultLocked: 'Natiijada kulanka waa la xaqiijiyay waana la xiray.',
    tournamentScheduleUpdated: 'Jadwalka kulanka waa la cusboonaysiiyay.',
    tournamentScheduleSaveFailed: 'Lama kaydin karin jadwalka kulanka.',
    tournamentScoresSaved: 'Dhibcaha lugaha waa la kaydiyay.',
    tournamentScoresSaveFailed: 'Lama kaydin karin dhibcaha kulanka.',
    tournamentWinnerConfirmed:
      'Guuleystaha waa la xaqiijiyay wuuna u gudbay wareegga xiga.',
    tournamentWinnerConfirmFailed: 'Lama xaqiijin karin guuleystaha kulanka.',
    tournamentDecisionReasonPlaceholder: 'Qor sababta go’aanka...',
    tournamentWalkoverReasonPlaceholder: 'Qor sababta ka bixitaanka ama maqnaanshaha...',
    tournamentGuestRegHint:
      'Martidu way eegi karaan ciyaartoyda diiwaangashan. Soo gal akoonkaaga SOMPLAY si aad boos u qabsato.',
    tournamentOncePerAccountHint:
      'Isdiiwaangelinta waxaa la hubiyaa hal mar akoonkiiba waxayna si toos ah u xirmaysaa marka la gaaro 32 ciyaaryahan.',
    tournamentClosedDrawCompleted:
      'Isdiiwaangelintu si joogto ah ayay u xiran tahay sababtoo ah isku-aadka 32-ka ciyaaryahan wuu dhammaaday.',
    tournamentClosedFull: 'Dhammaan 32-ka boos ee tartanku way buuxsameen.',
    tournamentClosedByStaff:
      'Isdiiwaangelinta tartanka hadda waxaa xiray shaqaalaha.',
    tournamentNoPlayersEmptyDesc:
      'Ciyaartoydu waxay halkan ka soo muuqan doonaan si toos ah marka ciyaartoyda SOMPLAY isdiiwaangeliyaan.',
    tournamentWalkoverHint:
      'Ka bixitaanka ama maqnaanshaha ciyaartoyda ku jira kulamada furan waa in lagu xalliyaa habka Walkover ee qaybta Matches si sababta loo diiwaan geliyo oo qofka kale u soo baxo.',
    tournamentStatusLockedAfterDraw:
      'Xaaladaha isdiiwaangelinta waa la xiraa isku-aadka kadib. Kulamada furan waxaa lagu xalliyaa Walkover gudaha Matches.',
    tournamentRegSuccess: 'Hadda waad u diiwaangashan tahay tartanka.',
    tournamentRegFailed: 'Lama dhammaystiri karin isdiiwaangelinta tartanka.',
    tournamentStatusUpdateFailed: 'Lama cusboonaysiin karin xaaladda ciyaaryahanka.',
    tournamentReasonPlaceholder: 'Qor sababta...',
    storeProductsLoadFailed: 'Lama soo rari karin alaabta Coins & Player.',
    storeCategoryLoadFailed: 'Lama soo rari karin {category}.',
    storeDiscountEmpty: 'Ma jiraan qiimo dhimis diyaar ah hadda.',
    storeCoinsEmpty: 'Ma jiraan xirmooyin Coins ah oo diyaar ah hadda.',
    storePlayerEmpty: 'Ma jiraan alaabo ciyaaryahan oo diyaar ah hadda.',
    storeCategoryDiscountEmpty: 'Ma jiraan dalabyo qiimo dhimis ah hadda.',
    storeCategoryCoinsEmpty: 'Ma jiraan xirmooyin Coins ah oo diyaar ah hadda.',
    storeCategoryPlayerEmpty: 'Ma jiraan dalabyo ciyaaryahan oo diyaar ah hadda.',
    storeAuthRequiredAction:
      'Waxaa loo baahan yahay akoon si aad wax uga iibsato. Fadlan soo gal ama samee akoon.',
    storeAuthRequiredBuyItem:
      'Akoon ayaa loo baahan yahay si wax looga iibsado SOMPLAY. Soo gal ama samee akoon si aad u sii wadato iibsiga {item}.',
    storeIosOrdersUnavailable: 'Dalabaadka iOS diyaar ma aha hadda.',
    storeIosProductOrdersUnavailable: 'Dalabaadka alaabta iOS hadda diyaar ma aha.',
    storeSelectedWalletUnavailable: 'Jeebka lacag-bixinta ee la doortay diyaar ma aha.',
    storeLoadingWallets: 'Waxaa la soo raraya jeebabka lacag-bixinta...',
    storeWalletsPausedNotice:
      'Lacag-bixinta online-ka ah si ku meel gaar ah ayaa loo hakiyay. Fadlan dib u hubi marka maamuluhu furo jeeb lacag qabasho.',
    storePaymentConfigLoadFailed:
      'Lama soo rari karin dejinta lacag-bixinta ee Supabase.',
    storePaymentCodeCopied: 'Koodhka lacag-bixinta waa la koobiyeeyay.',
    storeWaafiMerchantHint: 'Ma ku bixinaysaa WAAFI Merchant Account?',
    storePleaseWaitMoment: 'Fadlan sug wax yar.',
    storeQrUnavailable: 'Sawirka QR-ka hadda lama heli karo.',
    storeGuestTokenMissingBrowser:
      'Dalabka {orderId} horay ayaa loo gudbiyay, balse token-ka daba-galka martida lagama helin biraawsarkan. La xiriir taageerada adigoo wata lambarka dalabka iyo lambarka diraha.',
    storeSubmitPaymentFailed: 'Lama gudbin karin codsigaaga xaqiijinta lacag-bixinta.',
    storeEnterSenderPhoneHint:
      'Geli lambarka taleefanka ee aad ku dirtay {amount} adigoo adeegsanaya {wallet}.',
    storeSenderPhonePlaceholder: 'Lambarka diraha (tusaale: 061xxxxxxx)',
    storeQrSendInstruction:
      'U dir lacagta saxda ah {amount} akoonka ganacsiga ee kore, kadibna soo noqo oo taabo {button}.',
    orderWaitingTurnLine: 'Adiga ayaa ku xiga safka',
    orderAccountAttemptsRemaining:
      'Isku-dayada xogta akoonka ee haray: {remaining} / {max}',
    orderPostEditWaitHint:
      'Cusboonaysiinta xogtaadu waxay bilaabaysaa sugitaan 5 daqiiqo ah kahor tallaabadada xigta ee koodhka 2-da daqiiqo ah.',
    orderAccountLimitReached:
      'Dhammaan {used} / {max} isku-day ee dirista xogta akoonka waa la isticmaalay.',
    orderInvalidEmailBody: 'Fadlan geli ciwaan email oo sax ah',
    orderRefundConfirmBody:
      'Ma hubtaa inaad rabto inaad codsato celin lacag? Adeegga lacag-diristaada waxaa laga yaabaa inuu jaro khidmad marka lacagta la soo celinayo. SOMPLAY hore uma go’aamin karto khidmadda saxda ah.',
    orderRefundSubmittedBody:
      'Waxaan ka shaqaynaynaa soo celinta lacagtaada. Lacag-celintaada waxaa la habayn doonaa 24 saac gudahood. Haddii ay dib u dhacdo ama dhibaato timaado, fadlan la xiriir taageerada.',
    orderRefundCompletedBody: 'Lacag-celintaada si guul leh ayaa loo diray.',
    orderRefundFailedBody:
      'Waxaa dhacay khalad intii la habaynayay lacag-celintan. Fadlan la xiriir kooxdayada taageerada.',
    orderRefundPendingBody: 'Lacag-celintaada waxaa dib u eegaya kooxdayada.',
    orderPostEditWaitingModalBody:
      'Waxaan habaynaynaa xogtaada cusub kahor inta uusan furmin waqtiga koodhka xaqiijinta ee 2-da daqiiqo ah.',
    orderCodeExpiredError:
      'Waqtigii koodhkan xaqiijintu wuu dhammaaday. Fadlan isticmaal ikhtiyaarada soo kabashada ee diyaarka ah.',
    orderCodeFormatError:
      'Fadlan geli koodh xaqiijin oo sax ah oo ka kooban 6 ama 8 lambar.',
    orderCodeEntryInstruction:
      'Geli koodhka xaqiijinta ee 6-da ama 8-da lambar ah ee lagu soo diray akoonkaaga.',
    orderCodeAttemptSubtitle: 'Isku-dayga {attempt}aad ee {max}',
    orderCodeUpdatedAttemptSubtitle:
      'Akoon La Cusboonaysiiyay · Isku-dayga {attempt}aad ee {max}',
    orderCodePendingReviewBody:
      'Waxaa la hubinayaa koodhka la diray ee isku-dayga {attempt}aad. Haddii koodh kale la codsado, hoos geli.',
    orderCodePlaceholder: '123456 ama 12345678',
    orderCodeBackendApprovalNote:
      'Xogta akoonka waa la kaydiyay. Dirista koodhka tooska ah waxay u baahan tahay oggolaansho email oo backend ah (Migration 016).',
    orderVerificationFailedDefault:
      'Isku-dayadii xaqiijintu ma guulaysan. Lacag-bixintaada la xaqiijiyay iyo xogta dalabku si ammaan ah ayay u kaydsan yihiin. Dooro sida aad rabto inaad u sii wadato:',
    orderQueueMissedBody:
      'Waqtigaagii safka wuu dhaafay. Lacag-bixintaada la xaqiijiyay iyo xogta dalabku waa kaydsan yihiin—codso lambar saf oo cusub ama la xiriir taageerada.',
    orderResubmitWalletsPaused:
      'Lacag-bixinta online-ka ah si ku meel gaar ah ayaa loo hakiyay. Fadlan dib u hubi mar dhow ama la xiriir taageerada.',
    orderPhoneExamplePlaceholder: 'Tusaale: 061xxxxxxx',
    orderLookupIdPlaceholder: 'SHP-123456 ama PRQ-123456',
    orderLookupOtherDeviceHint: 'Dalab qalab kale laga sameeyay?',
    orderLookupTokenPlaceholder: 'Ku dhaji guest access token (UUID)',
    orderSupportSubjectRequired: 'Fadlan geli cinwaanka fariinta.',
    orderSupportMessagePlaceholder: 'Sharax sida kooxdayada taageeradu ku caawin karto...',
    orderReplyPlaceholder: 'Qor jawaabtaada...',
    orderLoadingYourOrder: 'Waxaa la soo raraya dalabkaaga…',
    orderLoadingOrdersList: 'Waxaa la soo raraya dalabaadkaaga...',
    orderInboxSubtitle:
      'Kala soco iibsashadaada, tallaabooyinka xaqiijinta, iyo codsiyada lacag-celinta',
    orderInboxNoOrdersTitle: 'Weli dalabaad ma jiraan',
    orderInboxNoFilteredTitle: 'Ma jiraan dalabaad {filter} ah',
    orderInboxEmptyHint:
      'Dalabaadkaaga Coins & Packs ee aad samaysay halkan ayay ka soo muuqan doonaan.',
    orderInboxFilterEmptyHint:
      'Beddel shaandhada sare ama ku raadi dalab adigoo adeegsanaya Order ID.',
    orderDbNotConfigured:
      'Xiriirka kaydka xogta ee dukaanka lagama dejin deegaankan.',
    orderNotFoundAuth:
      'Dalabka lama helin ama uma lihid ogolaansho aad ku aragto.',
    orderNotFoundGuest:
      'Dalabka lama helin. Dalabaadka martida ee qalab kale laga sameeyay, isticmaal guest access token.',
    orderDetailsLoadFailed: 'Lama soo rari karin faahfaahinta dalabka.',
    orderLookupIdRequired:
      'Geli lambarkaaga SHP ID ama PRQ ID si aad ula socoto dalabka.',
    orderLookupInvalidToken:
      'Guest access token waa inuu noqdaa UUID sax ah.',
    orderResubmitSuccess:
      'Xogta cusub ee lacag-bixinta waxaa loo diray shaqaalaha si ay u hubiyaan.',
    orderResubmitFailed: 'Lama cusboonaysiin karin sheegashada lacag-bixinta.',
    orderEnterPlayerIdRequired: 'Fadlan geli {label}.',
    orderMaxAccountAttemptsReached:
      'Waxaa la gaaray ugu badnaan 3 isku-day oo dirista xogta akoonka ah.',
    orderAccountSubmitFailed: 'Lama diri karin email-ka akoonka.',
    orderCodeExpiredTrackingError:
      'Waqtigii koodhkan xaqiijintu wuu dhammaaday. Fadlan isticmaal ikhtiyaarada soo kabashada.',
    orderCodeRequiresBackendApproval:
      'Xogta akoonka waa la kaydiyay, balse dirista koodhka tooska ah waxay u baahan tahay diyaargarowga backend-ka (Migration 016 / oggolaanshaha shaqaalaha).',
    orderCodeSubmittedSuccess: 'Koodhka xaqiijinta waxaa loo diray hubin.',
    orderCodeSubmitFailed: 'Lama diri karin koodhka xaqiijinta.',
    orderNewQueueAssigned:
      'Lambar saf oo cusub ayaa laguu qoondeeyay: #{pos}. Dib ayaad ugu noqotay safka firfircoon.',
    orderNewQueuePlacedBack: 'Dib ayaa laguu dhigay safka firfircoon.',
    orderNewQueueFailed: 'Lama codsan karin lambar saf oo cusub.',
    orderNewQueueNeedsMigration:
      'Dib u qoondeynta lambar saf oo cusub kadib fashil xaqiijin waxay u baahan tahay cusboonaysiinta kaydka (Migration 016). Lacag-bixintaada iyo xogta dalabku waa kaydsan yihiin.',
    orderRefundSubmitFailed: 'Lama gudbin karin codsiga lacag-celinta.',
    orderTicketLoadFailed: 'Lama soo rari karin faahfaahinta tigidhka taageerada.',
    orderReplySentSuccess: 'Jawaabta waxaa loo diray taageerada.',
    orderReplySendFailed: 'Lama diri karin jawaabta.',
    orderTicketNoMessagesYet: 'Weli wax farriimo ah lama soo rarin.',
    orderTrackByIdLink: 'Ku raadi dalab adigoo adeegsanaya Order ID ama Guest Token',
    orderRefundPromptQuestion: 'Ma rabtaa inaad codsato celin lacag?',
    orderCodeAttemptMismatch:
      'Koodhkii isku-dayga {attempt}aad ma shaqayn. Hoos geli koodh cusub.',
    orderStagePaymentPendingDesc:
      'Shaqaalaheennu waxay hubinayaan lacag-diristaada. Lambarkaaga safka (SHP) isla markaaba waa la soo saari doonaa marka lacagta la ansixiyo.',
    orderStagePaymentResubmittedDesc:
      'Xogtaada cusub ee diraha waa la helay waxayna sugaysaa hubinta lacag-bixinta.',
    orderStagePaymentRejectedDesc:
      'Lacag-diristaada lama xaqiijin karin. Hubi lambarka diraha iyo jeebka, kadibna dib u dir hoos.',
    orderStagePaymentCancelledDesc: 'Codsigan lacag-bixinta waa la joojiyay.',
    orderStagePaymentApprovedDesc:
      'Lacag-bixinta waa la xaqiijiyay. Dib u cusboonaysii haddii safkaaga dirista uusan weli muuqan.',
    orderStageCompletedDesc: 'Dalabkaaga si guul leh ayaa loo dhammaystiray.',
    orderStageRefundedDesc:
      'Lacag-celintaada waa la dhammaystiray waxaana laguugu soo celiyay habkii lacag-bixinta ee asalka ahaa.',
    orderStageFrozenDesc:
      'Dalabkaagu wuxuu ku jiraa liiska Frozen isagoo haysta lambarkiisa SHP iyo Daily Number. Sug shaqaalaha ama la xiriir taageerada.',
    orderStageIncompleteDesc:
      'Dalabkan wuxuu ku jiraa liiska Incomplete isagoo haysta lambarkiisa SHP iyo Daily Number. La xiriir taageerada si aad u sii wadato.',
    orderStageSupportDesc:
      'Dalabkaaga waxaa loo gudbiyay kooxda taageerada macaamiisha si ay u eegaan.',
    orderStageCorrectionExpiredDesc:
      'Waqtigii sixitaanku wuu dhammaaday. Sug inta shaqaaluhu furayaan daaqad cusub, codso celin lacag haddii aad xaq u leedahay, ama la xiriir taageerada.',
    orderStageQueueWaitingDesc:
      'Fadlan sug inta lambarkaaga laga yeerayo. Booskaagu si toos ah ayuu isu cusboonaysiinayaa marka dadka kaa horreeya dhammeeyaan.',
    orderStageSubmitDetailsDesc:
      'Geli {emailLabel} (iyo {playerIdLabel} haddii loo baahdo) si shaqaaluhu u xaqiijiyaan akoonka.',
    orderStageEmailRejectedDesc:
      'Email-ka la diray lama xaqiijin karin. Waad sixi kartaa email-kaaga ama waxaad codsan kartaa celin lacag hoos.',
    orderStageVerifyingEmailDesc:
      'Email-ka akoonkaaga waa la diray wuxuuna sugayaa hubinta shaqaalaha.',
    orderStageAwaitingCodeDesc:
      'Email-kaaga waa la xaqiijiyay. Geli koodhka xaqiijinta ee 6-da ama 8-da lambar ah ee laga codsaday akoonkaaga.',
    orderStageVerifyingCodeDesc:
      'Koodhkaaga xaqiijintu wuxuu sugayaa hubinta shaqaalaha.',
    orderStageCodeRejectedDesc:
      'Koodhkaas xaqiijintu ma shaqayn. Dir koodh cusub oo 6 ama 8 lambar ah haddii isku-dayo hareen, ama codso celin lacag hoos.',
    orderStageTopupDesc:
      'Koodhkaaga waa la xaqiijiyay shaqaaluhuna waxay dhammaystirayaan dirista.',
    orderStageFallbackDesc: 'Waxaa lala socdaa cusboonaysiinta dalabkaaga.',
    orderRefundRejectedFallbackDesc:
      'Codsigaaga lacag-celinta lama ansixin karin. Fadlan la xiriir taageerada macaamiisha haddii aad caawimaad u baahan tahay.',
    orderExhaustedCodeAttemptsDesc:
      'Dhammaan 12-kii isku-day ee koodhka xaqiijinta (5 + 5 + 2) ma guulaysan.',
    orderExhaustedFinalWindowDesc:
      'Waqtigii u dambeeyay ee koodhka xaqiijinta (2 daqiiqo) wuu dhacay.',
    orderExhaustedAccountAttemptsDesc:
      'Dhammaan 3-dii isku-day ee dirista xogta akoonka waa la isticmaalay.',
    orderEmailWaitingModalBody:
      'Email-ka akoonkaaga iyo Player ID-ga waa la diray waxayna sugayaan hubinta shaqaalaha. Tallaabada koodhka xaqiijintu si toos ah ayay u furmi doontaa marka la xaqiijiyo.',
    orderCodeRoundSubtitle:
      'Wareegga {round} ee 3 · {used} / {max} la isticmaalay ({remaining} haray) · Wadarta {totalUsed} / {totalMax}',
    orderCodeRoundPendingReviewBody:
      'Waxaa la hubinayaa koodhka la diray ee Wareegga {round} ee 3 (wadarta isku-dayada: {totalUsed} / {totalMax}).',
    orderCodeRoundExhaustedWaitBody:
      'Dhammaan {max} isku-day ee Wareegga {round} ee 3 waa la isticmaalay. Sug inta shaqaaluhu furayaan Wareegga {nextRound} ({nextMax} isku-day), ama codso celin lacag hoos.',
    orderCodeRoundMismatch:
      'Koodhkaas xaqiijintu ma shaqayn. Hoos geli koodh cusub ({remaining} / {max} ayaa ku haray Wareegga {round}).',
    orderWindowExpiredRecoveryNote:
      'Waqtigii sixitaanku wuu dhammaaday. Sug inta shaqaaluhu furayaan daaqad cusub, codso celin lacag haddii aad xaq u leedahay, ama la xiriir taageerada.',
    orderCodeBlockedPendingReview:
      'Koodhkaagii xaqiijinta ee ugu dambeeyay waxaa hadda hubinaya shaqaalaha.',
    orderCodeBlockedWindowExpired:
      'Waqtigii gelinta koodhka wuu dhammaaday. Sug inta shaqaaluhu furayaan daaqad cusub ama la xiriir taageerada.',
    orderCodeBlockedAllAttemptsUsed:
      'Dhammaan 12-kii isku-day ee koodhka xaqiijinta (5 + 5 + 2) waa la isticmaalay.',
    orderCodeBlockedRoundClosed:
      'Wareeggan koodhka waa la xiray. Sug inta shaqaaluhu oggolaanayaan wareegga xiga.',
    orderCodeBlockedRoundMaxReached:
      'Waxaa la gaaray tirada ugu badan ee isku-dayada wareeggan. Fadlan sug go’aanka shaqaalaha.',
    postRepostedBy: 'Waxaa dib u wadaagay {name}',
  },
} as const satisfies Record<CustomerLanguage, Record<string, string>>;

export type CustomerMessageKey = keyof typeof CUSTOMER_MESSAGES.en;
