import React from 'react';
import {
  Archive,
  BellOff,
  BookmarkCheck,
  CheckCheck,
  Clock,
  MoreVertical,
  Pin,
  Plus,
  Search,
  Trash2,
  UsersRound,
} from 'lucide-react';
import type { ConversationSummary } from '../../lib/types';
import { Avatar } from '../ui/Avatar';
import { cn } from '../../lib/utils';
import { EmptyState, ErrorState, LoadingState } from '../ui/StateViews';
import { Button } from '../ui/Button';
import { useRealtime } from '../../context/RealtimeContext';
import { useAuth } from '../../context/AuthContext';

interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId?: string;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onOpenSearch?: () => void;
  onMemberStateChange: (
    conversationId: string,
    patch: Partial<{ is_pinned: boolean; is_muted: boolean; is_archived: boolean; unread_count: number }>
  ) => void;
  onDeleteConversation: (conversationId: string) => void;
  mode?: 'chats' | 'groups' | 'archived';
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function ConversationList({
  conversations,
  activeId,
  loading,
  error,
  onRetry,
  onSelect,
  onNewChat,
  onOpenSearch,
  onMemberStateChange,
  onDeleteConversation,
  mode = 'chats',
}: ConversationListProps) {
  const { user } = useAuth();
  const { typingByConversation } = useRealtime();
  const [search, setSearch] = React.useState('');
  const [filterTab, setFilterTab] = React.useState<'all' | 'unread' | 'direct' | 'groups'>('all');
  const [openMenuId, setOpenMenuId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setFilterTab('all');
  }, [mode]);

  React.useEffect(() => {
    const close = () => setOpenMenuId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const scopedBase = React.useMemo(
    () =>
      conversations.filter((c) => {
        if (mode === 'archived') return c.is_archived;
        if (mode === 'groups') return !c.is_archived && c.type === 'group';
        return !c.is_archived;
      }),
    [conversations, mode]
  );

  const totalUnread = React.useMemo(
    () => scopedBase.reduce((sum, c) => sum + (c.unread_count || 0), 0),
    [scopedBase]
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedBase.filter((c) => {
      if (filterTab === 'unread' && c.unread_count === 0) return false;
      if (filterTab === 'direct' && c.type !== 'direct') return false;
      if (filterTab === 'groups' && c.type !== 'group') return false;
      if (q) {
        const nameMatch = c.name.toLowerCase().includes(q);
        const userMatch = c.peer_user?.username.toLowerCase().includes(q);
        const previewMatch = c.last_message_preview.toLowerCase().includes(q);
        if (!nameMatch && !userMatch && !previewMatch) return false;
      }
      return true;
    });
  }, [scopedBase, filterTab, search]);

  const pinnedList = React.useMemo(() => filtered.filter((c) => c.is_pinned), [filtered]);
  const regularList = React.useMemo(() => filtered.filter((c) => !c.is_pinned), [filtered]);

  const renderRow = (conv: ConversationSummary) => {
    const isActive = conv.id === activeId;
    const activeTypers = (typingByConversation[conv.id] || []).filter((uid) => uid !== user?.id);

    return (
      <li key={conv.id} className="relative group px-2">
        <button
          type="button"
          onClick={() => onSelect(conv.id)}
          className={cn(
            'w-full text-left px-3 py-2.5 rounded-xl flex items-center gap-3 transition-all duration-150 cursor-pointer pr-9 border',
            isActive
              ? 'bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 border-[#8B5CF6]/30'
              : 'border-transparent hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]/70'
          )}
        >
          <Avatar
            src={conv.avatar_url}
            name={conv.name}
            size="md"
            shape={conv.type === 'group' ? 'squircle' : 'circle'}
            status={conv.peer_user?.online_status}
            showStatus={conv.type === 'direct'}
          />

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">
                {conv.name}
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-[#71718A] dark:text-[#717184] shrink-0">
                {formatTimeShort(conv.last_message_at)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 mt-0.5">
              <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">
                {activeTypers.length > 0 ? (
                  <span className="text-[#7C3AED] dark:text-[#C4B5FD] font-medium">Typing...</span>
                ) : conv.draft_text ? (
                  <span className="text-[#F59E0B] font-medium">Draft: {conv.draft_text}</span>
                ) : (
                  conv.last_message_preview
                )}
              </p>

              <div className="flex items-center gap-1.5 shrink-0">
                {conv.expiration_seconds > 0 && (
                  <Clock className="h-3 w-3 text-[#8B5CF6]" aria-label="Disappearing messages enabled" />
                )}
                {conv.is_muted && <BellOff className="h-3 w-3 text-[#71718A]" aria-label="Muted" />}
                {conv.is_pinned && <Pin className="h-3 w-3 text-[#8B5CF6]" aria-label="Pinned" />}
                {conv.unread_count > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#7C3AED] dark:bg-[#8B5CF6] text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
                    {conv.unread_count}
                  </span>
                )}
              </div>
            </div>
          </div>
        </button>

        <button
          type="button"
          aria-label={`Conversation options for ${conv.name}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenuId((prev) => (prev === conv.id ? null : conv.id));
          }}
          className="absolute right-3.5 top-1/2 -translate-y-1/2 h-7 w-7 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
        >
          <MoreVertical className="h-4 w-4" />
        </button>

        {openMenuId === conv.id && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute right-4 top-11 z-30 w-48 rounded-xl bg-white dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 shadow-2xl py-1.5 text-xs"
          >
            <button
              type="button"
              onClick={() => {
                onMemberStateChange(conv.id, { is_pinned: !conv.is_pinned });
                setOpenMenuId(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
            >
              <Pin className="h-3.5 w-3.5" />
              {conv.is_pinned ? 'Unpin chat' : 'Pin chat'}
            </button>
            <button
              type="button"
              onClick={() => {
                onMemberStateChange(conv.id, { is_muted: !conv.is_muted });
                setOpenMenuId(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
            >
              <BellOff className="h-3.5 w-3.5" />
              {conv.is_muted ? 'Unmute notifications' : 'Mute notifications'}
            </button>
            <button
              type="button"
              onClick={() => {
                onMemberStateChange(conv.id, { unread_count: conv.unread_count > 0 ? 0 : 1 });
                setOpenMenuId(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {conv.unread_count > 0 ? 'Mark as read' : 'Mark as unread'}
            </button>
            <button
              type="button"
              onClick={() => {
                onMemberStateChange(conv.id, { is_archived: !conv.is_archived });
                setOpenMenuId(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-2 text-[#11111B] dark:text-[#F5F5FA] cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5" />
              {conv.is_archived ? 'Unarchive chat' : 'Archive chat'}
            </button>
            <div className="my-1 border-t border-[#11111B]/6 dark:border-white/[0.06]" />
            <button
              type="button"
              onClick={() => {
                onDeleteConversation(conv.id);
                setOpenMenuId(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-[#EF4444]/10 flex items-center gap-2 text-[#EF4444] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete conversation
            </button>
          </div>
        )}
      </li>
    );
  };

  const title = mode === 'archived' ? 'Archived' : mode === 'groups' ? 'Groups' : 'Chats';

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#101016] border-r border-[#11111B]/8 dark:border-white/[0.08]">
      <div className="px-4 pt-4 pb-3 border-b border-[#11111B]/8 dark:border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h1 className="font-display text-xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
              {title}
            </h1>
            {totalUnread > 0 && (
              <span className="text-xs font-mono tabular-nums text-[#7C3AED] dark:text-[#C4B5FD]">
                {totalUnread} unread
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {onOpenSearch && (
              <Button
                size="sm"
                variant="ghost"
                onClick={onOpenSearch}
                aria-label="Search SPIME"
                className="md:hidden h-8 w-8 p-0"
              >
                <Search className="h-4 w-4" />
              </Button>
            )}
            {mode !== 'archived' && (
              <Button size="sm" variant="secondary" onClick={onNewChat} aria-label="New conversation">
                <Plus className="h-3.5 w-3.5" />
                {mode === 'groups' ? 'New group' : 'New'}
              </Button>
            )}
          </div>
        </div>

        <div className="relative">
          <Search className="h-4 w-4 text-[#71718A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={mode === 'groups' ? 'Search group channels...' : 'Search conversations...'}
            aria-label="Search conversations"
            className="w-full h-9 pl-9 pr-3 rounded-xl text-xs bg-[#F6F6FA] dark:bg-[#15151E] border border-transparent focus:border-[#8B5CF6]/55 text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none transition-colors"
          />
        </div>

        {mode === 'chats' && (
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E]">
            {(
              [
                ['all', 'All'],
                ['unread', 'Unread'],
                ['direct', 'Direct'],
                ['groups', 'Groups'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterTab(id)}
                className={cn(
                  'py-1.5 text-[11px] font-medium rounded-lg transition-colors cursor-pointer',
                  filterTab === id
                    ? 'bg-white dark:bg-[#1D1D28] text-[#11111B] dark:text-[#F5F5FA] shadow-xs'
                    : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {mode === 'groups' && (
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E]">
            {(
              [
                ['all', 'All groups'],
                ['unread', 'Unread'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterTab(id)}
                className={cn(
                  'flex-1 py-1.5 text-[11px] font-medium rounded-lg transition-colors cursor-pointer',
                  filterTab === id
                    ? 'bg-white dark:bg-[#1D1D28] text-[#11111B] dark:text-[#F5F5FA] shadow-xs'
                    : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        {loading && <LoadingState label="Loading conversations..." />}
        {!loading && error && <ErrorState onRetry={onRetry} />}
        {!loading && !error && filtered.length === 0 && (
          <EmptyState
            icon={
              mode === 'archived' ? (
                <Archive className="h-5 w-5" />
              ) : mode === 'groups' ? (
                <UsersRound className="h-5 w-5" />
              ) : (
                <BookmarkCheck className="h-5 w-5" />
              )
            }
            title={
              mode === 'archived'
                ? 'No archived chats'
                : mode === 'groups'
                  ? 'No group channels yet'
                  : filterTab === 'unread'
                    ? 'No unread messages'
                    : 'No conversations yet'
            }
            description={
              mode === 'archived'
                ? 'Archived threads remain quiet here until you unarchive them.'
                : mode === 'groups'
                  ? 'Create a private group conversation for team or project coordination.'
                  : 'Start a private chat or group conversation with your contacts.'
            }
            action={
              mode !== 'archived' && filterTab === 'all' ? (
                <Button size="sm" onClick={onNewChat}>
                  {mode === 'groups' ? 'Create group' : 'Start a conversation'}
                </Button>
              ) : undefined
            }
          />
        )}

        {!loading && !error && filtered.length > 0 && (
          <div className="space-y-3">
            {pinnedList.length > 0 && (
              <div>
                <p className="px-5 pb-1 text-[11px] font-medium text-[#71718A] dark:text-[#717184]">Pinned</p>
                <ul className="space-y-0.5">{pinnedList.map(renderRow)}</ul>
              </div>
            )}
            {regularList.length > 0 && (
              <div>
                {pinnedList.length > 0 && (
                  <p className="px-5 pb-1 text-[11px] font-medium text-[#71718A] dark:text-[#717184]">Recent</p>
                )}
                <ul className="space-y-0.5">{regularList.map(renderRow)}</ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
