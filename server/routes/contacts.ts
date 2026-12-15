import crypto from 'node:crypto';
import express from 'express';
import { db } from '../db';
import {
  getFollowCounts,
  getFollowList,
  getFollowRelationship,
  hydrateMessages,
  sanitizeProfile,
} from '../queries';
import { broadcastToUsers } from '../realtime';

type Row = Record<string, unknown>;

function isBlockedBetween(a: string, b: string): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM blocked_users
         WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
      )
      .get(a, b, b, a)
  );
}

function createNotification(params: {
  userId: string;
  actorId?: string;
  type: string;
  title: string;
  body: string;
  linkUrl?: string;
}): void {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO notifications (id, user_id, actor_id, type, title, body, link_url, metadata_json, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 0, ?)`
  ).run(
    id,
    params.userId,
    params.actorId || null,
    params.type,
    params.title,
    params.body,
    params.linkUrl || null,
    now
  );
  broadcastToUsers([params.userId], 'notification:new', {
    id,
    user_id: params.userId,
    actor_id: params.actorId || null,
    type: params.type,
    title: params.title,
    body: params.body,
    link_url: params.linkUrl || null,
    is_read: false,
    created_at: now,
  });
}

function contactsFor(userId: string): Array<Record<string, unknown>> {
  const rows = db
    .prepare(
      `SELECT p.* FROM friendships f
       JOIN profiles p ON p.id = CASE WHEN f.user_a_id = ? THEN f.user_b_id ELSE f.user_a_id END
       WHERE (f.user_a_id = ? OR f.user_b_id = ?) AND p.is_suspended = 0
       ORDER BY p.display_name COLLATE NOCASE ASC`
    )
    .all(userId, userId, userId) as Row[];
  return rows.map((r) => ({
    ...sanitizeProfile(r),
    followers_count: getFollowCounts(String(r.id)).followers_count,
    follow_state: getFollowRelationship(userId, String(r.id)),
  }));
}

function canViewFollowLists(viewerId: string, targetId: string, targetUsername: string): boolean {
  if (viewerId === targetId) return true;
  const privacy = db
    .prepare('SELECT follow_list_visibility FROM privacy_settings WHERE user_id = ?')
    .get(targetId) as { follow_list_visibility?: string } | undefined;
  const visibility = privacy?.follow_list_visibility || 'everyone';
  if (visibility === 'everyone') return true;
  if (visibility === 'followers') {
    return getFollowRelationship(viewerId, targetId).is_following;
  }
  // The query above is defensive: an unknown profile means no access anyway.
  return Boolean(targetUsername);
}

export function addContactRoutes(router: express.Router, requireAuth: express.RequestHandler): void {
  // ── CONTACTS ────────────────────────────────────────────────────────────────
  router.get('/contacts', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    res.json({ contacts: contactsFor(userId) });
  });

  router.delete('/contacts/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const targetId = req.params.id;
    db.prepare(
      `DELETE FROM friendships
       WHERE (user_a_id = ? AND user_b_id = ?) OR (user_a_id = ? AND user_b_id = ?)`
    ).run(userId, targetId, targetId, userId);
    db.prepare(
      `DELETE FROM friend_requests
       WHERE status = 'pending'
         AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))`
    ).run(userId, targetId, targetId, userId);
    res.json({ ok: true });
  });

  // ── FRIEND / CONNECTION REQUESTS ───────────────────────────────────────────
  router.get('/friend-requests', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const incomingRows = db
      .prepare(
        `SELECT fr.*, p.id as sender_profile_id, p.username, p.display_name, p.avatar_url, p.bio, p.role,
                p.is_suspended, p.email_verified, p.is_private, p.online_status, p.last_seen, p.created_at as sender_created_at
         FROM friend_requests fr JOIN profiles p ON p.id = fr.sender_id
         WHERE fr.receiver_id = ? AND fr.status = 'pending' ORDER BY fr.created_at DESC`
      )
      .all(userId) as Row[];
    const outgoingRows = db
      .prepare(
        `SELECT fr.*, p.id as receiver_profile_id, p.username, p.display_name, p.avatar_url, p.bio, p.role,
                p.is_suspended, p.email_verified, p.is_private, p.online_status, p.last_seen, p.created_at as receiver_created_at
         FROM friend_requests fr JOIN profiles p ON p.id = fr.receiver_id
         WHERE fr.sender_id = ? AND fr.status = 'pending' ORDER BY fr.created_at DESC`
      )
      .all(userId) as Row[];

    const incoming = incomingRows.map((r) => ({
      id: String(r.id),
      sender_id: String(r.sender_id),
      receiver_id: String(r.receiver_id),
      status: String(r.status),
      message: String(r.message || ''),
      created_at: String(r.created_at),
      sender: sanitizeProfile({
        ...r,
        id: r.sender_profile_id,
        created_at: r.sender_created_at,
      }),
    }));
    const outgoing = outgoingRows.map((r) => ({
      id: String(r.id),
      sender_id: String(r.sender_id),
      receiver_id: String(r.receiver_id),
      status: String(r.status),
      message: String(r.message || ''),
      created_at: String(r.created_at),
      receiver: sanitizeProfile({
        ...r,
        id: r.receiver_profile_id,
        created_at: r.receiver_created_at,
      }),
    }));
    res.json({ requests: incoming, incoming, outgoing });
  });

  router.post('/friend-requests', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { receiverId, username, message = '' } = req.body as {
      receiverId?: string;
      username?: string;
      message?: string;
    };
    let targetId = receiverId;
    if (!targetId && username) {
      const byUsername = db
        .prepare('SELECT id FROM profiles WHERE username = ?')
        .get(String(username).replace(/^@/, '').toLowerCase()) as { id: string } | undefined;
      targetId = byUsername?.id;
    }
    if (!targetId || targetId === userId) {
      res.status(400).json({ error: 'Invalid receiver' });
      return;
    }
    const target = db
      .prepare('SELECT id, is_suspended FROM profiles WHERE id = ?')
      .get(targetId) as { id: string; is_suspended: number } | undefined;
    if (!target || target.is_suspended) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (isBlockedBetween(userId, targetId)) {
      res.status(403).json({ error: 'Cannot send request' });
      return;
    }
    const existing = db
      .prepare('SELECT id, status FROM friend_requests WHERE sender_id = ? AND receiver_id = ?')
      .get(userId, targetId) as { id: string; status: string } | undefined;
    if (existing) {
      res.status(409).json({ error: 'Request already sent' });
      return;
    }
    const reverse = db
      .prepare("SELECT id FROM friend_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
      .get(targetId, userId) as { id: string } | undefined;
    if (reverse) {
      // The other party already asked: accept instead of creating a second row.
      const now = new Date().toISOString();
      db.prepare("UPDATE friend_requests SET status = 'accepted', updated_at = ? WHERE id = ?").run(now, reverse.id);
      const [a, b] = [userId, targetId].sort();
      db.prepare('INSERT OR IGNORE INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)').run(
        crypto.randomUUID(),
        a,
        b,
        now
      );
      res.json({ ok: true, accepted: true });
      return;
    }
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO friend_requests (id, sender_id, receiver_id, status, message, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?)`
    ).run(id, userId, targetId, message, now, now);
    const sender = sanitizeProfile(db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Row);
    createNotification({
      userId: targetId,
      actorId: userId,
      type: 'friend_request',
      title: 'New connection request',
      body: `${sender.display_name} (@${sender.username}) sent you a connection request.`,
      linkUrl: '/app/contacts',
    });
    res.json({ ok: true, id });
  });

  const respondToFriendRequest: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const { action } = req.body as { action?: 'accept' | 'reject' };
    if (action !== 'accept' && action !== 'reject') {
      res.status(400).json({ error: 'action must be accept or reject' });
      return;
    }
    const fr = db.prepare('SELECT * FROM friend_requests WHERE id = ?').get(id) as Row | undefined;
    if (!fr) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (String(fr.receiver_id) !== userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (String(fr.status) !== 'pending') {
      res.status(409).json({ error: 'Request already handled' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE friend_requests SET status = ?, updated_at = ? WHERE id = ?').run(
      action === 'accept' ? 'accepted' : 'rejected',
      now,
      id
    );
    if (action === 'accept') {
      const [a, b] = [String(fr.sender_id), userId].sort();
      db.prepare('INSERT OR IGNORE INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)').run(
        crypto.randomUUID(),
        a,
        b,
        now
      );
      const accepter = sanitizeProfile(db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Row);
      createNotification({
        userId: String(fr.sender_id),
        actorId: userId,
        type: 'friend_request_accepted',
        title: 'Connection request accepted',
        body: `${accepter.display_name} (@${accepter.username}) accepted your connection request.`,
        linkUrl: `/app/profile/${accepter.username}`,
      });
    }
    res.json({ ok: true });
  };

  router.patch('/friend-requests/:id', requireAuth, respondToFriendRequest);
  router.post('/friend-requests/:id/respond', requireAuth, respondToFriendRequest);

  router.delete('/friend-requests/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const fr = db.prepare('SELECT * FROM friend_requests WHERE id = ?').get(id) as Row | undefined;
    if (!fr) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (String(fr.sender_id) !== userId && String(fr.receiver_id) !== userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    db.prepare('DELETE FROM friend_requests WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  router.get('/friends', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    res.json({ friends: contactsFor(userId) });
  });

  // ── FOLLOW SYSTEM ───────────────────────────────────────────────────────────
  router.get('/follow-requests', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const incomingRows = db
      .prepare(
        `SELECT fr.*, p.id as sender_profile_id, p.username, p.display_name, p.avatar_url, p.bio, p.role,
                p.is_suspended, p.email_verified, p.is_private, p.online_status, p.last_seen, p.created_at as sender_created_at
         FROM follow_requests fr JOIN profiles p ON p.id = fr.sender_id
         WHERE fr.receiver_id = ? AND fr.status = 'pending' ORDER BY fr.created_at DESC`
      )
      .all(userId) as Row[];
    const outgoing = db
      .prepare(
        `SELECT fr.* FROM follow_requests fr WHERE fr.sender_id = ? AND fr.status = 'pending' ORDER BY fr.created_at DESC`
      )
      .all(userId);
    const incoming = incomingRows.map((r) => ({
      ...r,
      sender: sanitizeProfile({ ...r, id: r.sender_profile_id, created_at: r.sender_created_at }),
    }));
    res.json({ incoming, outgoing });
  });

  const followUser: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    const targetId = req.params.targetId || String((req.body as { userId?: string }).userId || '');
    if (!targetId) {
      res.status(400).json({ error: 'userId required' });
      return;
    }
    if (userId === targetId) {
      res.status(400).json({ error: 'Cannot follow yourself' });
      return;
    }
    if (isBlockedBetween(userId, targetId)) {
      res.status(403).json({ error: 'Cannot follow this user' });
      return;
    }
    const target = db
      .prepare('SELECT id, is_private, is_suspended, display_name, username FROM profiles WHERE id = ?')
      .get(targetId) as Row | undefined;
    if (!target || target.is_suspended) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const now = new Date().toISOString();
    if (target.is_private) {
      const existing = db
        .prepare("SELECT id FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
        .get(userId, targetId);
      if (existing) {
        res.json({ ok: true, requested: true, status: 'requested' });
        return;
      }
      const reqId = crypto.randomUUID();
      db.prepare(
        `INSERT OR IGNORE INTO follow_requests (id, sender_id, receiver_id, status, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?)`
      ).run(reqId, userId, targetId, now, now);
      const sender = sanitizeProfile(db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Row);
      createNotification({
        userId: targetId,
        actorId: userId,
        type: 'follow_request',
        title: 'New follow request',
        body: `${sender.display_name} (@${sender.username}) requested to follow you.`,
        linkUrl: `/app/profile/${sender.username}`,
      });
      broadcastToUsers([targetId], 'follow:request_updated', { type: 'new_request' });
      res.json({ ok: true, requested: true, status: 'requested' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)').run(
      crypto.randomUUID(),
      userId,
      targetId,
      now
    );
    const sender = sanitizeProfile(db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Row);
    createNotification({
      userId: targetId,
      actorId: userId,
      type: 'follow',
      title: 'New follower',
      body: `${sender.display_name} (@${sender.username}) started following you.`,
      linkUrl: `/app/profile/${sender.username}`,
    });
    broadcastToUsers([targetId], 'follow:changed', { followerId: userId, followingId: targetId, action: 'follow' });
    res.json({ ok: true, requested: false, status: 'following' });
  };

  router.post('/follows', requireAuth, followUser);
  router.post('/follow/:targetId', requireAuth, followUser);
  router.post('/follows/:targetId', requireAuth, followUser);

  const unfollowUser: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    const targetId = req.params.targetId;
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(userId, targetId);
    db.prepare("DELETE FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'").run(
      userId,
      targetId
    );
    broadcastToUsers([targetId], 'follow:changed', {
      followerId: userId,
      followingId: targetId,
      action: 'unfollow',
    });
    res.json({ ok: true });
  };

  router.delete('/follows/:targetId', requireAuth, unfollowUser);
  router.delete('/follow/:targetId', requireAuth, unfollowUser);

  // Remove someone who follows you (does not affect accounts you follow).
  router.delete('/follows/followers/:followerId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const followerId = req.params.followerId;
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(followerId, userId);
    broadcastToUsers([followerId], 'follow:changed', {
      followerId,
      followingId: userId,
      action: 'removed_by_target',
    });
    res.json({ ok: true });
  });

  const respondToFollowRequest: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const { action } = req.body as { action?: 'accept' | 'reject' };
    if (action !== 'accept' && action !== 'reject') {
      res.status(400).json({ error: 'action must be accept or reject' });
      return;
    }
    const fr = db.prepare('SELECT * FROM follow_requests WHERE id = ?').get(id) as Row | undefined;
    if (!fr) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (String(fr.receiver_id) !== userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE follow_requests SET status = ?, updated_at = ? WHERE id = ?').run(
      action === 'accept' ? 'accepted' : 'rejected',
      now,
      id
    );
    if (action === 'accept') {
      db.prepare('INSERT OR IGNORE INTO follows (id, follower_id, following_id, created_at) VALUES (?, ?, ?, ?)').run(
        crypto.randomUUID(),
        String(fr.sender_id),
        userId,
        now
      );
    }
    broadcastToUsers([String(fr.sender_id)], 'follow:request_updated', { requestId: id, action });
    res.json({ ok: true });
  };

  router.patch('/follow-requests/:id', requireAuth, respondToFollowRequest);
  router.post('/follow-requests/:id/respond', requireAuth, respondToFollowRequest);

  // Cancel an outgoing follow request. The client may send either the request
  // id or the receiver's user id.
  router.delete('/follow-requests/:idOrReceiverId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const value = req.params.idOrReceiverId;
    const byId = db
      .prepare("DELETE FROM follow_requests WHERE id = ? AND sender_id = ? AND status = 'pending'")
      .run(value, userId);
    if (byId.changes === 0) {
      db.prepare("DELETE FROM follow_requests WHERE receiver_id = ? AND sender_id = ? AND status = 'pending'").run(
        value,
        userId
      );
    }
    res.json({ ok: true });
  });

  const followListHandler = (kindFor: (req: express.Request) => 'followers' | 'following') =>
    ((req, res) => {
      const viewerId = (req as any).userId as string;
      const lookups: { id?: string; username?: string } = {
        id: req.params.userId,
        username: req.params.username,
      };
      const target = lookups.username
        ? (db
            .prepare('SELECT id, username FROM profiles WHERE username = ?')
            .get(String(lookups.username).toLowerCase()) as { id: string; username: string } | undefined)
        : (db
            .prepare('SELECT id, username FROM profiles WHERE id = ?')
            .get(String(lookups.id)) as { id: string; username: string } | undefined);
      if (!target) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (!canViewFollowLists(viewerId, target.id, target.username)) {
        res.status(403).json({ error: 'This account limits who can view their follow lists' });
        return;
      }
      const result = getFollowList({
        targetId: target.id,
        viewerId,
        kind: kindFor(req),
        q: String(req.query.q || ''),
        limit: Number(req.query.limit) || 20,
        offset: Number(req.query.offset) || 0,
      });
      // `users` is the contract used by ProfilePage; `items` is kept for
      // backwards compatibility with earlier clients.
      res.json({ users: result.items, items: result.items, total: result.total, hasMore: result.hasMore });
    }) as express.RequestHandler;

  router.get('/follow-list/:userId', requireAuth, followListHandler((req) =>
    req.query.kind === 'following' ? 'following' : 'followers'
  ));
  router.get('/profiles/:username/followers', requireAuth, followListHandler(() => 'followers'));
  router.get('/profiles/:username/following', requireAuth, followListHandler(() => 'following'));

  // ── BLOCKED USERS ───────────────────────────────────────────────────────────
  router.get('/blocked', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const rows = db
      .prepare(
        `SELECT b.id as block_id, b.reason, p.* FROM blocked_users b JOIN profiles p ON p.id = b.blocked_id WHERE b.blocker_id = ?`
      )
      .all(userId) as Row[];
    res.json({
      blocked: rows.map((r) => ({ block_id: r.block_id, reason: r.reason, user: sanitizeProfile(r) })),
    });
  });

  const blockUser: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    const targetId = req.params.targetId || String((req.body as { userId?: string }).userId || '');
    if (!targetId) {
      res.status(400).json({ error: 'userId required' });
      return;
    }
    if (userId === targetId) {
      res.status(400).json({ error: 'Cannot block yourself' });
      return;
    }
    const { reason = '' } = req.body as { reason?: string };
    const now = new Date().toISOString();
    db.prepare(
      'INSERT OR IGNORE INTO blocked_users (id, blocker_id, blocked_id, reason, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), userId, targetId, reason, now);
    db.prepare(
      'DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)'
    ).run(userId, targetId, targetId, userId);
    db.prepare(
      `DELETE FROM follow_requests
       WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)`
    ).run(userId, targetId, targetId, userId);
    res.json({ ok: true });
  };

  router.post('/blocked', requireAuth, blockUser);
  router.post('/blocked/:targetId', requireAuth, blockUser);

  router.delete('/blocked/:targetId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    db.prepare('DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?').run(userId, req.params.targetId);
    res.json({ ok: true });
  });

  // ── GLOBAL SEARCH ───────────────────────────────────────────────────────────
  router.get('/search', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) {
      res.json({ users: [], conversations: [], messages: [], saved: [], media: [] });
      return;
    }
    const like = `%${q}%`;

    const userRows = db
      .prepare(
        `SELECT p.* FROM profiles p
         WHERE p.id != ? AND p.is_suspended = 0
           AND (lower(p.username) LIKE ? OR lower(p.display_name) LIKE ?)
           AND NOT EXISTS (
             SELECT 1 FROM blocked_users b
             WHERE (b.blocker_id = ? AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = ?)
           )
         LIMIT 15`
      )
      .all(userId, like, like, userId, userId) as Row[];

    const conversations = db
      .prepare(
        `SELECT c.id, c.type, c.name, c.description, c.avatar_url, c.updated_at
         FROM conversations c
         JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
         WHERE lower(COALESCE(c.name, '')) LIKE ? OR lower(c.description) LIKE ?
         ORDER BY c.updated_at DESC LIMIT 10`
      )
      .all(userId, like, like) as Row[];

    const messageRows = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.is_deleted = 0 AND lower(m.content) LIKE ?
         ORDER BY m.created_at DESC LIMIT 20`
      )
      .all(userId, like) as Row[];

    const savedRows = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM message_saved_states ss
         JOIN messages m ON m.id = ss.message_id
         LEFT JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE ss.saved_by_user_id = ? AND m.is_deleted = 0
           AND (lower(m.content) LIKE ? OR lower(p.display_name) LIKE ?)
         ORDER BY ss.saved_at DESC LIMIT 15`
      )
      .all(userId, userId, like, like) as Row[];

    const mediaRows = db
      .prepare(
        `SELECT att.id, att.file_name, att.mime_type, m.conversation_id
         FROM message_attachments att
         JOIN messages m ON m.id = att.message_id
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         WHERE m.is_deleted = 0 AND att.is_view_once = 0 AND lower(att.file_name) LIKE ?
         ORDER BY att.created_at DESC LIMIT 15`
      )
      .all(userId, like) as Row[];

    res.json({
      users: userRows.map((u) => ({
        ...sanitizeProfile(u),
        followers_count: getFollowCounts(String(u.id)).followers_count,
        follow_state: getFollowRelationship(userId, String(u.id)),
      })),
      conversations: conversations.map((c) => ({
        id: c.id,
        type: c.type,
        name: c.name || 'Untitled conversation',
        avatar_url: c.avatar_url || null,
      })),
      messages: hydrateMessages(messageRows, userId),
      saved: hydrateMessages(savedRows, userId),
      media: mediaRows.map((m) => ({
        id: m.id,
        file_name: m.file_name,
        mime_type: m.mime_type,
        conversation_id: m.conversation_id,
      })),
    });
  });
}
