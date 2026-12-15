import { WebSocketServer, WebSocket } from 'ws';
import type http from 'node:http';
import { db } from './db';
import { hashToken, parseCookies } from './security';
import type { IncomingMessage } from 'node:http';

interface AuthedSocket extends WebSocket {
  userId?: string;
  isAlive?: boolean;
}

const userSockets = new Map<string, Set<AuthedSocket>>();

export function getOnlineUserIds(): Set<string> {
  return new Set(userSockets.keys());
}

export function broadcastToUsers(userIds: string[], event: string, payload: unknown): void {
  const frame = JSON.stringify({ event, payload, ts: Date.now() });
  const uniqueIds = new Set(userIds);
  for (const uid of uniqueIds) {
    const sockets = userSockets.get(uid);
    if (!sockets) continue;
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(frame);
      }
    }
  }
}

export function broadcastToConversation(conversationId: string, event: string, payload: unknown, excludeUserId?: string): void {
  const rows = db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
    .all(conversationId) as Array<{ user_id: string }>;
  const targetIds = rows
    .map((r) => r.user_id)
    .filter((uid) => !excludeUserId || uid !== excludeUserId);
  broadcastToUsers(targetIds, event, payload);
}

export function broadcastToAll(event: string, payload: unknown): void {
  const frame = JSON.stringify({ event, payload, ts: Date.now() });
  for (const sockets of userSockets.values()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(frame);
      }
    }
  }
}

function authenticateToken(rawToken: string | null | undefined): string | null {
  if (!rawToken) return null;
  const hashed = hashToken(rawToken);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT s.user_id FROM user_sessions s
       JOIN profiles p ON p.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.is_suspended = 0`
    )
    .get(hashed, nowIso) as { user_id: string } | undefined;
  return row ? row.user_id : null;
}

function notifyPresence(userId: string, onlineStatus: 'online' | 'offline'): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE profiles SET online_status = ?, last_seen = ?, updated_at = ? WHERE id = ?').run(
    onlineStatus,
    now,
    now,
    userId
  );

  // Respect privacy setting
  const privacy = db
    .prepare('SELECT online_visibility FROM privacy_settings WHERE user_id = ?')
    .get(userId) as { online_visibility: string } | undefined;
  if (privacy?.online_visibility === 'nobody') return;

  const convPeers = db
    .prepare(
      `SELECT DISTINCT cm2.user_id
       FROM conversation_members cm1
       JOIN conversation_members cm2 ON cm1.conversation_id = cm2.conversation_id
       WHERE cm1.user_id = ? AND cm2.user_id != ?`
    )
    .all(userId, userId) as Array<{ user_id: string }>;

  broadcastToUsers(
    convPeers.map((r) => r.user_id),
    'presence:update',
    { userId, onlineStatus, lastSeen: now }
  );
}

export function setupRealtimeServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  // Claim only the /ws upgrade path. Other upgrade endpoints (for example
  // /ws/translate) register their own 'upgrade' listeners; a shared server
  // with `path` set would abort them with HTTP 400 before they run.
  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws') return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: AuthedSocket, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const queryToken = url.searchParams.get('token');
    const cookies = parseCookies(req);
    const token = queryToken || cookies.spime_session;
    const userId = authenticateToken(token);

    if (!userId) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    // Verification policy: an unverified session gets no realtime channel
    // (typing indicators, WebRTC signaling, call events). The client keeps
    // retrying and connects normally once the address is verified.
    const profile = db.prepare('SELECT email_verified FROM profiles WHERE id = ?').get(userId) as
      | { email_verified: number }
      | undefined;
    if (!profile || profile.email_verified !== 1) {
      ws.close(4003, 'Email verification required');
      return;
    }

    ws.userId = userId;
    ws.isAlive = true;

    let set = userSockets.get(userId);
    const wasOffline = !set || set.size === 0;
    if (!set) {
      set = new Set();
      userSockets.set(userId, set);
    }
    set.add(ws);

    if (wasOffline) {
      notifyPresence(userId, 'online');
    }

    ws.send(JSON.stringify({ event: 'ws:connected', payload: { userId }, ts: Date.now() }));

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { event?: string; payload?: Record<string, unknown> };
        if (!msg.event || !ws.userId) return;

        if (msg.event === 'typing:start' || msg.event === 'typing:stop') {
          const conversationId = String(msg.payload?.conversationId || '');
          if (!conversationId) return;
          const isMember = db
            .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
            .get(conversationId, ws.userId);
          if (!isMember) return;
          const privacy = db
            .prepare('SELECT typing_indicators FROM privacy_settings WHERE user_id = ?')
            .get(ws.userId) as { typing_indicators: number } | undefined;
          if (privacy && privacy.typing_indicators === 0) return;

          broadcastToConversation(
            conversationId,
            msg.event,
            { conversationId, userId: ws.userId },
            ws.userId
          );
        } else if (msg.event === 'webrtc:signal') {
          const targetUserId = String(msg.payload?.targetUserId || '');
          if (!targetUserId) return;
          broadcastToUsers([targetUserId], 'webrtc:signal', {
            ...msg.payload,
            fromUserId: ws.userId,
          });
        }
      } catch {
        // Ignore malformed socket frames
      }
    });

    ws.on('close', () => {
      if (!ws.userId) return;
      const current = userSockets.get(ws.userId);
      if (current) {
        current.delete(ws);
        if (current.size === 0) {
          userSockets.delete(ws.userId);
          notifyPresence(ws.userId, 'offline');
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients as Set<AuthedSocket>) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 25_000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  return wss;
}
