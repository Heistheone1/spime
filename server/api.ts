import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { AccessToken } from 'livekit-server-sdk';
import { db, createDefaultUserSettings } from './db';
import {
  clearSessionCookie,
  createOpaqueToken,
  csrfProtection,
  extractSessionToken,
  hashPassword,
  hashToken,
  resolveSafeUploadPath,
  setSessionCookie,
  UPLOAD_DIR,
  verifyPassword,
} from './security';
import {
  getFollowCounts,
  getFollowList,
  getFollowRelationship,
  getMutualFollowers,
  getUserConversations,
  hydrateMessages,
  sanitizeProfile,
} from './queries';
import { broadcastToAll, broadcastToConversation, broadcastToUsers } from './realtime';
import {
  ALLOWED_EXPIRATION_SECONDS,
  computeExpirationTimestamp,
  formatExpirationLabel,
  MAX_ATTACHMENT_BYTES,
  validateAttachmentFile,
  validatePasswordStrength,
  validateUsername,
} from '../src/lib/messagingLogic';
import { canViewFollowLists, type FollowListVisibility, validateFollowTarget } from '../src/lib/followLogic';

interface AuthedRequest extends express.Request {
  userId?: string;
  userRole?: 'user' | 'admin';
  sessionId?: string;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_BYTES },
});

function requireAuth(req: AuthedRequest, res: express.Response, next: express.NextFunction): void {
  const token = extractSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const tokenHash = hashToken(token);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT s.id as session_id, s.user_id, p.role, p.is_suspended
       FROM user_sessions s
       JOIN profiles p ON p.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?`
    )
    .get(tokenHash, nowIso) as { session_id: string; user_id: string; role: string; is_suspended: number } | undefined;

  if (!row) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  if (row.is_suspended) {
    res.status(403).json({ error: 'Account suspended by moderation' });
    return;
  }

  db.prepare('UPDATE user_sessions SET last_used_at = ? WHERE id = ?').run(nowIso, row.session_id);
  req.userId = row.user_id;
  req.userRole = row.role === 'admin' ? 'admin' : 'user';
  req.sessionId = row.session_id;
  next();
}

function requireAdmin(req: AuthedRequest, res: express.Response, next: express.NextFunction): void {
  if (req.userRole !== 'admin') {
    res.status(403).json({ error: 'Administrator permission required' });
    return;
  }
  next();
}

function createSessionForUser(req: express.Request, res: express.Response, userId: string, remember: boolean): string {
  const rawToken = createOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + (remember ? 30 : 1) * 86400_000).toISOString();
  const sessionId = crypto.randomUUID();

  db.prepare(
    `INSERT INTO user_sessions (id, user_id, token_hash, device_id, user_agent, ip_address, expires_at, created_at, last_used_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    userId,
    tokenHash,
    String(req.headers['user-agent'] || 'SPIME Web Browser').slice(0, 200),
    String(req.ip || req.socket.remoteAddress || '127.0.0.1'),
    expires,
    now.toISOString(),
    now.toISOString()
  );

  setSessionCookie(req, res, rawToken, remember);
  return rawToken;
}

function getActorSummary(actorId: string | null): {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
} | null {
  if (!actorId) return null;
  const row = db
    .prepare('SELECT id, username, display_name, avatar_url FROM profiles WHERE id = ?')
    .get(actorId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    username: String(row.username),
    display_name: String(row.display_name),
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
  };
}

function createNotification(
  userId: string,
  type: string,
  title: string,
  body: string,
  linkUrl: string | null,
  actorId: string | null = null
): void {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (id, user_id, actor_id, type, title, body, link_url, metadata_json, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 0, ?)`
  ).run(id, userId, actorId, type, title, body, linkUrl, now);

  broadcastToUsers([userId], 'notification:new', {
    id,
    user_id: userId,
    actor_id: actorId,
    actor: getActorSummary(actorId),
    type,
    title,
    body,
    link_url: linkUrl,
    is_read: false,
    created_at: now,
  });
}

function createOrRefreshFollowNotification(opts: {
  recipientId: string;
  actorId: string;
  type: 'follow' | 'follow_request' | 'follow_accepted';
  title: string;
  body: string;
  linkUrl: string | null;
}): void {
  if (opts.recipientId === opts.actorId) return;
  if (isBlockedBetween(opts.recipientId, opts.actorId)) return;

  const settings = db
    .prepare('SELECT notify_follows FROM user_settings WHERE user_id = ?')
    .get(opts.recipientId) as { notify_follows?: number } | undefined;
  if (settings && Number(settings.notify_follows) === 0) return;

  // Prevent duplicate unread follow notifications from repeated follow/unfollow actions
  const existingUnread = db
    .prepare(
      `SELECT id FROM notifications
       WHERE user_id = ? AND actor_id = ? AND type = ? AND is_read = 0
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(opts.recipientId, opts.actorId, opts.type) as { id: string } | undefined;

  if (existingUnread) {
    const now = new Date().toISOString();
    db.prepare('UPDATE notifications SET title = ?, body = ?, link_url = ?, created_at = ? WHERE id = ?').run(
      opts.title,
      opts.body,
      opts.linkUrl,
      now,
      existingUnread.id
    );
    return;
  }

  createNotification(opts.recipientId, opts.type, opts.title, opts.body, opts.linkUrl, opts.actorId);
}

function withTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function emitFollowSync(actorId: string, targetId: string): void {
  const actorCounts = getFollowCounts(actorId);
  const targetCounts = getFollowCounts(targetId);
  broadcastToAll('follow:changed', {
    actorId,
    targetId,
    affectedUserIds: [actorId, targetId],
    counts: {
      [actorId]: actorCounts,
      [targetId]: targetCounts,
    },
  });
}

function acceptAllPendingFollowRequestsForUser(receiverId: string): number {
  const pending = db
    .prepare("SELECT id, sender_id FROM follow_requests WHERE receiver_id = ? AND status = 'pending'")
    .all(receiverId) as Array<{ id: string; sender_id: string }>;

  if (pending.length === 0) return 0;

  const receiver = db
    .prepare('SELECT display_name, username FROM profiles WHERE id = ?')
    .get(receiverId) as { display_name: string; username: string } | undefined;
  const now = new Date().toISOString();

  withTransaction(() => {
    for (const reqRow of pending) {
      if (isBlockedBetween(receiverId, reqRow.sender_id)) {
        db.prepare('DELETE FROM follow_requests WHERE id = ?').run(reqRow.id);
        continue;
      }
      db.prepare("UPDATE follow_requests SET status = 'accepted', updated_at = ? WHERE id = ?").run(now, reqRow.id);
      db.prepare('INSERT OR IGNORE INTO follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)').run(
        crypto.randomUUID(),
        reqRow.sender_id,
        receiverId,
        now
      );
    }
  });

  if (receiver) {
    for (const reqRow of pending) {
      if (!isBlockedBetween(receiverId, reqRow.sender_id)) {
        createOrRefreshFollowNotification({
          recipientId: reqRow.sender_id,
          actorId: receiverId,
          type: 'follow_accepted',
          title: 'Follow request accepted',
          body: `${receiver.display_name} accepted your follow request.`,
          linkUrl: `/app/profile/${receiver.username}`,
        });
        emitFollowSync(reqRow.sender_id, receiverId);
      }
    }
    broadcastToUsers([receiverId, ...pending.map((p) => p.sender_id)], 'follow:request_updated', {
      receiverId,
    });
  }

  return pending.length;
}

function isMember(conversationId: string, userId: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?').get(conversationId, userId)
  );
}

function isBlockedBetween(userA: string, userB: string): boolean {
  return Boolean(
    db
      .prepare('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
      .get(userA, userB, userB, userA)
  );
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));
  router.use(csrfProtection);

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      supabaseConfigured: Boolean(
        (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) &&
          (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY)
      ),
      supabaseJwksConfigured: Boolean(process.env.SUPABASE_JWKS_URL),
      livekitConfigured: Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET),
      storageMode: 'local-private',
    });
  });

  // --- AUTH ---
  router.post('/auth/register', (req, res) => {
    const displayName = String(req.body?.display_name || '').trim();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const acceptTerms = Boolean(req.body?.accept_terms);

    if (!displayName || displayName.length > 64) {
      res.status(400).json({ error: 'Display name is required (max 64 characters).' });
      return;
    }
    const uCheck = validateUsername(username);
    if (!uCheck.valid) {
      res.status(400).json({ error: uCheck.error });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    const pCheck = validatePasswordStrength(password);
    if (!pCheck.valid) {
      res.status(400).json({ error: pCheck.error });
      return;
    }
    if (!acceptTerms) {
      res.status(400).json({ error: 'You must accept the SPIME terms to continue.' });
      return;
    }

    const existing = db
      .prepare('SELECT id, email, username FROM profiles WHERE email = ? OR username = ?')
      .get(email, username) as { id: string; email: string; username: string } | undefined;

    if (existing) {
      res.status(409).json({
        error: existing.email === email ? 'An account with this email already exists.' : 'That username is already taken.',
      });
      return;
    }

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    db.prepare(
      `INSERT INTO profiles (id, email, username, display_name, password_hash, avatar_url, bio, role, is_suspended, email_verified, online_status, last_seen, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, '', 'user', 0, 1, 'online', ?, ?, ?)`
    ).run(userId, email, username, displayName, passwordHash, now, now, now);

    createDefaultUserSettings(userId, now);

    const verificationCode = String(Math.floor(100000 + Math.random() * 900000));
    db.prepare(
      `INSERT INTO email_verifications (id, user_id, code, expires_at, verified_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), userId, verificationCode, new Date(Date.now() + 86400_000).toISOString(), now, now);

    const token = createSessionForUser(req, res, userId, true);
    const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Record<string, unknown>;
    res.status(201).json({
      user: sanitizeProfile(profile, true),
      token,
      verificationCodePreview: verificationCode,
    });
  });

  router.post('/auth/login', (req, res) => {
    const identifier = String(req.body?.identifier || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const remember = req.body?.remember !== false;

    if (!identifier || !password) {
      res.status(400).json({ error: 'Email or username and password are required.' });
      return;
    }

    const user = db
      .prepare('SELECT * FROM profiles WHERE email = ? OR username = ?')
      .get(identifier, identifier) as Record<string, unknown> | undefined;

    if (!user || !verifyPassword(password, String(user.password_hash))) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }
    if (user.is_suspended) {
      res.status(403).json({ error: 'This account has been suspended.' });
      return;
    }

    const token = createSessionForUser(req, res, String(user.id), remember);
    const now = new Date().toISOString();
    db.prepare('UPDATE profiles SET online_status = ?, last_seen = ?, updated_at = ? WHERE id = ?').run('online', now, now, String(user.id));

    res.json({
      user: sanitizeProfile(user, true),
      token,
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionId) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), req.sessionId);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/auth/session', (req, res) => {
    const token = extractSessionToken(req);
    if (!token) {
      res.json({ authenticated: false, user: null });
      return;
    }
    const tokenHash = hashToken(token);
    const nowIso = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT s.id as session_id, s.user_id, p.*
         FROM user_sessions s
         JOIN profiles p ON p.id = s.user_id
         WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?`
      )
      .get(tokenHash, nowIso) as Record<string, unknown> | undefined;

    if (!row || row.is_suspended) {
      res.json({ authenticated: false, user: null });
      return;
    }
    db.prepare('UPDATE user_sessions SET last_used_at = ? WHERE id = ?').run(nowIso, String(row.session_id));
    const settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(String(row.user_id));
    const privacy = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(String(row.user_id));
    res.json({
      authenticated: true,
      user: sanitizeProfile(row, true),
      settings,
      privacy,
      sessionId: String(row.session_id),
      token,
    });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = db.prepare('SELECT * FROM profiles WHERE id = ?').get(req.userId!) as Record<string, unknown> | undefined;
    if (!user) {
      res.status(404).json({ error: 'Profile not found' });
      return;
    }
    const settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId!);
    const privacy = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(req.userId!);
    res.json({
      user: sanitizeProfile(user, true),
      settings,
      privacy,
      sessionId: req.sessionId,
      token: extractSessionToken(req),
    });
  });

  router.post('/auth/forgot-password', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }
    const user = db.prepare('SELECT id FROM profiles WHERE email = ?').get(email) as { id: string } | undefined;
    let resetTokenPreview: string | undefined;
    if (user) {
      const token = createOpaqueToken(24);
      const now = new Date().toISOString();
      const expires = new Date(Date.now() + 3600_000).toISOString();
      db.prepare('INSERT INTO password_resets (id, user_id, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
        crypto.randomUUID(),
        user.id,
        token,
        expires,
        now
      );
      resetTokenPreview = token;
    }
    res.json({
      ok: true,
      message: 'If an account matches that email, password reset instructions have been issued.',
      resetTokenPreview,
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const token = String(req.body?.token || '').trim();
    const password = String(req.body?.password || '');
    const pCheck = validatePasswordStrength(password);
    if (!pCheck.valid) {
      res.status(400).json({ error: pCheck.error });
      return;
    }
    const now = new Date().toISOString();
    const reset = db
      .prepare('SELECT * FROM password_resets WHERE token = ? AND used_at IS NULL AND expires_at > ?')
      .get(token, now) as { id: string; user_id: string } | undefined;

    if (!reset) {
      res.status(400).json({ error: 'Reset token is invalid or expired.' });
      return;
    }
    db.prepare('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(password), now, reset.user_id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, reset.id);
    res.json({ ok: true });
  });

  router.post('/auth/verify-email', requireAuth, (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    db.prepare('UPDATE profiles SET email_verified = 1, updated_at = ? WHERE id = ?').run(now, req.userId!);
    res.json({ ok: true, email_verified: true });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const currentPassword = String(req.body?.current_password || '');
    const newPassword = String(req.body?.new_password || '');
    const user = db.prepare('SELECT password_hash FROM profiles WHERE id = ?').get(req.userId!) as { password_hash: string } | undefined;
    if (!user || !verifyPassword(currentPassword, user.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    const pCheck = validatePasswordStrength(newPassword);
    if (!pCheck.valid) {
      res.status(400).json({ error: pCheck.error });
      return;
    }
    db.prepare('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      new Date().toISOString(),
      req.userId!
    );
    res.json({ ok: true });
  });

  router.delete('/auth/account', requireAuth, (req: AuthedRequest, res) => {
    const password = String(req.body?.password || '');
    const user = db.prepare('SELECT password_hash FROM profiles WHERE id = ?').get(req.userId!) as { password_hash: string } | undefined;
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(400).json({ error: 'Password confirmation failed.' });
      return;
    }
    const affectedRows = db
      .prepare(
        `SELECT DISTINCT follower_id as uid FROM follows WHERE following_id = ?
         UNION
         SELECT DISTINCT following_id as uid FROM follows WHERE follower_id = ?`
      )
      .all(req.userId!, req.userId!) as Array<{ uid: string }>;

    db.prepare('DELETE FROM profiles WHERE id = ?').run(req.userId!);
    clearSessionCookie(req, res);
    for (const row of affectedRows) {
      broadcastToAll('follow:changed', { affectedUserIds: [row.uid, req.userId!] });
    }
    res.json({ ok: true });
  });

  // --- PROFILES ---
  router.get('/profiles/search', requireAuth, (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = db
      .prepare(
        `SELECT p.* FROM profiles p
         WHERE p.id != ? AND p.is_suspended = 0
           AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = ? AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = ?))
           AND (? = '' OR lower(p.username) LIKE ? OR lower(p.display_name) LIKE ?)
         ORDER BY p.display_name ASC
         LIMIT 30`
      )
      .all(req.userId!, req.userId!, req.userId!, q, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>;

    res.json({
      profiles: rows.map((r) => {
        const uid = String(r.id);
        const counts = getFollowCounts(uid);
        return {
          ...sanitizeProfile(r, false),
          followers_count: counts.followers_count,
          following_count: counts.following_count,
          follow_state: getFollowRelationship(req.userId!, uid),
        };
      }),
    });
  });

  router.get('/profiles/:username', requireAuth, (req: AuthedRequest, res) => {
    const username = String(req.params.username || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM profiles WHERE lower(username) = ?').get(username) as Record<string, unknown> | undefined;
    if (!row || (Boolean(row.is_suspended) && req.userRole !== 'admin')) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const targetId = String(row.id);
    const isSelf = targetId === req.userId;
    const isBlocked = isBlockedBetween(req.userId!, targetId);
    const [a, b] = [req.userId!, targetId].sort();
    const isFriend = Boolean(db.prepare('SELECT 1 FROM friendships WHERE user_a_id = ? AND user_b_id = ?').get(a, b));
    const privacy = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(targetId) as Record<string, unknown> | undefined;

    const sanitized = sanitizeProfile(row, isSelf);
    if (!isSelf && (isBlocked || privacy)) {
      if (isBlocked || privacy?.bio_visibility === 'nobody' || (privacy?.bio_visibility === 'contacts' && !isFriend)) {
        sanitized.bio = '';
      }
      if (isBlocked || privacy?.avatar_visibility === 'nobody' || (privacy?.avatar_visibility === 'contacts' && !isFriend)) {
        sanitized.avatar_url = null;
      }
      if (isBlocked || privacy?.online_visibility === 'nobody' || (privacy?.online_visibility === 'contacts' && !isFriend)) {
        sanitized.online_status = 'offline';
      }
    }

    const followState = isBlocked
      ? {
          is_following: false,
          is_followed_by: false,
          is_requested: false,
          has_incoming_request: false,
          incoming_request_id: null,
          is_mutual: false,
        }
      : getFollowRelationship(req.userId!, targetId);

    const counts = isBlocked ? { followers_count: 0, following_count: 0 } : getFollowCounts(targetId);
    const visibility = (privacy?.follow_list_visibility as FollowListVisibility) || 'everyone';
    const listPermission = canViewFollowLists({
      isSelf,
      isBlocked,
      isTargetPrivate: Boolean(row.is_private),
      isAcceptedFollower: followState.is_following,
      visibility,
    });

    const mutuals =
      !isSelf && listPermission.allowed
        ? getMutualFollowers(req.userId!, targetId, 6)
        : { users: [], total: 0 };

    res.json({
      profile: sanitized,
      isFriend,
      isBlocked,
      followers_count: counts.followers_count,
      following_count: counts.following_count,
      follow_state: followState,
      mutual_followers: mutuals.users,
      mutual_followers_count: mutuals.total,
      can_view_lists: listPermission.allowed,
      lists_restriction_reason: listPermission.reason,
      can_message: !isSelf && !isBlocked && !Boolean(row.is_suspended),
    });
  });

  router.get('/profiles/:username/followers', requireAuth, (req: AuthedRequest, res) => {
    const username = String(req.params.username || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM profiles WHERE lower(username) = ?').get(username) as Record<string, unknown> | undefined;
    if (!row || Boolean(row.is_suspended)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const targetId = String(row.id);
    const isSelf = targetId === req.userId;
    const isBlocked = isBlockedBetween(req.userId!, targetId);
    const followState = getFollowRelationship(req.userId!, targetId);
    const privacy = db.prepare('SELECT follow_list_visibility FROM privacy_settings WHERE user_id = ?').get(targetId) as
      | { follow_list_visibility?: string }
      | undefined;

    const permission = canViewFollowLists({
      isSelf,
      isBlocked,
      isTargetPrivate: Boolean(row.is_private),
      isAcceptedFollower: followState.is_following,
      visibility: (privacy?.follow_list_visibility as FollowListVisibility) || 'everyone',
    });

    if (!permission.allowed) {
      res.status(403).json({ error: permission.reason || 'Followers list is private.' });
      return;
    }

    const q = String(req.query.q || '');
    const limit = Number(req.query.limit || 20);
    const offset = Number(req.query.offset || 0);
    const result = getFollowList({
      targetId,
      viewerId: req.userId!,
      kind: 'followers',
      q,
      limit,
      offset,
    });

    res.json({ users: result.items, total: result.total, hasMore: result.hasMore, limit, offset });
  });

  router.get('/profiles/:username/following', requireAuth, (req: AuthedRequest, res) => {
    const username = String(req.params.username || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM profiles WHERE lower(username) = ?').get(username) as Record<string, unknown> | undefined;
    if (!row || Boolean(row.is_suspended)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const targetId = String(row.id);
    const isSelf = targetId === req.userId;
    const isBlocked = isBlockedBetween(req.userId!, targetId);
    const followState = getFollowRelationship(req.userId!, targetId);
    const privacy = db.prepare('SELECT follow_list_visibility FROM privacy_settings WHERE user_id = ?').get(targetId) as
      | { follow_list_visibility?: string }
      | undefined;

    const permission = canViewFollowLists({
      isSelf,
      isBlocked,
      isTargetPrivate: Boolean(row.is_private),
      isAcceptedFollower: followState.is_following,
      visibility: (privacy?.follow_list_visibility as FollowListVisibility) || 'everyone',
    });

    if (!permission.allowed) {
      res.status(403).json({ error: permission.reason || 'Following list is private.' });
      return;
    }

    const q = String(req.query.q || '');
    const limit = Number(req.query.limit || 20);
    const offset = Number(req.query.offset || 0);
    const result = getFollowList({
      targetId,
      viewerId: req.userId!,
      kind: 'following',
      q,
      limit,
      offset,
    });

    res.json({ users: result.items, total: result.total, hasMore: result.hasMore, limit, offset });
  });

  router.patch('/profiles/me', requireAuth, (req: AuthedRequest, res) => {
    const displayName = req.body?.display_name !== undefined ? String(req.body.display_name).trim() : undefined;
    const username = req.body?.username !== undefined ? String(req.body.username).trim().toLowerCase() : undefined;
    const bio = req.body?.bio !== undefined ? String(req.body.bio).trim().slice(0, 280) : undefined;
    const avatarUrl = req.body?.avatar_url !== undefined ? (req.body.avatar_url ? String(req.body.avatar_url) : null) : undefined;
    const isPrivate = req.body?.is_private !== undefined ? Boolean(req.body.is_private) : undefined;

    if (displayName !== undefined && (!displayName || displayName.length > 64)) {
      res.status(400).json({ error: 'Display name must be 1 to 64 characters.' });
      return;
    }
    if (username !== undefined) {
      const check = validateUsername(username);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const conflict = db.prepare('SELECT id FROM profiles WHERE lower(username) = ? AND id != ?').get(username, req.userId!);
      if (conflict) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
    }

    const current = db.prepare('SELECT * FROM profiles WHERE id = ?').get(req.userId!) as Record<string, unknown>;
    const now = new Date().toISOString();
    const nextPrivate = isPrivate !== undefined ? (isPrivate ? 1 : 0) : Number(current.is_private || 0);
    const turnedPublic = Number(current.is_private || 0) === 1 && nextPrivate === 0;

    db.prepare(
      `UPDATE profiles SET display_name = ?, username = ?, bio = ?, avatar_url = ?, is_private = ?, updated_at = ? WHERE id = ?`
    ).run(
      displayName ?? String(current.display_name),
      username ?? String(current.username),
      bio ?? String(current.bio),
      avatarUrl !== undefined ? avatarUrl : (current.avatar_url ? String(current.avatar_url) : null),
      nextPrivate,
      now,
      req.userId!
    );

    if (turnedPublic) {
      acceptAllPendingFollowRequestsForUser(req.userId!);
    }

    const updated = db.prepare('SELECT * FROM profiles WHERE id = ?').get(req.userId!) as Record<string, unknown>;
    res.json({ user: sanitizeProfile(updated, true) });
  });

  // --- FOLLOW & FOLLOWERS SYSTEM ---
  router.post('/follows', requireAuth, (req: AuthedRequest, res) => {
    let targetId = req.body?.userId ? String(req.body.userId).trim() : '';
    const targetUsername = req.body?.username ? String(req.body.username).trim().toLowerCase() : '';

    if (!targetId && targetUsername) {
      const lookup = db.prepare('SELECT id FROM profiles WHERE lower(username) = ?').get(targetUsername) as
        | { id: string }
        | undefined;
      if (!lookup) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      targetId = lookup.id;
    }

    const blocked = targetId ? isBlockedBetween(req.userId!, targetId) : false;
    const validation = validateFollowTarget(req.userId!, targetId, blocked);
    if (!validation.allowed) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const target = db.prepare('SELECT * FROM profiles WHERE id = ?').get(targetId) as Record<string, unknown> | undefined;
    if (!target || Boolean(target.is_suspended)) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const actor = db.prepare('SELECT id, username, display_name FROM profiles WHERE id = ?').get(req.userId!) as {
      id: string;
      username: string;
      display_name: string;
    };

    const existingFollow = db
      .prepare('SELECT id FROM follows WHERE follower_id = ? AND following_id = ?')
      .get(req.userId!, targetId);

    if (existingFollow) {
      const counts = getFollowCounts(targetId);
      res.json({
        ok: true,
        alreadyFollowing: true,
        status: 'following',
        follow_state: getFollowRelationship(req.userId!, targetId),
        followers_count: counts.followers_count,
        following_count: counts.following_count,
      });
      return;
    }

    const now = new Date().toISOString();
    const isPrivate = Boolean(target.is_private);

    if (isPrivate) {
      const existingPending = db
        .prepare("SELECT id FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
        .get(req.userId!, targetId);

      withTransaction(() => {
        db.prepare(
          `INSERT INTO follow_requests (id, sender_id, receiver_id, status, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', ?, ?)
           ON CONFLICT(sender_id, receiver_id) DO UPDATE SET status = 'pending', updated_at = excluded.updated_at`
        ).run(crypto.randomUUID(), req.userId!, targetId, now, now);
      });

      if (!existingPending) {
        createOrRefreshFollowNotification({
          recipientId: targetId,
          actorId: req.userId!,
          type: 'follow_request',
          title: 'Follow request',
          body: `${actor.display_name} requested to follow you.`,
          linkUrl: '/app/requests',
        });
      }

      broadcastToUsers([req.userId!, targetId], 'follow:request_updated', {
        senderId: req.userId!,
        receiverId: targetId,
      });
      emitFollowSync(req.userId!, targetId);

      const counts = getFollowCounts(targetId);
      res.status(existingPending ? 200 : 201).json({
        ok: true,
        status: 'requested',
        follow_state: getFollowRelationship(req.userId!, targetId),
        followers_count: counts.followers_count,
        following_count: counts.following_count,
      });
      return;
    }

    withTransaction(() => {
      db.prepare('INSERT OR IGNORE INTO follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)').run(
        crypto.randomUUID(),
        req.userId!,
        targetId,
        now
      );
      db.prepare('DELETE FROM follow_requests WHERE sender_id = ? AND receiver_id = ?').run(req.userId!, targetId);
    });

    createOrRefreshFollowNotification({
      recipientId: targetId,
      actorId: req.userId!,
      type: 'follow',
      title: 'New follower',
      body: `${actor.display_name} started following you.`,
      linkUrl: `/app/profile/${actor.username}`,
    });

    emitFollowSync(req.userId!, targetId);
    const counts = getFollowCounts(targetId);
    res.status(201).json({
      ok: true,
      status: 'following',
      follow_state: getFollowRelationship(req.userId!, targetId),
      followers_count: counts.followers_count,
      following_count: counts.following_count,
    });
  });

  router.delete('/follows/followers/:followerUserId', requireAuth, (req: AuthedRequest, res) => {
    const followerUserId = String(req.params.followerUserId || '').trim();
    if (!followerUserId || followerUserId === req.userId) {
      res.status(400).json({ error: 'Valid follower user ID is required.' });
      return;
    }

    withTransaction(() => {
      db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(followerUserId, req.userId!);
    });

    emitFollowSync(followerUserId, req.userId!);
    const counts = getFollowCounts(req.userId!);
    res.json({
      ok: true,
      followers_count: counts.followers_count,
      following_count: counts.following_count,
    });
  });

  router.delete('/follows/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
    const targetId = String(req.params.targetUserId || '').trim();
    if (!targetId || targetId === req.userId) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }

    let canceledRequest = false;
    withTransaction(() => {
      db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(req.userId!, targetId);
      const reqDel = db
        .prepare("DELETE FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
        .run(req.userId!, targetId);
      canceledRequest = reqDel.changes > 0;
    });

    if (canceledRequest) {
      broadcastToUsers([req.userId!, targetId], 'follow:request_updated', {
        senderId: req.userId!,
        receiverId: targetId,
      });
    }
    emitFollowSync(req.userId!, targetId);
    const counts = getFollowCounts(targetId);
    res.json({
      ok: true,
      follow_state: getFollowRelationship(req.userId!, targetId),
      followers_count: counts.followers_count,
      following_count: counts.following_count,
    });
  });

  router.get('/follow-requests', requireAuth, (req: AuthedRequest, res) => {
    const incomingRows = db
      .prepare(
        `SELECT fr.*, p.username as s_username, p.display_name as s_display_name, p.avatar_url as s_avatar_url,
                p.bio as s_bio, p.role as s_role, p.is_suspended as s_is_suspended, p.email_verified as s_email_verified,
                p.is_private as s_is_private, p.online_status as s_online_status, p.last_seen as s_last_seen, p.created_at as s_created_at
         FROM follow_requests fr
         JOIN profiles p ON p.id = fr.sender_id
         WHERE fr.receiver_id = ?
           AND fr.status = 'pending'
           AND p.is_suspended = 0
           AND NOT EXISTS (
             SELECT 1 FROM blocked_users b
             WHERE (b.blocker_id = ? AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = ?)
           )
         ORDER BY fr.created_at DESC`
      )
      .all(req.userId!, req.userId!, req.userId!) as Array<Record<string, unknown>>;

    const outgoingRows = db
      .prepare(
        `SELECT fr.*, p.username as r_username, p.display_name as r_display_name, p.avatar_url as r_avatar_url,
                p.bio as r_bio, p.role as r_role, p.is_suspended as r_is_suspended, p.email_verified as r_email_verified,
                p.is_private as r_is_private, p.online_status as r_online_status, p.last_seen as r_last_seen, p.created_at as r_created_at
         FROM follow_requests fr
         JOIN profiles p ON p.id = fr.receiver_id
         WHERE fr.sender_id = ?
           AND fr.status = 'pending'
           AND p.is_suspended = 0
           AND NOT EXISTS (
             SELECT 1 FROM blocked_users b
             WHERE (b.blocker_id = ? AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = ?)
           )
         ORDER BY fr.created_at DESC`
      )
      .all(req.userId!, req.userId!, req.userId!) as Array<Record<string, unknown>>;

    res.json({
      incoming: incomingRows.map((r) => ({
        id: String(r.id),
        sender_id: String(r.sender_id),
        receiver_id: String(r.receiver_id),
        status: 'pending' as const,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
        sender: {
          ...sanitizeProfile({
            id: r.sender_id,
            username: r.s_username,
            display_name: r.s_display_name,
            avatar_url: r.s_avatar_url,
            bio: r.s_bio,
            role: r.s_role,
            is_suspended: r.s_is_suspended,
            email_verified: r.s_email_verified,
            is_private: r.s_is_private,
            online_status: r.s_online_status,
            last_seen: r.s_last_seen,
            created_at: r.s_created_at,
          }),
          follow_state: getFollowRelationship(req.userId!, String(r.sender_id)),
        },
      })),
      outgoing: outgoingRows.map((r) => ({
        id: String(r.id),
        sender_id: String(r.sender_id),
        receiver_id: String(r.receiver_id),
        status: 'pending' as const,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
        receiver: {
          ...sanitizeProfile({
            id: r.receiver_id,
            username: r.r_username,
            display_name: r.r_display_name,
            avatar_url: r.r_avatar_url,
            bio: r.r_bio,
            role: r.r_role,
            is_suspended: r.r_is_suspended,
            email_verified: r.r_email_verified,
            is_private: r.r_is_private,
            online_status: r.r_online_status,
            last_seen: r.r_last_seen,
            created_at: r.r_created_at,
          }),
          follow_state: getFollowRelationship(req.userId!, String(r.receiver_id)),
        },
      })),
    });
  });

  router.post('/follow-requests/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const reqId = String(req.params.id);
    const rawAction = String(req.body?.action || '');
    if (rawAction !== 'accept' && rawAction !== 'reject') {
      res.status(400).json({ error: 'Action must be accept or reject.' });
      return;
    }
    const action = rawAction === 'accept' ? 'accepted' : 'rejected';
    const fr = db
      .prepare("SELECT * FROM follow_requests WHERE id = ? AND receiver_id = ? AND status = 'pending'")
      .get(reqId, req.userId!) as { id: string; sender_id: string; receiver_id: string } | undefined;

    if (!fr) {
      res.status(404).json({ error: 'Pending follow request not found.' });
      return;
    }

    if (isBlockedBetween(req.userId!, fr.sender_id)) {
      res.status(403).json({ error: 'Cannot respond to this request due to block settings.' });
      return;
    }

    const now = new Date().toISOString();
    withTransaction(() => {
      db.prepare('UPDATE follow_requests SET status = ?, updated_at = ? WHERE id = ?').run(action, now, reqId);
      if (action === 'accepted') {
        db.prepare('INSERT OR IGNORE INTO follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)').run(
          crypto.randomUUID(),
          fr.sender_id,
          fr.receiver_id,
          now
        );
      }
    });

    if (action === 'accepted') {
      const receiver = db
        .prepare('SELECT display_name, username FROM profiles WHERE id = ?')
        .get(req.userId!) as { display_name: string; username: string };
      createOrRefreshFollowNotification({
        recipientId: fr.sender_id,
        actorId: req.userId!,
        type: 'follow_accepted',
        title: 'Follow request accepted',
        body: `${receiver.display_name} accepted your follow request.`,
        linkUrl: `/app/profile/${receiver.username}`,
      });
    }

    broadcastToUsers([req.userId!, fr.sender_id], 'follow:request_updated', {
      senderId: fr.sender_id,
      receiverId: req.userId!,
      status: action,
    });
    emitFollowSync(fr.sender_id, req.userId!);

    const counts = getFollowCounts(req.userId!);
    res.json({
      ok: true,
      status: action,
      followers_count: counts.followers_count,
      following_count: counts.following_count,
    });
  });

  router.delete('/follow-requests/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
    const targetUserId = String(req.params.targetUserId || '').trim();
    const result = db
      .prepare("DELETE FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
      .run(req.userId!, targetUserId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Pending outgoing follow request not found.' });
      return;
    }
    broadcastToUsers([req.userId!, targetUserId], 'follow:request_updated', {
      senderId: req.userId!,
      receiverId: targetUserId,
    });
    emitFollowSync(req.userId!, targetUserId);
    res.json({ ok: true });
  });

  // --- CONVERSATIONS ---
  router.get('/conversations', requireAuth, (req: AuthedRequest, res) => {
    res.json({ conversations: getUserConversations(req.userId!) });
  });

  router.post('/conversations/direct', requireAuth, (req: AuthedRequest, res) => {
    const peerUserId = String(req.body?.peerUserId || '').trim();
    if (!peerUserId || peerUserId === req.userId) {
      res.status(400).json({ error: 'Valid recipient required.' });
      return;
    }
    if (isBlockedBetween(req.userId!, peerUserId)) {
      res.status(403).json({ error: 'Cannot message this user due to block settings.' });
      return;
    }
    const peer = db.prepare('SELECT id, is_suspended FROM profiles WHERE id = ?').get(peerUserId) as { id: string; is_suspended: number } | undefined;
    if (!peer || peer.is_suspended) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const existing = db
      .prepare(
        `SELECT c.id FROM conversations c
         JOIN conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
         JOIN conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
         WHERE c.type = 'direct'
         LIMIT 1`
      )
      .get(req.userId!, peerUserId) as { id: string } | undefined;

    if (existing) {
      db.prepare('UPDATE conversation_members SET is_archived = 0 WHERE conversation_id = ? AND user_id = ?').run(existing.id, req.userId!);
      const conv = getUserConversations(req.userId!).find((c) => c.id === existing.id);
      res.json({ conversation: conv });
      return;
    }

    const convId = crypto.randomUUID();
    const now = new Date().toISOString();
    const defaultExp = db.prepare('SELECT default_disappearing_seconds FROM user_settings WHERE user_id = ?').get(req.userId!) as
      | { default_disappearing_seconds: number }
      | undefined;

    db.prepare(
      `INSERT INTO conversations (id, type, name, description, avatar_url, created_by, created_at, updated_at)
       VALUES (?, 'direct', NULL, '', NULL, ?, ?, ?)`
    ).run(convId, req.userId!, now, now);

    const insertMember = db.prepare(
      `INSERT INTO conversation_members (id, conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, 'member', ?)`
    );
    insertMember.run(crypto.randomUUID(), convId, req.userId!, now);
    insertMember.run(crypto.randomUUID(), convId, peerUserId, now);

    db.prepare(`INSERT INTO message_expiration_settings (conversation_id, duration_seconds, updated_by, updated_at) VALUES (?, ?, ?, ?)`).run(
      convId,
      defaultExp?.default_disappearing_seconds || 0,
      req.userId!,
      now
    );

    const conv = getUserConversations(req.userId!).find((c) => c.id === convId);
    broadcastToUsers([req.userId!, peerUserId], 'conversation:updated', { conversationId: convId });
    res.status(201).json({ conversation: conv });
  });

  router.post('/conversations/group', requireAuth, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim().slice(0, 300);
    const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds.map(String) : [];

    if (!name || name.length > 64) {
      res.status(400).json({ error: 'Group name is required (max 64 characters).' });
      return;
    }
    const uniqueMembers = Array.from(new Set([req.userId!, ...memberIds]));
    if (uniqueMembers.length < 2) {
      res.status(400).json({ error: 'Select at least one other member.' });
      return;
    }

    const convId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO conversations (id, type, name, description, avatar_url, created_by, created_at, updated_at)
       VALUES (?, 'group', ?, ?, NULL, ?, ?, ?)`
    ).run(convId, name, description, req.userId!, now, now);

    const insertMember = db.prepare(
      `INSERT INTO conversation_members (id, conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)`
    );
    for (const uid of uniqueMembers) {
      insertMember.run(crypto.randomUUID(), convId, uid, uid === req.userId ? 'owner' : 'member', now);
    }

    db.prepare(`INSERT INTO message_expiration_settings (conversation_id, duration_seconds, updated_by, updated_at) VALUES (?, 0, ?, ?)`).run(
      convId,
      req.userId!,
      now
    );

    const sysMsgId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, content, message_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'system', ?, ?)`
    ).run(sysMsgId, convId, req.userId!, `Created group "${name}"`, now, now);

    for (const uid of uniqueMembers) {
      if (uid !== req.userId) {
        createNotification(uid, 'group_invite', 'Added to group', `You were added to "${name}".`, `/app/chats/${convId}`);
      }
    }
    broadcastToUsers(uniqueMembers, 'conversation:updated', { conversationId: convId });
    const conv = getUserConversations(req.userId!).find((c) => c.id === convId);
    res.status(201).json({ conversation: conv });
  });

  router.patch('/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const member = db
      .prepare('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(convId, req.userId!) as { role: string } | undefined;
    if (!member) {
      res.status(403).json({ error: 'Not a member of this conversation.' });
      return;
    }
    if (member.role !== 'owner' && member.role !== 'admin') {
      res.status(403).json({ error: 'Only group admins can update group details.' });
      return;
    }
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
    const description = req.body?.description !== undefined ? String(req.body.description).trim().slice(0, 300) : undefined;
    const avatarUrl = req.body?.avatar_url !== undefined ? (req.body.avatar_url ? String(req.body.avatar_url) : null) : undefined;
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(convId) as Record<string, unknown>;
    const now = new Date().toISOString();

    db.prepare('UPDATE conversations SET name = ?, description = ?, avatar_url = ?, updated_at = ? WHERE id = ?').run(
      name ?? (conv.name ? String(conv.name) : null),
      description ?? String(conv.description || ''),
      avatarUrl !== undefined ? avatarUrl : (conv.avatar_url ? String(conv.avatar_url) : null),
      now,
      convId
    );
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.patch('/conversations/:id/member-state', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const existing = db
      .prepare('SELECT * FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(convId, req.userId!) as Record<string, unknown>;

    const isPinned = req.body?.is_pinned !== undefined ? (req.body.is_pinned ? 1 : 0) : Number(existing.is_pinned);
    const isMuted = req.body?.is_muted !== undefined ? (req.body.is_muted ? 1 : 0) : Number(existing.is_muted);
    const isArchived = req.body?.is_archived !== undefined ? (req.body.is_archived ? 1 : 0) : Number(existing.is_archived);
    const unreadCount = req.body?.unread_count !== undefined ? Math.max(0, Number(req.body.unread_count)) : Number(existing.unread_count);
    const draftText = req.body?.draft_text !== undefined ? String(req.body.draft_text) : String(existing.draft_text || '');

    db.prepare(
      `UPDATE conversation_members
       SET is_pinned = ?, is_muted = ?, is_archived = ?, unread_count = ?, draft_text = ?
       WHERE conversation_id = ? AND user_id = ?`
    ).run(isPinned, isMuted, isArchived, unreadCount, draftText, convId, req.userId!);

    res.json({ ok: true });
  });

  router.post('/conversations/:id/members', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const targetUserId = String(req.body?.userId || '');
    const actor = db
      .prepare('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(convId, req.userId!) as { role: string } | undefined;

    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
      res.status(403).json({ error: 'Group admin permission required.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO conversation_members (id, conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      convId,
      targetUserId,
      'member',
      now
    );
    const targetUser = db.prepare('SELECT display_name FROM profiles WHERE id = ?').get(targetUserId) as { display_name: string } | undefined;
    if (targetUser) {
      db.prepare(
        `INSERT INTO messages (id, conversation_id, sender_id, content, message_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'system', ?, ?)`
      ).run(crypto.randomUUID(), convId, req.userId!, `${targetUser.display_name} joined the group`, now, now);
    }
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.delete('/conversations/:id/members/:userId', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const targetUserId = String(req.params.userId);
    const actor = db
      .prepare('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(convId, req.userId!) as { role: string } | undefined;

    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
      res.status(403).json({ error: 'Group admin permission required.' });
      return;
    }
    db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(convId, targetUserId);
    broadcastToUsers([targetUserId], 'conversation:updated', { conversationId: convId });
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.patch('/conversations/:id/members/:userId/role', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const targetUserId = String(req.params.userId);
    const role = req.body?.role === 'admin' ? 'admin' : 'member';
    const actor = db
      .prepare('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(convId, req.userId!) as { role: string } | undefined;
    if (!actor || actor.role !== 'owner') {
      res.status(403).json({ error: 'Only group owner can change roles.' });
      return;
    }
    db.prepare('UPDATE conversation_members SET role = ? WHERE conversation_id = ? AND user_id = ?').run(role, convId, targetUserId);
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.post('/conversations/:id/leave', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(convId, req.userId!);
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.delete('/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(convId, req.userId!);
    const remaining = db.prepare('SELECT COUNT(*) as c FROM conversation_members WHERE conversation_id = ?').get(convId) as { c: number };
    if (remaining.c === 0) {
      db.prepare('DELETE FROM conversations WHERE id = ?').run(convId);
    }
    res.json({ ok: true });
  });

  router.put('/conversations/:id/expiration', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const durationSeconds = Number(req.body?.duration_seconds);
    if (!ALLOWED_EXPIRATION_SECONDS.includes(durationSeconds as (typeof ALLOWED_EXPIRATION_SECONDS)[number])) {
      res.status(400).json({ error: 'Invalid disappearing message duration.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO message_expiration_settings (conversation_id, duration_seconds, updated_by, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET duration_seconds = excluded.duration_seconds, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
    ).run(convId, durationSeconds, req.userId!, now);

    const actor = db.prepare('SELECT display_name FROM profiles WHERE id = ?').get(req.userId!) as { display_name: string };
    const sysId = crypto.randomUUID();
    const noticeText =
      durationSeconds === 0
        ? `${actor.display_name} turned off disappearing messages.`
        : `${actor.display_name} set disappearing messages to ${formatExpirationLabel(durationSeconds)}. Messages saved with Keep Forever are exempt.`;

    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, content, message_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'system', ?, ?)`
    ).run(sysId, convId, req.userId!, noticeText, now, now);

    const row = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
      )
      .get(sysId) as Record<string, unknown>;

    const [hydrated] = hydrateMessages([row], req.userId!);
    broadcastToConversation(convId, 'message:new', hydrated);
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId, expiration_seconds: durationSeconds });
    res.json({ ok: true, duration_seconds: durationSeconds, message: hydrated });
  });

  // --- MESSAGES ---
  router.get('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Not authorized to view this conversation.' });
      return;
    }
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));
    const before = req.query.before ? String(req.query.before) : null;

    const rows = before
      ? (db
          .prepare(
            `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
             FROM messages m
             LEFT JOIN profiles p ON p.id = m.sender_id
             WHERE m.conversation_id = ? AND m.created_at < ?
             ORDER BY m.created_at DESC
             LIMIT ?`
          )
          .all(convId, before, limit) as Array<Record<string, unknown>>)
      : (db
          .prepare(
            `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
             FROM messages m
             LEFT JOIN profiles p ON p.id = m.sender_id
             WHERE m.conversation_id = ?
             ORDER BY m.created_at DESC
             LIMIT ?`
          )
          .all(convId, limit) as Array<Record<string, unknown>>);

    const chronological = rows.reverse();
    const messages = hydrateMessages(chronological, req.userId!);
    res.json({ messages, hasMore: rows.length === limit });
  });

  router.post('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Not authorized to send messages in this conversation.' });
      return;
    }

    const content = String(req.body?.content || '').trim();
    const replyToId = req.body?.reply_to_id ? String(req.body.reply_to_id) : null;
    const messageType = (req.body?.message_type as string) || 'text';
    const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];

    if (!content && attachments.length === 0) {
      res.status(400).json({ error: 'Message content or attachment is required.' });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expSetting = db
      .prepare('SELECT duration_seconds FROM message_expiration_settings WHERE conversation_id = ?')
      .get(convId) as { duration_seconds: number } | undefined;

    const expiresAt = computeExpirationTimestamp(nowMs, expSetting?.duration_seconds || 0);
    const msgId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, reply_to_id, content, message_type, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(msgId, convId, req.userId!, replyToId, content, messageType, expiresAt, nowIso, nowIso);

    for (const att of attachments) {
      const attId = crypto.randomUUID();
      const attExp = att.is_view_once ? new Date(nowMs + 86400_000).toISOString() : expiresAt;
      db.prepare(
        `INSERT INTO message_attachments (
          id, message_id, media_asset_id, file_name, mime_type, file_size, url,
          duration_seconds, waveform_json, is_view_once, viewed_by_json, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`
      ).run(
        attId,
        msgId,
        att.media_asset_id ? String(att.media_asset_id) : null,
        String(att.file_name || 'attachment'),
        String(att.mime_type || 'application/octet-stream'),
        Number(att.file_size || 0),
        String(att.url),
        att.duration_seconds != null ? Number(att.duration_seconds) : null,
        att.waveform ? JSON.stringify(att.waveform) : null,
        att.is_view_once ? 1 : 0,
        attExp,
        nowIso
      );
    }

    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, convId);
    db.prepare('UPDATE conversation_members SET draft_text = ? WHERE conversation_id = ? AND user_id = ?').run('', convId, req.userId!);
    db.prepare('UPDATE conversation_members SET unread_count = unread_count + 1, is_archived = 0 WHERE conversation_id = ? AND user_id != ?').run(
      convId,
      req.userId!
    );

    // Create delivered receipts for other members
    const otherMembers = db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ?')
      .all(convId, req.userId!) as Array<{ user_id: string }>;
    for (const om of otherMembers) {
      db.prepare('INSERT OR IGNORE INTO message_receipts (id, message_id, user_id, status, updated_at) VALUES (?, ?, ?, ?, ?)').run(
        crypto.randomUUID(),
        msgId,
        om.user_id,
        'delivered',
        nowIso
      );
    }

    const row = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
      )
      .get(msgId) as Record<string, unknown>;

    const [hydrated] = hydrateMessages([row], req.userId!);
    broadcastToConversation(convId, 'message:new', hydrated);
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });

    // Notify muted=0 members
    const unmuted = db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? AND is_muted = 0')
      .all(convId, req.userId!) as Array<{ user_id: string }>;
    for (const u of unmuted) {
      createNotification(
        u.user_id,
        'new_message',
        hydrated.sender_name,
        content || `Sent a ${messageType}`,
        `/app/chats/${convId}`
      );
    }

    res.status(201).json({ message: hydrated });
  });

  router.patch('/messages/:id', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const content = String(req.body?.content || '').trim();
    if (!content) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }
    const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as Record<string, unknown> | undefined;
    if (!existing || existing.sender_id !== req.userId) {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE messages SET content = ?, is_edited = 1, updated_at = ? WHERE id = ?').run(content, now, msgId);
    const updated = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
      )
      .get(msgId) as Record<string, unknown>;
    const [hydrated] = hydrateMessages([updated], req.userId!);
    broadcastToConversation(String(existing.conversation_id), 'message:updated', hydrated);
    res.json({ message: hydrated });
  });

  router.delete('/messages/:id', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const convId = String(existing.conversation_id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (existing.sender_id !== req.userId) {
      res.status(403).json({ error: 'Only the sender can delete this message.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE messages SET is_deleted = 1, content = ?, updated_at = ? WHERE id = ?').run('', now, msgId);
    db.prepare('DELETE FROM message_saved_states WHERE message_id = ?').run(msgId);
    broadcastToConversation(convId, 'message:deleted', { id: msgId, conversationId: convId });
    broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.post('/messages/:id/forward', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const targetConversationId = String(req.body?.targetConversationId || '');
    const source = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as Record<string, unknown> | undefined;
    if (!source || !isMember(String(source.conversation_id), req.userId!) || !isMember(targetConversationId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expSetting = db
      .prepare('SELECT duration_seconds FROM message_expiration_settings WHERE conversation_id = ?')
      .get(targetConversationId) as { duration_seconds: number } | undefined;
    const newId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, forwarded_from_id, content, message_type, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId,
      targetConversationId,
      req.userId!,
      msgId,
      String(source.content || ''),
      String(source.message_type),
      computeExpirationTimestamp(nowMs, expSetting?.duration_seconds || 0),
      nowIso,
      nowIso
    );
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, targetConversationId);

    const row = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
      )
      .get(newId) as Record<string, unknown>;
    const [hydrated] = hydrateMessages([row], req.userId!);
    broadcastToConversation(targetConversationId, 'message:new', hydrated);
    broadcastToConversation(targetConversationId, 'conversation:updated', { conversationId: targetConversationId });
    res.status(201).json({ message: hydrated });
  });

  router.post('/messages/:id/react', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const emoji = String(req.body?.emoji || '').trim().slice(0, 12);
    if (!emoji) {
      res.status(400).json({ error: 'Emoji required' });
      return;
    }
    const msg = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(msgId) as { conversation_id: string } | undefined;
    if (!msg || !isMember(msg.conversation_id, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .get(msgId, req.userId!, emoji) as { id: string } | undefined;

    if (existing) {
      db.prepare('DELETE FROM message_reactions WHERE id = ?').run(existing.id);
    } else {
      db.prepare('INSERT INTO message_reactions (id, message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)').run(
        crypto.randomUUID(),
        msgId,
        req.userId!,
        emoji,
        new Date().toISOString()
      );
    }

    const reactions = db
      .prepare(
        `SELECT r.*, p.username FROM message_reactions r LEFT JOIN profiles p ON p.id = r.user_id WHERE r.message_id = ?`
      )
      .all(msgId);
    broadcastToConversation(msg.conversation_id, 'message:reaction', { messageId: msgId, conversationId: msg.conversation_id, reactions });
    res.json({ reactions });
  });

  router.post('/messages/:id/pin', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const msg = db.prepare('SELECT conversation_id, is_pinned FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; is_pinned: number }
      | undefined;
    if (!msg || !isMember(msg.conversation_id, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const nextPinned = msg.is_pinned ? 0 : 1;
    db.prepare('UPDATE messages SET is_pinned = ? WHERE id = ?').run(nextPinned, msgId);
    broadcastToConversation(msg.conversation_id, 'message:pinned', {
      messageId: msgId,
      conversationId: msg.conversation_id,
      is_pinned: Boolean(nextPinned),
    });
    res.json({ is_pinned: Boolean(nextPinned) });
  });

  // --- LIFETIME MESSAGES ("Keep Forever") ---
  router.post('/messages/:id/save', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const msg = db.prepare('SELECT conversation_id, is_deleted FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; is_deleted: number }
      | undefined;
    if (!msg || !isMember(msg.conversation_id, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (msg.is_deleted) {
      res.status(400).json({ error: 'Deleted messages cannot be saved.' });
      return;
    }
    const actor = db.prepare('SELECT display_name FROM profiles WHERE id = ?').get(req.userId!) as { display_name: string };
    const now = new Date().toISOString();
    const saveId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO message_saved_states (id, message_id, conversation_id, saved_by_user_id, saved_by_name, saved_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(message_id) DO NOTHING`
    ).run(saveId, msgId, msg.conversation_id, req.userId!, actor.display_name, now);

    const saved = db.prepare('SELECT * FROM message_saved_states WHERE message_id = ?').get(msgId);
    broadcastToConversation(msg.conversation_id, 'message:saved', {
      messageId: msgId,
      conversationId: msg.conversation_id,
      saved_state: saved,
    });
    res.json({ saved_state: saved });
  });

  router.delete('/messages/:id/save', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const msg = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(msgId) as { conversation_id: string } | undefined;
    if (!msg || !isMember(msg.conversation_id, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    db.prepare('DELETE FROM message_saved_states WHERE message_id = ?').run(msgId);
    broadcastToConversation(msg.conversation_id, 'message:saved', {
      messageId: msgId,
      conversationId: msg.conversation_id,
      saved_state: null,
    });
    res.json({ ok: true });
  });

  router.get('/saved-messages', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM message_saved_states s
         JOIN messages m ON m.id = s.message_id
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         LEFT JOIN profiles p ON p.id = m.sender_id
         ORDER BY s.saved_at DESC`
      )
      .all(req.userId!) as Array<Record<string, unknown>>;

    res.json({ messages: hydrateMessages(rows, req.userId!) });
  });

  router.post('/conversations/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    if (!isMember(convId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE conversation_members SET unread_count = 0, last_read_at = ? WHERE conversation_id = ? AND user_id = ?').run(
      now,
      convId,
      req.userId!
    );

    const privacy = db.prepare('SELECT read_receipts FROM privacy_settings WHERE user_id = ?').get(req.userId!) as
      | { read_receipts: number }
      | undefined;
    if (!privacy || privacy.read_receipts !== 0) {
      db.prepare(
        `INSERT INTO message_receipts (id, message_id, user_id, status, updated_at)
         SELECT lower(hex(randomblob(16))), m.id, ?, 'read', ?
         FROM messages m
         WHERE m.conversation_id = ? AND m.sender_id != ?
         ON CONFLICT(message_id, user_id) DO UPDATE SET status = 'read', updated_at = excluded.updated_at`
      ).run(req.userId!, now, convId, req.userId!);

      broadcastToConversation(convId, 'receipt:update', { conversationId: convId, userId: req.userId!, status: 'read' }, req.userId!);
    }
    res.json({ ok: true });
  });

  // --- VIEW-ONCE & PRIVATE MEDIA ---
  router.post('/attachments/:id/view-once', requireAuth, (req: AuthedRequest, res) => {
    const attId = String(req.params.id);
    const att = db
      .prepare(
        `SELECT a.*, m.conversation_id, m.sender_id
         FROM message_attachments a
         JOIN messages m ON m.id = a.message_id
         WHERE a.id = ?`
      )
      .get(attId) as Record<string, unknown> | undefined;

    if (!att || !isMember(String(att.conversation_id), req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    let viewedBy: string[] = [];
    try {
      viewedBy = JSON.parse(String(att.viewed_by_json || '[]')) as string[];
    } catch {
      viewedBy = [];
    }

    if (Boolean(att.is_view_once) && viewedBy.includes(req.userId!)) {
      res.status(410).json({ error: 'This view-once media has already been opened and expired.' });
      return;
    }

    if (!viewedBy.includes(req.userId!)) {
      viewedBy.push(req.userId!);
      db.prepare('UPDATE message_attachments SET viewed_by_json = ? WHERE id = ?').run(JSON.stringify(viewedBy), attId);
    }

    broadcastToConversation(String(att.conversation_id), 'attachment:viewed', {
      attachmentId: attId,
      messageId: String(att.message_id),
      viewed_by: viewedBy,
    });

    res.json({ url: String(att.url), viewed_by: viewedBy });
  });

  router.post('/media/upload', requireAuth, upload.single('file'), (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }
    const validation = validateAttachmentFile({
      name: file.originalname,
      type: file.mimetype,
      size: file.size,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const assetId = crypto.randomUUID();
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const storageName = `${assetId}${ext}`;
    const safePath = resolveSafeUploadPath(storageName);
    if (!safePath) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }

    fs.writeFileSync(safePath, file.buffer);
    const accessToken = createOpaqueToken(16);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO media_assets (id, owner_id, storage_path, original_name, mime_type, file_size, is_private, access_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(assetId, req.userId!, storageName, file.originalname, file.mimetype, file.size, accessToken, now);

    res.status(201).json({
      media_asset_id: assetId,
      file_name: file.originalname,
      mime_type: file.mimetype,
      file_size: file.size,
      url: `/api/media/${assetId}?token=${encodeURIComponent(accessToken)}`,
    });
  });

  router.get('/media/:assetId', requireAuth, (req: AuthedRequest, res) => {
    const assetId = String(req.params.assetId);
    const token = String(req.query.token || '');
    const asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(assetId) as Record<string, unknown> | undefined;
    if (!asset) {
      res.status(404).json({ error: 'Media asset not found' });
      return;
    }

    const isOwner = asset.owner_id === req.userId;
    const isAuthorizedParticipant = Boolean(
      db
        .prepare(
          `SELECT 1 FROM message_attachments a
           JOIN messages m ON m.id = a.message_id
           JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
           WHERE a.media_asset_id = ? AND cm.user_id = ?`
        )
        .get(assetId, req.userId!)
    );

    if (!isOwner && !isAuthorizedParticipant && token !== String(asset.access_token)) {
      res.status(403).json({ error: 'Access denied to private media' });
      return;
    }

    const safePath = resolveSafeUploadPath(String(asset.storage_path));
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Media file missing or expired' });
      return;
    }

    res.setHeader('Content-Type', String(asset.mime_type));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(safePath);
  });

  // --- PRIVATE MEDIA LIBRARY (Scoped to authorized conversations) ---
  router.get('/media-library', requireAuth, (req: AuthedRequest, res) => {
    const attachmentRows = db
      .prepare(
        `SELECT a.*, m.conversation_id, m.sender_id, m.created_at as message_created_at,
                c.name as conversation_name, c.type as conversation_type,
                p.display_name as sender_name, p.username as sender_username
         FROM message_attachments a
         JOIN messages m ON m.id = a.message_id
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         JOIN conversations c ON c.id = m.conversation_id
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.is_deleted = 0 AND a.is_view_once = 0
         ORDER BY m.created_at DESC
         LIMIT 200`
      )
      .all(req.userId!) as Array<Record<string, unknown>>;

    const items = attachmentRows.map((a) => {
      let waveform: number[] | null = null;
      if (a.waveform_json) {
        try {
          waveform = JSON.parse(String(a.waveform_json)) as number[];
        } catch {
          waveform = null;
        }
      }
      const convType = String(a.conversation_type) === 'group' ? 'group' : 'direct';
      let convName = String(a.conversation_name || '');
      if (convType === 'direct' && !convName) {
        const peer = db
          .prepare(
            `SELECT p.display_name FROM conversation_members cm
             JOIN profiles p ON p.id = cm.user_id
             WHERE cm.conversation_id = ? AND cm.user_id != ? LIMIT 1`
          )
          .get(String(a.conversation_id), req.userId!) as { display_name: string } | undefined;
        convName = peer?.display_name || String(a.sender_name || 'Direct chat');
      }

      return {
        id: String(a.id),
        message_id: String(a.message_id),
        conversation_id: String(a.conversation_id),
        conversation_name: convName,
        conversation_type: convType,
        sender_id: a.sender_id ? String(a.sender_id) : null,
        sender_name: String(a.sender_name || 'SPIME User'),
        sender_username: String(a.sender_username || 'user'),
        file_name: String(a.file_name),
        mime_type: String(a.mime_type),
        file_size: Number(a.file_size || 0),
        url: String(a.url),
        duration_seconds: a.duration_seconds !== null ? Number(a.duration_seconds) : null,
        waveform,
        created_at: String(a.message_created_at || a.created_at),
      };
    });

    const linkMessageRows = db
      .prepare(
        `SELECT m.id as message_id, m.conversation_id, m.content, m.created_at,
                c.name as conversation_name, c.type as conversation_type,
                p.display_name as sender_name, p.username as sender_username
         FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         JOIN conversations c ON c.id = m.conversation_id
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.is_deleted = 0 AND (lower(m.content) LIKE '%http://%' OR lower(m.content) LIKE '%https://%')
         ORDER BY m.created_at DESC
         LIMIT 100`
      )
      .all(req.userId!) as Array<Record<string, unknown>>;

    const links = linkMessageRows
      .map((row) => {
        const content = String(row.content || '');
        const rawMatches = content.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
        const urls: string[] = [];
        const seen = new Set<string>();
        for (const raw of rawMatches) {
          const cleaned = raw.replace(/[),.;!?]+$/, '');
          try {
            const parsed = new URL(cleaned);
            if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !seen.has(parsed.href)) {
              seen.add(parsed.href);
              urls.push(parsed.href);
            }
          } catch {
            // ignore invalid link
          }
        }
        if (urls.length === 0) return null;

        const convType = String(row.conversation_type) === 'group' ? 'group' : 'direct';
        let convName = String(row.conversation_name || '');
        if (convType === 'direct' && !convName) {
          const peer = db
            .prepare(
              `SELECT p.display_name FROM conversation_members cm
               JOIN profiles p ON p.id = cm.user_id
               WHERE cm.conversation_id = ? AND cm.user_id != ? LIMIT 1`
            )
            .get(String(row.conversation_id), req.userId!) as { display_name: string } | undefined;
          convName = peer?.display_name || String(row.sender_name || 'Direct chat');
        }

        return {
          message_id: String(row.message_id),
          conversation_id: String(row.conversation_id),
          conversation_name: convName,
          conversation_type: convType,
          sender_name: String(row.sender_name || 'SPIME User'),
          sender_username: String(row.sender_username || 'user'),
          content,
          urls,
          created_at: String(row.created_at),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

    res.json({ items, links });
  });

  // --- CONTACTS & FRIEND REQUESTS ---
  router.get('/contacts', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT p.* FROM friendships f
         JOIN profiles p ON p.id = CASE WHEN f.user_a_id = ? THEN f.user_b_id ELSE f.user_a_id END
         WHERE (f.user_a_id = ? OR f.user_b_id = ?) AND p.is_suspended = 0
         ORDER BY p.display_name ASC`
      )
      .all(req.userId!, req.userId!, req.userId!) as Array<Record<string, unknown>>;
    res.json({
      contacts: rows.map((r) => {
        const uid = String(r.id);
        const counts = getFollowCounts(uid);
        return {
          ...sanitizeProfile(r, false),
          followers_count: counts.followers_count,
          following_count: counts.following_count,
          follow_state: getFollowRelationship(req.userId!, uid),
        };
      }),
    });
  });

  router.get('/friend-requests', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT fr.*,
                s.username as s_username, s.display_name as s_display_name, s.avatar_url as s_avatar, s.bio as s_bio, s.online_status as s_online, s.last_seen as s_last_seen, s.created_at as s_created,
                r.username as r_username, r.display_name as r_display_name, r.avatar_url as r_avatar, r.bio as r_bio, r.online_status as r_online, r.last_seen as r_last_seen, r.created_at as r_created
         FROM friend_requests fr
         JOIN profiles s ON s.id = fr.sender_id
         JOIN profiles r ON r.id = fr.receiver_id
         WHERE (fr.sender_id = ? OR fr.receiver_id = ?) AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(req.userId!, req.userId!) as Array<Record<string, unknown>>;

    const requests = rows.map((row) => ({
      id: String(row.id),
      sender_id: String(row.sender_id),
      receiver_id: String(row.receiver_id),
      status: String(row.status),
      message: String(row.message || ''),
      created_at: String(row.created_at),
      sender: {
        id: String(row.sender_id),
        username: String(row.s_username),
        display_name: String(row.s_display_name),
        avatar_url: row.s_avatar ? String(row.s_avatar) : null,
        bio: String(row.s_bio || ''),
        role: 'user',
        is_suspended: false,
        email_verified: true,
        online_status: String(row.s_online),
        last_seen: String(row.s_last_seen),
        created_at: String(row.s_created),
      },
      receiver: {
        id: String(row.receiver_id),
        username: String(row.r_username),
        display_name: String(row.r_display_name),
        avatar_url: row.r_avatar ? String(row.r_avatar) : null,
        bio: String(row.r_bio || ''),
        role: 'user',
        is_suspended: false,
        email_verified: true,
        online_status: String(row.r_online),
        last_seen: String(row.r_last_seen),
        created_at: String(row.r_created),
      },
    }));

    res.json({ requests });
  });

  router.post('/friend-requests', requireAuth, (req: AuthedRequest, res) => {
    let receiverId = req.body?.receiverId ? String(req.body.receiverId) : '';
    const username = req.body?.username ? String(req.body.username).trim().toLowerCase() : '';
    const message = String(req.body?.message || '').trim().slice(0, 200);

    if (!receiverId && username) {
      const target = db.prepare('SELECT id FROM profiles WHERE lower(username) = ?').get(username) as { id: string } | undefined;
      if (!target) {
        res.status(404).json({ error: 'No SPIME user found with that username.' });
        return;
      }
      receiverId = target.id;
    }

    if (!receiverId || receiverId === req.userId) {
      res.status(400).json({ error: 'Cannot send a connection request to yourself.' });
      return;
    }
    if (isBlockedBetween(req.userId!, receiverId)) {
      res.status(403).json({ error: 'Unable to send connection request.' });
      return;
    }

    const [a, b] = [req.userId!, receiverId].sort();
    if (db.prepare('SELECT 1 FROM friendships WHERE user_a_id = ? AND user_b_id = ?').get(a, b)) {
      res.status(409).json({ error: 'Already in your contacts.' });
      return;
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO friend_requests (id, sender_id, receiver_id, status, message, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?)
       ON CONFLICT(sender_id, receiver_id) DO UPDATE SET status = 'pending', message = excluded.message, updated_at = excluded.updated_at`
    ).run(id, req.userId!, receiverId, message, now, now);

    const sender = db.prepare('SELECT display_name, username FROM profiles WHERE id = ?').get(req.userId!) as {
      display_name: string;
      username: string;
    };
    createNotification(
      receiverId,
      'friend_request',
      'New connection request',
      `${sender.display_name} (@${sender.username}) wants to connect.`,
      '/app/requests'
    );
    res.status(201).json({ ok: true });
  });

  router.post('/friend-requests/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const reqId = String(req.params.id);
    const action = req.body?.action === 'accept' ? 'accepted' : 'rejected';
    const fr = db.prepare('SELECT * FROM friend_requests WHERE id = ? AND receiver_id = ?').get(reqId, req.userId!) as
      | { sender_id: string; receiver_id: string }
      | undefined;

    if (!fr) {
      res.status(404).json({ error: 'Connection request not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE friend_requests SET status = ?, updated_at = ? WHERE id = ?').run(action, now, reqId);
    if (action === 'accepted') {
      const [a, b] = [fr.sender_id, fr.receiver_id].sort();
      db.prepare('INSERT OR IGNORE INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)').run(
        crypto.randomUUID(),
        a,
        b,
        now
      );
      const receiver = db.prepare('SELECT display_name FROM profiles WHERE id = ?').get(req.userId!) as { display_name: string };
      createNotification(fr.sender_id, 'friend_accepted', 'Connection accepted', `${receiver.display_name} accepted your connection request.`, '/app/contacts');
    }
    res.json({ ok: true, status: action });
  });

  router.delete('/friend-requests/:id', requireAuth, (req: AuthedRequest, res) => {
    const reqId = String(req.params.id);
    const result = db
      .prepare("DELETE FROM friend_requests WHERE id = ? AND sender_id = ? AND status = 'pending'")
      .run(reqId, req.userId!);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Pending outgoing request not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.delete('/contacts/:userId', requireAuth, (req: AuthedRequest, res) => {
    const [a, b] = [req.userId!, String(req.params.userId)].sort();
    db.prepare('DELETE FROM friendships WHERE user_a_id = ? AND user_b_id = ?').run(a, b);
    res.json({ ok: true });
  });

  // --- BLOCKING & REPORTING ---
  router.get('/blocked', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT b.id as block_id, b.reason, b.created_at as blocked_at, p.*
         FROM blocked_users b
         JOIN profiles p ON p.id = b.blocked_id
         WHERE b.blocker_id = ?
         ORDER BY b.created_at DESC`
      )
      .all(req.userId!) as Array<Record<string, unknown>>;
    res.json({
      blocked: rows.map((r) => ({
        block_id: String(r.block_id),
        reason: String(r.reason || ''),
        blocked_at: String(r.blocked_at),
        user: sanitizeProfile(r, false),
      })),
    });
  });

  router.post('/blocked', requireAuth, (req: AuthedRequest, res) => {
    const blockedId = String(req.body?.userId || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 200);
    if (!blockedId || blockedId === req.userId) {
      res.status(400).json({ error: 'Valid user required.' });
      return;
    }
    const now = new Date().toISOString();
    withTransaction(() => {
      db.prepare('INSERT OR IGNORE INTO blocked_users (id, blocker_id, blocked_id, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(
        crypto.randomUUID(),
        req.userId!,
        blockedId,
        reason,
        now
      );
      const [a, b] = [req.userId!, blockedId].sort();
      db.prepare('DELETE FROM friendships WHERE user_a_id = ? AND user_b_id = ?').run(a, b);
      db.prepare(
        'DELETE FROM friend_requests WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
      ).run(req.userId!, blockedId, blockedId, req.userId!);
      db.prepare(
        'DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)'
      ).run(req.userId!, blockedId, blockedId, req.userId!);
      db.prepare(
        'DELETE FROM follow_requests WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
      ).run(req.userId!, blockedId, blockedId, req.userId!);
    });
    emitFollowSync(req.userId!, blockedId);
    broadcastToUsers([req.userId!, blockedId], 'follow:request_updated', {
      senderId: req.userId!,
      receiverId: blockedId,
    });
    res.status(201).json({ ok: true });
  });

  router.delete('/blocked/:userId', requireAuth, (req: AuthedRequest, res) => {
    const targetId = String(req.params.userId);
    db.prepare('DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?').run(req.userId!, targetId);
    emitFollowSync(req.userId!, targetId);
    res.json({ ok: true });
  });

  router.post('/reports', requireAuth, (req: AuthedRequest, res) => {
    const reportedUserId = String(req.body?.reportedUserId || '');
    const messageId = req.body?.messageId ? String(req.body.messageId) : null;
    const reason = String(req.body?.reason || '').trim();
    const details = String(req.body?.details || '').trim().slice(0, 500);
    if (!reportedUserId || !reason) {
      res.status(400).json({ error: 'Reported user and reason are required.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO reports (id, reporter_id, reported_user_id, message_id, reason, details, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`
    ).run(crypto.randomUUID(), req.userId!, reportedUserId, messageId, reason, details, now, now);
    res.status(201).json({ ok: true });
  });

  // --- CALLS & LIVEKIT ---
  router.get('/calls', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT c.*,
                caller.display_name as caller_name, caller.username as caller_username, caller.avatar_url as caller_avatar,
                callee.display_name as callee_name, callee.username as callee_username, callee.avatar_url as callee_avatar
         FROM calls c
         LEFT JOIN profiles caller ON caller.id = c.caller_id
         LEFT JOIN profiles callee ON callee.id = c.callee_id
         WHERE c.caller_id = ? OR c.callee_id = ?
         ORDER BY c.created_at DESC
         LIMIT 50`
      )
      .all(req.userId!, req.userId!) as Array<Record<string, unknown>>;

    const calls = rows.map((r) => {
      const isOutgoing = r.caller_id === req.userId;
      return {
        id: String(r.id),
        conversation_id: r.conversation_id ? String(r.conversation_id) : null,
        caller_id: String(r.caller_id),
        callee_id: r.callee_id ? String(r.callee_id) : null,
        call_type: r.call_type === 'video' ? 'video' : 'audio',
        status: String(r.status),
        room_name: String(r.room_name),
        started_at: r.started_at ? String(r.started_at) : null,
        ended_at: r.ended_at ? String(r.ended_at) : null,
        duration_seconds: Number(r.duration_seconds || 0),
        created_at: String(r.created_at),
        direction: isOutgoing ? 'outgoing' : 'incoming',
        peer_name: String(isOutgoing ? r.callee_name || 'Conversation Call' : r.caller_name || 'Unknown'),
        peer_username: String(isOutgoing ? r.callee_username || 'group' : r.caller_username || 'user'),
        peer_avatar: isOutgoing ? (r.callee_avatar ? String(r.callee_avatar) : null) : (r.caller_avatar ? String(r.caller_avatar) : null),
      };
    });

    res.json({ calls });
  });

  router.post('/calls/initiate', requireAuth, (req: AuthedRequest, res) => {
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : null;
    const calleeId = req.body?.calleeId ? String(req.body.calleeId) : null;
    const callType = req.body?.callType === 'video' ? 'video' : 'audio';

    if (conversationId && !isMember(conversationId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const callId = crypto.randomUUID();
    const roomName = `spime-${callId.slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO calls (id, conversation_id, caller_id, callee_id, call_type, status, room_name, started_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'ringing', ?, ?, ?)`
    ).run(callId, conversationId, req.userId!, calleeId, callType, roomName, now, now);

    const caller = db.prepare('SELECT display_name, username, avatar_url FROM profiles WHERE id = ?').get(req.userId!) as Record<string, unknown>;
    if (calleeId) {
      broadcastToUsers([calleeId], 'call:incoming', {
        callId,
        conversationId,
        roomName,
        callType,
        callerId: req.userId!,
        callerName: String(caller.display_name),
        callerUsername: String(caller.username),
        callerAvatar: caller.avatar_url ? String(caller.avatar_url) : null,
      });
    }

    res.status(201).json({
      call: {
        id: callId,
        conversation_id: conversationId,
        caller_id: req.userId!,
        callee_id: calleeId,
        call_type: callType,
        status: 'ringing',
        room_name: roomName,
        created_at: now,
      },
    });
  });

  router.post('/calls/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const callId = String(req.params.id);
    const action = req.body?.action === 'accept' ? 'active' : 'rejected';
    const call = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId) as Record<string, unknown> | undefined;
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE calls SET status = ?, started_at = COALESCE(started_at, ?) WHERE id = ?').run(action, now, callId);
    broadcastToUsers([String(call.caller_id), String(call.callee_id || '')].filter(Boolean), action === 'active' ? 'call:accepted' : 'call:rejected', {
      callId,
      roomName: String(call.room_name),
      responderId: req.userId!,
    });
    res.json({ ok: true, status: action });
  });

  router.post('/calls/:id/end', requireAuth, (req: AuthedRequest, res) => {
    const callId = String(req.params.id);
    const call = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId) as Record<string, unknown> | undefined;
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    const now = new Date();
    const startedMs = call.started_at ? Date.parse(String(call.started_at)) : now.getTime();
    const duration = Math.max(0, Math.round((now.getTime() - startedMs) / 1000));
    const finalStatus = req.body?.missed ? 'missed' : 'ended';

    db.prepare('UPDATE calls SET status = ?, ended_at = ?, duration_seconds = ? WHERE id = ?').run(
      finalStatus,
      now.toISOString(),
      duration,
      callId
    );
    broadcastToUsers([String(call.caller_id), String(call.callee_id || '')].filter(Boolean), 'call:ended', {
      callId,
      duration_seconds: duration,
      status: finalStatus,
    });
    res.json({ ok: true, duration_seconds: duration });
  });

  router.post('/calls/token', requireAuth, async (req: AuthedRequest, res) => {
    const roomName = String(req.body?.roomName || '').trim();
    const conversationId = req.body?.conversationId ? String(req.body.conversationId) : null;
    if (!roomName) {
      res.status(400).json({ error: 'roomName is required.' });
      return;
    }
    if (conversationId && !isMember(conversationId, req.userId!)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const lkUrl = process.env.LIVEKIT_URL;
    const lkKey = process.env.LIVEKIT_API_KEY;
    const lkSecret = process.env.LIVEKIT_API_SECRET;

    if (lkUrl && lkKey && lkSecret) {
      const profile = db.prepare('SELECT display_name FROM profiles WHERE id = ?').get(req.userId!) as { display_name: string };
      const at = new AccessToken(lkKey, lkSecret, {
        identity: req.userId!,
        name: profile.display_name,
        ttl: '1h',
      });
      at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true });
      const jwt = await at.toJwt();
      res.json({ mode: 'livekit', livekitConfigured: true, url: lkUrl, token: jwt, roomName });
      return;
    }

    // Honest WebRTC signaling fallback when LiveKit SFU secrets are not configured
    res.json({
      mode: 'webrtc',
      livekitConfigured: false,
      roomName,
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
  });

  // --- GLOBAL SEARCH (Strictly scoped to authorized conversations) ---
  router.get('/search', requireAuth, (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) {
      res.json({ users: [], conversations: [], messages: [], saved: [], media: [] });
      return;
    }

    const users = (
      db
        .prepare(
          `SELECT * FROM profiles
           WHERE id != ? AND is_suspended = 0
             AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = ? AND b.blocked_id = profiles.id) OR (b.blocker_id = profiles.id AND b.blocked_id = ?))
             AND (lower(username) LIKE ? OR lower(display_name) LIKE ?)
           LIMIT 10`
        )
        .all(req.userId!, req.userId!, req.userId!, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>
    ).map((u) => {
      const uid = String(u.id);
      const counts = getFollowCounts(uid);
      return {
        ...sanitizeProfile(u, false),
        followers_count: counts.followers_count,
        following_count: counts.following_count,
        follow_state: getFollowRelationship(req.userId!, uid),
      };
    });

    const conversations = getUserConversations(req.userId!).filter((c) => c.name.toLowerCase().includes(q));

    const messageRows = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.is_deleted = 0 AND lower(m.content) LIKE ?
         ORDER BY m.created_at DESC
         LIMIT 25`
      )
      .all(req.userId!, `%${q}%`) as Array<Record<string, unknown>>;

    const messages = hydrateMessages(messageRows, req.userId!);
    const saved = messages.filter((m) => Boolean(m.saved_state));

    const media = db
      .prepare(
        `SELECT a.*, m.conversation_id, m.created_at as message_created_at
         FROM message_attachments a
         JOIN messages m ON m.id = a.message_id
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         WHERE lower(a.file_name) LIKE ?
         ORDER BY a.created_at DESC
         LIMIT 20`
      )
      .all(req.userId!, `%${q}%`);

    res.json({ users, conversations, messages, saved, media });
  });

  // --- NOTIFICATIONS ---
  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT n.*, a.username as actor_username, a.display_name as actor_display_name, a.avatar_url as actor_avatar_url
         FROM notifications n
         LEFT JOIN profiles a ON a.id = n.actor_id
         WHERE n.user_id = ?
         ORDER BY n.created_at DESC
         LIMIT 60`
      )
      .all(req.userId!) as Array<Record<string, unknown>>;
    res.json({
      notifications: rows.map((r) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        type: String(r.type),
        title: String(r.title),
        body: String(r.body),
        link_url: r.link_url ? String(r.link_url) : null,
        actor_id: r.actor_id ? String(r.actor_id) : null,
        actor: r.actor_id && r.actor_username
          ? {
              id: String(r.actor_id),
              username: String(r.actor_username),
              display_name: String(r.actor_display_name || r.actor_username),
              avatar_url: r.actor_avatar_url ? String(r.actor_avatar_url) : null,
            }
          : null,
        is_read: Boolean(r.is_read),
        created_at: String(r.created_at),
      })),
    });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.userId!);
    res.json({ ok: true });
  });

  router.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(String(req.params.id), req.userId!);
    res.json({ ok: true });
  });

  // --- SETTINGS & SESSIONS ---
  router.get('/settings', requireAuth, (req: AuthedRequest, res) => {
    const userSettings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId!);
    const privacySettings = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(req.userId!);
    res.json({ userSettings, privacySettings });
  });

  router.patch('/settings/user', requireAuth, (req: AuthedRequest, res) => {
    const current = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId!) as Record<string, unknown>;
    const now = new Date().toISOString();
    const theme = ['dark', 'light', 'system'].includes(String(req.body?.theme)) ? String(req.body.theme) : String(current.theme);
    const defaultExp =
      req.body?.default_disappearing_seconds !== undefined
        ? Number(req.body.default_disappearing_seconds)
        : Number(current.default_disappearing_seconds);
    const wallpaper = req.body?.chat_wallpaper !== undefined ? String(req.body.chat_wallpaper) : String(current.chat_wallpaper);

    db.prepare(
      `UPDATE user_settings
       SET theme = ?, default_disappearing_seconds = ?, chat_wallpaper = ?,
           notify_messages = ?, notify_calls = ?, notify_requests = ?, notify_reactions = ?, notify_follows = ?,
           auto_download_media = ?, two_factor_enabled = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(
      theme,
      defaultExp,
      wallpaper,
      req.body?.notify_messages !== undefined ? (req.body.notify_messages ? 1 : 0) : Number(current.notify_messages),
      req.body?.notify_calls !== undefined ? (req.body.notify_calls ? 1 : 0) : Number(current.notify_calls),
      req.body?.notify_requests !== undefined ? (req.body.notify_requests ? 1 : 0) : Number(current.notify_requests),
      req.body?.notify_reactions !== undefined ? (req.body.notify_reactions ? 1 : 0) : Number(current.notify_reactions),
      req.body?.notify_follows !== undefined ? (req.body.notify_follows ? 1 : 0) : Number(current.notify_follows ?? 1),
      req.body?.auto_download_media !== undefined ? (req.body.auto_download_media ? 1 : 0) : Number(current.auto_download_media),
      req.body?.two_factor_enabled !== undefined ? (req.body.two_factor_enabled ? 1 : 0) : Number(current.two_factor_enabled),
      now,
      req.userId!
    );
    const updated = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(req.userId!);
    res.json({ userSettings: updated });
  });

  router.patch('/settings/privacy', requireAuth, (req: AuthedRequest, res) => {
    const current = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(req.userId!) as Record<string, unknown>;
    const now = new Date().toISOString();
    const followListVis = ['everyone', 'followers', 'nobody'].includes(String(req.body?.follow_list_visibility))
      ? String(req.body.follow_list_visibility)
      : String(current.follow_list_visibility || 'everyone');

    db.prepare(
      `UPDATE privacy_settings
       SET online_visibility = ?, last_seen_visibility = ?, avatar_visibility = ?, bio_visibility = ?,
           follow_list_visibility = ?, read_receipts = ?, typing_indicators = ?, who_can_contact = ?, who_can_add_groups = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(
      String(req.body?.online_visibility ?? current.online_visibility),
      String(req.body?.last_seen_visibility ?? current.last_seen_visibility),
      String(req.body?.avatar_visibility ?? current.avatar_visibility),
      String(req.body?.bio_visibility ?? current.bio_visibility),
      followListVis,
      req.body?.read_receipts !== undefined ? (req.body.read_receipts ? 1 : 0) : Number(current.read_receipts),
      req.body?.typing_indicators !== undefined ? (req.body.typing_indicators ? 1 : 0) : Number(current.typing_indicators),
      String(req.body?.who_can_contact ?? current.who_can_contact),
      String(req.body?.who_can_add_groups ?? current.who_can_add_groups),
      now,
      req.userId!
    );

    if (req.body?.is_private !== undefined) {
      const currentProfile = db.prepare('SELECT is_private FROM profiles WHERE id = ?').get(req.userId!) as
        | { is_private?: number }
        | undefined;
      const nextPrivate = req.body.is_private ? 1 : 0;
      const turnedPublic = Number(currentProfile?.is_private || 0) === 1 && nextPrivate === 0;
      db.prepare('UPDATE profiles SET is_private = ?, updated_at = ? WHERE id = ?').run(nextPrivate, now, req.userId!);
      if (turnedPublic) {
        acceptAllPendingFollowRequestsForUser(req.userId!);
      }
      broadcastToAll('follow:changed', { affectedUserIds: [req.userId!] });
    }

    const updated = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(req.userId!);
    res.json({ privacySettings: updated });
  });

  router.get('/settings/sessions', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, user_agent, ip_address, created_at, last_used_at, expires_at
         FROM user_sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_used_at DESC`
      )
      .all(req.userId!, new Date().toISOString()) as Array<Record<string, unknown>>;

    res.json({
      sessions: rows.map((r) => ({
        id: String(r.id),
        user_agent: String(r.user_agent),
        ip_address: String(r.ip_address),
        created_at: String(r.created_at),
        last_used_at: String(r.last_used_at),
        expires_at: String(r.expires_at),
        is_current: String(r.id) === req.sessionId,
      })),
    });
  });

  router.delete('/settings/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      String(req.params.id),
      req.userId!
    );
    res.json({ ok: true });
  });

  // --- ADMIN & MODERATION ---
  router.get('/admin/reports', requireAuth, requireAdmin, (_req: AuthedRequest, res) => {
    const reports = db
      .prepare(
        `SELECT r.*, rep.username as reporter_username, tgt.username as reported_username, tgt.is_suspended as reported_is_suspended
         FROM reports r
         JOIN profiles rep ON rep.id = r.reporter_id
         JOIN profiles tgt ON tgt.id = r.reported_user_id
         ORDER BY r.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const actions = db
      .prepare(
        `SELECT a.*, adm.username as admin_username, tgt.username as target_username
         FROM moderation_actions a
         JOIN profiles adm ON adm.id = a.admin_id
         JOIN profiles tgt ON tgt.id = a.target_user_id
         ORDER BY a.created_at DESC
         LIMIT 50`
      )
      .all();

    res.json({
      reports: reports.map((r) => ({
        id: String(r.id),
        reporter_id: String(r.reporter_id),
        reporter_username: String(r.reporter_username),
        reported_user_id: String(r.reported_user_id),
        reported_username: String(r.reported_username),
        reported_is_suspended: Boolean(r.reported_is_suspended),
        message_id: r.message_id ? String(r.message_id) : null,
        reason: String(r.reason),
        details: String(r.details || ''),
        status: String(r.status),
        resolution_notes: r.resolution_notes ? String(r.resolution_notes) : null,
        created_at: String(r.created_at),
      })),
      actions,
    });
  });

  router.patch('/admin/reports/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const reportId = String(req.params.id);
    const status = ['open', 'reviewed', 'resolved', 'dismissed'].includes(String(req.body?.status))
      ? String(req.body.status)
      : 'reviewed';
    const notes = String(req.body?.resolution_notes || '').slice(0, 400);
    const now = new Date().toISOString();

    db.prepare('UPDATE reports SET status = ?, resolution_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?').run(
      status,
      notes,
      req.userId!,
      now,
      reportId
    );
    res.json({ ok: true });
  });

  router.post('/admin/users/:id/suspend', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const suspend = Boolean(req.body?.suspend);
    const reason = String(req.body?.reason || 'Moderation policy enforcement');
    const now = new Date().toISOString();

    db.prepare('UPDATE profiles SET is_suspended = ?, updated_at = ? WHERE id = ?').run(suspend ? 1 : 0, now, targetId);
    if (suspend) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, targetId);
    }
    db.prepare(
      `INSERT INTO moderation_actions (id, admin_id, target_user_id, action_type, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), req.userId!, targetId, suspend ? 'suspend' : 'unsuspend', reason, now);

    broadcastToAll('follow:changed', { affectedUserIds: [targetId] });
    res.json({ ok: true, is_suspended: suspend });
  });

  // --- SPIME SPACES ---
  router.get('/spaces', requireAuth, (req: AuthedRequest, res) => {
    const spaces = db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM space_members sm WHERE sm.space_id = s.id) as members_count
         FROM spaces s
         JOIN space_members m ON m.space_id = s.id AND m.user_id = ?
         ORDER BY s.created_at DESC`
      )
      .all(req.userId!) as Array<Record<string, unknown>>;
    res.json({ spaces });
  });

  router.get('/spaces/discover', requireAuth, (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const spaces = db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM space_members sm WHERE sm.space_id = s.id) as members_count,
                (SELECT 1 FROM space_members sm2 WHERE sm2.space_id = s.id AND sm2.user_id = ?) as is_member
         FROM spaces s
         WHERE s.is_discoverable = 1 AND (? = '' OR lower(s.name) LIKE ? OR lower(s.slug) LIKE ? OR lower(s.description) LIKE ?)
         ORDER BY members_count DESC
         LIMIT 30`
      )
      .all(req.userId!, q, `%${q}%`, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>;
    res.json({ spaces });
  });

  router.post('/spaces', requireAuth, (req: AuthedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const rawSlug = String(req.body?.slug || name || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const description = String(req.body?.description || '').trim();
    const category = String(req.body?.category || 'community').trim();
    const isPrivate = Boolean(req.body?.is_private);
    const avatarUrl = req.body?.avatar_url ? String(req.body.avatar_url) : null;
    const coverUrl = req.body?.cover_url ? String(req.body.cover_url) : null;

    if (!name || !rawSlug) {
      res.status(400).json({ error: 'Space name and identifier slug are required.' });
      return;
    }

    const existingSlug = db.prepare('SELECT id FROM spaces WHERE slug = ?').get(rawSlug);
    const slug = existingSlug ? `${rawSlug}-${crypto.randomUUID().slice(0, 4)}` : rawSlug;

    const spaceId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO spaces (id, name, slug, description, avatar_url, cover_url, category, is_private, is_discoverable, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(spaceId, name, slug, description, avatarUrl, coverUrl, category, isPrivate ? 1 : 0, isPrivate ? 0 : 1, req.userId!, now, now);

    db.prepare(
      `INSERT INTO space_members (id, space_id, user_id, role, joined_at) VALUES (?, ?, ?, 'owner', ?)`
    ).run(crypto.randomUUID(), spaceId, req.userId!, now);

    const defaultSectionId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO space_sections (id, space_id, name, position, created_at) VALUES (?, ?, 'General', 0, ?)`
    ).run(defaultSectionId, spaceId, now);

    const insertChannel = db.prepare(
      `INSERT INTO space_channels (id, space_id, section_id, name, topic, channel_type, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertChannel.run(crypto.randomUUID(), spaceId, defaultSectionId, 'general', 'General community conversation', 'text', 0, now);
    insertChannel.run(crypto.randomUUID(), spaceId, defaultSectionId, 'announcements', 'Official space updates and news', 'announcement', 1, now);
    insertChannel.run(crypto.randomUUID(), spaceId, defaultSectionId, 'voice-lounge', 'Live audio conversation room', 'voice', 2, now);

    const space = db.prepare('SELECT * FROM spaces WHERE id = ?').get(spaceId);
    res.json({ space });
  });

  router.get('/spaces/:spaceId', requireAuth, (req: AuthedRequest, res) => {
    const spaceId = String(req.params.spaceId);
    const space = db.prepare('SELECT * FROM spaces WHERE id = ?').get(spaceId) as Record<string, unknown> | undefined;
    if (!space) {
      res.status(404).json({ error: 'Space not found' });
      return;
    }

    const member = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.userId!) as { role: string } | undefined;
    if (Boolean(space.is_private) && !member && req.userRole !== 'admin') {
      res.status(403).json({ error: 'This is a private space. Invitation required to join.' });
      return;
    }

    const members = db.prepare(
      `SELECT m.role, m.joined_at, p.id as user_id, p.username, p.display_name, p.avatar_url, p.online_status, p.last_seen
       FROM space_members m
       JOIN profiles p ON p.id = m.user_id
       WHERE m.space_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'moderator' THEN 3 ELSE 4 END, p.display_name ASC`
    ).all(spaceId);

    const sections = db.prepare('SELECT * FROM space_sections WHERE space_id = ? ORDER BY position ASC').all(spaceId);
    const channels = db.prepare('SELECT * FROM space_channels WHERE space_id = ? ORDER BY position ASC').all(spaceId);

    res.json({
      space: {
        ...space,
        my_role: member ? member.role : null,
      },
      members,
      sections,
      channels,
    });
  });

  router.post('/spaces/:spaceId/join', requireAuth, (req: AuthedRequest, res) => {
    const spaceId = String(req.params.spaceId);
    const space = db.prepare('SELECT * FROM spaces WHERE id = ?').get(spaceId) as Record<string, unknown> | undefined;
    if (!space) {
      res.status(404).json({ error: 'Space not found' });
      return;
    }
    if (Boolean(space.is_private)) {
      res.status(403).json({ error: 'Cannot join private space without an invite link.' });
      return;
    }

    const existing = db.prepare('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.userId!);
    if (existing) {
      res.json({ ok: true, message: 'Already a member' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('INSERT INTO space_members (id, space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), spaceId, req.userId!, 'member', now);

    res.json({ ok: true });
  });

  router.post('/spaces/join-invite', requireAuth, (req: AuthedRequest, res) => {
    const code = String(req.body?.code || '').trim();
    if (!code) {
      res.status(400).json({ error: 'Invite code required.' });
      return;
    }

    const invite = db.prepare('SELECT * FROM space_invitations WHERE code = ? AND is_revoked = 0').get(code) as Record<string, unknown> | undefined;
    if (!invite) {
      res.status(404).json({ error: 'Invalid or revoked invite code.' });
      return;
    }

    if (invite.expires_at && new Date(String(invite.expires_at)).getTime() < Date.now()) {
      res.status(400).json({ error: 'This invitation link has expired.' });
      return;
    }

    if (Number(invite.max_uses) > 0 && Number(invite.uses_count) >= Number(invite.max_uses)) {
      res.status(400).json({ error: 'This invitation link has reached its maximum uses.' });
      return;
    }

    const spaceId = String(invite.space_id);
    const existing = db.prepare('SELECT 1 FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.userId!);
    if (!existing) {
      const now = new Date().toISOString();
      db.prepare('INSERT INTO space_members (id, space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), spaceId, req.userId!, 'member', now);
      db.prepare('UPDATE space_invitations SET uses_count = uses_count + 1 WHERE id = ?').run(String(invite.id));
    }

    res.json({ ok: true, spaceId });
  });

  router.post('/spaces/:spaceId/channels', requireAuth, (req: AuthedRequest, res) => {
    const spaceId = String(req.params.spaceId);
    const member = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.userId!) as { role: string } | undefined;
    if (!member || (member.role !== 'owner' && member.role !== 'admin')) {
      res.status(403).json({ error: 'Insufficient permissions to manage channels.' });
      return;
    }

    const name = String(req.body?.name || '').trim().toLowerCase().replace(/\s+/g, '-');
    const topic = String(req.body?.topic || '').trim();
    const channelType = String(req.body?.channel_type || 'text');
    const sectionId = req.body?.section_id ? String(req.body.section_id) : null;

    if (!name) {
      res.status(400).json({ error: 'Channel name required.' });
      return;
    }

    const channelId = crypto.randomUUID();
    const now = new Date().toISOString();

    const maxPos = db.prepare('SELECT MAX(position) as m FROM space_channels WHERE space_id = ?').get(spaceId) as { m: number | null };
    const pos = (maxPos?.m ?? -1) + 1;

    db.prepare(
      `INSERT INTO space_channels (id, space_id, section_id, name, topic, channel_type, position, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(channelId, spaceId, sectionId, name, topic, channelType, pos, now);

    const channel = db.prepare('SELECT * FROM space_channels WHERE id = ?').get(channelId);
    res.json({ channel });
  });

  router.post('/spaces/:spaceId/invites', requireAuth, (req: AuthedRequest, res) => {
    const spaceId = String(req.params.spaceId);
    const member = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.userId!) as { role: string } | undefined;
    if (!member || (member.role !== 'owner' && member.role !== 'admin' && member.role !== 'moderator')) {
      res.status(403).json({ error: 'Insufficient permissions to create invite links.' });
      return;
    }

    const code = crypto.randomUUID().slice(0, 8);
    const maxUses = Number(req.body?.max_uses || 0);
    const now = new Date().toISOString();
    const inviteId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO space_invitations (id, space_id, creator_id, code, max_uses, uses_count, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`
    ).run(inviteId, spaceId, req.userId!, code, maxUses, now);

    const invite = db.prepare('SELECT * FROM space_invitations WHERE id = ?').get(inviteId);
    res.json({ invite });
  });

  router.delete('/spaces/:spaceId', requireAuth, (req: AuthedRequest, res) => {
    const spaceId = String(req.params.spaceId);
    const member = db.prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?').get(spaceId, req.userId!) as { role: string } | undefined;
    if (!member || (member.role !== 'owner' && member.role !== 'admin')) {
      res.status(403).json({ error: 'Only space owners or administrators can delete this space.' });
      return;
    }

    db.prepare('DELETE FROM spaces WHERE id = ?').run(spaceId);
    res.json({ ok: true });
  });

  return router;
}
