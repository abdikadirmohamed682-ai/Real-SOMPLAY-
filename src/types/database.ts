export type PostType = 'text' | 'image' | 'poll' | 'video';

export type HomeFeedTab =
  | 'community'
  | 'coins_packs'
  | 'player_training'
  | 'tournament';

export type AppRoute =
  | 'home'
  | 'friends'
  | 'create'
  | 'messages'
  | 'profile'
  | 'player_detail'
  | 'player_training_admin'
  | 'coins_packs_discount'
  | 'coins_packs_coins'
  | 'coins_packs_player'
  | 'coins_packs_admin'
  | 'admin_dashboard'
  | 'employee_dashboard'
  | 'influencer_dashboard';

export type StoreProductType = 'discount' | 'coins' | 'player' | 'packs';

export type StorePlatform = 'android' | 'ios';

export interface StoreProduct {
  id: string;
  name: string;
  description: string;
  product_type: StoreProductType;
  platform: StorePlatform;
  image_url: string;
  coin_amount: number | null;
  original_price: number | null;
  current_price: number;
  discount_percentage: number | null;
  is_active: boolean;
  display_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type UserRole = 'user' | 'employee' | 'admin';

export interface StaffPermissions {
  can_verify_payment: boolean;
  can_verify_code: boolean;
  can_complete_order: boolean;
  can_handle_refund: boolean;
  can_view_unassigned_orders: boolean;
  manage_product_images: boolean;
  can_handle_shipping?: boolean;
  can_verify_email?: boolean;
  can_review_refund?: boolean;
  can_confirm_refund?: boolean;
  can_correct_verified_sender?: boolean;
  can_handle_support?: boolean;
  can_manage_products?: boolean;
  can_view_audit_logs?: boolean;
}

export interface Profile {
  id: string;
  username: string;
  full_name: string;
  bio: string;
  avatar_url: string | null;
  role?: UserRole;
  is_staff_active?: boolean;
  staff_permissions?: StaffPermissions;
  staff_notes?: string;
  last_seen_at?: string | null;
  staff_last_heartbeat_at?: string | null;
  profile_completed?: boolean;
  profile_completed_at?: string | null;
  is_verified?: boolean;
  created_at: string;
  updated_at: string;
}

export interface EmployeeAccount {
  id: string;
  email: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  role: UserRole;
  is_staff_active: boolean;
  staff_permissions: StaffPermissions;
  staff_notes: string;
  last_seen_at: string | null;
  staff_last_heartbeat_at?: string | null;
  is_online?: boolean;
  created_at: string;
}

export interface StoreOrderEvent {
  id: string;
  order_id: string;
  actor_id: string | null;
  actor_role: 'customer' | 'employee' | 'admin' | 'system';
  actor_name: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
  note: string;
  created_at: string;
}

export interface StaffWorkSession {
  id: string;
  staff_id: string;
  clock_in: string;
  clock_out: string | null;
  notes: string;
  created_at: string;
}

export interface SiteVisitRecord {
  id: string;
  visitor_key: string;
  visit_date: string;
  created_at: string;
}

export interface WalletSettingItem {
  id: 'golis_sahal' | 'hormuud_evc' | 'zaad_dollar';
  name: string;
  receiving_number: string;
  enabled: boolean;
}

export interface PaymentConfigSettings {
  wallets: WalletSettingItem[];
  qr_account_name: string;
  qr_account_number: string;
  qr_image_url?: string;
  qr_image_path?: string;
  qr_enabled: boolean;
}

export interface StoreConfigSettings {
  store_name: string;
  support_note: string;
  whatsapp_support_url: string;
  default_platform: StorePlatform;
  ios_coming_soon_label: string;
  ios_enabled: boolean;
  allow_guest_orders: boolean;
}

export type CheckoutFieldKey = 'customer_email' | 'player_id';

export interface CheckoutFormFieldConfig {
  key: CheckoutFieldKey;
  label: string;
  placeholder: string;
  order: number;
  visible: true;
  required: true;
}

export interface CheckoutFormConfig {
  fields: CheckoutFormFieldConfig[];
}

export interface WebsiteContentSettings {
  store_tab_label: string;
  discount_heading: string;
  coins_heading: string;
  player_heading: string;
  discount_empty_text: string;
  coins_empty_text: string;
  player_empty_text: string;
  banner_title: string;
  banner_subtitle: string;
  banner_image_url: string;
  pay_button_label: string;
  paid_button_label: string;
  sender_phone_label: string;
  sender_phone_submit_label: string;
  email_field_label: string;
  email_field_placeholder?: string;
  player_id_field_label: string;
  player_id_field_placeholder?: string;
  code_field_label: string;
  code_field_placeholder?: string;
  verify_button_label: string;
  refund_button_label: string;
  checkout_form?: CheckoutFormConfig;
}

export interface StoreSettingsBundle {
  id: string;
  store_settings: StoreConfigSettings;
  payment_settings: PaymentConfigSettings;
  website_content: WebsiteContentSettings;
  updated_at: string;
}

export type TrainingIconKey =
  | 'shooting'
  | 'passing'
  | 'dribbling'
  | 'dexterity'
  | 'lower_body'
  | 'aerial'
  | 'defending'
  | 'gk1'
  | 'gk2'
  | 'gk3';

export type TrainingCardCategory =
  | 'big_time'
  | 'epic'
  | 'show_time'
  | 'legendary'
  | 'highlight'
  | 'featured'
  | 'standard';

export type TrainingBannerFit = 'smart_contain' | 'contain' | 'cover';

export interface TrainingPlayer {
  id: string;
  name: string;
  image_url: string;
  banner_image_url?: string | null;
  sort_order: number;
  is_demo?: boolean;
  card_category?: TrainingCardCategory;
  rating?: number | null;
  player_position?: string | null;
  banner_fit?: TrainingBannerFit;
  banner_pos_x?: number;
  banner_pos_y?: number;
  banner_scale?: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrainingPlayerAttribute {
  id: string;
  player_id: string;
  icon_key: TrainingIconKey;
  value: number;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface TrainingPlayerWithAttributes extends TrainingPlayer {
  attributes: TrainingPlayerAttribute[];
}

export interface ProfileStats {
  posts_count: number;
  followers_count: number;
  following_count: number;
}

export interface PollOptionWithVotes {
  id: string;
  poll_id: string;
  label: string;
  position: number;
  votes_count: number;
}

export interface PollWithDetails {
  id: string;
  post_id: string;
  question: string;
  created_at: string;
  options: PollOptionWithVotes[];
  total_votes: number;
  user_voted_option_id: string | null;
}

export interface PostWithRelations {
  id: string;
  author_id: string;
  content: string | null;
  image_url: string | null;
  video_url?: string | null;
  views_count?: number | null;
  category: string;
  post_type: PostType;
  created_at: string;
  updated_at: string;
  author: Profile;
  likes_count: number;
  comments_count: number;
  reposts_count?: number;
  is_liked: boolean;
  is_saved: boolean;
  is_reposted?: boolean;
  reposted_by?: Profile | null;
  reposted_at?: string | null;
  poll: PollWithDetails | null;
}

export interface PostComment {
  id: string;
  post_id: string;
  author_id: string;
  content: string;
  parent_comment_id?: string | null;
  created_at: string;
  author: Profile;
}

export type FriendshipStatus = 'pending' | 'accepted' | 'declined';

export interface FriendshipRecord {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: FriendshipStatus;
  created_at: string;
  updated_at: string;
  requester?: Profile;
  addressee?: Profile;
}

export type DirectMessageType = 'text' | 'image' | 'voice';

export interface DirectMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  reply_to_message_id?: string | null;
  message_type?: DirectMessageType;
  media_path?: string | null;
  media_mime_type?: string | null;
  media_size_bytes?: number | null;
  media_duration_ms?: number | null;
  created_at: string;
}

export interface ConversationSummary {
  id: string;
  updated_at: string;
  other_user: Profile;
  last_message: DirectMessage | null;
  unread_count: number;
}

export type NotificationType =
  | 'like'
  | 'comment'
  | 'follow'
  | 'friend_request'
  | 'friend_accept'
  | 'message';

export interface AppNotification {
  id: string;
  recipient_id: string;
  actor_id: string;
  type: NotificationType;
  post_id: string | null;
  conversation_id: string | null;
  is_read: boolean;
  created_at: string;
  actor: Profile;
}

export type TournamentPageTab =
  | 'overview'
  | 'registration'
  | 'bracket'
  | 'matches';

export type TournamentStatus =
  | 'draft'
  | 'registration_open'
  | 'registration_closed'
  | 'in_progress'
  | 'completed';

export type TournamentRegistrationStatus = 'active' | 'withdrawn' | 'absent';

export type TournamentMatchStatus =
  | 'scheduled'
  | 'leg1_completed'
  | 'completed'
  | 'walkover';

export type TournamentResolutionType =
  | 'pending'
  | 'aggregate'
  | 'staff_tiebreak'
  | 'walkover_withdrawal'
  | 'walkover_absence';

export type TournamentBracketSide = 'left' | 'right' | 'center';

export interface Tournament {
  id: string;
  title: string;
  description: string;
  max_players: number;
  status: TournamentStatus;
  registration_open: boolean;
  draw_completed: boolean;
  draw_completed_at: string | null;
  draw_completed_by: string | null;
  champion_user_id: string | null;
  champion_profile?: Profile | null;
  start_date: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TournamentRegistration {
  id: string;
  tournament_id: string;
  user_id: string;
  status: TournamentRegistrationStatus;
  withdrawal_reason: string | null;
  seed_slot: number | null;
  registered_at: string;
  updated_at: string;
  player: Profile;
}

export interface TournamentMatch {
  id: string;
  tournament_id: string;
  round_number: number;
  match_number: number;
  bracket_side: TournamentBracketSide;
  next_match_id: string | null;
  next_match_slot: 1 | 2 | null;
  player1_id: string | null;
  player2_id: string | null;
  player1: Profile | null;
  player2: Profile | null;
  scheduled_day: number | null;
  match_date: string | null;
  leg1_time: string | null;
  leg2_time: string | null;
  leg1_player1_score: number | null;
  leg1_player2_score: number | null;
  leg2_player1_score: number | null;
  leg2_player2_score: number | null;
  winner_id: string | null;
  winner: Profile | null;
  resolution_type: TournamentResolutionType;
  resolution_reason: string | null;
  status: TournamentMatchStatus;
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TournamentSnapshot {
  tournaments: Tournament[];
  activeTournament: Tournament | null;
  registrations: TournamentRegistration[];
  matches: TournamentMatch[];
}

