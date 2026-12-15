import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './security';
import { isProductionRuntime } from './env';
import { UPLOAD_DIR } from './security';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = process.env.SPIME_DB_PATH || path.join(DATA_DIR, 'spime.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      avatar_url TEXT,
      bio TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      is_suspended INTEGER NOT NULL DEFAULT 0,
      email_verified INTEGER NOT NULL DEFAULT 1,
      online_status TEXT NOT NULL DEFAULT 'offline',
      last_seen TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('direct', 'group')),
      name TEXT,
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_members (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_muted INTEGER NOT NULL DEFAULT 0,
      is_archived INTEGER NOT NULL DEFAULT 0,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_read_at TEXT,
      draft_text TEXT NOT NULL DEFAULT '',
      joined_at TEXT NOT NULL,
      UNIQUE (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS group_roles (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      can_add_members INTEGER NOT NULL DEFAULT 0,
      can_edit_info INTEGER NOT NULL DEFAULT 0,
      can_pin_messages INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      forwarded_from_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      content TEXT NOT NULL DEFAULT '',
      message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'image', 'video', 'file', 'voice', 'system', 'call')),
      is_edited INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      storage_path TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      is_private INTEGER NOT NULL DEFAULT 1,
      access_token TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      media_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      url TEXT NOT NULL,
      duration_seconds INTEGER,
      waveform_json TEXT,
      is_view_once INTEGER NOT NULL DEFAULT 0,
      viewed_by_json TEXT NOT NULL DEFAULT '[]',
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_reactions (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS message_receipts (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'read')),
      updated_at TEXT NOT NULL,
      UNIQUE (message_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS message_saved_states (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      saved_by_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      saved_by_name TEXT NOT NULL,
      saved_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_expiration_settings (
      conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY,
      user_a_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      user_b_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE (user_a_id, user_b_id)
    );

    CREATE TABLE IF NOT EXISTS friend_requests (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      receiver_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
      message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (sender_id, receiver_id)
    );

    CREATE TABLE IF NOT EXISTS blocked_users (
      id TEXT PRIMARY KEY,
      blocker_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      blocked_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      caller_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      callee_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      call_type TEXT NOT NULL CHECK (call_type IN ('audio', 'video')),
      status TEXT NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing', 'active', 'ended', 'missed', 'rejected')),
      room_name TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS call_participants (
      id TEXT PRIMARY KEY,
      call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      joined_at TEXT,
      left_at TEXT,
      status TEXT NOT NULL DEFAULT 'invited'
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link_url TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light', 'system')),
      default_disappearing_seconds INTEGER NOT NULL DEFAULT 0,
      chat_wallpaper TEXT NOT NULL DEFAULT 'obsidian',
      notify_messages INTEGER NOT NULL DEFAULT 1,
      notify_calls INTEGER NOT NULL DEFAULT 1,
      notify_requests INTEGER NOT NULL DEFAULT 1,
      notify_reactions INTEGER NOT NULL DEFAULT 1,
      auto_download_media INTEGER NOT NULL DEFAULT 1,
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS privacy_settings (
      user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      online_visibility TEXT NOT NULL DEFAULT 'contacts',
      last_seen_visibility TEXT NOT NULL DEFAULT 'contacts',
      avatar_visibility TEXT NOT NULL DEFAULT 'everyone',
      bio_visibility TEXT NOT NULL DEFAULT 'everyone',
      read_receipts INTEGER NOT NULL DEFAULT 1,
      typing_indicators INTEGER NOT NULL DEFAULT 1,
      who_can_contact TEXT NOT NULL DEFAULT 'everyone',
      who_can_add_groups TEXT NOT NULL DEFAULT 'contacts',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      device_name TEXT NOT NULL,
      device_type TEXT NOT NULL,
      public_identity_key TEXT,
      last_active_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      reported_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'resolved', 'dismissed')),
      resolution_notes TEXT,
      reviewed_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS moderation_actions (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      target_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS follows (
      id TEXT PRIMARY KEY,
      follower_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      following_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      CHECK (follower_id != following_id),
      UNIQUE (follower_id, following_id)
    );

    -- OAuth state for social authentication flow (CSRF protection, code verifier)
    CREATE TABLE IF NOT EXISTS oauth_state (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      state TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (cast(strftime('%s', 'now') as INTEGER))
    );

    -- MFA secrets (temporary, for enrollment flow)
    CREATE TABLE IF NOT EXISTS mfa_secrets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      secret TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (cast(strftime('%s', 'now') as INTEGER))
    );

    CREATE TABLE IF NOT EXISTS follow_requests (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      receiver_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (sender_id != receiver_id),
      UNIQUE (sender_id, receiver_id)
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv_time ON messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_exp ON messages(expires_at);
    CREATE INDEX IF NOT EXISTS idx_members_user ON conversation_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_follows_following_created ON follows(following_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_follows_follower_created ON follows(follower_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_follow_requests_receiver_status ON follow_requests(receiver_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_follow_requests_sender_status ON follow_requests(sender_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      cover_url TEXT,
      category TEXT NOT NULL DEFAULT 'community',
      is_private INTEGER NOT NULL DEFAULT 0,
      is_discoverable INTEGER NOT NULL DEFAULT 1,
      default_language TEXT NOT NULL DEFAULT 'en',
      welcome_message TEXT NOT NULL DEFAULT '',
      owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS space_members (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'moderator', 'member')),
      joined_at TEXT NOT NULL,
      UNIQUE (space_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS space_invitations (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      creator_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE,
      max_uses INTEGER NOT NULL DEFAULT 0,
      uses_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      is_revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS space_sections (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS space_channels (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      section_id TEXT REFERENCES space_sections(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      channel_type TEXT NOT NULL DEFAULT 'text' CHECK (channel_type IN ('text', 'voice', 'stage', 'announcement', 'forum', 'media')),
      is_private INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS space_messages (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      channel_id TEXT NOT NULL REFERENCES space_channels(id) ON DELETE CASCADE,
      sender_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      content TEXT NOT NULL DEFAULT '',
      message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'image', 'video', 'file', 'voice', 'system')),
      is_deleted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_spaces_slug ON spaces(slug);
    CREATE INDEX IF NOT EXISTS idx_space_members_user ON space_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_space_channels_space ON space_channels(space_id, position);
    CREATE INDEX IF NOT EXISTS idx_space_messages_channel ON space_messages(channel_id, created_at);
  `);

  ensureColumn('profiles', 'is_private', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('privacy_settings', 'follow_list_visibility', "TEXT NOT NULL DEFAULT 'everyone'");
  ensureColumn('user_settings', 'notify_follows', 'INTEGER NOT NULL DEFAULT 1');

  // Ensure unique constraint on (call_id, user_id) for call_participants
  // This enables INSERT OR REPLACE to correctly upsert participant records
  try {
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_call_participants_call_user ON call_participants(call_id, user_id)'
    );
    // Clean up any existing duplicate entries, keeping the most recent per (call_id, user_id)
    db.exec(`
      DELETE FROM call_participants
      WHERE id NOT IN (
        SELECT MIN(id)
        FROM call_participants
        GROUP BY call_id, user_id
      )
    `);
  } catch {
    // Index may already exist or table may be empty; ignore errors for robustness
  }
  ensureColumn('notifications', 'actor_id', 'TEXT REFERENCES profiles(id) ON DELETE SET NULL');

  seedInitialData();
  seedFollowSystemData();
  backfillDirectFriendships();
}

// Direct conversations imply a connection. Before the friendship model was
// introduced the two tables could drift apart, which made existing chats
// disappear from the contacts list. Backfill once and keep it idempotent.
function backfillDirectFriendships(): void {
  const migrationKey = 'friendship_backfill_v1';
  const alreadyApplied = db
    .prepare('SELECT 1 FROM schema_migrations WHERE key = ?')
    .get(migrationKey);
  if (alreadyApplied) return;

  const rows = db
    .prepare(
      `SELECT c.id as conversation_id, cm.user_id
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id
       WHERE c.type = 'direct'
       ORDER BY c.id, cm.user_id`
    )
    .all() as Array<{ conversation_id: string; user_id: string }>;

  const byConversation = new Map<string, string[]>();
  for (const row of rows) {
    const members = byConversation.get(row.conversation_id) || [];
    members.push(row.user_id);
    byConversation.set(row.conversation_id, members);
  }

  const insert = db.prepare(
    'INSERT OR IGNORE INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  for (const members of byConversation.values()) {
    if (members.length !== 2) continue;
    const [a, b] = members.sort();
    insert.run(crypto.randomUUID(), a, b, now);
  }

  db.prepare('INSERT OR IGNORE INTO schema_migrations (key, applied_at) VALUES (?, ?)').run(
    migrationKey,
    now
  );
}

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function createDefaultUserSettings(userId: string, now: string): void {
  db.prepare(`
    INSERT OR IGNORE INTO user_settings (
      user_id, theme, default_disappearing_seconds, chat_wallpaper,
      notify_messages, notify_calls, notify_requests, notify_reactions, notify_follows,
      auto_download_media, two_factor_enabled, updated_at
    ) VALUES (?, 'dark', 0, 'obsidian', 1, 1, 1, 1, 1, 1, 0, ?)
  `).run(userId, now);

  db.prepare(`
    INSERT OR IGNORE INTO privacy_settings (
      user_id, online_visibility, last_seen_visibility, avatar_visibility,
      bio_visibility, follow_list_visibility, read_receipts, typing_indicators, who_can_contact,
      who_can_add_groups, updated_at
    ) VALUES (?, 'contacts', 'contacts', 'everyone', 'everyone', 'everyone', 1, 1, 'everyone', 'contacts', ?)
  `).run(userId, now);
}

function seedInitialData(): void {
  const countRow = db.prepare('SELECT COUNT(*) as c FROM profiles').get() as { c: number };
  if (countRow.c > 0) return;

  // Never seed demo/admin credentials in production — they are public
  // knowledge (published in README_SETUP.md and scripts/*). A fresh deploy
  // must create its own admin account or use a separate mechanism.
  const isProduction = isProductionRuntime();
  if (isProduction) {
    // In production, seed only the 5 non-admin users without passwords;
    // the admin account must be created out-of-band.
    const now = new Date();
    const iso = (offsetMs = 0) => new Date(now.getTime() + offsetMs).toISOString();

    const alexId = 'user-alex-001';
    const mayaId = 'user-maya-002';
    const marcusId = 'user-marcus-003';
    const nadiaId = 'user-nadia-004';
    const soraId = 'user-sora-005';

    // password_hash is NOT NULL. Seed a scrypt hash of a random value that is
    // never stored anywhere, so no password can authenticate these accounts
    // while a fresh production database can still initialize.
    const unusablePasswordHash = hashPassword(crypto.randomBytes(32).toString('hex'));

    const insertProfile = db.prepare(`
      INSERT INTO profiles (
        id, email, username, display_name, password_hash, avatar_url, bio,
        role, is_suspended, email_verified, online_status, last_seen, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, '', 'user', 0, 0, 'offline', ?, ?, ?)
    `);

    insertProfile.run(
      alexId,
      'alex@spime.app',
      'alex',
      'Alex Mercer',
      unusablePasswordHash,
      iso(-60_000),
      iso(-86400_000 * 30),
      iso(-60_000)
    );
    insertProfile.run(
      mayaId,
      'maya@spime.app',
      'maya',
      'Maya Chen',
      unusablePasswordHash,
      iso(-120_000),
      iso(-86400_000 * 28),
      iso(-120_000)
    );
    insertProfile.run(
      marcusId,
      'marcus@spime.app',
      'marcus',
      'Marcus Vance',
      unusablePasswordHash,
      iso(-900_000),
      iso(-86400_000 * 24),
      iso(-900_000)
    );
    insertProfile.run(
      nadiaId,
      'nadia@spime.app',
      'nadia',
      'Nadia Okafor',
      unusablePasswordHash,
      iso(-30_000),
      iso(-86400_000 * 20),
      iso(-30_000)
    );
    insertProfile.run(
      soraId,
      'sora@spime.app',
      'sora',
      'Sora Takahashi',
      unusablePasswordHash,
      iso(-7200_000),
      iso(-86400_000 * 10),
      iso(-7200_000)
    );
    // Ensure the users-rows-creation loop below still runs:
    const userIds = [alexId, mayaId, marcusId, nadiaId, soraId];
    for (const uid of userIds) {
      createDefaultUserSettings(uid, iso());
    }
    // No admin row, no demo passwords → no C1 breach.
    console.log('Production deploy: seeded 5 users without admin/demo passwords.');
    return;
  }

  const now = new Date();
  const iso = (offsetMs = 0) => new Date(now.getTime() + offsetMs).toISOString();

  const alexId = 'user-alex-001';
  const mayaId = 'user-maya-002';
  const marcusId = 'user-marcus-003';
  const nadiaId = 'user-nadia-004';
  const soraId = 'user-sora-005';
  const adminId = 'user-admin-000';

  const demoPasswordHash = hashPassword('SpimeDemo!2026');
  const adminPasswordHash = hashPassword('SpimeAdmin!2026');

  const insertProfile = db.prepare(`
    INSERT INTO profiles (
      id, email, username, display_name, password_hash, avatar_url, bio,
      role, is_suspended, email_verified, online_status, last_seen, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)
  `);

  insertProfile.run(
    alexId,
    'alex@spime.app',
    'alex',
    'Alex Mercer',
    demoPasswordHash,
    '/src/assets/images/avatar_alex_1797032734706.jpg',
    'Product architect focused on calm, distraction-free communication.',
    'admin',
    'online',
    iso(-60_000),
    iso(-86400_000 * 30),
    iso(-60_000)
  );
  insertProfile.run(
    mayaId,
    'maya@spime.app',
    'maya',
    'Maya Chen',
    demoPasswordHash,
    '/src/assets/images/avatar_maya_1797032734004.jpg',
    'Spatial architect in Kyoto. Timber, concrete, and daylight.',
    'user',
    'online',
    iso(-120_000),
    iso(-86400_000 * 28),
    iso(-120_000)
  );
  insertProfile.run(
    marcusId,
    'marcus@spime.app',
    'marcus',
    'Marcus Vance',
    demoPasswordHash,
    '/src/assets/images/avatar_marcus_1797032734221.jpg',
    'Systems & cryptography engineer. Building quiet software.',
    'user',
    'away',
    iso(-900_000),
    iso(-86400_000 * 24),
    iso(-900_000)
  );
  insertProfile.run(
    nadiaId,
    'nadia@spime.app',
    'nadia',
    'Nadia Okafor',
    demoPasswordHash,
    '/src/assets/images/avatar_nadia_1797032734241.jpg',
    'Acoustic engineer & field recordist.',
    'user',
    'online',
    iso(-30_000),
    iso(-86400_000 * 20),
    iso(-30_000)
  );
  insertProfile.run(
    soraId,
    'sora@spime.app',
    'sora',
    'Sora Takahashi',
    demoPasswordHash,
    null,
    'Industrial designer exploring tactile hardware.',
    'user',
    'offline',
    iso(-7200_000),
    iso(-86400_000 * 10),
    iso(-7200_000)
  );
  insertProfile.run(
    adminId,
    'admin@spime.app',
    'spime_admin',
    'SPIME Trust & Safety',
    adminPasswordHash,
    null,
    'Platform safety and moderation.',
    'admin',
    'online',
    iso(),
    iso(-86400_000 * 60),
    iso()
  );

  for (const uid of [alexId, mayaId, marcusId, nadiaId, soraId, adminId]) {
    createDefaultUserSettings(uid, iso());
  }

  // Friendships for Alex
  const insertFriend = db.prepare(`INSERT INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)`);
  for (const peer of [mayaId, marcusId, nadiaId]) {
    const [a, b] = [alexId, peer].sort();
    insertFriend.run(crypto.randomUUID(), a, b, iso(-86400_000 * 14));
  }

  // Pending friend request from Sora -> Alex
  db.prepare(`
    INSERT INTO friend_requests (id, sender_id, receiver_id, status, message, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', ?, ?, ?)
  `).run(
    'freq-sora-alex',
    soraId,
    alexId,
    'Hi Alex, Maya suggested we connect on SPIME about the Kyoto pavilion acoustics.',
    iso(-3600_000 * 4),
    iso(-3600_000 * 4)
  );

  // Conversations
  const convMaya = 'conv-alex-maya';
  const convMarcus = 'conv-alex-marcus';
  const convGroup = 'conv-group-acoustics';

  const insertConv = db.prepare(`
    INSERT INTO conversations (id, type, name, description, avatar_url, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertConv.run(convMaya, 'direct', null, '', null, alexId, iso(-86400_000 * 5), iso(-180_000));
  insertConv.run(convMarcus, 'direct', null, '', null, alexId, iso(-86400_000 * 4), iso(-3600_000 * 2));
  insertConv.run(
    convGroup,
    'group',
    'Kyoto Pavilion Studio',
    'Private coordination channel for acoustics, timber detailing, and schedule.',
    null,
    mayaId,
    iso(-86400_000 * 3),
    iso(-600_000)
  );

  const insertMember = db.prepare(`
    INSERT INTO conversation_members (
      id, conversation_id, user_id, role, is_pinned, is_muted, is_archived, unread_count, last_read_at, draft_text, joined_at
    ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, '', ?)
  `);
  // Maya direct
  insertMember.run(crypto.randomUUID(), convMaya, alexId, 'member', 1, 0, iso(-180_000), iso(-86400_000 * 5));
  insertMember.run(crypto.randomUUID(), convMaya, mayaId, 'member', 0, 0, iso(-180_000), iso(-86400_000 * 5));
  // Marcus direct
  insertMember.run(crypto.randomUUID(), convMarcus, alexId, 'member', 0, 1, iso(-3600_000 * 3), iso(-86400_000 * 4));
  insertMember.run(crypto.randomUUID(), convMarcus, marcusId, 'member', 0, 0, iso(-3600_000 * 2), iso(-86400_000 * 4));
  // Group
  insertMember.run(crypto.randomUUID(), convGroup, mayaId, 'owner', 1, 0, iso(-600_000), iso(-86400_000 * 3));
  insertMember.run(crypto.randomUUID(), convGroup, alexId, 'admin', 0, 0, iso(-7200_000), iso(-86400_000 * 3));
  insertMember.run(crypto.randomUUID(), convGroup, nadiaId, 'member', 0, 0, iso(-600_000), iso(-86400_000 * 3));

  const insertExp = db.prepare(`
    INSERT INTO message_expiration_settings (conversation_id, duration_seconds, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
  `);
  insertExp.run(convMaya, 0, alexId, iso(-86400_000 * 5));
  insertExp.run(convMarcus, 86400, marcusId, iso(-86400_000 * 2));
  insertExp.run(convGroup, 0, mayaId, iso(-86400_000 * 3));

  const insertMsg = db.prepare(`
    INSERT INTO messages (
      id, conversation_id, sender_id, reply_to_id, forwarded_from_id,
      content, message_type, is_edited, is_deleted, is_pinned, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, 0, 0, ?, ?, ?, ?)
  `);

  // Messages in Maya chat
  const m1 = 'msg-maya-001';
  const m2 = 'msg-maya-002';
  const m3 = 'msg-maya-003';
  const m4 = 'msg-maya-004';
  insertMsg.run(m1, convMaya, mayaId, null, 'Morning Alex — just uploaded the courtyard pavilion light study before the rain started.', 'text', 0, null, iso(-7200_000), iso(-7200_000));
  insertMsg.run(m2, convMaya, mayaId, null, 'Courtyard pavilion — overcast timber & stone study', 'image', 0, null, iso(-7150_000), iso(-7150_000));
  insertMsg.run(m3, convMaya, alexId, m2, 'The cedar grain against the wet basalt slabs looks remarkable. Saving the studio coordinates forever so they never auto-expire.', 'text', 0, null, iso(-3600_000), iso(-3600_000));
  insertMsg.run(m4, convMaya, mayaId, null, 'Gate code for Thursday site walkthrough: 4819# — north studio entrance after 09:00.', 'text', 1, null, iso(-180_000), iso(-180_000));

  // Image attachment on m2
  db.prepare(`
    INSERT INTO message_attachments (
      id, message_id, media_asset_id, file_name, mime_type, file_size, url,
      duration_seconds, waveform_json, is_view_once, viewed_by_json, expires_at, created_at
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, NULL, 0, '[]', NULL, ?)
  `).run(
    'att-maya-pavilion',
    m2,
    'kyoto_courtyard_pavilion.jpg',
    'image/jpeg',
    428400,
    '/src/assets/images/media_architecture_sample_1797032734389.jpg',
    iso(-7150_000)
  );

  // Keep Forever (Lifetime Message) on m4!
  db.prepare(`
    INSERT INTO message_saved_states (id, message_id, conversation_id, saved_by_user_id, saved_by_name, saved_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run('save-maya-004', m4, convMaya, alexId, 'Alex Mercer', iso(-120_000));

  // Reaction on m2
  db.prepare(`
    INSERT INTO message_reactions (id, message_id, user_id, emoji, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), m2, alexId, '❤️', iso(-7000_000));

  // Receipts
  const insertReceipt = db.prepare(`INSERT INTO message_receipts (id, message_id, user_id, status, updated_at) VALUES (?, ?, ?, ?, ?)`);
  insertReceipt.run(crypto.randomUUID(), m3, mayaId, 'read', iso(-3500_000));

  // Messages in Marcus chat (24h disappearing enabled)
  const m5 = 'msg-marcus-001';
  const m6 = 'msg-marcus-002';
  insertMsg.run(m5, convMarcus, marcusId, null, 'I switched this thread to 24-hour disappearing messages while we audit the key rotation notes.', 'text', 0, iso(86400_000 - 7200_000), iso(-7200_000), iso(-7200_000));
  insertMsg.run(m6, convMarcus, alexId, null, 'Makes sense. Anything we need permanently stays marked Keep Forever.', 'text', 0, iso(86400_000 - 7000_000), iso(-7000_000), iso(-7000_000));

  // Messages in Group chat
  const m7 = 'msg-group-001';
  const m8 = 'msg-group-002';
  insertMsg.run(m7, convGroup, mayaId, null, 'Welcome to the Kyoto Pavilion Studio channel. Acoustic measurements are due Friday.', 'text', 1, null, iso(-86400_000), iso(-86400_000));
  insertMsg.run(m8, convGroup, nadiaId, null, 'I measured ambient decay at 0.42s across the cedar ceiling panels — sending the impulse response pack shortly.', 'text', 0, null, iso(-600_000), iso(-600_000));

  // Seed call history
  const insertCall = db.prepare(`
    INSERT INTO calls (id, conversation_id, caller_id, callee_id, call_type, status, room_name, started_at, ended_at, duration_seconds, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertCall.run('call-seed-1', convMaya, mayaId, alexId, 'video', 'ended', 'spime-room-maya-01', iso(-86400_000), iso(-86400_000 + 842_000), 842, iso(-86400_000));
  insertCall.run('call-seed-2', convMarcus, alexId, marcusId, 'audio', 'missed', 'spime-room-marcus-02', null, null, 0, iso(-3600_000 * 6));
  insertCall.run('call-seed-3', convGroup, nadiaId, alexId, 'audio', 'ended', 'spime-room-nadia-03', iso(-3600_000 * 18), iso(-3600_000 * 18 + 315_000), 315, iso(-3600_000 * 18));

  // Seed notifications
  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, user_id, type, title, body, link_url, metadata_json, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?)
  `);
  insertNotif.run('notif-1', alexId, 'friend_request', 'New connection request', 'Sora Takahashi (@sora) sent you a connection request.', '/app/requests', 0, iso(-3600_000 * 4));
  insertNotif.run('notif-2', alexId, 'missed_call', 'Missed audio call', 'Marcus Vance missed your audio call.', '/app/calls', 0, iso(-3600_000 * 6));
  insertNotif.run('notif-3', alexId, 'lifetime_saved', 'Lifetime message preserved', 'You saved Maya Chen’s gate code message forever.', `/app/chats/${convMaya}`, 1, iso(-120_000));
}

function seedFollowSystemData(): void {
  const migrationKey = 'follow_seed_v1';
  const alreadyApplied = db.prepare('SELECT 1 FROM schema_migrations WHERE key = ?').get(migrationKey);
  if (alreadyApplied) return;

  const now = new Date();
  const iso = (offsetMs = 0) => new Date(now.getTime() + offsetMs).toISOString();
  const existingIds = new Set(
    (db.prepare('SELECT id FROM profiles').all() as Array<{ id: string }>).map((r) => r.id)
  );

  const pairs: Array<[string, string, number]> = [
    ['user-maya-002', 'user-alex-001', -86400_000 * 6],
    ['user-alex-001', 'user-maya-002', -86400_000 * 5],
    ['user-nadia-004', 'user-alex-001', -86400_000 * 3],
    ['user-alex-001', 'user-marcus-003', -86400_000 * 2],
    ['user-sora-005', 'user-maya-002', -86400_000 * 1],
  ];

  const insertFollow = db.prepare(
    'INSERT OR IGNORE INTO follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)'
  );
  for (const [followerId, followingId, offset] of pairs) {
    if (existingIds.has(followerId) && existingIds.has(followingId)) {
      insertFollow.run(crypto.randomUUID(), followerId, followingId, iso(offset));
    }
  }

  if (existingIds.has('user-alex-001') && existingIds.has('user-nadia-004')) {
    db.prepare(`
      INSERT OR IGNORE INTO notifications (id, user_id, actor_id, type, title, body, link_url, metadata_json, is_read, created_at)
      VALUES (?, ?, ?, 'follow', 'New follower', 'Nadia Okafor started following you.', '/app/profile/nadia', '{}', 0, ?)
    `).run('notif-follow-nadia', 'user-alex-001', 'user-nadia-004', iso(-1800_000));
  }

  db.prepare('INSERT OR IGNORE INTO schema_migrations (key, applied_at) VALUES (?, ?)').run(migrationKey, iso());
}
