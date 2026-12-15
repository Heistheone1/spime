export type UserRole = 'user' | 'admin';
export type OnlineStatus = 'online' | 'away' | 'offline';
export type ThemeMode = 'dark' | 'light' | 'system';

// Internationalization types
export type LanguageCode = 'en' | 'ar' | 'zh' | 'fr' | 'de' | 'ja' | 'ko' | 'ru' | 'es' | 'pt' | 'it' | 'nl' | 'vi' | 'tr' | 'pl' | 'th';

export interface UserProfile {
  id: string;
  username: string;
  display_name: string;
  email?: string;
  avatar_url: string | null;
  bio: string;
  role: UserRole;
  is_suspended: boolean;
  email_verified: boolean;
  is_private?: boolean;
  online_status: OnlineStatus;
  last_seen: string;
  created_at: string;
  followers_count?: number;
  following_count?: number;
  follow_state?: FollowRelationshipState;
}

export interface UserSettings {
  user_id: string;
  theme: ThemeMode;
  default_disappearing_seconds: number;
  chat_wallpaper: string;
  notify_messages: boolean;
  notify_calls: boolean;
  notify_requests: boolean;
  notify_reactions: boolean;
  notify_follows?: boolean;
  auto_download_media: boolean;
  two_factor_enabled: boolean;
}

export interface PrivacySettings {
  user_id: string;
  online_visibility: 'everyone' | 'contacts' | 'nobody';
  last_seen_visibility: 'everyone' | 'contacts' | 'nobody';
  avatar_visibility: 'everyone' | 'contacts' | 'nobody';
  bio_visibility: 'everyone' | 'contacts' | 'nobody';
  read_receipts: boolean;
  typing_indicators: boolean;
  who_can_contact: 'everyone' | 'contacts';
  who_can_add_groups: 'everyone' | 'contacts';
  follow_list_visibility: 'everyone' | 'followers' | 'nobody';
  is_private?: boolean;
}

export interface ConversationMemberInfo {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  bio: string;
  role: 'owner' | 'admin' | 'member';
  online_status: OnlineStatus;
  last_seen: string;
  can_add_members?: boolean;
  can_edit_info?: boolean;
  can_pin_messages?: boolean;
}

export interface MessageAttachment {
  id: string;
  message_id: string;
  media_asset_id: string | null;
  file_name: string;
  mime_type: string;
  file_size: number;
  url: string;
  duration_seconds: number | null;
  waveform: number[] | null;
  is_view_once: boolean;
  viewed_by: string[];
  expires_at: string | null;
}

export interface MessageReaction {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  username?: string;
}

export interface MessageSavedState {
  id: string;
  message_id: string;
  conversation_id: string;
  saved_by_user_id: string;
  saved_by_name: string;
  saved_at: string;
}

export interface MessageItem {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_name: string;
  sender_username: string;
  sender_avatar: string | null;
  reply_to_id: string | null;
  forwarded_from_id: string | null;
  content: string;
  message_type: 'text' | 'image' | 'video' | 'file' | 'voice' | 'system' | 'call';
  is_edited: boolean;
  is_deleted: boolean;
  is_pinned: boolean;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  attachments: MessageAttachment[];
  reactions: MessageReaction[];
  saved_state: MessageSavedState | null;
  receipt_status: 'sent' | 'delivered' | 'read';
  reply_preview: { sender_name: string; content: string } | null;
}

export interface ConversationSummary {
  id: string;
  type: 'direct' | 'group';
  name: string;
  description: string;
  avatar_url: string | null;
  is_pinned: boolean;
  is_muted: boolean;
  is_archived: boolean;
  unread_count: number;
  draft_text: string;
  expiration_seconds: number;
  last_message_preview: string;
  last_message_at: string;
  last_message_sender_name: string | null;
  peer_user: ConversationMemberInfo | null;
  members: ConversationMemberInfo[];
  updated_at: string;
}

export interface FriendRequestItem {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: 'pending' | 'accepted' | 'rejected';
  message: string;
  created_at: string;
  sender?: UserProfile;
  receiver?: UserProfile;
}

export interface CallRecord {
  id: string;
  conversation_id: string | null;
  caller_id: string;
  callee_id: string | null;
  call_type: 'audio' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'missed' | 'rejected';
  room_name: string;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  created_at: string;
  peer_name: string;
  peer_username: string;
  peer_avatar: string | null;
  direction: 'incoming' | 'outgoing';
}

export interface NotificationItem {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  link_url: string | null;
  actor_id?: string | null;
  actor?: {
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
  } | null;
  is_read: boolean;
  created_at: string;
}

export interface ActiveSessionItem {
  id: string;
  user_agent: string;
  ip_address: string;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface ModerationReportItem {
  id: string;
  reporter_id: string;
  reporter_username: string;
  reported_user_id: string;
  reported_username: string;
  reported_is_suspended: boolean;
  message_id: string | null;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  resolution_notes: string | null;
  created_at: string;
}

export interface ChatPreferences {
  bubbleStyle: 'rounded' | 'elevated' | 'minimal';
  density: 'comfortable' | 'compact';
  fontSize: 'sm' | 'md' | 'lg';
  enterToSend: boolean;
  chatWallpaper: 'mesh' | 'obsidian' | 'aurora' | 'clean';
  reducedMotion: boolean;
  soundEffects: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
}

export interface FollowRelationshipState {
  is_following: boolean;
  is_followed_by: boolean;
  is_requested: boolean;
  has_incoming_request: boolean;
  incoming_request_id: string | null;
  is_mutual: boolean;
}

export interface ProfileDetailResponse {
  profile: UserProfile;
  isFriend: boolean;
  isBlocked: boolean;
  followers_count: number;
  following_count: number;
  follow_state: FollowRelationshipState;
  mutual_followers: UserProfile[];
  mutual_followers_count: number;
  can_view_lists: boolean;
  lists_restriction_reason?: string;
  can_message: boolean;
}

export interface FollowUserListItem {
  user: UserProfile;
  followed_at: string;
  follow_state: FollowRelationshipState;
}

export interface FollowRequestItem {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: 'pending' | 'accepted' | 'rejected';
  created_at: string;
  updated_at: string;
  sender?: UserProfile;
  receiver?: UserProfile;
}

export interface SpaceSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  avatar_url: string | null;
  cover_url: string | null;
  category: string;
  is_private: boolean;
  is_discoverable: boolean;
  owner_id: string;
  members_count?: number;
  my_role?: 'owner' | 'admin' | 'moderator' | 'member' | null;
  is_member?: boolean;
  created_at: string;
}

export interface SpaceMember {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  role: 'owner' | 'admin' | 'moderator' | 'member';
  online_status: OnlineStatus;
  last_seen: string;
  joined_at: string;
}

export interface SpaceSection {
  id: string;
  space_id: string;
  name: string;
  position: number;
}

export interface SpaceChannel {
  id: string;
  space_id: string;
  section_id: string | null;
  name: string;
  topic: string;
  channel_type: 'text' | 'voice' | 'stage' | 'announcement' | 'forum' | 'media';
  is_private: boolean;
  position: number;
  created_at: string;
}

export interface SpaceInvite {
  id: string;
  space_id: string;
  creator_id: string;
  code: string;
  max_uses: number;
  uses_count: number;
  expires_at: string | null;
  is_revoked: boolean;
  created_at: string;
}

export type MediaCategoryFilter = 'all' | 'photos' | 'videos' | 'documents' | 'voice' | 'links';

export interface MediaLibraryAttachment {
  id: string;
  message_id: string;
  conversation_id: string;
  conversation_name: string;
  conversation_type: 'direct' | 'group' | string;
  sender_id: string | null;
  sender_name: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  url: string;
  duration_seconds: number | null;
  waveform: number[] | null;
  created_at: string;
}

export interface MediaLibraryLink {
  message_id: string;
  conversation_id: string;
  conversation_name: string;
  conversation_type: 'direct' | 'group' | string;
  sender_name: string;
  content: string;
  created_at: string;
  urls: string[];
}

export interface TranslationResource {
  [key: string]: string;
}

export const DISAPPEARING_PRESETS = [
  { seconds: 0, label: 'Off', shortLabel: 'Off' },
  { seconds: 10, label: '10 seconds', shortLabel: '10s' },
  { seconds: 60, label: '1 minute', shortLabel: '1m' },
  { seconds: 3600, label: '1 hour', shortLabel: '1h' },
  { seconds: 86400, label: '24 hours', shortLabel: '24h' },
  { seconds: 604800, label: '7 days', shortLabel: '7d' },
  { seconds: 2592000, label: '30 days', shortLabel: '30d' },
] as const;