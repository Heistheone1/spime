import { db } from './db';
import type {
  ConversationMemberInfo,
  ConversationSummary,
  FollowRelationshipState,
  FollowUserListItem,
  MessageAttachment,
  MessageItem,
  MessageReaction,
  MessageSavedState,
  UserProfile,
} from '../src/lib/types';
import { sortConversations } from '../src/lib/messagingLogic';

export function sanitizeProfile(row: Record<string, unknown>, includeEmail = false): UserProfile {
  return {
    id: String(row.id),
    username: String(row.username),
    display_name: String(row.display_name),
    ...(includeEmail ? { email: String(row.email) } : {}),
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
    bio: String(row.bio || ''),
    role: (row.role === 'admin' ? 'admin' : 'user'),
    is_suspended: Boolean(row.is_suspended),
    email_verified: Boolean(row.email_verified),
    is_private: Boolean(row.is_private),
    online_status: (row.online_status as UserProfile['online_status']) || 'offline',
    last_seen: String(row.last_seen),
    created_at: String(row.created_at),
  };
}

export function getFollowCounts(userId: string): { followers_count: number; following_count: number } {
  const followersRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM follows f
       JOIN profiles p ON p.id = f.follower_id
       WHERE f.following_id = ? AND p.is_suspended = 0`
    )
    .get(userId) as { c: number } | undefined;

  const followingRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM follows f
       JOIN profiles p ON p.id = f.following_id
       WHERE f.follower_id = ? AND p.is_suspended = 0`
    )
    .get(userId) as { c: number } | undefined;

  return {
    followers_count: Number(followersRow?.c || 0),
    following_count: Number(followingRow?.c || 0),
  };
}

export function getFollowRelationship(viewerId: string, targetId: string): FollowRelationshipState {
  if (!viewerId || !targetId || viewerId === targetId) {
    return {
      is_following: false,
      is_followed_by: false,
      is_requested: false,
      has_incoming_request: false,
      incoming_request_id: null,
      is_mutual: false,
    };
  }

  const isFollowing = Boolean(
    db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(viewerId, targetId)
  );
  const isFollowedBy = Boolean(
    db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(targetId, viewerId)
  );
  const isRequested = Boolean(
    db
      .prepare("SELECT 1 FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
      .get(viewerId, targetId)
  );
  const incomingRow = db
    .prepare("SELECT id FROM follow_requests WHERE sender_id = ? AND receiver_id = ? AND status = 'pending'")
    .get(targetId, viewerId) as { id: string } | undefined;

  return {
    is_following: isFollowing,
    is_followed_by: isFollowedBy,
    is_requested: isRequested,
    has_incoming_request: Boolean(incomingRow),
    incoming_request_id: incomingRow ? String(incomingRow.id) : null,
    is_mutual: isFollowing && isFollowedBy,
  };
}

export function getMutualFollowers(
  viewerId: string,
  targetId: string,
  limit = 6
): { users: UserProfile[]; total: number } {
  if (!viewerId || !targetId || viewerId === targetId) {
    return { users: [], total: 0 };
  }

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM follows f_viewer
       JOIN follows f_target ON f_target.follower_id = f_viewer.following_id
       JOIN profiles p ON p.id = f_viewer.following_id
       WHERE f_viewer.follower_id = ?
         AND f_target.following_id = ?
         AND p.is_suspended = 0
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = ? AND b.blocked_id = p.id)
              OR (b.blocker_id = p.id AND b.blocked_id = ?)
         )`
    )
    .get(viewerId, targetId, viewerId, viewerId) as { c: number } | undefined;

  const rows = db
    .prepare(
      `SELECT p.*
       FROM follows f_viewer
       JOIN follows f_target ON f_target.follower_id = f_viewer.following_id
       JOIN profiles p ON p.id = f_viewer.following_id
       WHERE f_viewer.follower_id = ?
         AND f_target.following_id = ?
         AND p.is_suspended = 0
         AND NOT EXISTS (
           SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = ? AND b.blocked_id = p.id)
              OR (b.blocker_id = p.id AND b.blocked_id = ?)
         )
       ORDER BY f_target.created_at DESC
       LIMIT ?`
    )
    .all(viewerId, targetId, viewerId, viewerId, limit) as Array<Record<string, unknown>>;

  return {
    users: rows.map((r) => sanitizeProfile(r, false)),
    total: Number(totalRow?.c || 0),
  };
}

export function getFollowList(opts: {
  targetId: string;
  viewerId: string;
  kind: 'followers' | 'following';
  q?: string;
  limit?: number;
  offset?: number;
}): { items: FollowUserListItem[]; total: number; hasMore: boolean } {
  const search = (opts.q || '').trim().toLowerCase();
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  const offset = Math.max(0, opts.offset ?? 0);

  const joinClause =
    opts.kind === 'followers'
      ? 'JOIN profiles p ON p.id = f.follower_id WHERE f.following_id = ?'
      : 'JOIN profiles p ON p.id = f.following_id WHERE f.follower_id = ?';

  const baseWhere = `
    ${joinClause}
    AND p.is_suspended = 0
    AND NOT EXISTS (
      SELECT 1 FROM blocked_users b
      WHERE (b.blocker_id = ? AND b.blocked_id = p.id)
         OR (b.blocker_id = p.id AND b.blocked_id = ?)
    )
    AND (? = '' OR lower(p.username) LIKE ? OR lower(p.display_name) LIKE ?)
  `;

  const params = [opts.targetId, opts.viewerId, opts.viewerId, search, `%${search}%`, `%${search}%`];

  const totalRow = db
    .prepare(`SELECT COUNT(*) as c FROM follows f ${baseWhere}`)
    .get(...params) as { c: number } | undefined;

  const rows = db
    .prepare(
      `SELECT p.*, f.created_at as followed_at
       FROM follows f
       ${baseWhere}
       ORDER BY f.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as Array<Record<string, unknown>>;

  const total = Number(totalRow?.c || 0);
  const items: FollowUserListItem[] = rows.map((r) => {
    const uid = String(r.id);
    return {
      user: sanitizeProfile(r, false),
      followed_at: String(r.followed_at),
      follow_state: getFollowRelationship(opts.viewerId, uid),
    };
  });

  return {
    items,
    total,
    hasMore: offset + items.length < total,
  };
}

export function hydrateMessages(messageRows: Array<Record<string, unknown>>, viewerId: string): MessageItem[] {
  if (messageRows.length === 0) return [];
  const messageIds = messageRows.map((m) => String(m.id));
  const placeholders = messageIds.map(() => '?').join(',');

  const attachmentRows = db
    .prepare(`SELECT * FROM message_attachments WHERE message_id IN (${placeholders})`)
    .all(...messageIds) as Array<Record<string, unknown>>;

  const reactionRows = db
    .prepare(
      `SELECT r.*, p.username FROM message_reactions r
       LEFT JOIN profiles p ON p.id = r.user_id
       WHERE r.message_id IN (${placeholders})`
    )
    .all(...messageIds) as Array<Record<string, unknown>>;

  const savedRows = db
    .prepare(`SELECT * FROM message_saved_states WHERE message_id IN (${placeholders})`)
    .all(...messageIds) as Array<Record<string, unknown>>;

  const receiptRows = db
    .prepare(`SELECT * FROM message_receipts WHERE message_id IN (${placeholders})`)
    .all(...messageIds) as Array<Record<string, unknown>>;

  const replyIds = Array.from(
    new Set(messageRows.map((m) => m.reply_to_id).filter((id): id is string => Boolean(id)))
  );
  const replyMap = new Map<string, { id: string; sender_name: string; content: string; message_type: string }>();
  if (replyIds.length > 0) {
    const rPlaceholders = replyIds.map(() => '?').join(',');
    const rRows = db
      .prepare(
        `SELECT m.id, m.content, m.message_type, m.is_deleted, p.display_name
         FROM messages m LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.id IN (${rPlaceholders})`
      )
      .all(...replyIds) as Array<Record<string, unknown>>;
    for (const rr of rRows) {
      replyMap.set(String(rr.id), {
        id: String(rr.id),
        sender_name: String(rr.display_name || 'SPIME User'),
        content: rr.is_deleted ? 'Message deleted' : String(rr.content || ''),
        message_type: String(rr.message_type),
      });
    }
  }

  const attByMsg = new Map<string, MessageAttachment[]>();
  for (const a of attachmentRows) {
    const msgId = String(a.message_id);
    const list = attByMsg.get(msgId) || [];
    let waveform: number[] | null = null;
    try {
      waveform = a.waveform_json ? (JSON.parse(String(a.waveform_json)) as number[]) : null;
    } catch {
      waveform = null;
    }
    let viewedBy: string[] = [];
    try {
      viewedBy = a.viewed_by_json ? (JSON.parse(String(a.viewed_by_json)) as string[]) : [];
    } catch {
      viewedBy = [];
    }
    list.push({
      id: String(a.id),
      message_id: msgId,
      media_asset_id: a.media_asset_id ? String(a.media_asset_id) : null,
      file_name: String(a.file_name),
      mime_type: String(a.mime_type),
      file_size: Number(a.file_size || 0),
      url: String(a.url),
      duration_seconds: a.duration_seconds != null ? Number(a.duration_seconds) : null,
      waveform,
      is_view_once: Boolean(a.is_view_once),
      viewed_by: viewedBy,
      expires_at: a.expires_at ? String(a.expires_at) : null,
    });
    attByMsg.set(msgId, list);
  }

  const reactByMsg = new Map<string, MessageReaction[]>();
  for (const r of reactionRows) {
    const msgId = String(r.message_id);
    const list = reactByMsg.get(msgId) || [];
    list.push({
      id: String(r.id),
      message_id: msgId,
      user_id: String(r.user_id),
      emoji: String(r.emoji),
      username: r.username ? String(r.username) : undefined,
    });
    reactByMsg.set(msgId, list);
  }

  const savedByMsg = new Map<string, MessageSavedState>();
  for (const s of savedRows) {
    savedByMsg.set(String(s.message_id), {
      id: String(s.id),
      message_id: String(s.message_id),
      conversation_id: String(s.conversation_id),
      saved_by_user_id: String(s.saved_by_user_id),
      saved_by_name: String(s.saved_by_name),
      saved_at: String(s.saved_at),
    });
  }

  const receiptByMsg = new Map<string, 'sent' | 'delivered' | 'read'>();
  for (const rc of receiptRows) {
    const msgId = String(rc.message_id);
    const uid = String(rc.user_id);
    if (uid === viewerId) continue;
    const prev = receiptByMsg.get(msgId) || 'sent';
    const next = String(rc.status) as 'sent' | 'delivered' | 'read';
    if (next === 'read' || (next === 'delivered' && prev === 'sent')) {
      receiptByMsg.set(msgId, next);
    }
  }

  return messageRows.map((m) => {
    const id = String(m.id);
    const replyId = m.reply_to_id ? String(m.reply_to_id) : null;
    return {
      id,
      conversation_id: String(m.conversation_id),
      sender_id: m.sender_id ? String(m.sender_id) : null,
      sender_name: String(m.sender_name || (m.message_type === 'system' ? 'SPIME' : 'Former Member')),
      sender_username: String(m.sender_username || 'system'),
      sender_avatar: m.sender_avatar ? String(m.sender_avatar) : null,
      reply_to_id: replyId,
      reply_preview: replyId ? replyMap.get(replyId) || null : null,
      forwarded_from_id: m.forwarded_from_id ? String(m.forwarded_from_id) : null,
      content: m.is_deleted ? 'This message was deleted' : String(m.content || ''),
      message_type: String(m.message_type) as MessageItem['message_type'],
      is_edited: Boolean(m.is_edited),
      is_deleted: Boolean(m.is_deleted),
      is_pinned: Boolean(m.is_pinned),
      expires_at: m.expires_at ? String(m.expires_at) : null,
      created_at: String(m.created_at),
      updated_at: String(m.updated_at),
      attachments: m.is_deleted ? [] : (attByMsg.get(id) || []),
      reactions: m.is_deleted ? [] : (reactByMsg.get(id) || []),
      saved_state: savedByMsg.get(id) || null,
      receipt_status: receiptByMsg.get(id) || 'sent',
    };
  });
}

export function getUserConversations(userId: string): ConversationSummary[] {
  const convRows = db
    .prepare(
      `SELECT c.*, cm.is_pinned, cm.is_muted, cm.is_archived, cm.unread_count, cm.draft_text,
              COALESCE(es.duration_seconds, 0) as expiration_seconds
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id = c.id
       LEFT JOIN message_expiration_settings es ON es.conversation_id = c.id
       WHERE cm.user_id = ?`
    )
    .all(userId) as Array<Record<string, unknown>>;

  const summaries: ConversationSummary[] = [];

  for (const c of convRows) {
    const convId = String(c.id);
    const memberRows = db
      .prepare(
        `SELECT cm.role, p.id as user_id, p.username, p.display_name, p.avatar_url, p.bio, p.online_status, p.last_seen,
                ps.online_visibility, ps.last_seen_visibility, ps.avatar_visibility, ps.bio_visibility
         FROM conversation_members cm
         JOIN profiles p ON p.id = cm.user_id
         LEFT JOIN privacy_settings ps ON ps.user_id = p.id
         WHERE cm.conversation_id = ?`
      )
      .all(convId) as Array<Record<string, unknown>>;

    const members: ConversationMemberInfo[] = memberRows.map((mr) => {
      const isSelf = String(mr.user_id) === userId;
      const hideOnline = !isSelf && mr.online_visibility === 'nobody';
      const hideLastSeen = !isSelf && mr.last_seen_visibility === 'nobody';
      const hideAvatar = !isSelf && mr.avatar_visibility === 'nobody';
      const hideBio = !isSelf && mr.bio_visibility === 'nobody';
      return {
        user_id: String(mr.user_id),
        username: String(mr.username),
        display_name: String(mr.display_name),
        avatar_url: hideAvatar ? null : (mr.avatar_url ? String(mr.avatar_url) : null),
        bio: hideBio ? '' : String(mr.bio || ''),
        role: (mr.role as 'owner' | 'admin' | 'member') || 'member',
        online_status: hideOnline ? 'offline' : ((mr.online_status as ConversationMemberInfo['online_status']) || 'offline'),
        last_seen: hideLastSeen ? '' : String(mr.last_seen),
      };
    });

    const peerUser =
      c.type === 'direct'
        ? members.find((m) => m.user_id !== userId) || members[0] || null
        : null;

    const lastMsg = db
      .prepare(
        `SELECT m.content, m.message_type, m.is_deleted, m.created_at, p.display_name as sender_name
         FROM messages m
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.conversation_id = ?
         ORDER BY m.created_at DESC
         LIMIT 1`
      )
      .get(convId) as Record<string, unknown> | undefined;

    let preview = 'No messages yet';
    if (lastMsg) {
      if (lastMsg.is_deleted) {
        preview = 'Message deleted';
      } else if (lastMsg.message_type === 'image') {
        preview = 'Photo attachment';
      } else if (lastMsg.message_type === 'video') {
        preview = 'Video attachment';
      } else if (lastMsg.message_type === 'voice') {
        preview = 'Voice message';
      } else if (lastMsg.message_type === 'file') {
        preview = 'Document attachment';
      } else {
        preview = String(lastMsg.content || '');
      }
    }

    summaries.push({
      id: convId,
      type: c.type === 'group' ? 'group' : 'direct',
      name: c.type === 'group' ? String(c.name || 'Untitled Group') : (peerUser?.display_name || 'Private Chat'),
      description: String(c.description || ''),
      avatar_url: c.type === 'group' ? (c.avatar_url ? String(c.avatar_url) : null) : (peerUser?.avatar_url || null),
      is_pinned: Boolean(c.is_pinned),
      is_muted: Boolean(c.is_muted),
      is_archived: Boolean(c.is_archived),
      unread_count: Number(c.unread_count || 0),
      draft_text: String(c.draft_text || ''),
      expiration_seconds: Number(c.expiration_seconds || 0),
      last_message_preview: preview,
      last_message_at: lastMsg ? String(lastMsg.created_at) : String(c.updated_at),
      last_message_sender_name: lastMsg?.sender_name ? String(lastMsg.sender_name) : null,
      peer_user: peerUser,
      members,
      updated_at: String(c.updated_at),
    });
  }

  return sortConversations(summaries);
}
