import crypto from 'node:crypto';
import express from 'express';
import { db } from '../db';
import { getUserConversations, hydrateMessages, sanitizeProfile } from '../queries';
import { broadcastToConversation, broadcastToUsers } from '../realtime';
import { signMediaUrl } from '../security';

type SqlValue = string | number | null;
type Row = Record<string, unknown>;

const MESSAGE_TYPES = new Set(['text', 'image', 'video', 'file', 'voice', 'system', 'call']);

function isMember(conversationId: string, userId: string): boolean {
  return Boolean(
    db
      .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId)
  );
}

function getMemberRole(conversationId: string, userId: string): string | null {
  const row = db
    .prepare('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
    .get(conversationId, userId) as { role: string } | undefined;
  return row?.role ?? null;
}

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

function directPeerId(conversationId: string, userId: string): string | null {
  const row = db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? LIMIT 1')
    .get(conversationId, userId) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}

function loadHydratedMessage(messageId: string, viewerId: string) {
  const msgRow = db
    .prepare(
      `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
       FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(messageId) as Row;
  const [hydrated] = hydrateMessages([msgRow], viewerId);
  return hydrated;
}

function insertAttachments(
  messageId: string,
  userId: string,
  attachments: Array<Row>,
  expiresAt: string | null,
  now: string
): void {
  for (const att of attachments) {
    const mediaAssetId = att.media_asset_id ? String(att.media_asset_id) : null;
    if (mediaAssetId) {
      const asset = db
        .prepare('SELECT owner_id FROM media_assets WHERE id = ?')
        .get(mediaAssetId) as { owner_id: string } | undefined;
      // Only allow attaching media the caller uploaded.
      if (!asset || asset.owner_id !== userId) continue;
    }
    const url = String(att.url || (mediaAssetId ? `/api/media/${mediaAssetId}` : ''));
    if (!url) continue;
    db.prepare(
      `INSERT INTO message_attachments
         (id, message_id, media_asset_id, file_name, mime_type, file_size, url, duration_seconds, waveform_json, is_view_once, viewed_by_json, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`
    ).run(
      crypto.randomUUID(),
      messageId,
      mediaAssetId,
      String(att.file_name || 'Attachment'),
      String(att.mime_type || 'application/octet-stream'),
      Number(att.file_size) || 0,
      url,
      att.duration_seconds != null ? Number(att.duration_seconds) : null,
      Array.isArray(att.waveform) ? JSON.stringify(att.waveform) : null,
      att.is_view_once ? 1 : 0,
      expiresAt,
      now
    );
  }
}

function createConversation(
  creatorId: string,
  type: 'direct' | 'group',
  memberIds: string[],
  name?: string,
  description?: string
): { id: string } | { error: string; status: number } {
  const uniqueMembers = Array.from(new Set([creatorId, ...memberIds.filter(Boolean)]));
  if (type === 'direct') {
    const peerId = uniqueMembers.find((id) => id !== creatorId);
    if (!peerId) return { error: 'Peer user required', status: 400 };
    if (isBlockedBetween(creatorId, peerId)) return { error: 'Cannot start a conversation with this user', status: 403 };
    const existing = db
      .prepare(
        `SELECT c.id FROM conversations c
         JOIN conversation_members cm1 ON cm1.conversation_id = c.id AND cm1.user_id = ?
         JOIN conversation_members cm2 ON cm2.conversation_id = c.id AND cm2.user_id = ?
         WHERE c.type = 'direct'`
      )
      .get(creatorId, peerId) as { id: string } | undefined;
    if (existing) {
      // Older direct conversations predate the friendship model; keep the
      // contact list in sync whenever the thread is opened again.
      const [a, b] = [creatorId, peerId].sort();
      db.prepare(
        `INSERT OR IGNORE INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)`
      ).run(crypto.randomUUID(), a, b, new Date().toISOString());
      return { id: existing.id };
    }
    uniqueMembers.splice(0, uniqueMembers.length, creatorId, peerId);
  }
  if (type === 'group' && uniqueMembers.length < 2) {
    return { error: 'Select at least one other member', status: 400 };
  }
  for (const memberId of uniqueMembers) {
    const exists = db.prepare('SELECT 1 FROM profiles WHERE id = ? AND is_suspended = 0').get(memberId);
    if (!exists) return { error: 'One or more selected users do not exist', status: 400 };
    if (memberId !== creatorId && isBlockedBetween(creatorId, memberId)) {
      return { error: 'One or more selected users cannot be added', status: 403 };
    }
  }

  const now = new Date().toISOString();
  const convId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO conversations (id, type, name, description, avatar_url, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`
  ).run(convId, type, name || null, description || '', creatorId, now, now);
  for (const memberId of uniqueMembers) {
    db.prepare(
      `INSERT INTO conversation_members
         (id, conversation_id, user_id, role, is_pinned, is_muted, is_archived, unread_count, last_read_at, draft_text, joined_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, '', ?)`
    ).run(crypto.randomUUID(), convId, memberId, memberId === creatorId ? 'owner' : 'member', now, now);
  }
  db.prepare(
    `INSERT INTO message_expiration_settings (conversation_id, duration_seconds, updated_by, updated_at) VALUES (?, 0, ?, ?)`
  ).run(convId, creatorId, now);
  if (type === 'direct') {
    const [a, b] = uniqueMembers.slice(0, 2).sort();
    db.prepare(
      `INSERT OR IGNORE INTO friendships (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)`
    ).run(crypto.randomUUID(), a, b, now);
  }
  broadcastToUsers(uniqueMembers.filter((id) => id !== creatorId), 'conversation:updated', { conversationId: convId });
  return { id: convId };
}

export function addConversationRoutes(router: express.Router, requireAuth: express.RequestHandler): void {
  router.get('/conversations', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    try {
      res.json({ conversations: getUserConversations(userId) });
    } catch (err) {
      console.error('[conversations]', err);
      res.status(500).json({ error: 'Failed to load conversations' });
    }
  });

  // Legacy endpoint kept for backwards compatibility.
  router.post('/conversations', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { type, name, description, memberIds } = req.body as {
      type?: 'direct' | 'group';
      name?: string;
      description?: string;
      memberIds?: string[];
    };
    if (!type || !Array.isArray(memberIds)) {
      res.status(400).json({ error: 'type and memberIds required' });
      return;
    }
    const result = createConversation(userId, type, memberIds, name, description);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const conv = getUserConversations(userId).find((c) => c.id === result.id);
    res.json({ conversation: conv });
  });

  router.post('/conversations/direct', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { peerUserId, peerId } = req.body as { peerUserId?: string; peerId?: string };
    const target = peerUserId || peerId;
    if (!target) {
      res.status(400).json({ error: 'peerUserId required' });
      return;
    }
    const result = createConversation(userId, 'direct', [target]);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const conv = getUserConversations(userId).find((c) => c.id === result.id);
    res.json({ conversation: conv });
  });

  router.post('/conversations/group', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { name, description, memberIds } = req.body as {
      name?: string;
      description?: string;
      memberIds?: string[];
    };
    if (!name?.trim() || !Array.isArray(memberIds) || memberIds.length === 0) {
      res.status(400).json({ error: 'Group name and at least one member required' });
      return;
    }
    const result = createConversation(userId, 'group', memberIds, name.trim(), description);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const conv = getUserConversations(userId).find((c) => c.id === result.id);
    res.json({ conversation: conv });
  });

  router.patch('/conversations/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = getMemberRole(id, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (role === 'member') {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const { name, description, avatar_url } = req.body as Record<string, string | undefined>;
    const now = new Date().toISOString();
    const fields: string[] = ['updated_at = ?'];
    const vals: SqlValue[] = [now];
    if (name !== undefined) { fields.push('name = ?'); vals.push(name); }
    if (description !== undefined) { fields.push('description = ?'); vals.push(description); }
    if (avatar_url !== undefined) { fields.push('avatar_url = ?'); vals.push(avatar_url || null); }
    vals.push(id);
    db.prepare(`UPDATE conversations SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    broadcastToConversation(id, 'conversation:updated', { conversationId: id });
    res.json({ ok: true });
  });

  router.delete('/conversations/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = getMemberRole(id, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (role === 'owner') {
      db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    } else {
      db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(id, userId);
    }
    res.json({ ok: true });
  });

  router.post('/conversations/:id/leave', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = getMemberRole(id, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const remaining = db
      .prepare(
        `SELECT user_id, role FROM conversation_members
         WHERE conversation_id = ? AND user_id != ?
         ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, joined_at ASC`
      )
      .all(id, userId) as Array<{ user_id: string; role: string }>;
    db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(id, userId);
    if (remaining.length === 0) {
      db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    } else if (role === 'owner') {
      db.prepare("UPDATE conversation_members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?").run(
        id,
        remaining[0].user_id
      );
    }
    broadcastToConversation(id, 'conversation:updated', { conversationId: id });
    res.json({ ok: true });
  });

  router.get('/conversations/:id/members', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    if (!isMember(id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT cm.role, cm.joined_at, p.*
         FROM conversation_members cm JOIN profiles p ON p.id = cm.user_id
         WHERE cm.conversation_id = ? ORDER BY cm.joined_at ASC`
      )
      .all(id) as Row[];
    res.json({
      members: rows.map((r) => ({
        ...sanitizeProfile(r),
        user_id: String(r.id),
        role: String(r.role),
      })),
    });
  });

  router.post('/conversations/:id/members', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = getMemberRole(id, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (role === 'member') {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const { userId: newUserId, userIds } = req.body as { userId?: string; userIds?: string[] };
    const ids = Array.from(new Set([...(userIds || []), ...(newUserId ? [newUserId] : [])])).filter(Boolean);
    if (ids.length === 0) {
      res.status(400).json({ error: 'userId or userIds required' });
      return;
    }
    const now = new Date().toISOString();
    const added: string[] = [];
    for (const memberId of ids) {
      const exists = db.prepare('SELECT 1 FROM profiles WHERE id = ? AND is_suspended = 0').get(memberId);
      if (!exists || isBlockedBetween(userId, memberId)) continue;
      const inserted = db
        .prepare(
          `INSERT OR IGNORE INTO conversation_members
             (id, conversation_id, user_id, role, is_pinned, is_muted, is_archived, unread_count, last_read_at, draft_text, joined_at)
           VALUES (?, ?, ?, 'member', 0, 0, 0, 0, ?, '', ?)`
        )
        .run(crypto.randomUUID(), id, memberId, now, now);
      if (inserted.changes > 0) added.push(memberId);
    }
    if (added.length > 0) {
      broadcastToConversation(id, 'conversation:updated', { conversationId: id });
      broadcastToUsers(added, 'conversation:updated', { conversationId: id });
    }
    res.json({ ok: true, added });
  });

  router.delete('/conversations/:id/members/:memberId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id, memberId } = req.params;
    const role = getMemberRole(id, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (memberId !== userId && role === 'member') {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    db.prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?').run(id, memberId);
    broadcastToConversation(id, 'conversation:updated', { conversationId: id });
    broadcastToUsers([memberId], 'conversation:updated', { conversationId: id });
    res.json({ ok: true });
  });

  router.patch('/conversations/:id/member-state', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    if (!isMember(id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const allowed = ['is_pinned', 'is_muted', 'is_archived', 'unread_count', 'draft_text'];
    const fields: string[] = [];
    const vals: SqlValue[] = [];
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        fields.push(`${key} = ?`);
        vals.push(typeof req.body[key] === 'boolean' ? (req.body[key] ? 1 : 0) : req.body[key]);
      }
    }
    if (fields.length === 0) {
      res.status(400).json({ error: 'No fields' });
      return;
    }
    vals.push(id, userId);
    db.prepare(`UPDATE conversation_members SET ${fields.join(', ')} WHERE conversation_id = ? AND user_id = ?`).run(
      ...vals
    );
    res.json({ ok: true });
  });

  router.post('/conversations/:id/read', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    if (!isMember(id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE conversation_members SET unread_count = 0, last_read_at = ? WHERE conversation_id = ? AND user_id = ?').run(
      now,
      id,
      userId
    );
    const msgIds = db
      .prepare('SELECT id FROM messages WHERE conversation_id = ? AND sender_id != ? AND is_deleted = 0')
      .all(id, userId) as Array<{ id: string }>;
    for (const { id: msgId } of msgIds) {
      db.prepare(
        `INSERT OR REPLACE INTO message_receipts (id, message_id, user_id, status, updated_at) VALUES (?, ?, ?, 'read', ?)`
      ).run(crypto.randomUUID(), msgId, userId, now);
    }
    broadcastToConversation(id, 'receipt:update', { conversationId: id, userId }, userId);
    res.json({ ok: true });
  });

  router.put('/conversations/:id/expiration', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    if (!isMember(id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const { duration_seconds } = req.body as { duration_seconds?: number };
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR REPLACE INTO message_expiration_settings (conversation_id, duration_seconds, updated_by, updated_at) VALUES (?, ?, ?, ?)`
    ).run(id, Math.max(0, Number(duration_seconds) || 0), userId, now);
    broadcastToConversation(id, 'conversation:updated', {
      conversationId: id,
      expiration_seconds: duration_seconds,
    });
    res.json({ ok: true });
  });

  router.get('/conversations/:id/messages', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    if (!isMember(id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const before = req.query.before as string | undefined;
    const sel = `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
                 FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id`;
    // Always page from the newest message backwards. Returning the oldest page
    // first made fresh conversations and long histories appear out of order.
    const rows = (
      before
        ? (db
            .prepare(`${sel} WHERE m.conversation_id = ? AND m.created_at < ? ORDER BY m.created_at DESC LIMIT ?`)
            .all(id, before, limit) as Row[])
        : (db
            .prepare(`${sel} WHERE m.conversation_id = ? ORDER BY m.created_at DESC LIMIT ?`)
            .all(id, limit) as Row[])
    ).reverse();
    res.json({ messages: hydrateMessages(rows, userId), hasMore: rows.length === limit });
  });

  router.post('/conversations/:id/messages', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    if (!isMember(id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const conv = db.prepare('SELECT type FROM conversations WHERE id = ?').get(id) as { type: string } | undefined;
    if (conv?.type === 'direct') {
      const peerId = directPeerId(id, userId);
      if (peerId && isBlockedBetween(userId, peerId)) {
        res.status(403).json({ error: 'You cannot message this user' });
        return;
      }
    }
    const {
      content = '',
      reply_to_id,
      message_type = 'text',
      attachments = [],
    } = req.body as {
      content?: string;
      reply_to_id?: string;
      message_type?: string;
      attachments?: Row[];
    };
    if (!String(content).trim() && attachments.length === 0) {
      res.status(400).json({ error: 'Content or attachment required' });
      return;
    }
    if (!MESSAGE_TYPES.has(message_type)) {
      res.status(400).json({ error: 'Unsupported message type' });
      return;
    }
    if (reply_to_id) {
      const reply = db
        .prepare('SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?')
        .get(reply_to_id, id);
      if (!reply) {
        res.status(400).json({ error: 'Reply target not found in this conversation' });
        return;
      }
    }
    const now = new Date().toISOString();
    const msgId = crypto.randomUUID();
    const expRow = db
      .prepare('SELECT duration_seconds FROM message_expiration_settings WHERE conversation_id = ?')
      .get(id) as { duration_seconds: number } | undefined;
    const durSec = expRow?.duration_seconds || 0;
    const expiresAt = durSec > 0 ? new Date(Date.now() + durSec * 1000).toISOString() : null;
    db.prepare(
      `INSERT INTO messages
         (id, conversation_id, sender_id, reply_to_id, forwarded_from_id, content, message_type, is_edited, is_deleted, is_pinned, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, 0, 0, 0, ?, ?, ?)`
    ).run(msgId, id, userId, reply_to_id || null, String(content), message_type, expiresAt, now, now);
    insertAttachments(msgId, userId, Array.isArray(attachments) ? attachments : [], expiresAt, now);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, id);
    db.prepare('UPDATE conversation_members SET unread_count = unread_count + 1 WHERE conversation_id = ? AND user_id != ?').run(
      id,
      userId
    );
    const hydrated = loadHydratedMessage(msgId, userId);
    broadcastToConversation(id, 'message:new', hydrated);
    res.json({ message: hydrated });
  });

  router.patch('/messages/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (String(msg.sender_id) !== userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (!isMember(String(msg.conversation_id), userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const { content } = req.body as { content?: string };
    if (!content?.trim()) {
      res.status(400).json({ error: 'Content required' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE messages SET content = ?, is_edited = 1, updated_at = ? WHERE id = ?').run(
      content.trim(),
      now,
      id
    );
    const hydrated = loadHydratedMessage(id, userId);
    broadcastToConversation(String(msg.conversation_id), 'message:updated', hydrated);
    res.json({ message: hydrated });
  });

  router.delete('/messages/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const conversationId = String(msg.conversation_id);
    const role = getMemberRole(conversationId, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (String(msg.sender_id) !== userId && role === 'member') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    db.prepare("UPDATE messages SET is_deleted = 1, content = '', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      id
    );
    broadcastToConversation(conversationId, 'message:deleted', { id, conversationId });
    res.json({ ok: true });
  });

  router.post('/messages/:id/react', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const { emoji } = req.body as { emoji?: string };
    if (!emoji) {
      res.status(400).json({ error: 'Emoji required' });
      return;
    }
    const msg = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(id) as
      | { conversation_id: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (!isMember(msg.conversation_id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .get(id, userId, emoji);
    if (existing) {
      db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
        id,
        userId,
        emoji
      );
    } else {
      db.prepare(
        'INSERT INTO message_reactions (id, message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(crypto.randomUUID(), id, userId, emoji, new Date().toISOString());
    }
    const reactions = db
      .prepare(
        `SELECT r.*, p.username FROM message_reactions r LEFT JOIN profiles p ON p.id = r.user_id WHERE r.message_id = ?`
      )
      .all(id);
    broadcastToConversation(msg.conversation_id, 'message:reaction', {
      messageId: id,
      conversationId: msg.conversation_id,
      reactions,
    });
    res.json({ ok: true, reactions });
  });

  router.post('/messages/:id/pin', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const msg = db.prepare('SELECT conversation_id, is_pinned FROM messages WHERE id = ?').get(id) as
      | { conversation_id: string; is_pinned: number }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const role = getMemberRole(msg.conversation_id, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (role === 'member') {
      res.status(403).json({ error: 'Only group admins can pin messages' });
      return;
    }
    const newPinned = msg.is_pinned ? 0 : 1;
    db.prepare('UPDATE messages SET is_pinned = ?, updated_at = ? WHERE id = ?').run(
      newPinned,
      new Date().toISOString(),
      id
    );
    broadcastToConversation(msg.conversation_id, 'message:pinned', {
      messageId: id,
      conversationId: msg.conversation_id,
      is_pinned: Boolean(newPinned),
    });
    res.json({ ok: true, is_pinned: Boolean(newPinned) });
  });

  router.post('/messages/:id/save', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const msg = db.prepare('SELECT conversation_id, is_deleted FROM messages WHERE id = ?').get(id) as
      | { conversation_id: string; is_deleted: number }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (!isMember(msg.conversation_id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (msg.is_deleted) {
      res.status(400).json({ error: 'Deleted messages cannot be saved' });
      return;
    }
    const profile = db.prepare('SELECT display_name FROM profiles WHERE id = ?').get(userId) as {
      display_name: string;
    };
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO message_saved_states
         (id, message_id, conversation_id, saved_by_user_id, saved_by_name, saved_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), id, msg.conversation_id, userId, profile.display_name, now);
    const saved = db.prepare('SELECT * FROM message_saved_states WHERE message_id = ?').get(id);
    broadcastToConversation(msg.conversation_id, 'message:saved', {
      messageId: id,
      conversationId: msg.conversation_id,
      saved_state: saved,
    });
    res.json({ ok: true });
  });

  router.delete('/messages/:id/save', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const msg = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(id) as
      | { conversation_id: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (!isMember(msg.conversation_id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    db.prepare('DELETE FROM message_saved_states WHERE message_id = ? AND saved_by_user_id = ?').run(id, userId);
    broadcastToConversation(msg.conversation_id, 'message:saved', {
      messageId: id,
      conversationId: msg.conversation_id,
      saved_state: null,
    });
    res.json({ ok: true });
  });

  router.post('/messages/:id/forward', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const { targetConversationId } = req.body as { targetConversationId?: string };
    if (!targetConversationId) {
      res.status(400).json({ error: 'targetConversationId required' });
      return;
    }
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const sourceConversationId = String(msg.conversation_id);
    if (!isMember(sourceConversationId, userId)) {
      res.status(403).json({ error: 'Not a member of the source conversation' });
      return;
    }
    if (!isMember(targetConversationId, userId)) {
      res.status(403).json({ error: 'Not a member of target' });
      return;
    }
    if (msg.is_deleted) {
      res.status(400).json({ error: 'Deleted messages cannot be forwarded' });
      return;
    }
    const targetConv = db.prepare('SELECT type FROM conversations WHERE id = ?').get(targetConversationId) as
      | { type: string }
      | undefined;
    if (targetConv?.type === 'direct') {
      const peerId = directPeerId(targetConversationId, userId);
      if (peerId && isBlockedBetween(userId, peerId)) {
        res.status(403).json({ error: 'You cannot message this user' });
        return;
      }
    }
    const sourceAttachments = db
      .prepare('SELECT * FROM message_attachments WHERE message_id = ? AND is_view_once = 0')
      .all(id) as Row[];
    if (!String(msg.content || '').trim() && sourceAttachments.length === 0) {
      res.status(400).json({ error: 'This message has no forwardable content' });
      return;
    }
    const now = new Date().toISOString();
    const newId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO messages
         (id, conversation_id, sender_id, reply_to_id, forwarded_from_id, content, message_type, is_edited, is_deleted, is_pinned, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, 0, 0, 0, NULL, ?, ?)`
    ).run(
      newId,
      targetConversationId,
      userId,
      id,
      String(msg.content),
      sourceAttachments.length > 0 ? String(msg.message_type) : 'text',
      now,
      now
    );
    for (const att of sourceAttachments) {
      db.prepare(
        `INSERT INTO message_attachments
           (id, message_id, media_asset_id, file_name, mime_type, file_size, url, duration_seconds, waveform_json, is_view_once, viewed_by_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', NULL, ?)`
      ).run(
        crypto.randomUUID() as string,
        newId as string,
        (att.media_asset_id ? String(att.media_asset_id) : null) as string | null,
        String(att.file_name) as string,
        String(att.mime_type) as string,
        (Number(att.file_size) || 0) as number,
        String(att.url) as string,
        (att.duration_seconds != null ? Number(att.duration_seconds) : null) as number | null,
        (att.waveform_json != null ? String(att.waveform_json) : null) as string | null,
        now as string
      );
    }
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, targetConversationId);
    db.prepare(
      'UPDATE conversation_members SET unread_count = unread_count + 1 WHERE conversation_id = ? AND user_id != ?'
    ).run(targetConversationId, userId);
    const hydrated = loadHydratedMessage(newId, userId);
    broadcastToConversation(targetConversationId, 'message:new', hydrated);
    res.json({ message: hydrated });
  });

  router.get('/saved-messages', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const rows = db
      .prepare(
        `SELECT m.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM message_saved_states ss
         JOIN messages m ON m.id = ss.message_id
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE ss.saved_by_user_id = ? AND m.is_deleted = 0
         ORDER BY ss.saved_at DESC`
      )
      .all(userId) as Row[];
    res.json({ messages: hydrateMessages(rows, userId) });
  });

  router.post('/attachments/:id/view-once', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const att = db.prepare('SELECT * FROM message_attachments WHERE id = ?').get(id) as Row | undefined;
    if (!att) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const msg = db
      .prepare('SELECT conversation_id, is_deleted FROM messages WHERE id = ?')
      .get(String(att.message_id)) as { conversation_id: string; is_deleted: number } | undefined;
    if (!msg || msg.is_deleted) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (!isMember(msg.conversation_id, userId)) {
      res.status(403).json({ error: 'Not a member' });
      return;
    }
    if (att.expires_at && String(att.expires_at) <= new Date().toISOString()) {
      res.status(410).json({ error: 'This attachment has expired' });
      return;
    }
    if (!att.is_view_once) {
      res.json({ url: String(att.url) });
      return;
    }
    let viewedBy: string[] = [];
    try {
      viewedBy = JSON.parse(String(att.viewed_by_json || '[]')) as string[];
    } catch {
      viewedBy = [];
    }
    if (viewedBy.includes(userId)) {
      res.status(403).json({ error: 'Already viewed' });
      return;
    }
    viewedBy.push(userId);
    db.prepare('UPDATE message_attachments SET viewed_by_json = ? WHERE id = ?').run(JSON.stringify(viewedBy), id);

    // The permanent asset URL would let the recipient reload the media after
    // it had been "viewed", so hand out a short-lived signed URL instead.
    const assetId = att.media_asset_id ? String(att.media_asset_id) : null;
    if (assetId) {
      const signed = signMediaUrl(assetId, id, userId);
      res.json({ url: signed.url, expires_at: signed.expiresAt });
      return;
    }
    res.json({ url: String(att.url) });
  });
}
