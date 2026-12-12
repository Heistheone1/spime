import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bookmark, BookmarkCheck, ExternalLink, Search, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary, MessageItem } from '../../lib/types';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';

export default function SavedMessagesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [filterQuery, setFilterQuery] = React.useState('');
  const [conversationFilter, setConversationFilter] = React.useState<string>('all');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['saved-messages'],
    queryFn: () => apiFetch<{ messages: MessageItem[] }>('/api/saved-messages'),
  });

  const convsQuery = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
  });

  const conversationMap = React.useMemo(() => {
    const map = new Map<string, ConversationSummary>();
    for (const c of convsQuery.data?.conversations || []) {
      map.set(c.id, c);
    }
    return map;
  }, [convsQuery.data]);

  const handleUnsave = async (msgId: string) => {
    try {
      await apiFetch(`/api/messages/${msgId}/save`, { method: 'DELETE' });
      void queryClient.invalidateQueries({ queryKey: ['saved-messages'] });
      toast({ type: 'info', title: 'Removed from Lifetime Messages' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to unsave message' });
    }
  };

  const allMessages = data?.messages || [];

  const availableConversations = React.useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of allMessages) {
      if (!seen.has(m.conversation_id)) {
        const conv = conversationMap.get(m.conversation_id);
        seen.set(m.conversation_id, conv?.name || `Thread (${m.sender_name})`);
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [allMessages, conversationMap]);

  const filteredMessages = React.useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return allMessages.filter((m) => {
      if (conversationFilter !== 'all' && m.conversation_id !== conversationFilter) return false;
      if (!q) return true;
      const convName = conversationMap.get(m.conversation_id)?.name || '';
      return (
        (m.content || '').toLowerCase().includes(q) ||
        m.sender_name.toLowerCase().includes(q) ||
        m.sender_username.toLowerCase().includes(q) ||
        convName.toLowerCase().includes(q)
      );
    });
  }, [allMessages, filterQuery, conversationFilter, conversationMap]);

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D]">
      <header className="sticky top-0 z-10 bg-[#FAFAFD]/90 dark:bg-[#0D0D13]/90 backdrop-blur-md border-b border-[#11111B]/10 dark:border-white/[0.08]">
        <div className="max-w-4xl mx-auto px-4 sm:px-8 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <BookmarkCheck className="h-5 w-5 text-[#F59E0B] shrink-0" />
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
                Lifetime Messages
              </h1>
              <span className="font-mono text-[11px] tabular-nums text-[#D97706] dark:text-[#F59E0B]">
                {allMessages.length} preserved
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
              Messages marked Keep Forever remain permanently exempt from disappearing timers and stay accessible here.
            </p>
          </div>

          {allMessages.length > 0 && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select
                value={conversationFilter}
                onChange={(e) => setConversationFilter(e.target.value)}
                aria-label="Filter saved messages by conversation"
                className="h-9 px-3 rounded-xl text-xs bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] focus:outline-none focus:border-[#8B5CF6]"
              >
                <option value="all">All conversations</option>
                {availableConversations.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <div className="relative sm:w-56">
                <Search className="h-3.5 w-3.5 text-[#71718A] dark:text-[#717184] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter saved vault..."
                  aria-label="Filter saved lifetime messages"
                  className="w-full h-9 pl-8.5 pr-3 rounded-xl text-xs bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="max-w-4xl mx-auto p-4 sm:p-8 space-y-4">
        <div className="p-4 rounded-2xl bg-[#F59E0B]/[0.08] border border-[#F59E0B]/25 flex items-start gap-3">
          <ShieldCheck className="h-4 w-4 text-[#F59E0B] shrink-0 mt-0.5" />
          <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
            <span className="font-semibold text-[#11111B] dark:text-[#F5F5FA]">Retention override active:</span>{' '}
            Even in conversations with 10-second or 24-hour disappearing policies, messages starred with Keep Forever skip automated expiration until unsaved.
          </p>
        </div>

        {isLoading && <LoadingState label="Loading saved lifetime messages..." />}
        {isError && <ErrorState onRetry={() => void refetch()} />}

        {!isLoading && !isError && allMessages.length === 0 && (
          <div className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08]">
            <EmptyState
              icon={<BookmarkCheck className="h-5 w-5 text-[#F59E0B]" />}
              title="No lifetime messages saved yet"
              description="Open the menu on any message inside a conversation and choose Keep Forever to preserve it permanently."
              action={
                <Link to="/app/chats">
                  <Button size="sm">Open chats</Button>
                </Link>
              }
            />
          </div>
        )}

        {!isLoading && !isError && allMessages.length > 0 && filteredMessages.length === 0 && (
          <div className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08]">
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title="No matching vault items"
              description="Try another keyword, sender, or conversation filter."
            />
          </div>
        )}

        <div className="space-y-3">
          {filteredMessages.map((msg) => {
            const conv = conversationMap.get(msg.conversation_id);
            const threadHref =
              conv?.type === 'group' ? `/app/groups/${msg.conversation_id}` : `/app/chats/${msg.conversation_id}`;

            return (
              <article
                key={msg.id}
                className="p-5 rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] hover:border-[#F59E0B]/40 transition-colors space-y-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={msg.sender_avatar} name={msg.sender_name} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">{msg.sender_name}</p>
                        {conv && (
                          <span className="text-[11px] font-medium text-[#7C3AED] dark:text-[#C4B5FD]">
                            in {conv.name}
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] tabular-nums">
                        @{msg.sender_username} · {new Date(msg.created_at).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Link to={threadHref}>
                      <Button size="sm" variant="secondary">
                        <ExternalLink className="h-3.5 w-3.5" />
                        View in chat
                      </Button>
                    </Link>
                    <Button size="sm" variant="ghost" onClick={() => void handleUnsave(msg.id)}>
                      <Bookmark className="h-3.5 w-3.5" />
                      Unsave
                    </Button>
                  </div>
                </div>

                {msg.content && (
                  <p className="text-sm text-[#11111B] dark:text-[#F5F5FA] leading-relaxed whitespace-pre-wrap pl-1 border-l-2 border-[#F59E0B]/50 ml-1">
                    <span className="pl-3 block">{msg.content}</span>
                  </p>
                )}

                <div className="pt-2 border-t border-[#11111B]/10 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  {msg.saved_state ? (
                    <span className="text-[#D97706] dark:text-[#F59E0B] font-medium flex items-center gap-1.5">
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Saved forever by {msg.saved_state.saved_by_name} on{' '}
                      <span className="font-mono tabular-nums">
                        {new Date(msg.saved_state.saved_at).toLocaleDateString()}
                      </span>
                    </span>
                  ) : (
                    <span />
                  )}
                  <span className="inline-flex items-center gap-1 text-[#71718A] dark:text-[#717184]">
                    <ShieldCheck className="h-3 w-3 text-[#22C55E]" />
                    Exempt from auto-delete
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
