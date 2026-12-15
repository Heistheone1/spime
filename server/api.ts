import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { db, createDefaultUserSettings } from './db';
import {
  hashPassword,
  generateToken,
  hashToken,
  rateLimitMiddleware,
  UPLOAD_DIR,
  setSessionCookie,
  clearSessionCookie,
  verifyPassword,
  parseCookies,
  resolveSafeUploadPath,
} from './security';
import { isSmtpConfigured, sendPasswordReset, sendVerificationCode } from './mailer';
import { isProductionRuntime } from './env';
import { getClientIp } from './clientIp';
import {
  getFollowCounts,
  getFollowList,
  getFollowRelationship,
  getMutualFollowers,
  getUserConversations,
  hydrateMessages,
  sanitizeProfile,
} from './queries';
import { broadcastToConversation, broadcastToUsers, getOnlineUserIds } from './realtime';
import { addConversationRoutes } from './routes/conversations';
import { addContactRoutes } from './routes/contacts';
import { addCallRoutes, addNotificationRoutes, addMediaRoutes, addSpaceRoutes, addAdminRoutes } from './routes/misc';

function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const userId = (req as any).userId as string | undefined;
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

type SqlValue = string | number | null;

function toSqlValue(value: unknown): SqlValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return JSON.stringify(value);
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const userId = (req as any).userId as string | undefined;
  if (!userId) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const row = db.prepare('SELECT role FROM profiles WHERE id = ?').get(userId) as { role: string } | undefined;
  if (row?.role !== 'admin') { res.status(403).json({ error: 'Forbidden' }); return; }
  next();
}

function authMiddleware(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const authHeader = req.headers.authorization;
  let rawToken: string | null = null;
  if (authHeader?.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7);
  } else {
    const cookies = parseCookies(req);
    rawToken = cookies.spime_session || null;
  }
  if (!rawToken) { next(); return; }
  const hashed = hashToken(rawToken);
  const nowIso = new Date().toISOString();
  const row = db.prepare(
    `SELECT s.user_id, p.role, p.is_suspended FROM user_sessions s
     JOIN profiles p ON p.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.is_suspended = 0`
  ).get(hashed, nowIso) as { user_id: string; role: string; is_suspended: number } | undefined;
  if (row) {
    (req as any).userId = row.user_id;
    (req as any).userRole = row.role;
    db.prepare('UPDATE user_sessions SET last_used_at = ? WHERE token_hash = ?').run(nowIso, hashed);
  }
  next();
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(rateLimitMiddleware());
  router.use(authMiddleware);

  // ── Email verification policy ───────────────────────────────────────────────
  // An authenticated session whose email is not yet verified may only reach
  // the account/verification endpoints below. Every other authenticated route
  // (messages, spaces, calls, media, admin, …) requires a verified address.
  // Enforced here, server-side, so removing the UI affordance cannot bypass it.
  const UNVERIFIED_ALLOWLIST = new Set([
    '/auth/session',
    '/auth/logout',
    '/auth/login',
    '/auth/register',
    '/auth/verify-email',
    '/auth/verify-email/resend',
    '/auth/forgot-password',
    '/auth/reset-password',
    '/auth/change-password',
    '/auth/account',
  ]);
  router.use((req, res, next) => {
    const userId = (req as any).userId as string | undefined;
    if (!userId || UNVERIFIED_ALLOWLIST.has(req.path)) {
      next();
      return;
    }
    const row = db.prepare('SELECT email_verified FROM profiles WHERE id = ?').get(userId) as
      | { email_verified: number }
      | undefined;
    if (!row || row.email_verified === 1) {
      next();
      return;
    }
    res.status(403).json({ error: 'Email verification required', code: 'VERIFICATION_REQUIRED' });
  });

  // ── HEALTH ──────────────────────────────────────────────────────────────────
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      supabaseConfigured: Boolean(process.env.SUPABASE_URL),
      livekitConfigured: Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY),
      storageMode: process.env.SUPABASE_URL ? 'supabase' : 'local-sqlite',
    });
  });

  // ── AUTH ─────────────────────────────────────────────────────────────────────
  router.post('/auth/register', async (req, res) => {
    try {
      const { email, username, password, display_name, accept_terms } = req.body as Record<string, string>;
      // Production must deliver the code over email. Without SMTP there is no
      // way to verify the account, so fail fast instead of creating an
      // unverifiable account — and never fall back to a local preview.
      if (isProductionRuntime() && !isSmtpConfigured()) {
        res.status(503).json({ error: 'Email delivery is not configured on this server. Registration is temporarily unavailable.' });
        return;
      }
      if (!email || !username || !password || !display_name) {
        res.status(400).json({ error: 'All fields are required' }); return;
      }
      if (!accept_terms) {
        res.status(400).json({ error: 'You must accept the terms' }); return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters' }); return;
      }
      const existing = db.prepare('SELECT id FROM profiles WHERE email = ? OR username = ?').get(email.toLowerCase(), username.toLowerCase());
      if (existing) {
        res.status(409).json({ error: 'Email or username already taken' }); return;
      }
      const now = new Date().toISOString();
      const userId = crypto.randomUUID();
      const passwordHash = hashPassword(password);
      db.prepare(
        `INSERT INTO profiles (id, email, username, display_name, password_hash, avatar_url, bio, role, is_suspended, email_verified, online_status, last_seen, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, '', 'user', 0, 0, 'offline', ?, ?, ?)`
      ).run(userId, email.toLowerCase(), username.toLowerCase(), display_name, passwordHash, now, now, now);
      createDefaultUserSettings(userId, now);

      // Create a real verification challenge. Without SMTP configured the code is
      // returned as a preview so the flow remains usable in development.
      const verificationCode = String(crypto.randomInt(100000, 1000000));
      db.prepare(
        `INSERT INTO email_verifications (id, user_id, code, expires_at, verified_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)`
      ).run(
        crypto.randomUUID(),
        userId,
        verificationCode,
        new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        now
      );

      const rawToken = generateToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const ua = req.headers['user-agent'] || '';
      const ip = getClientIp(req);
      const sessionId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO user_sessions (id, user_id, token_hash, user_agent, ip_address, expires_at, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(sessionId, userId, tokenHash, ua, ip, expiresAt, now, now);

      setSessionCookie(res, rawToken);
      const user = sanitizeProfile(
        db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Record<string, unknown>,
        true
      );
      // Deliver the code over SMTP when a provider is configured. A local
      // preview is returned only in development without SMTP — never in
      // production, regardless of SMTP availability.
      const emailSent = await sendVerificationCode(email.toLowerCase(), verificationCode);
      const canPreview = !isProductionRuntime() && !isSmtpConfigured();
      res.json({
        user,
        token: rawToken,
        ...(canPreview ? { verificationCodePreview: verificationCode } : { emailSent }),
      });
    } catch (err: any) {
      console.error('[register]', err);
      res.status(500).json({ error: 'Registration failed' });
    }
  });

  router.post('/auth/login', async (req, res) => {
    try {
      const { identifier, password, remember = true } = req.body as { identifier: string; password: string; remember?: boolean };
      if (!identifier || !password) {
        res.status(400).json({ error: 'Identifier and password are required' }); return;
      }
      const row = db.prepare('SELECT * FROM profiles WHERE username = ? OR email = ?').get(
        identifier.toLowerCase(), identifier.toLowerCase()
      ) as Record<string, unknown> | undefined;
      if (!row) { res.status(401).json({ error: 'Invalid credentials' }); return; }
      if (!verifyPassword(password, String(row.password_hash))) {
        res.status(401).json({ error: 'Invalid credentials' }); return;
      }
      if (row.is_suspended) { res.status(403).json({ error: 'Account suspended' }); return; }

      const now = new Date().toISOString();
      // Upgrade legacy password hashes in place after a successful sign-in.
      if (!String(row.password_hash).startsWith('scrypt$')) {
        db.prepare('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?').run(
          hashPassword(password),
          now,
          String(row.id)
        );
      }
      const rawToken = generateToken();
      const tokenHash = hashToken(rawToken);
      const days = remember ? 30 : 1;
      const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      const ua = req.headers['user-agent'] || '';
      const ip = getClientIp(req);
      const sessionId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO user_sessions (id, user_id, token_hash, user_agent, ip_address, expires_at, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(sessionId, String(row.id), tokenHash, ua, ip, expiresAt, now, now);

      setSessionCookie(res, rawToken);
      const user = sanitizeProfile(row, true);
      const settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(String(row.id)) as Record<string, unknown> | undefined;
      const privacy = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(String(row.id)) as Record<string, unknown> | undefined;
      res.json({ user, token: rawToken, settings: settings || null, privacy: privacy || null, sessionId });
    } catch (err) {
      console.error('[login]', err);
      res.status(500).json({ error: 'Login failed' });
    }
  });

  router.get('/auth/session', (req, res) => {
    const userId = (req as any).userId as string | undefined;
    if (!userId) { res.json({ authenticated: false, user: null }); return; }
    const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) { res.json({ authenticated: false, user: null }); return; }
    const user = sanitizeProfile(row, true);
    const settings = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined;
    const privacy = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined;

    const authHeader = req.headers.authorization;
    let rawToken: string | null = null;
    if (authHeader?.startsWith('Bearer ')) rawToken = authHeader.slice(7);
    else { const c = parseCookies(req); rawToken = c.spime_session || null; }

    const sessionRow = rawToken
      ? db.prepare('SELECT id FROM user_sessions WHERE token_hash = ?').get(hashToken(rawToken)) as { id: string } | undefined
      : undefined;

    res.json({
      authenticated: true,
      user,
      settings: settings || null,
      privacy: privacy || null,
      sessionId: sessionRow?.id || null,
    });
  });

  router.post('/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    let rawToken: string | null = null;
    if (authHeader?.startsWith('Bearer ')) rawToken = authHeader.slice(7);
    else { const c = parseCookies(req); rawToken = c.spime_session || null; }
    if (rawToken) {
      const hashed = hashToken(rawToken);
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ?').run(new Date().toISOString(), hashed);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.post('/auth/verify-email', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { code } = req.body as { code?: string };
    const now = new Date().toISOString();
    const profile = db.prepare('SELECT email_verified FROM profiles WHERE id = ?').get(userId) as
      | { email_verified: number }
      | undefined;
    if (!profile) { res.status(404).json({ error: 'Account not found' }); return; }
    if (profile.email_verified) {
      res.json({ ok: true, already_verified: true });
      return;
    }
    const challenge = db
      .prepare(
        `SELECT id, code FROM email_verifications
         WHERE user_id = ? AND verified_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(userId, now) as { id: string; code: string } | undefined;

    // A correct code is mandatory whenever email is actually delivered (SMTP)
    // or the process serves production. Only a pure local development server
    // without SMTP may confirm without a code.
    if ((isSmtpConfigured() || isProductionRuntime()) && (!challenge || !code || code.trim() !== challenge.code)) {
      res.status(400).json({ error: 'Invalid or expired verification code' });
      return;
    }
    db.prepare('UPDATE profiles SET email_verified = 1, updated_at = ? WHERE id = ?').run(now, userId);
    if (challenge) {
      db.prepare('UPDATE email_verifications SET verified_at = ? WHERE id = ?').run(now, challenge.id);
    }
    res.json({ ok: true });
  });

  router.post('/auth/verify-email/resend', requireAuth, async (req, res) => {
    // Production without SMTP cannot deliver codes: report the failure instead
    // of returning one. (Registration is already blocked in that state; this
    // guards accounts registered before a configuration change.)
    if (isProductionRuntime() && !isSmtpConfigured()) {
      res.status(503).json({ error: 'Email delivery is not configured on this server.' });
      return;
    }
    const userId = (req as any).userId as string;
    const now = new Date().toISOString();
    const code = String(crypto.randomInt(100000, 1000000));
    db.prepare(
      `INSERT INTO email_verifications (id, user_id, code, expires_at, verified_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)`
    ).run(
      crypto.randomUUID(),
      userId,
      code,
      new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      now
    );
    const profile = db.prepare('SELECT email FROM profiles WHERE id = ?').get(userId) as { email: string } | undefined;
    const configured = isSmtpConfigured();
    const emailSent = configured && profile ? await sendVerificationCode(profile.email, code) : false;
    // Preview only in development without SMTP — never in production.
    const canPreview = !isProductionRuntime() && !configured;
    res.json({ ok: true, emailSent, ...(canPreview ? { codePreview: code } : {}) });
  });

  router.post('/auth/change-password', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { current_password, new_password } = req.body as { current_password: string; new_password: string };
    if (!current_password || !new_password) { res.status(400).json({ error: 'Both passwords required' }); return; }
    if (new_password.length < 8) { res.status(400).json({ error: 'New password must be at least 8 characters' }); return; }
    const row = db.prepare('SELECT password_hash FROM profiles WHERE id = ?').get(userId) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(current_password, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect' }); return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(new_password), now, userId);
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, userId);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.post('/auth/forgot-password', async (req, res) => {
    const { email } = req.body as { email: string };
    if (!email) { res.status(400).json({ error: 'Email required' }); return; }
    // Production never discloses the reset token. With no SMTP provider there
    // is nothing to deliver, so report the failure visibly and create no token.
    if (isProductionRuntime() && !isSmtpConfigured()) {
      res.json({ ok: true, message: 'If that email exists, a reset link was sent.', emailSent: false });
      return;
    }
    const row = db.prepare('SELECT id FROM profiles WHERE email = ?').get(email.toLowerCase()) as { id: string } | undefined;
    if (!row) { res.json({ ok: true, message: 'If that email exists, a reset link was sent.' }); return; }
    const token = generateToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO password_resets (id, user_id, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
      crypto.randomUUID(), row.id, token, expiresAt, now
    );
    // Never disclose the reset token unless email delivery is unavailable and
    // this is a local development environment; otherwise anyone who knows an
    // address could take over the account.
    const configured = isSmtpConfigured();
    const emailSent = configured ? await sendPasswordReset(email.toLowerCase(), token) : false;
    res.json({
      ok: true,
      message: 'If that email exists, a reset link was sent.',
      ...(configured ? { emailSent } : { resetTokenPreview: token }),
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const { token, new_password } = req.body as { token: string; new_password: string };
    if (!token || !new_password) { res.status(400).json({ error: 'Token and new password required' }); return; }
    if (new_password.length < 8) { res.status(400).json({ error: 'Password must be at least 8 characters' }); return; }
    const now = new Date().toISOString();
    const row = db.prepare(
      'SELECT * FROM password_resets WHERE token = ? AND used_at IS NULL AND expires_at > ?'
    ).get(token, now) as Record<string, unknown> | undefined;
    if (!row) { res.status(400).json({ error: 'Invalid or expired reset token' }); return; }
    db.prepare('UPDATE profiles SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(new_password), now, String(row.user_id));
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, String(row.id));
    res.json({ ok: true });
  });

  router.delete('/auth/account', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { password } = req.body as { password: string };
    if (!password) { res.status(400).json({ error: 'Password required' }); return; }
    const row = db.prepare('SELECT password_hash FROM profiles WHERE id = ?').get(userId) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Incorrect password' }); return;
    }
    db.prepare('DELETE FROM profiles WHERE id = ?').run(userId);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // ── PROFILES ─────────────────────────────────────────────────────────────────
  router.get('/profiles/me', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!row) { res.status(404).json({ error: 'Not found' }); return; }
    res.json({ profile: sanitizeProfile(row, true) });
  });

  router.patch('/profiles/me', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { display_name, username, bio, avatar_url, is_private } = req.body as Record<string, unknown>;
    const now = new Date().toISOString();
    const fields: string[] = [];
    const vals: SqlValue[] = [];
    if (display_name !== undefined) { fields.push('display_name = ?'); vals.push(String(display_name)); }
    if (username !== undefined) {
      const taken = db.prepare('SELECT id FROM profiles WHERE username = ? AND id != ?').get(String(username).toLowerCase(), userId);
      if (taken) { res.status(409).json({ error: 'Username already taken' }); return; }
      fields.push('username = ?'); vals.push(String(username).toLowerCase());
    }
    if (bio !== undefined) { fields.push('bio = ?'); vals.push(String(bio)); }
    if (avatar_url !== undefined) { fields.push('avatar_url = ?'); vals.push(avatar_url ? String(avatar_url) : null); }
    if (is_private !== undefined) { fields.push('is_private = ?'); vals.push(is_private ? 1 : 0); }
    if (fields.length === 0) { res.status(400).json({ error: 'No fields to update' }); return; }
    fields.push('updated_at = ?'); vals.push(now); vals.push(userId);
    db.prepare(`UPDATE profiles SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({ profile: sanitizeProfile(row, true) });
  });

  const discoverProfilesHandler: express.RequestHandler = (req, res) => {
    const viewerId = (req as any).userId as string;
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(30, Number(req.query.limit) || 20);
    let rows: Array<Record<string, unknown>>;
    if (q) {
      rows = db.prepare(
        `SELECT p.* FROM profiles p
         WHERE p.id != ? AND p.is_suspended = 0
           AND (lower(p.username) LIKE ? OR lower(p.display_name) LIKE ?)
           AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = ? AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = ?))
         ORDER BY p.display_name LIMIT ?`
      ).all(viewerId, `%${q}%`, `%${q}%`, viewerId, viewerId, limit) as Array<Record<string, unknown>>;
    } else {
      rows = db.prepare(
        `SELECT p.* FROM profiles p
         WHERE p.id != ? AND p.is_suspended = 0
           AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = ? AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = ?))
         ORDER BY p.created_at DESC LIMIT ?`
      ).all(viewerId, viewerId, viewerId, limit) as Array<Record<string, unknown>>;
    }
    res.json({
      profiles: rows.map((r) => ({
        ...sanitizeProfile(r),
        followers_count: getFollowCounts(String(r.id)).followers_count,
        follow_state: getFollowRelationship(viewerId, String(r.id)),
      })),
    });
  };

  // Static profile routes must be registered before the /profiles/:username
  // wildcard, otherwise "discover" and "search" are treated as usernames.
  router.get('/profiles/discover', requireAuth, discoverProfilesHandler);
  router.get('/profiles/search', requireAuth, discoverProfilesHandler);

  router.get('/profiles/:username', requireAuth, (req, res) => {
    const viewerId = (req as any).userId as string;
    const { username } = req.params;
    const row = db.prepare('SELECT * FROM profiles WHERE username = ?').get(username.toLowerCase()) as Record<string, unknown> | undefined;
    if (!row) { res.status(404).json({ error: 'User not found' }); return; }
    const targetId = String(row.id);
    const isBlocked = Boolean(
      db.prepare('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)').get(viewerId, targetId, targetId, viewerId)
    );
    const isFriend = Boolean(
      db.prepare('SELECT 1 FROM friendships WHERE (user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?)').get(viewerId, targetId, targetId, viewerId)
    );
    const counts = getFollowCounts(targetId);
    const followState = getFollowRelationship(viewerId, targetId);
    const mutuals = getMutualFollowers(viewerId, targetId, 6);
    const privacyRow = db.prepare('SELECT follow_list_visibility FROM privacy_settings WHERE user_id = ?').get(targetId) as { follow_list_visibility?: string } | undefined;
    const flv = privacyRow?.follow_list_visibility || 'everyone';
    const canViewLists = flv === 'everyone' || (flv === 'followers' && followState.is_following) || viewerId === targetId;
    res.json({
      profile: sanitizeProfile(row, viewerId === targetId),
      isFriend,
      isBlocked,
      ...counts,
      follow_state: followState,
      mutual_followers: mutuals.users,
      mutual_followers_count: mutuals.total,
      can_view_lists: canViewLists,
      lists_restriction_reason: canViewLists
        ? undefined
        : 'This account limits who can see their followers and following lists.',
      can_message: !isBlocked,
    });
  });

  // ── SETTINGS ─────────────────────────────────────────────────────────────────
  router.patch('/settings/user', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const allowed = ['theme', 'default_disappearing_seconds', 'chat_wallpaper', 'notify_messages', 'notify_calls', 'notify_requests', 'notify_reactions', 'notify_follows', 'auto_download_media', 'two_factor_enabled'];
    const fields: string[] = [];
    const vals: SqlValue[] = [];
    for (const key of allowed) {
      if (req.body[key] !== undefined) { fields.push(`${key} = ?`); vals.push(toSqlValue(req.body[key])); }
    }
    if (fields.length === 0) { res.status(400).json({ error: 'No valid fields' }); return; }
    fields.push('updated_at = ?'); vals.push(new Date().toISOString()); vals.push(userId);
    db.prepare(`UPDATE user_settings SET ${fields.join(', ')} WHERE user_id = ?`).run(...vals);
    res.json({ ok: true });
  });

  router.patch('/settings/privacy', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { is_private, ...privacyFields } = req.body as Record<string, unknown>;
    const now = new Date().toISOString();
    if (is_private !== undefined) {
      db.prepare('UPDATE profiles SET is_private = ?, updated_at = ? WHERE id = ?').run(is_private ? 1 : 0, now, userId);
    }
    const allowed = ['online_visibility', 'last_seen_visibility', 'avatar_visibility', 'bio_visibility', 'follow_list_visibility', 'read_receipts', 'typing_indicators', 'who_can_contact', 'who_can_add_groups'];
    const fields: string[] = [];
    const vals: SqlValue[] = [];
    for (const key of allowed) {
      if (privacyFields[key] !== undefined) { fields.push(`${key} = ?`); vals.push(toSqlValue(privacyFields[key])); }
    }
    if (fields.length > 0) {
      fields.push('updated_at = ?'); vals.push(now); vals.push(userId);
      db.prepare(`UPDATE privacy_settings SET ${fields.join(', ')} WHERE user_id = ?`).run(...vals);
    }
    res.json({ ok: true });
  });

  router.get('/settings/sessions', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const authHeader = req.headers.authorization;
    let rawToken: string | null = null;
    if (authHeader?.startsWith('Bearer ')) rawToken = authHeader.slice(7);
    else { const c = parseCookies(req); rawToken = c.spime_session || null; }
    const currentHash = rawToken ? hashToken(rawToken) : null;
    const rows = db.prepare(
      `SELECT id, user_agent, ip_address, created_at, last_used_at, expires_at, token_hash FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC`
    ).all(userId, new Date().toISOString()) as Array<Record<string, unknown>>;
    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        user_agent: s.user_agent,
        ip_address: s.ip_address,
        created_at: s.created_at,
        last_used_at: s.last_used_at,
        expires_at: s.expires_at,
        is_current: currentHash ? s.token_hash === currentHash : false,
      })),
    });
  });

  router.delete('/settings/sessions/:sessionId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(new Date().toISOString(), req.params.sessionId, userId);
    res.json({ ok: true });
  });

  // ── ROUTE MODULES ────────────────────────────────────────────────────────────
  addConversationRoutes(router, requireAuth);
  addContactRoutes(router, requireAuth);
  addCallRoutes(router, requireAuth);
  addNotificationRoutes(router, requireAuth);
  addMediaRoutes(router, requireAuth);
  addSpaceRoutes(router, requireAuth);
  addAdminRoutes(router, requireAuth, requireAdmin);

  return router;
}
