import type { ConversationSummary, MessageItem, MessageAttachment, MessageReaction } from './types';

export const ALLOWED_EXPIRATION_SECONDS = [0, 10, 60, 3600, 86400, 604800, 2592000] as const;

export const ALLOWED_ATTACHMENT_MIME_PREFIXES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'application/pdf',
  'text/plain',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB

export function validateUsername(username: string): { valid: boolean; error?: string } {
  const trimmed = username.trim().toLowerCase();
  if (trimmed.length < 3 || trimmed.length > 32) {
    return { valid: false, error: 'Username must be between 3 and 32 characters.' };
  }
  if (!/^[a-z0-9_.-]+$/.test(trimmed)) {
    return { valid: false, error: 'Username can only contain letters, numbers, underscores, dots, or hyphens.' };
  }
  return { valid: true };
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  if (password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters.' };
  }
  if (!/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return { valid: false, error: 'Password must contain at least one uppercase letter and one number.' };
  }
  return { valid: true };
}

export function computeExpirationTimestamp(nowMs: number, durationSeconds: number): string | null {
  if (!durationSeconds || durationSeconds <= 0) {
    return null;
  }
  return new Date(nowMs + durationSeconds * 1000).toISOString();
}

export function shouldExemptFromExpiration(savedState: { id: string } | null | undefined): boolean {
  return Boolean(savedState && savedState.id);
}

export function isMessageExpired(
  msg: { expires_at: string | null; saved_state?: { id: string } | null },
  nowMs: number = Date.now()
): boolean {
  if (shouldExemptFromExpiration(msg.saved_state)) {
    return false;
  }
  if (!msg.expires_at) {
    return false;
  }
  const expiresMs = Date.parse(msg.expires_at);
  if (Number.isNaN(expiresMs)) {
    return false;
  }
  return expiresMs <= nowMs;
}

export function sortConversations(conversations: ConversationSummary[]): ConversationSummary[] {
  return [...conversations].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) {
      return a.is_pinned ? -1 : 1;
    }
    const timeA = Date.parse(a.last_message_at || a.updated_at || '') || 0;
    const timeB = Date.parse(b.last_message_at || b.updated_at || '') || 0;
    return timeB - timeA;
  });
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatExpirationLabel(seconds: number): string {
  switch (seconds) {
    case 0:
      return 'Off';
    case 10:
      return '10 seconds';
    case 60:
      return '1 minute';
    case 3600:
      return '1 hour';
    case 86400:
      return '24 hours';
    case 604800:
      return '7 days';
    case 2592000:
      return '30 days';
    default:
      return `${seconds}s`;
  }
}

export function validateAttachmentFile(
  file: { name: string; type: string; size: number },
  maxBytes: number = MAX_ATTACHMENT_BYTES
): { valid: boolean; error?: string } {
  if (file.size <= 0) {
    return { valid: false, error: 'File cannot be empty.' };
  }
  if (file.size > maxBytes) {
    return { valid: false, error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.` };
  }
  const normalizedMime = file.type.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIME_PREFIXES.includes(normalizedMime)) {
    return { valid: false, error: `Unsupported file type (${normalizedMime || 'unknown'}).` };
  }
  return { valid: true };
}

export function groupMessagesByDate(messages: MessageItem[]): Array<{ dateKey: string; label: string; items: MessageItem[] }> {
  const groups: Array<{ dateKey: string; label: string; items: MessageItem[] }> = [];
  const byKey = new Map<string, { dateKey: string; label: string; items: MessageItem[] }>();

  const today = new Date();
  const todayKey = today.toISOString().slice(0, 10);
  const yesterday = new Date(today.getTime() - 86400000);
  const yesterdayKey = yesterday.toISOString().slice(0, 10);

  for (const msg of messages) {
    const parsed = new Date(msg.created_at);
    const dateKey = Number.isNaN(parsed.getTime()) ? todayKey : parsed.toISOString().slice(0, 10);
    let group = byKey.get(dateKey);
    if (!group) {
      let label = dateKey;
      if (dateKey === todayKey) {
        label = 'Today';
      } else if (dateKey === yesterdayKey) {
        label = 'Yesterday';
      } else {
        label = parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      }
      group = { dateKey, label, items: [] };
      byKey.set(dateKey, group);
      groups.push(group);
    }
    group.items.push(msg);
  }

  return groups;
}

export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;!?]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !seen.has(parsed.href)) {
        seen.add(parsed.href);
        unique.push(parsed.href);
      }
    } catch {
      // skip invalid URL tokens
    }
  }
  return unique;
}

export function classifyAttachmentCategory(mimeType: string): 'photos' | 'videos' | 'voice' | 'documents' {
  const norm = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (norm.startsWith('image/')) return 'photos';
  if (norm.startsWith('video/')) return 'videos';
  if (norm.startsWith('audio/')) return 'voice';
  return 'documents';
}

export function searchMessages(
  conversationId: string,
  viewerId: string,
  query: string,
  options: { 
    limit?: number; 
    offset?: number; 
    senderId?: string;
    startDate?: Date;
    endDate?: Date;
    attachmentType?: 'photo' | 'video' | 'voice' | 'file';
  } = {}
): { messages: MessageItem[]; total: number; hasMore: boolean } {
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  const offset = Math.max(0, options.offset ?? 0);
  const searchQuery = (query || '').trim().toLowerCase();
  
  // Build WHERE clause for message content search
  const baseWhere = `
    AND (lower(m.content) LIKE ? OR lower(m.message_type != 'text') IS NOT TRUE)
    AND (m.conversation_id = ?)
  `;
  
  // Count total matching messages (data should be provided by caller/server)
  const total = 0;
  
  // Fetch messages with pagination (data should be provided by caller/server)
  const rows: Array<Record<string, unknown>> = [];
  
  // hydrate the messages
  const messageIds = rows.map((r) => String(r.id));
  // ... (use existing hydrateMessages logic with filters)
  
  // For now, return basic results
  const items: MessageItem[] = rows.map((m): MessageItem => {
    const id = String(m.id);
    return {
      id: id as string,
      conversation_id: String(m.conversation_id),
      sender_id: m.sender_id ? String(m.sender_id) : null,
      sender_name: String(m.sender_name || 'SPIME User'),
      sender_username: 'system',
      sender_avatar: m.sender_avatar as string | null || '/default-avatar.png',
      reply_to_id: m.reply_to_id ? String(m.reply_to_id) : null,
      forwarded_from_id: m.forwarded_from_id ? String(m.forwarded_from_id) : null,
      content: m.is_deleted ? 'This message was deleted' : String(m.content || ''),
      message_type: String(m.message_type) as MessageItem['message_type'],
      is_edited: Boolean(m.is_edited),
      is_deleted: Boolean(m.is_deleted),
      is_pinned: Boolean(m.is_pinned),
      expires_at: m.expires_at ? String(m.expires_at) : null,
      created_at: String(m.created_at),
      updated_at: String(m.updated_at),
      attachments: [] as MessageAttachment[],
      reactions: [] as MessageReaction[],
      saved_state: null,
      receipt_status: 'sent',
    } as MessageItem;
  });
  
  return {
    messages: items,
    total,
    hasMore: offset + items.length < total,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

