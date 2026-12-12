import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Download,
  Edit2,
  Eye,
  FileText,
  Forward,
  Info,
  Mic,
  MoreHorizontal,
  Paperclip,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  Smile,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
  DISAPPEARING_PRESETS,
  type ConversationSummary,
  type MessageAttachment,
  type MessageItem,
} from '../../lib/types';
import { apiFetch, uploadWithProgress } from '../../lib/api';
import {
  formatExpirationLabel,
  groupMessagesByDate,
  validateAttachmentFile,
} from '../../lib/messagingLogic';
import { useAuth } from '../../context/AuthContext';
import { useRealtime } from '../../context/RealtimeContext';
import { usePreferences } from '../../context/PreferencesContext';
import { useToast } from '../ui/Toast';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { LoadingState, ErrorState, EmptyState } from '../ui/StateViews';
import { VoicePlayer } from './VoicePlayer';
import { VoiceRecorder } from './VoiceRecorder';
import { ConversationInfoPanel } from './ConversationInfoPanel';
import { cn } from '../../lib/utils';

const QUICK_EMOJIS = ['❤️', '👍', '😂', '🔥', '👏', '🙏'];
const COMPOSER_EMOJIS = ['😀', '😂', '❤️', '👍', '🔥', '🎉', '🙏', '✨', '👀', '💯', '🤝', '🎧'];

interface MessageThreadProps {
  conversation: ConversationSummary;
  allConversations: ConversationSummary[];
  onBackMobile?: () => void;
  onStartCall: (type: 'audio' | 'video') => void;
}

interface PendingAttachment {
  media_asset_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  url: string;
  is_view_once: boolean;
}

export function MessageThread({
  conversation,
  allConversations,
  onBackMobile,
  onStartCall,
}: MessageThreadProps) {
  const { user } = useAuth();
  const { typingByConversation, sendTyping } = useRealtime();
  const { prefs } = usePreferences();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [infoOpen, setInfoOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [text, setText] = React.useState(conversation.draft_text || '');
  const [replyTo, setReplyTo] = React.useState<MessageItem | null>(null);
  const [editingMsg, setEditingMsg] = React.useState<MessageItem | null>(null);
  const [recordingVoice, setRecordingVoice] = React.useState(false);
  const [emojiOpen, setEmojiOpen] = React.useState(false);
  const [menuMessageId, setMenuMessageId] = React.useState<string | null>(null);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = React.useState(false);
  const [forwardMsg, setForwardMsg] = React.useState<MessageItem | null>(null);
  const [viewerAttachment, setViewerAttachment] = React.useState<MessageAttachment | null>(null);
  const [viewOnceModal, setViewOnceModal] = React.useState<{ url: string; mime: string; name: string } | null>(null);
  const [disappearingModalOpen, setDisappearingModalOpen] = React.useState(false);
  const [pendingAttachments, setPendingAttachments] = React.useState<PendingAttachment[]>([]);
  const [uploadState, setUploadState] = React.useState<{ name: string; progress: number; controller: AbortController } | null>(
    null
  );
  const [sending, setSending] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = React.useRef<HTMLDivElement | null>(null);
  const typingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    setText(conversation.draft_text || '');
    setReplyTo(null);
    setEditingMsg(null);
    setSelectedIds([]);
    setMultiSelectMode(false);
    setMenuMessageId(null);
  }, [conversation.id]);

  // Auto-resize composer textarea cleanly
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [text]);

  // Mark conversation as read when opened
  React.useEffect(() => {
    void apiFetch(`/api/conversations/${conversation.id}/read`, { method: 'POST' }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    });
  }, [conversation.id, queryClient]);

  // Close menus on outside click
  React.useEffect(() => {
    const close = () => setMenuMessageId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['messages', conversation.id],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = pageParam ? `?before=${encodeURIComponent(pageParam)}&limit=40` : '?limit=40';
      return apiFetch<{ messages: MessageItem[]; hasMore: boolean }>(
        `/api/conversations/${conversation.id}/messages${qs}`
      );
    },
    getNextPageParam: (lastPage) => {
      if (!lastPage.hasMore || lastPage.messages.length === 0) return undefined;
      return lastPage.messages[0].created_at;
    },
  });

  const allMessages = React.useMemo(() => {
    if (!data) return [];
    const pages = [...data.pages].reverse();
    const seen = new Set<string>();
    const combined: MessageItem[] = [];
    for (const page of pages) {
      for (const m of page.messages) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          combined.push(m);
        }
      }
    }
    return combined;
  }, [data]);

  const visibleMessages = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allMessages;
    return allMessages.filter((m) => m.content.toLowerCase().includes(q));
  }, [allMessages, searchQuery]);

  const pinnedMessages = React.useMemo(() => allMessages.filter((m) => m.is_pinned && !m.is_deleted), [allMessages]);
  const groupedDays = React.useMemo(() => groupMessagesByDate(visibleMessages), [visibleMessages]);

  React.useEffect(() => {
    if (!searchQuery) {
      bottomRef.current?.scrollIntoView({ behavior: prefs.reducedMotion ? 'auto' : 'smooth' });
    }
  }, [allMessages.length, conversation.id, searchQuery, prefs.reducedMotion]);

  const handleTypingChange = (val: string) => {
    setText(val);
    sendTyping(conversation.id, true);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      sendTyping(conversation.id, false);
    }, 1800);
  };

  const saveDraft = (draft: string) => {
    if (draft === conversation.draft_text) return;
    void apiFetch(`/api/conversations/${conversation.id}/member-state`, {
      method: 'PATCH',
      json: { draft_text: draft },
    });
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed && pendingAttachments.length === 0) return;

    if (editingMsg) {
      setSending(true);
      try {
        await apiFetch(`/api/messages/${editingMsg.id}`, {
          method: 'PATCH',
          json: { content: trimmed },
        });
        setEditingMsg(null);
        setText('');
        void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
      } catch (err) {
        toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to edit message' });
      } finally {
        setSending(false);
      }
      return;
    }

    setSending(true);
    try {
      let msgType: MessageItem['message_type'] = 'text';
      if (pendingAttachments.length > 0) {
        const firstMime = pendingAttachments[0].mime_type;
        if (firstMime.startsWith('image/')) msgType = 'image';
        else if (firstMime.startsWith('video/')) msgType = 'video';
        else msgType = 'file';
      }

      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        json: {
          content: trimmed,
          reply_to_id: replyTo?.id || null,
          message_type: msgType,
          attachments: pendingAttachments,
        },
      });

      setText('');
      setReplyTo(null);
      setPendingAttachments([]);
      sendTyping(conversation.id, false);

      queryClient.setQueryData<{ pages: Array<{ messages: MessageItem[]; hasMore: boolean }>; pageParams: unknown[] }>(
        ['messages', conversation.id],
        (prev) => {
          if (!prev || prev.pages.length === 0) return prev;
          const first = prev.pages[0];
          if (first.messages.some((m) => m.id === res.message.id)) return prev;
          return {
            ...prev,
            pages: [{ ...first, messages: [...first.messages, res.message] }, ...prev.pages.slice(1)],
          };
        }
      );
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to send message' });
    } finally {
      setSending(false);
    }
  };

  const handleFileSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const check = validateAttachmentFile({ name: file.name, type: file.type, size: file.size });
    if (!check.valid) {
      toast({ type: 'error', title: 'Invalid attachment', description: check.error });
      return;
    }

    const controller = new AbortController();
    setUploadState({ name: file.name, progress: 0, controller });
    try {
      const uploaded = await uploadWithProgress(
        file,
        file.name,
        (progress) => setUploadState((prev) => (prev ? { ...prev, progress } : null)),
        controller.signal
      );
      setPendingAttachments((prev) => [...prev, { ...uploaded, is_view_once: false }]);
      toast({ type: 'success', title: `Attached ${file.name}` });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Upload failed' });
    } finally {
      setUploadState(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendVoice = async (blob: Blob, durationSeconds: number, waveform: number[]) => {
    const ext = blob.type.includes('ogg') ? 'ogg' : 'webm';
    const fileName = `voice_note_${Date.now()}.${ext}`;
    const uploaded = await uploadWithProgress(blob, fileName, () => {});
    const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
      method: 'POST',
      json: {
        content: '',
        message_type: 'voice',
        attachments: [
          {
            ...uploaded,
            duration_seconds: durationSeconds,
            waveform,
            is_view_once: false,
          },
        ],
      },
    });
    setRecordingVoice(false);
    queryClient.setQueryData<{ pages: Array<{ messages: MessageItem[]; hasMore: boolean }>; pageParams: unknown[] }>(
      ['messages', conversation.id],
      (prev) => {
        if (!prev || prev.pages.length === 0) return prev;
        const first = prev.pages[0];
        if (first.messages.some((m) => m.id === res.message.id)) return prev;
        return {
          ...prev,
          pages: [{ ...first, messages: [...first.messages, res.message] }, ...prev.pages.slice(1)],
        };
      }
    );
    void queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };

  const handleToggleKeepForever = async (msg: MessageItem) => {
    try {
      if (msg.saved_state) {
        await apiFetch(`/api/messages/${msg.id}/save`, { method: 'DELETE' });
        toast({ type: 'info', title: 'Removed from Lifetime Messages' });
      } else {
        await apiFetch(`/api/messages/${msg.id}/save`, { method: 'POST' });
        toast({ type: 'success', title: 'Saved forever — exempt from expiration' });
      }
      void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
      void queryClient.invalidateQueries({ queryKey: ['saved-messages'] });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to update lifetime status' });
    }
  };

  const handleReact = async (msgId: string, emoji: string) => {
    try {
      await apiFetch(`/api/messages/${msgId}/react`, { method: 'POST', json: { emoji } });
      void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
    } catch {
      // ignore
    }
  };

  const handlePin = async (msgId: string) => {
    try {
      await apiFetch(`/api/messages/${msgId}/pin`, { method: 'POST' });
      void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
    } catch {
      // ignore
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    try {
      await apiFetch(`/api/messages/${msgId}`, { method: 'DELETE' });
      void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  const handleOpenViewOnce = async (att: MessageAttachment) => {
    try {
      const res = await apiFetch<{ url: string }>(`/api/attachments/${att.id}/view-once`, { method: 'POST' });
      setViewOnceModal({ url: res.url, mime: att.mime_type, name: att.file_name });
      void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'View-once media unavailable' });
    }
  };

  const handleUpdateExpiration = async (seconds: number) => {
    try {
      await apiFetch(`/api/conversations/${conversation.id}/expiration`, {
        method: 'PUT',
        json: { duration_seconds: seconds },
      });
      setDisappearingModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['messages', conversation.id] });
      toast({
        type: 'success',
        title: seconds === 0 ? 'Disappearing messages turned off' : `Disappearing timer set to ${formatExpirationLabel(seconds)}`,
      });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to update timer' });
    }
  };

  const activeTypers = (typingByConversation[conversation.id] || []).filter((uid) => uid !== user?.id);
  const subtitle =
    activeTypers.length > 0
      ? 'Typing...'
      : conversation.type === 'group'
        ? `${conversation.members.length} members`
        : conversation.peer_user?.online_status === 'online'
          ? 'Online'
          : conversation.peer_user?.last_seen
            ? `Last seen ${new Date(conversation.peer_user.last_seen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
            : `@${conversation.peer_user?.username || 'private'}`;

  const wallpaperClass =
    prefs.chatWallpaper === 'obsidian'
      ? 'spime-wallpaper-obsidian'
      : prefs.chatWallpaper === 'aurora'
        ? 'spime-wallpaper-aurora'
        : prefs.chatWallpaper === 'clean'
          ? 'spime-wallpaper-clean'
          : 'spime-wallpaper-mesh';

  const fontSizeClass =
    prefs.fontSize === 'sm' ? 'text-[13px]' : prefs.fontSize === 'lg' ? 'text-[15px]' : 'text-[14px]';

  const bubblePaddingClass =
    prefs.density === 'compact' ? 'px-3.5 py-2' : 'px-4 py-2.5';

  const bubbleRadiusClass = (isOwn: boolean) => {
    if (prefs.bubbleStyle === 'minimal') {
      return isOwn ? 'rounded-xl' : 'rounded-xl';
    }
    if (prefs.bubbleStyle === 'elevated') {
      return isOwn ? 'rounded-2xl rounded-br-xs shadow-md shadow-[#7C3AED]/15' : 'rounded-2xl rounded-bl-xs shadow-sm';
    }
    return isOwn ? 'rounded-2xl rounded-br-sm' : 'rounded-2xl rounded-bl-sm';
  };

  return (
    <div className={cn('flex h-full min-w-0 flex-1', wallpaperClass)}>
      <div className="flex flex-col flex-1 min-w-0 h-full">
        {/* Top Conversation Header */}
        <header className="h-16 px-4 sm:px-6 bg-white/90 dark:bg-[#101016]/90 backdrop-blur-md border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            {onBackMobile && (
              <button
                type="button"
                onClick={onBackMobile}
                aria-label="Back to chats"
                className="md:hidden h-9 w-9 rounded-xl flex items-center justify-center text-[#52526B] hover:bg-[#F0EFF7] dark:text-[#A1A1B5] dark:hover:bg-[#1D1D28] cursor-pointer shrink-0"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            {conversation.type === 'direct' && conversation.peer_user?.username ? (
              <Link
                to={`/app/profile/${conversation.peer_user.username}`}
                aria-label={`View ${conversation.peer_user.display_name}'s profile`}
                title={`View ${conversation.peer_user.display_name}'s profile`}
                className="shrink-0 rounded-full hover:opacity-85 transition-opacity focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
              >
                <Avatar
                  src={conversation.avatar_url}
                  name={conversation.name}
                  size="sm"
                  shape="circle"
                  status={conversation.peer_user?.online_status}
                  showStatus
                />
              </Link>
            ) : (
              <Avatar
                src={conversation.avatar_url}
                name={conversation.name}
                size="sm"
                shape={conversation.type === 'group' ? 'squircle' : 'circle'}
                status={conversation.peer_user?.online_status}
                showStatus={conversation.type === 'direct'}
              />
            )}
            <div className="min-w-0">
              {conversation.type === 'direct' && conversation.peer_user?.username ? (
                <Link
                  to={`/app/profile/${conversation.peer_user.username}`}
                  className="font-display text-sm sm:text-[15px] font-bold text-[#11111B] dark:text-[#F5F5FA] hover:text-[#7C3AED] dark:hover:text-[#C4B5FD] transition-colors truncate block"
                >
                  {conversation.name}
                </Link>
              ) : (
                <h2 className="font-display text-sm sm:text-[15px] font-bold text-[#11111B] dark:text-[#F5F5FA] truncate">
                  {conversation.name}
                </h2>
              )}
              <div className="flex items-center gap-1.5 text-xs truncate">
                <span
                  className={cn(
                    activeTypers.length > 0
                      ? 'text-[#7C3AED] dark:text-[#C4B5FD] font-medium'
                      : 'text-[#52526B] dark:text-[#A1A1B5]'
                  )}
                >
                  {subtitle}
                </span>
                {conversation.expiration_seconds > 0 && (
                  <>
                    <span className="text-[#71718A]" aria-hidden="true">·</span>
                    <span className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">
                      {formatExpirationLabel(conversation.expiration_seconds)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setDisappearingModalOpen(true)}
              aria-label="Disappearing message timer"
              className={cn(
                'h-9 px-2.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap',
                conversation.expiration_seconds > 0
                  ? 'bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 text-[#7C3AED] dark:text-[#C4B5FD]'
                  : 'text-[#52526B] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
              )}
            >
              <Clock className="h-4 w-4" />
              <span className="hidden sm:inline">
                {conversation.expiration_seconds > 0 ? formatExpirationLabel(conversation.expiration_seconds) : 'Timer'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onStartCall('audio')}
              aria-label="Start audio call"
              className="h-9 w-9 rounded-xl flex items-center justify-center text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
            >
              <Phone className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onStartCall('video')}
              aria-label="Start video call"
              className="h-9 w-9 rounded-xl flex items-center justify-center text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
            >
              <Video className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
                setSearchQuery('');
              }}
              aria-label="Search in conversation"
              className={cn(
                'h-9 w-9 rounded-xl flex items-center justify-center cursor-pointer transition-colors',
                searchOpen
                  ? 'bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 text-[#7C3AED] dark:text-[#C4B5FD]'
                  : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
              )}
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setInfoOpen((v) => !v)}
              aria-label="Toggle conversation info"
              className={cn(
                'h-9 w-9 rounded-xl flex items-center justify-center cursor-pointer transition-colors',
                infoOpen
                  ? 'bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 text-[#7C3AED] dark:text-[#C4B5FD]'
                  : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
              )}
            >
              <Info className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Search Bar */}
        {searchOpen && (
          <div className="px-4 sm:px-6 py-2.5 bg-white dark:bg-[#101016] border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center gap-2.5">
            <Search className="h-4 w-4 text-[#71718A]" />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search messages in this chat..."
              className="flex-1 bg-transparent text-sm focus:outline-none text-[#11111B] dark:text-[#F5F5FA]"
            />
            {searchQuery && (
              <span className="font-mono text-xs text-[#71718A] tabular-nums">{visibleMessages.length} matches</span>
            )}
          </div>
        )}

        {/* Pinned Message Banner */}
        {pinnedMessages.length > 0 && (
          <div className="px-4 sm:px-6 py-2 bg-white/95 dark:bg-[#101016]/95 border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Pin className="h-3.5 w-3.5 text-[#8B5CF6] shrink-0" />
              <span className="font-semibold text-[#11111B] dark:text-[#F5F5FA] shrink-0">Pinned</span>
              <span className="text-[#52526B] dark:text-[#A1A1B5] truncate">
                {pinnedMessages[pinnedMessages.length - 1].content || 'Attachment'}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[#71718A] shrink-0 tabular-nums">{pinnedMessages.length}</span>
          </div>
        )}

        {/* Multi-select toolbar */}
        {multiSelectMode && (
          <div className="px-4 sm:px-6 py-2 bg-[#8B5CF6]/12 border-b border-[#8B5CF6]/25 flex items-center justify-between text-xs">
            <span className="font-semibold text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums">
              {selectedIds.length} message{selectedIds.length === 1 ? '' : 's'} selected
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  const joined = allMessages
                    .filter((m) => selectedIds.includes(m.id))
                    .map((m) => `${m.sender_name}: ${m.content}`)
                    .join('\n');
                  void navigator.clipboard.writeText(joined);
                  toast({ type: 'success', title: 'Copied selected messages' });
                  setMultiSelectMode(false);
                  setSelectedIds([]);
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                Copy
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setMultiSelectMode(false);
                  setSelectedIds([]);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        )}

        {/* Message Timeline */}
        <div className={cn('flex-1 overflow-y-auto px-4 sm:px-6 py-5', prefs.density === 'compact' ? 'space-y-3' : 'space-y-5')}>
          {hasNextPage && (
            <div className="flex justify-center">
              <Button size="sm" variant="secondary" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
                Load older messages
              </Button>
            </div>
          )}

          {isLoading && <LoadingState label="Loading messages..." />}
          {!isLoading && isError && <ErrorState onRetry={() => void refetch()} />}
          {!isLoading && !isError && visibleMessages.length === 0 && (
            <EmptyState
              icon={<BookmarkCheck className="h-5 w-5" />}
              title={searchQuery ? 'No matching messages' : 'No messages yet'}
              description={
                searchQuery
                  ? 'Try another keyword in this conversation.'
                  : 'Send a private message below. Select Keep Forever on any important message so it never expires.'
              }
            />
          )}

          {groupedDays.map((group) => (
            <div key={group.dateKey}>
              <div className="flex items-center justify-center my-3">
                <span className="font-mono text-[11px] font-medium text-[#52526B] dark:text-[#A1A1B5] bg-white/90 dark:bg-[#15151E]/95 border border-[#11111B]/8 dark:border-white/[0.08] rounded-lg px-2.5 py-0.5">
                  {group.label}
                </span>
              </div>

              {group.items.map((msg, idx) => {
                if (msg.message_type === 'system') {
                  return (
                    <div key={msg.id} className="flex justify-center my-3">
                      <p className="text-xs text-[#71718A] dark:text-[#717184] text-center max-w-md px-3 py-1">
                        {msg.content}
                      </p>
                    </div>
                  );
                }

                const prevMsg = idx > 0 ? group.items[idx - 1] : null;
                const sameSenderAsPrev =
                  Boolean(prevMsg) && prevMsg!.message_type !== 'system' && prevMsg!.sender_id === msg.sender_id;

                const isOwn = msg.sender_id === user?.id;
                const isSelected = selectedIds.includes(msg.id);

                const reactionGroups = new Map<string, { count: number; reactedByMe: boolean }>();
                for (const r of msg.reactions) {
                  const curr = reactionGroups.get(r.emoji) || { count: 0, reactedByMe: false };
                  curr.count += 1;
                  if (r.user_id === user?.id) curr.reactedByMe = true;
                  reactionGroups.set(r.emoji, curr);
                }

                return (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex gap-2.5 group relative',
                      sameSenderAsPrev ? (prefs.density === 'compact' ? 'mt-1' : 'mt-1.5') : prefs.density === 'compact' ? 'mt-3' : 'mt-4',
                      isOwn ? 'justify-end' : 'justify-start',
                      isSelected && 'bg-[#8B5CF6]/12 rounded-xl p-1 -mx-1'
                    )}
                    onClick={() => {
                      if (!multiSelectMode) return;
                      setSelectedIds((prev) =>
                        prev.includes(msg.id) ? prev.filter((id) => id !== msg.id) : [...prev, msg.id]
                      );
                    }}
                  >
                    {!isOwn && (
                      <div className="w-7 shrink-0">
                        {!sameSenderAsPrev &&
                          (msg.sender_username && msg.sender_username !== 'system' ? (
                            <Link
                              to={`/app/profile/${msg.sender_username}`}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`View ${msg.sender_name}'s profile`}
                              title={`View ${msg.sender_name}'s profile`}
                              className="block rounded-full hover:opacity-85 transition-opacity focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
                            >
                              <Avatar src={msg.sender_avatar} name={msg.sender_name} size="xs" className="mt-0.5" />
                            </Link>
                          ) : (
                            <Avatar src={msg.sender_avatar} name={msg.sender_name} size="xs" className="mt-0.5" />
                          ))}
                      </div>
                    )}

                    <div className={cn('max-w-[80%] sm:max-w-[64%] flex flex-col', isOwn ? 'items-end' : 'items-start')}>
                      {!isOwn && conversation.type === 'group' && !sameSenderAsPrev &&
                        (msg.sender_username && msg.sender_username !== 'system' ? (
                          <Link
                            to={`/app/profile/${msg.sender_username}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-[11px] font-semibold text-[#52526B] dark:text-[#A1A1B5] hover:text-[#7C3AED] dark:hover:text-[#C4B5FD] hover:underline mb-1 px-1"
                          >
                            {msg.sender_name}
                          </Link>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#52526B] dark:text-[#A1A1B5] mb-1 px-1">
                            {msg.sender_name}
                          </span>
                        ))}

                      <div className="relative flex items-center gap-1.5">
                        {/* Hover Quick Actions for Own Messages */}
                        {isOwn && !msg.is_deleted && !multiSelectMode && (
                          <div className="hidden sm:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity bg-white/95 dark:bg-[#15151E]/95 border border-[#11111B]/10 dark:border-white/[0.08] rounded-xl p-0.5 shadow-sm">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleKeepForever(msg);
                              }}
                              title={msg.saved_state ? 'Remove Keep Forever' : 'Keep Forever'}
                              aria-label={msg.saved_state ? 'Remove Keep Forever' : 'Quick Keep Forever'}
                              className={cn(
                                'h-7 w-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors',
                                msg.saved_state
                                  ? 'text-[#F59E0B] bg-[#F59E0B]/12'
                                  : 'text-[#71718A] hover:text-[#F59E0B] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                              )}
                            >
                              <BookmarkCheck className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setReplyTo(msg);
                              }}
                              title="Reply"
                              aria-label="Quick reply"
                              className="h-7 w-7 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuMessageId((prev) => (prev === msg.id ? null : msg.id));
                              }}
                              aria-label="Message actions"
                              className="h-7 w-7 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                        )}

                        {isOwn && !msg.is_deleted && !multiSelectMode && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuMessageId((prev) => (prev === msg.id ? null : msg.id));
                            }}
                            aria-label="Message actions"
                            className="sm:hidden h-7 w-7 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] cursor-pointer"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        )}

                        {/* Message Bubble */}
                        <div
                          className={cn(
                            bubblePaddingClass,
                            fontSizeClass,
                            bubbleRadiusClass(isOwn),
                            'leading-relaxed relative',
                            msg.is_deleted
                              ? 'bg-[#F0EFF7] dark:bg-white/[0.04] text-[#71718A] italic'
                              : isOwn
                                ? 'bg-[#7C3AED] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] dark:bg-[#8B5CF6] dark:text-white'
                                : 'bg-white dark:bg-[#15151E] text-[#11111B] dark:text-[#F5F5FA] border border-[#11111B]/8 dark:border-white/[0.08] shadow-xs',
                            msg.saved_state &&
                              !msg.is_deleted &&
                              'ring-1 ring-[#F59E0B]/75 dark:ring-[#F59E0B]/65'
                          )}
                        >
                          {msg.reply_preview && (
                            <div
                              className={cn(
                                'mb-2 px-2.5 py-1.5 rounded-xl text-xs border',
                                isOwn
                                  ? 'bg-black/20 border-white/15 text-white/95'
                                  : 'bg-[#F6F6FA] dark:bg-[#101016] border-[#11111B]/8 dark:border-white/[0.08] text-[#52526B] dark:text-[#A1A1B5]'
                              )}
                            >
                              <p className="font-semibold text-[11px]">{msg.reply_preview.sender_name}</p>
                              <p className="truncate opacity-85">{msg.reply_preview.content || 'Attachment'}</p>
                            </div>
                          )}

                          {msg.attachments.length > 0 && (
                            <div className="space-y-2 mb-1.5">
                              {msg.attachments.map((att) => {
                                if (att.is_view_once) {
                                  const alreadyViewed = user ? att.viewed_by.includes(user.id) : false;
                                  return (
                                    <button
                                      key={att.id}
                                      type="button"
                                      disabled={alreadyViewed}
                                      onClick={() => void handleOpenViewOnce(att)}
                                      className={cn(
                                        'flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-medium w-full text-left cursor-pointer',
                                        alreadyViewed
                                          ? 'opacity-60 border-current/20 cursor-not-allowed'
                                          : 'border-current/25 hover:bg-black/10'
                                      )}
                                    >
                                      <Eye className="h-4 w-4 shrink-0" />
                                      <div className="min-w-0 flex-1">
                                        <p>{alreadyViewed ? 'Opened · Expired' : 'View-once media'}</p>
                                        <p className="text-[10px] opacity-75 truncate">{att.file_name}</p>
                                      </div>
                                    </button>
                                  );
                                }

                                if (att.mime_type.startsWith('audio/')) {
                                  return (
                                    <VoicePlayer
                                      key={att.id}
                                      url={att.url}
                                      durationSeconds={att.duration_seconds}
                                      waveform={att.waveform}
                                      fileName={att.file_name}
                                      isOwn={isOwn}
                                    />
                                  );
                                }

                                if (att.mime_type.startsWith('image/')) {
                                  return (
                                    <button
                                      key={att.id}
                                      type="button"
                                      onClick={() => setViewerAttachment(att)}
                                      className="block rounded-xl overflow-hidden max-w-[290px] cursor-pointer"
                                    >
                                      <img
                                        src={att.url}
                                        alt={att.file_name}
                                        referrerPolicy="no-referrer"
                                        className="max-h-64 w-full object-cover rounded-xl"
                                      />
                                    </button>
                                  );
                                }

                                if (att.mime_type.startsWith('video/')) {
                                  return (
                                    <video
                                      key={att.id}
                                      src={att.url}
                                      controls
                                      className="max-w-[290px] max-h-60 rounded-xl bg-black"
                                    />
                                  );
                                }

                                return (
                                  <a
                                    key={att.id}
                                    href={att.url}
                                    download={att.file_name}
                                    className="flex items-center gap-2.5 p-2.5 rounded-xl bg-black/10 dark:bg-white/[0.06] hover:bg-black/15 text-xs"
                                  >
                                    <FileText className="h-4 w-4 shrink-0" />
                                    <div className="min-w-0 flex-1">
                                      <p className="font-medium truncate">{att.file_name}</p>
                                      <p className="font-mono text-[10px] opacity-75 tabular-nums">
                                        {(att.file_size / 1024).toFixed(1)} KB
                                      </p>
                                    </div>
                                    <Download className="h-3.5 w-3.5 shrink-0" />
                                  </a>
                                );
                              })}
                            </div>
                          )}

                          {msg.content && <p className="whitespace-pre-wrap break-words">{msg.content}</p>}

                          {/* Footer metadata */}
                          <div
                            className={cn(
                              'flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-mono tabular-nums',
                              isOwn ? 'text-white/80' : 'text-[#71718A] dark:text-[#717184]'
                            )}
                          >
                            {msg.saved_state && (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 font-sans font-semibold',
                                  isOwn ? 'text-[#FDE68A]' : 'text-[#D97706] dark:text-[#FBBF24]'
                                )}
                              >
                                <BookmarkCheck className="h-3 w-3" />
                                Saved forever · by {msg.saved_state.saved_by_name}
                              </span>
                            )}
                            {!msg.saved_state && msg.expires_at && (
                              <span className="inline-flex items-center gap-1 font-sans">
                                <Clock className="h-2.5 w-2.5" />
                                Ephemeral
                              </span>
                            )}
                            {msg.is_edited && <span className="font-sans">Edited</span>}
                            <span>
                              {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {isOwn && !msg.is_deleted && (
                              <span aria-label={`Status: ${msg.receipt_status}`}>
                                {msg.receipt_status === 'read' ? (
                                  <CheckCheck className="h-3.5 w-3.5 inline" />
                                ) : (
                                  <Check className="h-3.5 w-3.5 inline" />
                                )}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Hover Quick Actions for Incoming Messages */}
                        {!isOwn && !msg.is_deleted && !multiSelectMode && (
                          <div className="flex items-center gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity bg-white/95 dark:bg-[#15151E]/95 border border-[#11111B]/10 dark:border-white/[0.08] rounded-xl p-0.5 shadow-sm">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleKeepForever(msg);
                              }}
                              title={msg.saved_state ? 'Remove Keep Forever' : 'Keep Forever'}
                              aria-label={msg.saved_state ? 'Remove Keep Forever' : 'Quick Keep Forever'}
                              className={cn(
                                'hidden sm:flex h-7 w-7 rounded-lg items-center justify-center cursor-pointer transition-colors',
                                msg.saved_state
                                  ? 'text-[#F59E0B] bg-[#F59E0B]/12'
                                  : 'text-[#71718A] hover:text-[#F59E0B] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                              )}
                            >
                              <BookmarkCheck className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setReplyTo(msg);
                              }}
                              title="Reply"
                              aria-label="Quick reply"
                              className="hidden sm:flex h-7 w-7 rounded-lg items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuMessageId((prev) => (prev === msg.id ? null : msg.id));
                              }}
                              aria-label="Message actions"
                              className="h-7 w-7 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>
                          </div>
                        )}

                        {/* Message Context Menu */}
                        {menuMessageId === msg.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={cn(
                              'absolute top-9 z-40 w-52 rounded-xl bg-white dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 shadow-2xl py-1.5 text-xs',
                              isOwn ? 'right-0' : 'left-0'
                            )}
                          >
                            <div className="flex items-center justify-around px-2 py-1.5 border-b border-[#11111B]/6 dark:border-white/[0.08] mb-1">
                              {QUICK_EMOJIS.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => {
                                    void handleReact(msg.id, em);
                                    setMenuMessageId(null);
                                  }}
                                  className="h-7 w-7 rounded-md hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] text-sm cursor-pointer"
                                >
                                  {em}
                                </button>
                              ))}
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                void handleToggleKeepForever(msg);
                                setMenuMessageId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[#F59E0B]/10 flex items-center gap-2 font-semibold text-[#D97706] dark:text-[#FBBF24] cursor-pointer"
                            >
                              {msg.saved_state ? <Bookmark className="h-3.5 w-3.5" /> : <BookmarkCheck className="h-3.5 w-3.5" />}
                              {msg.saved_state ? 'Remove Keep Forever' : 'Keep Forever'}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(msg);
                                setMenuMessageId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
                            >
                              <Reply className="h-3.5 w-3.5" />
                              Reply
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setForwardMsg(msg);
                                setMenuMessageId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
                            >
                              <Forward className="h-3.5 w-3.5" />
                              Forward
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                void handlePin(msg.id);
                                setMenuMessageId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
                            >
                              <Pin className="h-3.5 w-3.5" />
                              {msg.is_pinned ? 'Unpin message' : 'Pin message'}
                            </button>

                            {msg.content && (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(msg.content);
                                  toast({ type: 'success', title: 'Copied text' });
                                  setMenuMessageId(null);
                                }}
                                className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
                              >
                                <Copy className="h-3.5 w-3.5" />
                                Copy text
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setMultiSelectMode(true);
                                setSelectedIds([msg.id]);
                                setMenuMessageId(null);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
                            >
                              <CheckCheck className="h-3.5 w-3.5" />
                              Select multiple
                            </button>

                            {isOwn && msg.message_type === 'text' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsg(msg);
                                  setText(msg.content);
                                  setMenuMessageId(null);
                                }}
                                className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                                Edit
                              </button>
                            )}

                            {isOwn && (
                              <>
                                <div className="my-1 border-t border-[#11111B]/6 dark:border-white/[0.06]" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    void handleDeleteMessage(msg.id);
                                    setMenuMessageId(null);
                                  }}
                                  className="w-full px-3 py-2 text-left hover:bg-[#EF4444]/10 flex items-center gap-2 text-[#EF4444] cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Reactions row */}
                      {reactionGroups.size > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1 px-1">
                          {Array.from(reactionGroups.entries()).map(([emoji, info]) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => void handleReact(msg.id, emoji)}
                              className={cn(
                                'px-2 py-0.5 rounded-full text-xs border transition-colors cursor-pointer font-mono tabular-nums',
                                info.reactedByMe
                                  ? 'bg-[#8B5CF6]/15 border-[#8B5CF6]/45 text-[#7C3AED] dark:text-[#C4B5FD]'
                                  : 'bg-white dark:bg-[#15151E] border-[#11111B]/10 dark:border-white/10 text-[#52526B] dark:text-[#A1A1B5]'
                              )}
                            >
                              {emoji} {info.count}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {/* Elevated Docked Composer */}
        <footer className="bg-white/95 dark:bg-[#101016]/95 backdrop-blur-md border-t border-[#11111B]/8 dark:border-white/[0.08] px-4 sm:px-6 py-3 space-y-2.5 shrink-0">
          {(replyTo || editingMsg) && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-[#7C3AED] dark:text-[#C4B5FD]">
                  {editingMsg ? 'Editing message' : `Replying to ${replyTo?.sender_name}`}
                </p>
                <p className="text-[#52526B] dark:text-[#A1A1B5] truncate">
                  {editingMsg ? editingMsg.content : replyTo?.content || 'Attachment'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReplyTo(null);
                  setEditingMsg(null);
                  if (editingMsg) setText('');
                }}
                aria-label="Cancel reply or edit"
                className="text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {uploadState && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] text-xs">
              <div className="flex-1 min-w-0">
                <div className="flex justify-between mb-1">
                  <span className="truncate font-medium">{uploadState.name}</span>
                  <span className="font-mono tabular-nums text-[#8B5CF6]">{uploadState.progress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#11111B]/10 dark:bg-white/10 overflow-hidden">
                  <div className="h-full bg-[#8B5CF6] transition-all" style={{ width: `${uploadState.progress}%` }} />
                </div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => uploadState.controller.abort()}>
                Cancel
              </Button>
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {pendingAttachments.map((att, idx) => (
                <div
                  key={att.media_asset_id}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 text-xs"
                >
                  <span className="truncate max-w-[160px] font-medium">{att.file_name}</span>
                  {(att.mime_type.startsWith('image/') || att.mime_type.startsWith('video/')) && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, is_view_once: !item.is_view_once } : item))
                        )
                      }
                      className={cn(
                        'px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer',
                        att.is_view_once
                          ? 'bg-[#F59E0B]/20 text-[#D97706] dark:text-[#FBBF24]'
                          : 'bg-[#E8E6F3] dark:bg-white/10 text-[#52526B] dark:text-[#A1A1B5]'
                      )}
                    >
                      {att.is_view_once ? 'View once' : 'Standard'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove ${att.file_name}`}
                    className="text-[#71718A] hover:text-[#EF4444] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {recordingVoice ? (
            <VoiceRecorder onSendVoice={handleSendVoice} onCancel={() => setRecordingVoice(false)} />
          ) : (
            <form
              onSubmit={handleSend}
              className="flex items-end gap-1.5 p-1.5 rounded-2xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] focus-within:border-[#8B5CF6]/55 transition-colors relative"
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => void handleFileSelect(e.target.files)}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach file"
                className="h-9 w-9 rounded-xl flex items-center justify-center text-[#52526B] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28] shrink-0 cursor-pointer"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setEmojiOpen((v) => !v)}
                  aria-label="Insert emoji"
                  className="h-9 w-9 rounded-xl flex items-center justify-center text-[#52526B] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28] shrink-0 cursor-pointer"
                >
                  <Smile className="h-4 w-4" />
                </button>
                {emojiOpen && (
                  <div className="absolute bottom-12 left-0 z-40 p-2 rounded-xl bg-white dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 shadow-2xl grid grid-cols-6 gap-1 w-56">
                    {COMPOSER_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          setText((prev) => prev + em);
                          setEmojiOpen(false);
                        }}
                        className="h-8 w-8 rounded-lg hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] text-base cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <textarea
                ref={textareaRef}
                rows={1}
                value={text}
                onChange={(e) => handleTypingChange(e.target.value)}
                onBlur={() => saveDraft(text)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (prefs.enterToSend && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    } else if (!prefs.enterToSend && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }
                }}
                placeholder={prefs.enterToSend ? 'Write a private message...' : 'Write a private message (Ctrl+Enter to send)...'}
                aria-label="Message input"
                className="flex-1 py-2 px-2 max-h-32 resize-none bg-transparent text-sm text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none leading-snug"
              />

              {!text.trim() && pendingAttachments.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setRecordingVoice(true)}
                  aria-label="Record voice message"
                  className="h-9 w-9 rounded-xl flex items-center justify-center text-[#52526B] dark:text-[#A1A1B5] hover:text-[#8B5CF6] hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28] shrink-0 cursor-pointer"
                >
                  <Mic className="h-4 w-4" />
                </button>
              ) : (
                <Button type="submit" size="sm" loading={sending} aria-label="Send message" className="h-9 w-9 p-0 rounded-xl shrink-0">
                  <Send className="h-4 w-4" />
                </Button>
              )}
            </form>
          )}
        </footer>
      </div>

      {/* Right Info Panel (4th contextual column) */}
      {infoOpen && (
        <ConversationInfoPanel
          conversation={conversation}
          messages={allMessages}
          onClose={() => setInfoOpen(false)}
          onUpdateExpiration={handleUpdateExpiration}
        />
      )}

      {/* Disappearing Messages Modal */}
      <Modal
        open={disappearingModalOpen}
        onClose={() => setDisappearingModalOpen(false)}
        title="Disappearing message policy"
        description="Set how long new messages remain before automatic server-side cleanup. Messages saved with Keep Forever are exempt."
      >
        <div className="space-y-2">
          {DISAPPEARING_PRESETS.map((preset) => {
            const active = conversation.expiration_seconds === preset.seconds;
            return (
              <button
                key={preset.seconds}
                type="button"
                onClick={() => void handleUpdateExpiration(preset.seconds)}
                className={cn(
                  'w-full px-4 py-3 rounded-xl border text-left text-sm flex items-center justify-between transition-colors cursor-pointer',
                  active
                    ? 'border-[#8B5CF6] bg-[#8B5CF6]/12 text-[#7C3AED] dark:text-[#C4B5FD] font-semibold'
                    : 'border-[#11111B]/10 dark:border-white/10 hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                )}
              >
                <span>{preset.label}</span>
                {active && <Check className="h-4 w-4 text-[#8B5CF6]" />}
              </button>
            );
          })}
          <p className="text-[11px] text-[#71718A] dark:text-[#A1A1B5] pt-2">
            Note: Disappearing timers remove messages from SPIME servers and connected sessions, but cannot prevent screenshots or external copies on recipient devices.
          </p>
        </div>
      </Modal>

      {/* Forward Message Modal */}
      <Modal
        open={Boolean(forwardMsg)}
        onClose={() => setForwardMsg(null)}
        title="Forward message"
        description="Choose a conversation to forward this message to."
      >
        <div className="space-y-2">
          {allConversations
            .filter((c) => c.id !== conversation.id)
            .map((target) => (
              <button
                key={target.id}
                type="button"
                onClick={async () => {
                  if (!forwardMsg) return;
                  await apiFetch(`/api/messages/${forwardMsg.id}/forward`, {
                    method: 'POST',
                    json: { targetConversationId: target.id },
                  });
                  setForwardMsg(null);
                  toast({ type: 'success', title: `Forwarded to ${target.name}` });
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-[#11111B]/10 dark:border-white/10 hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-3 text-left cursor-pointer"
              >
                <Avatar src={target.avatar_url} name={target.name} size="sm" shape={target.type === 'group' ? 'squircle' : 'circle'} />
                <span className="text-sm font-medium">{target.name}</span>
              </button>
            ))}
        </div>
      </Modal>

      {/* Media Lightbox Viewer */}
      <Modal
        open={Boolean(viewerAttachment)}
        onClose={() => setViewerAttachment(null)}
        title={viewerAttachment?.file_name || 'Media preview'}
        maxWidth="xl"
      >
        {viewerAttachment && (
          <div className="space-y-4">
            <img
              src={viewerAttachment.url}
              alt={viewerAttachment.file_name}
              referrerPolicy="no-referrer"
              className="w-full max-h-[65vh] object-contain rounded-xl bg-black/40"
            />
            <div className="flex justify-end">
              <a href={viewerAttachment.url} download={viewerAttachment.file_name}>
                <Button variant="secondary" size="sm">
                  <Download className="h-4 w-4" />
                  Download
                </Button>
              </a>
            </div>
          </div>
        )}
      </Modal>

      {/* View-Once Media Modal */}
      <Modal
        open={Boolean(viewOnceModal)}
        onClose={() => setViewOnceModal(null)}
        title="View-once media"
        description="Once closed, this media cannot be reopened. Screenshots cannot be reliably prevented on recipient devices."
        maxWidth="lg"
      >
        {viewOnceModal && (
          <div className="space-y-3">
            {viewOnceModal.mime.startsWith('video/') ? (
              <video src={viewOnceModal.url} controls autoPlay className="w-full max-h-[60vh] rounded-xl bg-black" />
            ) : (
              <img
                src={viewOnceModal.url}
                alt={viewOnceModal.name}
                referrerPolicy="no-referrer"
                className="w-full max-h-[60vh] object-contain rounded-xl bg-black/40"
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
