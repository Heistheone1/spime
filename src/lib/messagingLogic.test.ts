import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAttachmentCategory,
  computeExpirationTimestamp,
  extractUrlsFromText,
  formatDuration,
  formatExpirationLabel,
  formatFileSize,
  groupMessagesByDate,
  isMessageExpired,
  shouldExemptFromExpiration,
  sortConversations,
  validateAttachmentFile,
  validatePasswordStrength,
  validateUsername,
} from './messagingLogic';
import type { ConversationSummary, MessageItem } from './types';

test('validateUsername enforces format and bounds', () => {
  assert.equal(validateUsername('alex_chen').valid, true);
  assert.equal(validateUsername('ab').valid, false);
  assert.equal(validateUsername('bad user!').valid, false);
});

test('validatePasswordStrength enforces minimum security rules', () => {
  assert.equal(validatePasswordStrength('weak').valid, false);
  assert.equal(validatePasswordStrength('alllowercase1').valid, false);
  assert.equal(validatePasswordStrength('SpimeDemo1').valid, true);
});

test('computeExpirationTimestamp and Keep Forever exemption', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeExpirationTimestamp(now, 0), null);
  const exp10 = computeExpirationTimestamp(now, 10);
  assert.equal(exp10, new Date(now + 10_000).toISOString());

  // Expired message without saved_state
  assert.equal(
    isMessageExpired({ expires_at: new Date(now - 1000).toISOString(), saved_state: null }, now),
    true
  );

  // Saved (Keep Forever) message MUST NEVER expire even if expires_at is in the past
  assert.equal(shouldExemptFromExpiration({ id: 'saved-1' }), true);
  assert.equal(
    isMessageExpired({ expires_at: new Date(now - 5000).toISOString(), saved_state: { id: 'saved-1' } }, now),
    false
  );
});

test('sortConversations places pinned threads first and sorts by recency', () => {
  const base: Omit<ConversationSummary, 'id' | 'is_pinned' | 'last_message_at'> = {
    type: 'direct',
    name: 'Test',
    description: '',
    avatar_url: null,
    is_muted: false,
    is_archived: false,
    unread_count: 0,
    draft_text: '',
    expiration_seconds: 0,
    last_message_preview: '',
    last_message_sender_name: null,
    peer_user: null,
    members: [],
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  const sorted = sortConversations([
    { ...base, id: 'c1', is_pinned: false, last_message_at: '2026-01-03T10:00:00.000Z' },
    { ...base, id: 'c2', is_pinned: true, last_message_at: '2026-01-01T10:00:00.000Z' },
    { ...base, id: 'c3', is_pinned: false, last_message_at: '2026-01-04T10:00:00.000Z' },
  ]);

  assert.deepEqual(sorted.map((c) => c.id), ['c2', 'c3', 'c1']);
});

test('validateAttachmentFile enforces MIME and size limits', () => {
  assert.equal(validateAttachmentFile({ name: 'photo.jpg', type: 'image/jpeg', size: 1024 }).valid, true);
  assert.equal(validateAttachmentFile({ name: 'voice.webm', type: 'audio/webm;codecs=opus', size: 4096 }).valid, true);
  assert.equal(validateAttachmentFile({ name: 'script.exe', type: 'application/x-msdownload', size: 1024 }).valid, false);
  assert.equal(validateAttachmentFile({ name: 'huge.mp4', type: 'video/mp4', size: 50 * 1024 * 1024 }).valid, false);
});

test('formatDuration and formatExpirationLabel produce clean readable output', () => {
  assert.equal(formatDuration(5), '00:05');
  assert.equal(formatDuration(125), '02:05');
  assert.equal(formatDuration(3665), '1:01:05');
  assert.equal(formatExpirationLabel(10), '10 seconds');
  assert.equal(formatExpirationLabel(86400), '24 hours');
});

test('groupMessagesByDate groups chronologically by day', () => {
  const mkMsg = (id: string, created_at: string): MessageItem => ({
    id,
    conversation_id: 'conv-1',
    sender_id: 'u1',
    sender_name: 'Alex',
    sender_username: 'alex',
    sender_avatar: null,
    reply_preview: null,
    reply_to_id: null,
    forwarded_from_id: null,
    content: 'hi',
    message_type: 'text',
    is_edited: false,
    is_deleted: false,
    is_pinned: false,
    expires_at: null,
    created_at,
    updated_at: created_at,
    attachments: [],
    reactions: [],
    saved_state: null,
    receipt_status: 'sent',
  });

  const groups = groupMessagesByDate([
    mkMsg('1', '2026-12-09T10:00:00.000Z'),
    mkMsg('2', '2026-12-09T11:00:00.000Z'),
    mkMsg('3', '2026-12-10T09:00:00.000Z'),
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[1].items.length, 1);
});

test('extractUrlsFromText extracts valid http/https links safely and deduplicates', () => {
  const urls = extractUrlsFromText(
    'Review https://spime.app/specs/v2, and compare with http://localhost:3000/preview. Ignore javascript:alert(1)'
  );
  assert.deepEqual(urls, ['https://spime.app/specs/v2', 'http://localhost:3000/preview']);
});

test('classifyAttachmentCategory and formatFileSize classify media accurately', () => {
  assert.equal(classifyAttachmentCategory('image/webp'), 'photos');
  assert.equal(classifyAttachmentCategory('video/mp4'), 'videos');
  assert.equal(classifyAttachmentCategory('audio/webm;codecs=opus'), 'voice');
  assert.equal(classifyAttachmentCategory('application/pdf'), 'documents');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
});

