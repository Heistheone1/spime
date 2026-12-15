import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { db } from '../db';
import { hydrateMessages, sanitizeProfile } from '../queries';
import { broadcastToUsers, broadcastToConversation } from '../realtime';
import {
  UPLOAD_DIR,
  resolveSafeUploadPath,
  signMediaUrl,
  verifyMediaSignature,
} from '../security';

type Row = Record<string, unknown>;
type SqlValue = string | number | null;

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const ALLOWED_UPLOAD_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/zip',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
]);

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 },
});

function normalizeMime(raw: string): string {
  return (raw || '').split(';')[0].trim().toLowerCase();
}

function isMember(conversationId: string, userId: string): boolean {
  return Boolean(
    db
      .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, userId)
  );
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

function conversationMemberIds(conversationId: string): string[] {
  return (
    db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
      .all(conversationId) as Array<{ user_id: string }>
  ).map((r) => r.user_id);
}

function notifyUser(params: {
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

// ── CALLS ─────────────────────────────────────────────────────────────────────

function normalizeCall(row: Row): Row {
  return {
    ...row,
    duration_seconds: Number(row.duration_seconds || 0),
  };
}

export function addCallRoutes(router: express.Router, requireAuth: express.RequestHandler): void {
  router.get('/calls', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const rows = db
      .prepare(
        `SELECT c.*,
                p.display_name as peer_name, p.username as peer_username, p.avatar_url as peer_avatar,
                CASE WHEN c.caller_id = ? THEN 'outgoing' ELSE 'incoming' END as direction
         FROM calls c
         LEFT JOIN profiles p ON p.id = CASE WHEN c.caller_id = ? THEN c.callee_id ELSE c.caller_id END
         WHERE c.caller_id = ? OR c.callee_id = ?
         ORDER BY c.created_at DESC LIMIT 50`
      )
      .all(userId, userId, userId, userId) as Row[];
    res.json({ calls: rows.map(normalizeCall) });
  });

  router.post('/calls/initiate', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { conversationId, calleeId, callType } = req.body as {
      conversationId?: string;
      calleeId?: string | null;
      callType?: 'audio' | 'video';
    };
    const type = callType === 'video' ? 'video' : 'audio';

    let resolvedConversationId: string | null = conversationId || null;
    if (resolvedConversationId) {
      if (!isMember(resolvedConversationId, userId)) {
        res.status(403).json({ error: 'You are not a member of this conversation' });
        return;
      }
    }

    let resolvedCallee = calleeId || null;
    if (!resolvedCallee && resolvedConversationId) {
      const conv = db
        .prepare('SELECT type FROM conversations WHERE id = ?')
        .get(resolvedConversationId) as { type: string } | undefined;
      if (conv?.type === 'direct') {
        resolvedCallee = directPeerId(resolvedConversationId, userId);
      }
    }
    if (resolvedCallee) {
      if (resolvedCallee === userId) {
        res.status(400).json({ error: 'You cannot call yourself' });
        return;
      }
      const callee = db
        .prepare('SELECT id, is_suspended FROM profiles WHERE id = ?')
        .get(resolvedCallee) as { id: string; is_suspended: number } | undefined;
      if (!callee || callee.is_suspended) {
        res.status(404).json({ error: 'The person you are calling is unavailable' });
        return;
      }
      if (isBlockedBetween(userId, resolvedCallee)) {
        res.status(403).json({ error: 'You cannot call this user' });
        return;
      }
    } else if (!resolvedConversationId) {
      res.status(400).json({ error: 'conversationId or calleeId required' });
      return;
    }

    const callId = crypto.randomUUID();
    const roomName = `spime-${callId}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO calls
         (id, conversation_id, caller_id, callee_id, call_type, status, room_name, started_at, ended_at, duration_seconds, created_at)
       VALUES (?, ?, ?, ?, ?, 'ringing', ?, NULL, NULL, 0, ?)`
    ).run(callId, resolvedConversationId, userId, resolvedCallee, type, roomName, now);

    const addParticipant = db.prepare(
      `INSERT OR REPLACE INTO call_participants (id, call_id, user_id, joined_at, left_at, status)
       VALUES (?, ?, ?, ?, NULL, ?)`
    );
    addParticipant.run(crypto.randomUUID(), callId, userId, now, 'joined');
    if (resolvedCallee) {
      addParticipant.run(crypto.randomUUID(), callId, resolvedCallee, null, 'invited');
    }

    const caller = sanitizeProfile(db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Row);
    const payload = {
      callId,
      conversationId: resolvedConversationId,
      roomName,
      callType: type,
      callerId: userId,
      callerName: caller.display_name,
      callerUsername: caller.username,
      callerAvatar: caller.avatar_url,
    };

    if (resolvedConversationId) {
      const audience = conversationMemberIds(resolvedConversationId).filter((id) => id !== userId);
      broadcastToUsers(audience, 'call:incoming', payload);
    } else if (resolvedCallee) {
      broadcastToUsers([resolvedCallee], 'call:incoming', payload);
    }

    res.json({
      call: {
        id: callId,
        room_name: roomName,
        call_type: type,
        conversation_id: resolvedConversationId,
        callee_id: resolvedCallee,
      },
    });
  });

  const respondToCall: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const requested = (req.body as { action?: 'accept' | 'reject' }).action;
    const fallback: 'accept' | 'reject' = req.path.endsWith('/accept') ? 'accept' : 'reject';
    const action = requested === 'accept' || requested === 'reject' ? requested : fallback;

    const call = db.prepare('SELECT * FROM calls WHERE id = ?').get(id) as Row | undefined;
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    if (String(call.caller_id) !== userId && String(call.callee_id) !== userId) {
      res.status(403).json({ error: 'Not a participant in this call' });
      return;
    }
    if (String(call.caller_id) === userId) {
      res.status(403).json({ error: 'Only the recipient can answer this call' });
      return;
    }
    if (String(call.status) !== 'ringing') {
      res.status(409).json({ error: 'This call is no longer ringing' });
      return;
    }

    const now = new Date().toISOString();
    if (action === 'accept') {
      db.prepare("UPDATE calls SET status = 'active', started_at = ? WHERE id = ?").run(now, id);
      db.prepare(
        `INSERT INTO call_participants (id, call_id, user_id, joined_at, left_at, status)
         VALUES (?, ?, ?, ?, NULL, 'joined')
         ON CONFLICT (call_id, user_id) DO UPDATE SET
          joined_at = EXCLUDED.joined_at,
          left_at = EXCLUDED.left_at,
          status = EXCLUDED.status`
      ).run(crypto.randomUUID(), id, userId, now);
      broadcastToUsers([String(call.caller_id)], 'call:accepted', {
        callId: id,
        roomName: call.room_name,
        startedAt: now,
        answeredBy: userId,
      });
      res.json({ ok: true, status: 'active' });
      return;
    }

    const wasActive = String(call.status) === 'active';
    db.prepare("UPDATE calls SET status = ?, ended_at = ? WHERE id = ?").run(
      wasActive ? 'ended' : 'rejected',
      now,
      id
    );
    const peerId = String(call.caller_id) === userId ? call.callee_id : call.caller_id;
    if (peerId) {
      broadcastToUsers([String(peerId)], 'call:rejected', { callId: id, roomName: call.room_name });
    }
    res.json({ ok: true, status: wasActive ? 'ended' : 'rejected' });
  };

  router.post('/calls/:id/respond', requireAuth, respondToCall);
  router.post('/calls/:id/accept', requireAuth, respondToCall);
  router.post('/calls/:id/reject', requireAuth, respondToCall);

  router.post('/calls/:id/end', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const call = db.prepare('SELECT * FROM calls WHERE id = ?').get(id) as Row | undefined;
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    if (String(call.caller_id) !== userId && String(call.callee_id) !== userId) {
      res.status(403).json({ error: 'Not a participant in this call' });
      return;
    }
    if (['ended', 'rejected', 'missed'].includes(String(call.status))) {
      res.json({ ok: true, status: call.status });
      return;
    }
    const now = new Date().toISOString();
    const started = call.started_at ? new Date(String(call.started_at)).getTime() : Date.now();
    const duration = Math.max(0, Math.round((Date.now() - started) / 1000));
    db.prepare("UPDATE calls SET status = 'ended', ended_at = ?, duration_seconds = ? WHERE id = ?").run(
      now,
      duration,
      id
    );
    db.prepare(
      "UPDATE call_participants SET left_at = ?, status = 'left' WHERE call_id = ? AND user_id = ?"
    ).run(now, id, userId);
    const peerId = String(call.caller_id) === userId ? call.callee_id : call.caller_id;
    if (peerId) {
      broadcastToUsers([String(peerId)], 'call:ended', { callId: id, roomName: call.room_name, durationSeconds: duration });
    }
    res.json({ ok: true, status: 'ended', duration_seconds: duration });
  });

  const issueCallToken: express.RequestHandler = async (req, res) => {
    const userId = (req as any).userId as string;
    const source = { ...(req.query as Record<string, unknown>), ...(req.body as Record<string, unknown>) };
    const roomName = String(source.roomName || source.room_name || '');
    const conversationId = source.conversationId ? String(source.conversationId) : null;
    if (!roomName) {
      res.status(400).json({ error: 'roomName required' });
      return;
    }

    const call = db
      .prepare('SELECT * FROM calls WHERE room_name = ? ORDER BY created_at DESC LIMIT 1')
      .get(roomName) as Row | undefined;
    const allowedByCall = Boolean(
      call &&
        (String(call.caller_id) === userId ||
          String(call.callee_id) === userId ||
          (call.conversation_id ? isMember(String(call.conversation_id), userId) : false))
    );
    const allowedByConversation = Boolean(conversationId && isMember(conversationId, userId));
    if (!allowedByCall && !allowedByConversation) {
      res.status(403).json({ error: 'You are not allowed to join this call' });
      return;
    }

    const iceServers: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302'] }];
    if (process.env.TURN_URL) {
      iceServers.push({
        urls: [process.env.TURN_URL],
        username: process.env.TURN_USERNAME || undefined,
        credential: process.env.TURN_CREDENTIAL || undefined,
      });
    }

    const livekitUrl = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const livekitConfigured = Boolean(livekitUrl && apiKey && apiSecret);

    if (livekitConfigured) {
      try {
        const { AccessToken } = await import('livekit-server-sdk');
        const profile = sanitizeProfile(
          db.prepare('SELECT * FROM profiles WHERE id = ?').get(userId) as Row
        );
        const at = new AccessToken(apiKey!, apiSecret!, {
          identity: userId,
          name: profile.display_name,
          ttl: '2h',
        });
        at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true });
        const token = await at.toJwt();
        res.json({ mode: 'livekit', livekitConfigured, url: livekitUrl, token, iceServers });
        return;
      } catch (err) {
        // A bad/rotated LiveKit secret must not break calling: fall back to the
        // peer-to-peer implementation and surface the configuration warning.
        console.error('[livekit token]', err);
      }
    }

    res.json({ mode: 'webrtc', livekitConfigured, iceServers });
  };

  router.get('/calls/token', requireAuth, issueCallToken);
  router.post('/calls/token', requireAuth, issueCallToken);
}

// ── NOTIFICATIONS ─────────────────────────────────────────────────────────────

export function addNotificationRoutes(router: express.Router, requireAuth: express.RequestHandler): void {
  router.get('/notifications', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const rows = db
      .prepare(
        `SELECT n.*, p.username as actor_username, p.display_name as actor_display_name, p.avatar_url as actor_avatar_url
         FROM notifications n LEFT JOIN profiles p ON p.id = n.actor_id
         WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 100`
      )
      .all(userId) as Row[];
    res.json({
      notifications: rows.map((r) => ({
        id: r.id,
        user_id: r.user_id,
        type: r.type,
        title: r.title,
        body: r.body,
        link_url: r.link_url,
        is_read: Boolean(r.is_read),
        created_at: r.created_at,
        actor_id: r.actor_id,
        actor: r.actor_id
          ? {
              id: r.actor_id,
              username: r.actor_username,
              display_name: r.actor_display_name,
              avatar_url: r.actor_avatar_url,
            }
          : null,
      })),
    });
  });

  router.get('/notifications/unread-count', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const row = db
      .prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(userId) as { c: number };
    res.json({ count: Number(row.c || 0) });
  });

  router.post('/notifications/read-all', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
    res.json({ ok: true });
  });

  const markRead: express.RequestHandler = (req, res) => {
    const userId = (req as any).userId as string;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
      req.params.id,
      userId
    );
    res.json({ ok: true });
  };
  router.patch('/notifications/:id/read', requireAuth, markRead);
  router.post('/notifications/:id/read', requireAuth, markRead);
}

// ── MEDIA ─────────────────────────────────────────────────────────────────────

function pickExtension(fileName: string, mime: string): string {
  const ext = path.extname(fileName || '').toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/.test(ext)) return ext;
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'audio/webm': '.webm',
    'audio/ogg': '.ogg',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    'application/zip': '.zip',
  };
  return map[mime] || '';
}

function attachmentRowsForAsset(assetId: string): Row[] {
  return db
    .prepare(
      `SELECT att.*, m.conversation_id, m.sender_id, m.is_deleted
       FROM message_attachments att
       JOIN messages m ON m.id = att.message_id
       WHERE att.media_asset_id = ?`
    )
    .all(assetId) as Row[];
}

export function addMediaRoutes(router: express.Router, requireAuth: express.RequestHandler): void {
  router.post('/media/upload', requireAuth, upload.single('file'), (req, res) => {
    const userId = (req as any).userId as string;
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    const cleanup = () => {
      try {
        fs.unlinkSync(req.file!.path);
      } catch {
        /* ignore */
      }
    };

    const mime = normalizeMime(req.file.mimetype);
    if (!ALLOWED_UPLOAD_MIME.has(mime)) {
      cleanup();
      res.status(415).json({ error: `Unsupported file type (${mime || 'unknown'}).` });
      return;
    }
    if (req.file.size <= 0) {
      cleanup();
      res.status(400).json({ error: 'File cannot be empty.' });
      return;
    }
    if (req.file.size > MAX_ATTACHMENT_BYTES) {
      cleanup();
      res.status(413).json({ error: 'File exceeds the 25 MB limit.' });
      return;
    }

    const now = new Date().toISOString();
    const assetId = crypto.randomUUID();
    const accessToken = crypto.randomBytes(16).toString('hex');
    const storageName = `${assetId}${pickExtension(req.file.originalname, mime)}`;
    const destPath = path.join(UPLOAD_DIR, storageName);
    try {
      fs.renameSync(req.file.path, destPath);
    } catch (err) {
      console.error('[media upload]', err);
      cleanup();
      res.status(500).json({ error: 'Unable to store uploaded file' });
      return;
    }

    db.prepare(
      `INSERT INTO media_assets
         (id, owner_id, storage_path, original_name, mime_type, file_size, is_private, access_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      assetId,
      userId,
      storageName,
      String(req.file.originalname || 'Attachment'),
      mime,
      req.file.size,
      accessToken,
      now
    );

    res.json({
      media_asset_id: assetId,
      file_name: String(req.file.originalname || 'Attachment'),
      mime_type: mime,
      file_size: req.file.size,
      url: `/api/media/${assetId}`,
    });
  });

  router.get('/media-library', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const type = String(req.query.type || '');
    const conversationFilter = req.query.conversationId ? String(req.query.conversationId) : null;

    let mimeFilter = '';
    if (type === 'images' || type === 'photos') mimeFilter = "AND att.mime_type LIKE 'image/%'";
    else if (type === 'videos') mimeFilter = "AND att.mime_type LIKE 'video/%'";
    else if (type === 'audio' || type === 'voice') mimeFilter = "AND att.mime_type LIKE 'audio/%'";
    else if (type === 'documents') {
      mimeFilter =
        "AND att.mime_type NOT LIKE 'image/%' AND att.mime_type NOT LIKE 'video/%' AND att.mime_type NOT LIKE 'audio/%'";
    }

    const convParams: SqlValue[] = [userId, userId];
    let convFilter = '';
    if (conversationFilter) {
      convFilter = 'AND c.id = ?';
      convParams.push(conversationFilter);
    }

    const attachmentRows =
      type === 'links'
        ? []
        : (db
            .prepare(
              `SELECT att.*, m.id as message_id, m.created_at as message_created_at, m.sender_id,
                      c.id as conv_id, c.type as conv_type, c.name as conv_name,
                      sender.display_name as sender_name,
                      (SELECT peer.display_name
                       FROM conversation_members cm2
                       JOIN profiles peer ON peer.id = cm2.user_id
                       WHERE cm2.conversation_id = c.id AND cm2.user_id != ?
                       LIMIT 1) as peer_name
               FROM message_attachments att
               JOIN messages m ON m.id = att.message_id
               JOIN conversations c ON c.id = m.conversation_id
               JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
               LEFT JOIN profiles sender ON sender.id = m.sender_id
               WHERE m.is_deleted = 0 AND att.is_view_once = 0
                 AND (att.expires_at IS NULL OR att.expires_at > ?)
                 ${mimeFilter} ${convFilter}
               ORDER BY att.created_at DESC
               LIMIT 300`
            )
            .all(convParams[0], convParams[1], new Date().toISOString(), ...convParams.slice(2)) as Row[]);

    const items = attachmentRows.map((r) => {
      let waveform: number[] | null = null;
      if (r.waveform_json) {
        try {
          waveform = JSON.parse(String(r.waveform_json)) as number[];
        } catch {
          waveform = null;
        }
      }
      const convType = String(r.conv_type);
      return {
        id: String(r.id),
        message_id: String(r.message_id),
        conversation_id: String(r.conv_id),
        conversation_name:
          convType === 'group' ? String(r.conv_name || 'Group conversation') : String(r.peer_name || 'Direct message'),
        conversation_type: convType,
        sender_id: r.sender_id ? String(r.sender_id) : null,
        sender_name: String(r.sender_name || 'Former member'),
        file_name: String(r.file_name),
        mime_type: String(r.mime_type),
        file_size: Number(r.file_size || 0),
        url: String(r.url),
        duration_seconds: r.duration_seconds != null ? Number(r.duration_seconds) : null,
        waveform,
        created_at: String(r.message_created_at || r.created_at),
      };
    });

    let links: Row[] = [];
    if (!type || type === 'all' || type === 'links') {
      const messageRows = db
        .prepare(
          `SELECT m.id as message_id, m.content, m.created_at, m.sender_id,
                  c.id as conv_id, c.type as conv_type, c.name as conv_name,
                  sender.display_name as sender_name,
                  (SELECT peer.display_name
                   FROM conversation_members cm2
                   JOIN profiles peer ON peer.id = cm2.user_id
                   WHERE cm2.conversation_id = c.id AND cm2.user_id != ?
                   LIMIT 1) as peer_name
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
           JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
           LEFT JOIN profiles sender ON sender.id = m.sender_id
           WHERE m.is_deleted = 0 AND m.content LIKE '%http%'
             ${conversationFilter ? 'AND c.id = ?' : ''}
           ORDER BY m.created_at DESC
           LIMIT 300`
        )
        .all(...(conversationFilter ? [userId, userId, conversationFilter] : [userId, userId])) as Row[];

      const urlPattern = /https?:\/\/[^\s<>"']+/gi;
      for (const m of messageRows) {
        const found = String(m.content || '').match(urlPattern) || [];
        const urls = Array.from(
          new Set(found.map((u) => u.replace(/[.,;:!?)\]}]+$/, '')))
        ).filter(Boolean);
        if (urls.length === 0) continue;
        const convType = String(m.conv_type);
        links.push({
          message_id: String(m.message_id),
          conversation_id: String(m.conv_id),
          conversation_name:
            convType === 'group' ? String(m.conv_name || 'Group conversation') : String(m.peer_name || 'Direct message'),
          conversation_type: convType,
          sender_name: String(m.sender_name || 'Former member'),
          content: String(m.content || ''),
          created_at: String(m.created_at),
          urls,
        });
      }
    }

    res.json({ items, links });
  });

  router.get('/media/:assetId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { assetId } = req.params;
    const asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(assetId) as Row | undefined;
    if (!asset) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    const isOwner = String(asset.owner_id) === userId;
    const attachments = attachmentRowsForAsset(assetId);
    const shared = attachments.filter(
      (a) => a.conversation_id && isMember(String(a.conversation_id), userId) && !a.is_deleted
    );
    const nonViewOnce = shared.filter((a) => !a.is_view_once);
    const senderOwns = shared.some((a) => String(a.sender_id) === userId);

    let signedViewOnce = false;
    let viewOnceOnly = shared.length > 0 && nonViewOnce.length === 0;
    if (viewOnceOnly && !isOwner && !senderOwns) {
      const attParam = String(req.query.att || '');
      const exp = Number(req.query.exp || 0);
      const sig = String(req.query.sig || '');
      signedViewOnce = Boolean(
        attParam &&
          exp &&
          sig &&
          shared.some((a) => String(a.id) === attParam && Boolean(a.is_view_once)) &&
          verifyMediaSignature(assetId, attParam, userId, exp, sig)
      );
    }

    if (!isOwner && shared.length === 0) {
      res.status(403).json({ error: 'You do not have access to this file' });
      return;
    }
    if (viewOnceOnly && !isOwner && !senderOwns && !signedViewOnce) {
      res.status(403).json({ error: 'This view-once attachment must be opened from the conversation' });
      return;
    }

    const storagePath = resolveSafeUploadPath(String(asset.storage_path));
    if (!storagePath || !fs.existsSync(storagePath)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    const mime = normalizeMime(String(asset.mime_type));
    const inlineSafe =
      mime.startsWith('image/') ||
      mime.startsWith('video/') ||
      mime.startsWith('audio/') ||
      mime === 'application/pdf' ||
      mime === 'text/plain';
    const servedMime = inlineSafe ? mime : 'application/octet-stream';
    const fileName = String(asset.original_name || 'file').replace(/["\\\r\n]/g, '_');

    res.setHeader('Content-Type', servedMime);
    res.setHeader(
      'Content-Disposition',
      `${inlineSafe ? 'inline' : 'attachment'}; filename="${fileName}"`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', viewOnceOnly ? 'private, no-store' : 'private, max-age=3600');

    const stat = fs.statSync(storagePath);
    const range = req.headers.range;
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      const [rawStart, rawEnd] = range.replace('bytes=', '').split('-');
      const start = rawStart ? Number(rawStart) : 0;
      const end = rawEnd ? Math.min(Number(rawEnd), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${stat.size}`);
        res.end();
        return;
      }
      res.status(206);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(storagePath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(storagePath).pipe(res);
  });
}

// ── SPACES ────────────────────────────────────────────────────────────────────

function spaceRole(spaceId: string, userId: string): string | null {
  const row = db
    .prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?')
    .get(spaceId, userId) as { role: string } | undefined;
  return row?.role ?? null;
}

function spaceMemberIds(spaceId: string): string[] {
  return (
    db.prepare('SELECT user_id FROM space_members WHERE space_id = ?').all(spaceId) as Array<{
      user_id: string;
    }>
  ).map((r) => r.user_id);
}

function normalizeSpace(row: Row): Row {
  return {
    ...row,
    is_private: Boolean(row.is_private),
    is_discoverable: Boolean(row.is_discoverable),
    members_count: Number(row.members_count || 0),
    my_role: row.my_role || null,
  };
}

function normalizeChannel(row: Row): Row {
  return {
    ...row,
    is_private: Boolean(row.is_private),
    position: Number(row.position || 0),
  };
}

function spaceMessageShape(row: Row, spaceId: string, channelId: string): Row {
  return {
    id: row.id,
    conversation_id: channelId,
    space_id: spaceId,
    channel_id: channelId,
    sender_id: row.sender_id || null,
    sender_name: row.sender_name || 'Former member',
    sender_username: row.sender_username || 'member',
    sender_avatar: row.sender_avatar || null,
    reply_to_id: null,
    reply_preview: null,
    forwarded_from_id: null,
    content: row.is_deleted ? 'This message was deleted' : row.content || '',
    message_type: row.message_type || 'text',
    is_edited: false,
    is_deleted: Boolean(row.is_deleted),
    is_pinned: false,
    expires_at: null,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
    attachments: [],
    reactions: [],
    saved_state: null,
    receipt_status: 'sent',
  };
}

export function addSpaceRoutes(router: express.Router, requireAuth: express.RequestHandler): void {
  router.get('/spaces', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const rows = db
      .prepare(
        `SELECT s.*, sm.role as my_role,
                (SELECT COUNT(*) FROM space_members WHERE space_id = s.id) as members_count
         FROM spaces s
         JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = ?
         ORDER BY s.created_at DESC`
      )
      .all(userId) as Row[];
    res.json({ spaces: rows.map(normalizeSpace) });
  });

  router.get('/spaces/discover', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const rows = db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM space_members WHERE space_id = s.id) as members_count,
                (SELECT role FROM space_members WHERE space_id = s.id AND user_id = ?) as my_role
         FROM spaces s
         WHERE s.is_private = 0 AND s.is_discoverable = 1
         ORDER BY members_count DESC, s.created_at DESC
         LIMIT 30`
      )
      .all(userId) as Row[];
    res.json({
      spaces: rows.map((r) => ({ ...normalizeSpace(r), is_member: Boolean(r.my_role) })),
    });
  });

  router.post('/spaces', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { name, slug, description, category, is_private } = req.body as Record<string, unknown>;
    const trimmedName = String(name || '').trim();
    if (!trimmedName) {
      res.status(400).json({ error: 'Space name is required' });
      return;
    }
    const baseSlug = String(slug || trimmedName)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    if (!baseSlug) {
      res.status(400).json({ error: 'A valid space slug is required' });
      return;
    }
    const existing = db.prepare('SELECT id FROM spaces WHERE slug = ?').get(baseSlug);
    if (existing) {
      res.status(409).json({ error: 'That space slug is already taken. Choose another.' });
      return;
    }

    const now = new Date().toISOString();
    const spaceId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO spaces
         (id, name, slug, description, avatar_url, cover_url, category, is_private, is_discoverable,
          default_language, welcome_message, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, 'en', '', ?, ?, ?)`
    ).run(
      spaceId,
      trimmedName.slice(0, 80),
      baseSlug,
      String(description || '').slice(0, 500),
      String(category || 'community').slice(0, 40),
      is_private ? 1 : 0,
      is_private ? 0 : 1,
      userId,
      now,
      now
    );
    db.prepare(
      `INSERT INTO space_members (id, space_id, user_id, role, joined_at) VALUES (?, ?, ?, 'owner', ?)`
    ).run(crypto.randomUUID(), spaceId, userId, now);
    const sectionId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO space_sections (id, space_id, name, position, created_at) VALUES (?, ?, 'General', 0, ?)`
    ).run(sectionId, spaceId, now);
    db.prepare(
      `INSERT INTO space_channels
         (id, space_id, section_id, name, topic, channel_type, is_private, position, created_at)
       VALUES (?, ?, ?, 'general', 'General discussion', 'text', 0, 0, ?)`
    ).run(crypto.randomUUID(), spaceId, sectionId, now);

    const space = db.prepare('SELECT * FROM spaces WHERE id = ?').get(spaceId) as Row;
    res.json({ space: normalizeSpace({ ...space, my_role: 'owner', members_count: 1 }) });
  });

  router.get('/spaces/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = spaceRole(id, userId);
    const space = db.prepare('SELECT * FROM spaces WHERE id = ?').get(id) as Row | undefined;
    if (!space) {
      res.status(404).json({ error: 'Space not found' });
      return;
    }
    if (space.is_private && !role) {
      res.status(403).json({ error: 'This space is private' });
      return;
    }
    const members = db
      .prepare(
        `SELECT sm.role, sm.joined_at, p.id as user_id, p.username, p.display_name, p.avatar_url,
                p.online_status, p.last_seen
         FROM space_members sm JOIN profiles p ON p.id = sm.user_id
         WHERE sm.space_id = ? AND p.is_suspended = 0
         ORDER BY CASE sm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'moderator' THEN 2 ELSE 3 END,
                  sm.joined_at ASC`
      )
      .all(id) as Row[];
    const sections = db
      .prepare('SELECT * FROM space_sections WHERE space_id = ? ORDER BY position ASC')
      .all(id) as Row[];
    const channels = db
      .prepare('SELECT * FROM space_channels WHERE space_id = ? ORDER BY position ASC')
      .all(id) as Row[];
    const memberCount = members.length;
    res.json({
      space: normalizeSpace({ ...space, my_role: role, members_count: memberCount }),
      members: members.map((m) => ({
        ...m,
        user_id: String(m.user_id),
        is_private: Boolean(m.is_private),
      })),
      sections: sections.map((s) => ({ ...s, position: Number(s.position || 0) })),
      channels: channels.map(normalizeChannel),
    });
  });

  router.post('/spaces/:id/join', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const space = db.prepare('SELECT * FROM spaces WHERE id = ?').get(id) as Row | undefined;
    if (!space) {
      res.status(404).json({ error: 'Space not found' });
      return;
    }
    if (space.is_private) {
      res.status(403).json({ error: 'Private spaces require an invitation' });
      return;
    }
    const now = new Date().toISOString();
    const inserted = db
      .prepare(
        `INSERT OR IGNORE INTO space_members (id, space_id, user_id, role, joined_at)
         VALUES (?, ?, ?, 'member', ?)`
      )
      .run(crypto.randomUUID(), id, userId, now);
    if (inserted.changes > 0) {
      broadcastToUsers(spaceMemberIds(id), 'space:member_joined', {
        spaceId: id,
        userId,
      });
    }
    res.json({ ok: true, joined: inserted.changes > 0 });
  });

  router.post('/spaces/:id/members', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = spaceRole(id, userId);
    if (!role || role === 'member') {
      res.status(403).json({ error: 'Only space admins can invite members' });
      return;
    }
    const { userIds, userId: singleUserId } = req.body as {
      userIds?: string[];
      userId?: string;
    };
    const ids = Array.from(new Set([...(userIds || []), ...(singleUserId ? [singleUserId] : [])])).filter(
      Boolean
    );
    if (ids.length === 0) {
      res.status(400).json({ error: 'userIds required' });
      return;
    }
    const now = new Date().toISOString();
    const added: string[] = [];
    for (const memberId of ids) {
      if (memberId === userId) continue;
      const profile = db
        .prepare('SELECT id, is_suspended FROM profiles WHERE id = ?')
        .get(memberId) as { id: string; is_suspended: number } | undefined;
      if (!profile || profile.is_suspended) continue;
      const inserted = db
        .prepare(
          `INSERT OR IGNORE INTO space_members (id, space_id, user_id, role, joined_at)
           VALUES (?, ?, ?, 'member', ?)`
        )
        .run(crypto.randomUUID(), id, memberId, now);
      if (inserted.changes > 0) {
        added.push(memberId);
        notifyUser({
          userId: memberId,
          actorId: userId,
          type: 'space_invite',
          title: 'Added to a Space',
          body: 'You were added to a SPIME Space.',
          linkUrl: `/app/spaces/${id}`,
        });
      }
    }
    if (added.length > 0) {
      broadcastToUsers(spaceMemberIds(id), 'space:members_changed', { spaceId: id, added });
      broadcastToUsers(added, 'space:joined', { spaceId: id });
    }
    res.json({ ok: true, added });
  });

  router.delete('/spaces/:id/members/:memberId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id, memberId } = req.params;
    const role = spaceRole(id, userId);
    if (!role || role === 'member') {
      res.status(403).json({ error: 'Only space admins can remove members' });
      return;
    }
    if (memberId === userId) {
      res.status(400).json({ error: 'Use leave space instead' });
      return;
    }
    const targetRole = spaceRole(id, memberId);
    if (targetRole === 'owner') {
      res.status(403).json({ error: 'The space owner cannot be removed' });
      return;
    }
    db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(id, memberId);
    broadcastToUsers(spaceMemberIds(id), 'space:members_changed', { spaceId: id, removed: [memberId] });
    broadcastToUsers([memberId], 'space:removed', { spaceId: id });
    res.json({ ok: true });
  });

  router.post('/spaces/:id/leave', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = spaceRole(id, userId);
    if (!role) {
      res.status(404).json({ error: 'You are not a member of this space' });
      return;
    }
    if (role === 'owner') {
      res.status(400).json({ error: 'Transfer ownership or delete the space instead' });
      return;
    }
    db.prepare('DELETE FROM space_members WHERE space_id = ? AND user_id = ?').run(id, userId);
    res.json({ ok: true });
  });

  router.delete('/spaces/:id', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = spaceRole(id, userId);
    if (role !== 'owner') {
      res.status(403).json({ error: 'Only the space owner can delete this space' });
      return;
    }
    const members = spaceMemberIds(id);
    db.prepare('DELETE FROM spaces WHERE id = ?').run(id);
    broadcastToUsers(members, 'space:deleted', { spaceId: id });
    res.json({ ok: true });
  });

  router.post('/spaces/:id/channels', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { id } = req.params;
    const role = spaceRole(id, userId);
    if (!role || (role !== 'owner' && role !== 'admin')) {
      res.status(403).json({ error: 'Only space admins can create channels' });
      return;
    }
    const { name, channel_type = 'text', topic = '', section_id } = req.body as Record<string, string>;
    const cleanName = String(name || '')
      .trim()
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    if (!cleanName) {
      res.status(400).json({ error: 'A valid channel name is required' });
      return;
    }
    const allowedTypes = ['text', 'voice', 'stage', 'announcement', 'forum', 'media'];
    if (!allowedTypes.includes(channel_type)) {
      res.status(400).json({ error: 'Unsupported channel type' });
      return;
    }
    let resolvedSection = section_id ? String(section_id) : null;
    if (resolvedSection) {
      const section = db
        .prepare('SELECT 1 FROM space_sections WHERE id = ? AND space_id = ?')
        .get(resolvedSection, id);
      if (!section) resolvedSection = null;
    }
    if (!resolvedSection) {
      const firstSection = db
        .prepare('SELECT id FROM space_sections WHERE space_id = ? ORDER BY position ASC LIMIT 1')
        .get(id) as { id: string } | undefined;
      resolvedSection = firstSection?.id ?? null;
    }
    const existing = db
      .prepare('SELECT 1 FROM space_channels WHERE space_id = ? AND name = ?')
      .get(id, cleanName);
    if (existing) {
      res.status(409).json({ error: 'A channel with that name already exists' });
      return;
    }
    const now = new Date().toISOString();
    const channelId = crypto.randomUUID();
    const posRow = db
      .prepare('SELECT COUNT(*) as c FROM space_channels WHERE space_id = ?')
      .get(id) as { c: number };
    db.prepare(
      `INSERT INTO space_channels
         (id, space_id, section_id, name, topic, channel_type, is_private, position, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      channelId,
      id,
      resolvedSection,
      cleanName,
      String(topic || '').slice(0, 200),
      channel_type,
      Number(posRow.c || 0),
      now
    );
    const channel = db.prepare('SELECT * FROM space_channels WHERE id = ?').get(channelId) as Row;
    broadcastToUsers(spaceMemberIds(id), 'space:channel_created', { spaceId: id, channelId });
    res.json({ channel: normalizeChannel(channel) });
  });

  router.get('/spaces/:spaceId/channels/:channelId/messages', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { spaceId, channelId } = req.params;
    if (!spaceRole(spaceId, userId)) {
      res.status(403).json({ error: 'Join this space to read its channels' });
      return;
    }
    const channel = db
      .prepare('SELECT id, name, channel_type FROM space_channels WHERE id = ? AND space_id = ?')
      .get(channelId, spaceId) as Row | undefined;
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const before = req.query.before ? String(req.query.before) : null;
    const select = `SELECT sm.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
                    FROM space_messages sm LEFT JOIN profiles p ON p.id = sm.sender_id`;
    const rows = (
      before
        ? (db
            .prepare(
              `${select} WHERE sm.channel_id = ? AND sm.created_at < ? ORDER BY sm.created_at DESC LIMIT ?`
            )
            .all(channelId, before, limit) as Row[])
        : (db
            .prepare(`${select} WHERE sm.channel_id = ? ORDER BY sm.created_at DESC LIMIT ?`)
            .all(channelId, limit) as Row[])
    ).reverse();
    res.json({
      messages: rows.map((r) => spaceMessageShape(r, spaceId, channelId)),
      hasMore: rows.length === limit,
    });
  });

  router.post('/spaces/:spaceId/channels/:channelId/messages', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { spaceId, channelId } = req.params;
    const role = spaceRole(spaceId, userId);
    if (!role) {
      res.status(403).json({ error: 'Join this space to post in its channels' });
      return;
    }
    const channel = db
      .prepare('SELECT id, name, channel_type FROM space_channels WHERE id = ? AND space_id = ?')
      .get(channelId, spaceId) as Row | undefined;
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    if (String(channel.channel_type) === 'announcement' && role !== 'owner' && role !== 'admin') {
      res.status(403).json({ error: 'Only space admins can post announcements' });
      return;
    }
    const { content, message_type = 'text' } = req.body as {
      content?: string;
      message_type?: string;
    };
    const text = String(content || '').trim();
    if (!text) {
      res.status(400).json({ error: 'Message content is required' });
      return;
    }
    if (text.length > 4000) {
      res.status(400).json({ error: 'Message is too long' });
      return;
    }
    const allowedTypes = ['text', 'image', 'video', 'file', 'voice', 'system'];
    const type = allowedTypes.includes(message_type) ? message_type : 'text';
    const now = new Date().toISOString();
    const messageId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO space_messages
         (id, space_id, channel_id, sender_id, content, message_type, is_deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(messageId, spaceId, channelId, userId, text, type, now, now);

    const row = db
      .prepare(
        `SELECT sm.*, p.display_name as sender_name, p.username as sender_username, p.avatar_url as sender_avatar
         FROM space_messages sm LEFT JOIN profiles p ON p.id = sm.sender_id
         WHERE sm.id = ?`
      )
      .get(messageId) as Row;
    const message = spaceMessageShape(row, spaceId, channelId);
    broadcastToUsers(spaceMemberIds(spaceId), 'space:message', { spaceId, channelId, message });
    res.json({ message });
  });

  router.delete('/spaces/:spaceId/channels/:channelId/messages/:messageId', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const { spaceId, channelId, messageId } = req.params;
    const role = spaceRole(spaceId, userId);
    if (!role) {
      res.status(403).json({ error: 'Not a member of this space' });
      return;
    }
    const row = db
      .prepare('SELECT sender_id FROM space_messages WHERE id = ? AND channel_id = ? AND space_id = ?')
      .get(messageId, channelId, spaceId) as { sender_id: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (row.sender_id !== userId && role !== 'owner' && role !== 'admin') {
      res.status(403).json({ error: 'You cannot delete this message' });
      return;
    }
    db.prepare("UPDATE space_messages SET is_deleted = 1, content = '', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      messageId
    );
    broadcastToUsers(spaceMemberIds(spaceId), 'space:message_deleted', {
      spaceId,
      channelId,
      messageId,
    });
    res.json({ ok: true });
  });
}

// ── ADMIN ─────────────────────────────────────────────────────────────────────

type SupportStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
const REPORT_TO_SUPPORT: Record<string, SupportStatus> = {
  open: 'open',
  reviewed: 'in_progress',
  resolved: 'resolved',
  dismissed: 'closed',
};
const SUPPORT_TO_REPORT: Record<SupportStatus, string> = {
  open: 'open',
  in_progress: 'reviewed',
  resolved: 'resolved',
  closed: 'dismissed',
};

function supportStatusOf(reportStatus: string): SupportStatus {
  return REPORT_TO_SUPPORT[reportStatus] || 'open';
}

function periodSince(period: string): Date {
  const now = Date.now();
  if (period === '24h') return new Date(now - 24 * 60 * 60 * 1000);
  if (period === '7d') return new Date(now - 7 * 24 * 60 * 60 * 1000);
  if (period === '90d') return new Date(now - 90 * 24 * 60 * 60 * 1000);
  return new Date(now - 30 * 24 * 60 * 60 * 1000);
}

function bucketKey(iso: string, period: string): string {
  return period === '24h' ? `${iso.slice(0, 13)}:00` : iso.slice(0, 10);
}

export function addAdminRoutes(
  router: express.Router,
  requireAuth: express.RequestHandler,
  requireAdmin: express.RequestHandler
): void {
  router.get('/admin/overview', requireAuth, requireAdmin, (_req, res) => {
    const count = (sql: string, ...params: SqlValue[]): number => {
      const row = db.prepare(sql).get(...params) as { c: number } | undefined;
      return Number(row?.c || 0);
    };
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const overview = {
      totalUsers: count('SELECT COUNT(*) as c FROM profiles'),
      activeUsers: count("SELECT COUNT(*) as c FROM profiles WHERE online_status = 'online'"),
      suspendedUsers: count('SELECT COUNT(*) as c FROM profiles WHERE is_suspended = 1'),
      totalConversations: count('SELECT COUNT(*) as c FROM conversations'),
      totalMessages: count('SELECT COUNT(*) as c FROM messages WHERE is_deleted = 0'),
      totalSpaces: count('SELECT COUNT(*) as c FROM spaces'),
      openReports: count("SELECT COUNT(*) as c FROM reports WHERE status IN ('open', 'reviewed')"),
      messages24h: count('SELECT COUNT(*) as c FROM messages WHERE is_deleted = 0 AND created_at >= ?', dayAgo),
      newUsers7d: count('SELECT COUNT(*) as c FROM profiles WHERE created_at >= ?', weekAgo),
    };

    const recentMessages = db
      .prepare(
        `SELECT m.id, m.content, m.created_at, c.name as conversation_name, c.type as conversation_type,
                p.display_name as sender_name
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         LEFT JOIN profiles p ON p.id = m.sender_id
         WHERE m.is_deleted = 0
         ORDER BY m.created_at DESC LIMIT 5`
      )
      .all() as Row[];
    const recentUsers = db
      .prepare(
        `SELECT id, display_name, username, created_at FROM profiles
         ORDER BY created_at DESC LIMIT 4`
      )
      .all() as Row[];
    const recentReports = db
      .prepare(
        `SELECT r.id, r.reason, r.created_at, reporter.display_name as reporter_name,
                reported.display_name as reported_name
         FROM reports r
         JOIN profiles reporter ON reporter.id = r.reporter_id
         JOIN profiles reported ON reported.id = r.reported_user_id
         ORDER BY r.created_at DESC LIMIT 4`
      )
      .all() as Row[];

    const activity: Array<{
      id: string;
      type: string;
      title: string;
      description: string;
      created_at: string;
    }> = [];
    for (const m of recentMessages) {
      activity.push({
        id: `message-${m.id}`,
        type: 'message',
        title:
          String(m.conversation_type) === 'group'
            ? `Message in ${String(m.conversation_name || 'group')}`
            : 'Direct message sent',
        description: `${String(m.sender_name || 'Member')}: ${String(m.content || '').slice(0, 90)}`,
        created_at: String(m.created_at),
      });
    }
    for (const u of recentUsers) {
      activity.push({
        id: `user-${u.id}`,
        type: 'user',
        title: 'New account created',
        description: `${String(u.display_name)} (@${String(u.username)})`,
        created_at: String(u.created_at),
      });
    }
    for (const r of recentReports) {
      activity.push({
        id: `report-${r.id}`,
        type: 'report',
        title: 'Report filed',
        description: `${String(r.reporter_name)} reported ${String(r.reported_name)}: ${String(r.reason)}`,
        created_at: String(r.created_at),
      });
    }
    activity.sort((a, b) => b.created_at.localeCompare(a.created_at));

    res.json({ overview, recentActivity: activity.slice(0, 10) });
  });

  router.get('/admin/analytics', requireAuth, requireAdmin, (req, res) => {
    const period = ['24h', '7d', '30d', '90d'].includes(String(req.query.period))
      ? String(req.query.period)
      : '30d';
    const since = periodSince(period);
    const sinceIso = since.toISOString();

    const count = (sql: string, ...params: SqlValue[]): number => {
      const row = db.prepare(sql).get(...params) as { c: number } | undefined;
      return Number(row?.c || 0);
    };

    const newMessages = count(
      'SELECT COUNT(*) as c FROM messages WHERE is_deleted = 0 AND created_at >= ?',
      sinceIso
    );
    const activeUsers = count(
      'SELECT COUNT(DISTINCT user_id) as c FROM user_sessions WHERE last_used_at >= ?',
      sinceIso
    );
    const newUsers = count('SELECT COUNT(*) as c FROM profiles WHERE created_at >= ?', sinceIso);
    const newSpaces = count('SELECT COUNT(*) as c FROM spaces WHERE created_at >= ?', sinceIso);
    const newConversations = count(
      'SELECT COUNT(*) as c FROM conversations WHERE created_at >= ?',
      sinceIso
    );
    const newSupportRequests = count('SELECT COUNT(*) as c FROM reports WHERE created_at >= ?', sinceIso);

    const buckets = new Map<string, { messages: number; users: number; spaces: number }>();
    const ensureBucket = (key: string) => {
      const existing = buckets.get(key) || { messages: 0, users: 0, spaces: 0 };
      buckets.set(key, existing);
      return existing;
    };
    const fillSeries = (rows: Row[], field: 'messages' | 'users' | 'spaces') => {
      for (const row of rows) {
        const iso = String(row.created_at || '');
        if (!iso) continue;
        ensureBucket(bucketKey(iso, period))[field] += 1;
      }
    };
    fillSeries(
      db
        .prepare('SELECT created_at FROM messages WHERE is_deleted = 0 AND created_at >= ?')
        .all(sinceIso) as Row[],
      'messages'
    );
    fillSeries(
      db.prepare('SELECT created_at FROM profiles WHERE created_at >= ?').all(sinceIso) as Row[],
      'users'
    );
    fillSeries(
      db.prepare('SELECT created_at FROM spaces WHERE created_at >= ?').all(sinceIso) as Row[],
      'spaces'
    );

    // Always return a complete series so the chart does not jump around.
    const series: Array<{ bucket: string; messages: number; users: number; spaces: number }> = [];
    if (period === '24h') {
      for (let i = 23; i >= 0; i -= 1) {
        const d = new Date(Date.now() - i * 60 * 60 * 1000);
        const key = `${d.toISOString().slice(0, 13)}:00`;
        const b = buckets.get(key) || { messages: 0, users: 0, spaces: 0 };
        series.push({ bucket: key, ...b });
      }
    } else {
      const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
      for (let i = days - 1; i >= 0; i -= 1) {
        const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10);
        const b = buckets.get(key) || { messages: 0, users: 0, spaces: 0 };
        series.push({ bucket: key, ...b });
      }
    }

    res.json({
      period,
      since: sinceIso,
      newMessages,
      activeUsers,
      newUsers,
      newSpaces,
      newConversations,
      newSupportRequests,
      series,
    });
  });

  // Support requests are the moderation reports queue. No parallel table is
  // invented: statuses are mapped both ways so staff and members agree.
  router.get('/admin/support/requests', requireAuth, requireAdmin, (req, res) => {
    const statusFilter = String(req.query.status || 'all');
    let where = '';
    const params: SqlValue[] = [];
    if (statusFilter !== 'all' && statusFilter in SUPPORT_TO_REPORT) {
      where = 'WHERE r.status = ?';
      params.push(SUPPORT_TO_REPORT[statusFilter as SupportStatus]);
    }
    const rows = db
      .prepare(
        `SELECT r.*, reporter.username as reporter_username, reporter.display_name as reporter_display_name,
                reporter.avatar_url as reporter_avatar,
                reported.username as reported_username, reported.display_name as reported_display_name,
                reported.avatar_url as reported_avatar, reported.is_suspended as reported_is_suspended
         FROM reports r
         JOIN profiles reporter ON reporter.id = r.reporter_id
         JOIN profiles reported ON reported.id = r.reported_user_id
         ${where}
         ORDER BY r.created_at DESC LIMIT 200`
      )
      .all(...params) as Row[];

    const requests = rows.map((r) => ({
      id: String(r.id),
      category: String(r.reason),
      description: String(r.details || ''),
      status: supportStatusOf(String(r.status)),
      report_status: String(r.status),
      message_id: r.message_id ? String(r.message_id) : null,
      resolution_notes: r.resolution_notes ? String(r.resolution_notes) : null,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      reporter: {
        id: String(r.reporter_id),
        username: String(r.reporter_username),
        display_name: String(r.reporter_display_name),
        avatar_url: r.reporter_avatar ? String(r.reporter_avatar) : null,
      },
      reported_user: {
        id: String(r.reported_user_id),
        username: String(r.reported_username),
        display_name: String(r.reported_display_name),
        avatar_url: r.reported_avatar ? String(r.reported_avatar) : null,
        is_suspended: Boolean(r.reported_is_suspended),
      },
    }));
    res.json({ requests, total: requests.length });
  });

  const updateSupportRequest: express.RequestHandler = (req, res) => {
    const adminId = (req as any).userId as string;
    const { id } = req.params;
    const body = req.body as { status?: string; response?: string; resolution_notes?: string };
    const existing = db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Row | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Support request not found' });
      return;
    }
    let reportStatus = String(existing.status);
    if (body.status) {
      const mapped = SUPPORT_TO_REPORT[body.status as SupportStatus];
      if (!mapped) {
        res.status(400).json({ error: 'Invalid support status' });
        return;
      }
      reportStatus = mapped;
    } else if (body.response || body.resolution_notes !== undefined) {
      reportStatus = 'reviewed';
    } else if (req.path.endsWith('/close')) {
      reportStatus = 'resolved';
    }
    const notes =
      body.response ?? body.resolution_notes ?? (existing.resolution_notes ? String(existing.resolution_notes) : null);
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE reports SET status = ?, resolution_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?'
    ).run(reportStatus, notes, adminId, now, id);

    if (body.response) {
      notifyUser({
        userId: String(existing.reporter_id),
        actorId: adminId,
        type: 'support_response',
        title: 'SPIME Support replied',
        body: String(body.response).slice(0, 500),
        linkUrl: '/app/notifications',
      });
    }
    res.json({
      ok: true,
      status: supportStatusOf(reportStatus),
      resolution_notes: notes,
      updated_at: now,
    });
  };

  router.patch('/admin/support/requests/:id', requireAuth, requireAdmin, updateSupportRequest);
  router.patch('/admin/support/requests/:id/respond', requireAuth, requireAdmin, updateSupportRequest);
  router.patch('/admin/support/requests/:id/close', requireAuth, requireAdmin, updateSupportRequest);

  router.get('/admin/reports', requireAuth, requireAdmin, (req, res) => {
    const status = req.query.status ? String(req.query.status) : 'all';
    const rows = db
      .prepare(
        `SELECT r.*, reporter.username as reporter_username, reporter.display_name as reporter_display_name,
                reported.username as reported_username, reported.display_name as reported_display_name,
                reported.is_suspended as reported_is_suspended
         FROM reports r
         JOIN profiles reporter ON reporter.id = r.reporter_id
         JOIN profiles reported ON reported.id = r.reported_user_id
         ${status === 'all' ? '' : 'WHERE r.status = ?'}
         ORDER BY r.created_at DESC LIMIT 200`
      )
      .all(...(status === 'all' ? [] : [status])) as Row[];
    res.json({
      reports: rows.map((r) => ({
        id: r.id,
        reporter_id: r.reporter_id,
        reporter_username: r.reporter_username,
        reporter_display_name: r.reporter_display_name,
        reported_user_id: r.reported_user_id,
        reported_username: r.reported_username,
        reported_display_name: r.reported_display_name,
        reported_is_suspended: Boolean(r.reported_is_suspended),
        message_id: r.message_id,
        reason: r.reason,
        details: r.details,
        status: r.status,
        resolution_notes: r.resolution_notes,
        created_at: r.created_at,
        updated_at: r.updated_at,
      })),
    });
  });

  router.patch('/admin/reports/:id', requireAuth, requireAdmin, (req, res) => {
    const { status, resolution_notes } = req.body as { status?: string; resolution_notes?: string };
    if (!status || !['open', 'reviewed', 'resolved', 'dismissed'].includes(status)) {
      res.status(400).json({ error: 'Invalid report status' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE reports SET status = ?, resolution_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?'
    ).run(status, resolution_notes || null, (req as any).userId, now, req.params.id);
    res.json({ ok: true });
  });

  router.patch('/admin/users/:id/suspend', requireAuth, requireAdmin, (req, res) => {
    const adminId = (req as any).userId as string;
    const targetId = req.params.id;
    const body = req.body as { action?: string; suspend?: boolean; reason?: string };
    const suspendRaw =
      body.action === 'suspend' || body.action === 'unsuspend'
        ? body.action === 'suspend'
        : body.suspend !== undefined
          ? Boolean(body.suspend)
          : true;
    if (targetId === adminId) {
      res.status(400).json({ error: 'You cannot suspend your own account' });
      return;
    }
    const target = db.prepare('SELECT id, role FROM profiles WHERE id = ?').get(targetId) as
      | { id: string; role: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.role === 'admin') {
      res.status(403).json({ error: 'Admin accounts cannot be suspended from this panel' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE profiles SET is_suspended = ?, updated_at = ? WHERE id = ?').run(
      suspendRaw ? 1 : 0,
      now,
      targetId
    );
    if (suspendRaw) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
        now,
        targetId
      );
    }
    db.prepare(
      `INSERT INTO moderation_actions (id, admin_id, target_user_id, action_type, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      adminId,
      targetId,
      suspendRaw ? 'suspend' : 'unsuspend',
      String(body.reason || '').slice(0, 500),
      now
    );
    const updated = db.prepare('SELECT * FROM profiles WHERE id = ?').get(targetId) as Row;
    res.json({ ok: true, user: sanitizeProfile(updated, true) });
  });

  router.get('/admin/users', requireAuth, requireAdmin, (req, res) => {
    const q = String(req.query.search || req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || '');
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (q) {
      clauses.push('(lower(username) LIKE ? OR lower(email) LIKE ? OR lower(display_name) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (status === 'suspended') clauses.push('is_suspended = 1');
    else if (status === 'active') clauses.push('is_suspended = 0');
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const totalRow = db
      .prepare(`SELECT COUNT(*) as c FROM profiles ${where}`)
      .get(...params) as { c: number };
    const rows = db
      .prepare(`SELECT * FROM profiles ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Row[];
    res.json({
      users: rows.map((r) => ({
        ...sanitizeProfile(r, true),
        follower_count: Number(
          (
            db
              .prepare('SELECT COUNT(*) as c FROM follows WHERE following_id = ?')
              .get(String(r.id)) as { c: number }
          ).c || 0
        ),
      })),
      total: Number(totalRow.c || 0),
    });
  });

  router.get('/admin/stats', requireAuth, requireAdmin, (_req, res) => {
    const count = (sql: string): number => {
      const row = db.prepare(sql).get() as { c: number };
      return Number(row.c || 0);
    };
    res.json({
      totalUsers: count('SELECT COUNT(*) as c FROM profiles'),
      totalMessages: count('SELECT COUNT(*) as c FROM messages WHERE is_deleted = 0'),
      totalConversations: count('SELECT COUNT(*) as c FROM conversations'),
      totalSpaces: count('SELECT COUNT(*) as c FROM spaces'),
      openReports: count("SELECT COUNT(*) as c FROM reports WHERE status IN ('open', 'reviewed')"),
    });
  });

  router.post('/reports', requireAuth, (req, res) => {
    const userId = (req as any).userId as string;
    const body = req.body as Record<string, string | undefined>;
    const reportedUserId = body.reportedUserId || body.reported_user_id;
    const messageId = body.messageId || body.message_id || null;
    const reason = String(body.reason || '').trim();
    const details = String(body.details || body.description || '').trim();
    if (!reason) {
      res.status(400).json({ error: 'A reason is required' });
      return;
    }
    if (!reportedUserId) {
      res.status(400).json({ error: 'reportedUserId is required' });
      return;
    }
    if (reportedUserId === userId) {
      res.status(400).json({ error: 'You cannot report yourself' });
      return;
    }
    const target = db
      .prepare('SELECT id, is_suspended FROM profiles WHERE id = ?')
      .get(reportedUserId) as { id: string; is_suspended: number } | undefined;
    if (!target || target.is_suspended) {
      res.status(404).json({ error: 'Reported user not found' });
      return;
    }
    if (messageId) {
      const message = db
        .prepare(
          `SELECT m.id FROM messages m
           JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
           WHERE m.id = ?`
        )
        .get(userId, messageId);
      if (!message) {
        res.status(403).json({ error: 'You can only report messages you can see' });
        return;
      }
    }
    const now = new Date().toISOString();
    const reportId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO reports
         (id, reporter_id, reported_user_id, message_id, reason, details, status, resolution_notes, reviewed_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?)`
    ).run(reportId, userId, reportedUserId, messageId, reason.slice(0, 120), details.slice(0, 2000), now, now);

    const admins = db.prepare("SELECT id FROM profiles WHERE role = 'admin' AND is_suspended = 0").all() as Array<{
      id: string;
    }>;
    for (const admin of admins) {
      notifyUser({
        userId: admin.id,
        actorId: userId,
        type: 'report',
        title: 'New report submitted',
        body: `Reason: ${reason}`,
        linkUrl: '/app/admin/support',
      });
    }
    res.json({ ok: true, id: reportId });
  });
}
