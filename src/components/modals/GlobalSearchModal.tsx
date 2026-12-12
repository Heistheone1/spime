import React from 'react';
import { BookmarkCheck, FileText, MessageSquare, Search, User } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary, MessageItem, UserProfile } from '../../lib/types';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../ui/Modal';
import { Avatar } from '../ui/Avatar';
import { FollowButton } from '../FollowButton';

interface GlobalSearchResult {
  users: UserProfile[];
  conversations: ConversationSummary[];
  messages: MessageItem[];
  saved: MessageItem[];
  media: Array<{ id: string; file_name: string; conversation_id: string }>;
}

export function GlobalSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = React.useState('');
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();

  const { data, isFetching } = useQuery({
    queryKey: ['global-search', query],
    queryFn: () => apiFetch<GlobalSearchResult>(`/api/search?q=${encodeURIComponent(query)}`),
    enabled: open && query.trim().length > 0,
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Search SPIME"
      description="Search people, conversations, messages, lifetime saves, and files."
      maxWidth="lg"
    >
      <div className="space-y-4">
        <div className="relative">
          <Search className="h-4 w-4 text-[#71718A] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a keyword, @username, or filename..."
            className="w-full h-11 pl-10 pr-4 rounded-xl text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        {!query.trim() ? (
          <p className="text-xs text-[#71718A] dark:text-[#A1A1B5] text-center py-6">
            Results are strictly scoped to conversations you belong to.
          </p>
        ) : isFetching ? (
          <p className="text-xs text-[#71718A] text-center py-6">Searching...</p>
        ) : data &&
          data.users.length === 0 &&
          data.conversations.length === 0 &&
          data.messages.length === 0 &&
          data.media.length === 0 ? (
          <p className="text-xs text-[#71718A] dark:text-[#A1A1B5] text-center py-6">No matching results found.</p>
        ) : (
          <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
            {data && data.conversations.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] flex items-center gap-1.5 px-1">
                  <MessageSquare className="h-3.5 w-3.5" />
                  Conversations
                </p>
                {data.conversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(c.type === 'group' ? `/app/groups/${c.id}` : `/app/chats/${c.id}`);
                    }}
                    className="w-full p-2.5 rounded-xl hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center gap-3 text-left cursor-pointer transition-colors"
                  >
                    <Avatar
                      src={c.avatar_url}
                      name={c.name}
                      size="sm"
                      shape={c.type === 'group' ? 'squircle' : 'circle'}
                    />
                    <span className="text-sm font-medium text-[#11111B] dark:text-[#F5F5FA]">{c.name}</span>
                  </button>
                ))}
              </div>
            )}

            {data && data.saved.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#F59E0B] flex items-center gap-1.5 px-1">
                  <BookmarkCheck className="h-3.5 w-3.5" />
                  Saved lifetime messages
                </p>
                {data.saved.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`/app/chats/${m.conversation_id}`);
                    }}
                    className="w-full p-2.5 rounded-xl hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] text-left cursor-pointer transition-colors"
                  >
                    <p className="text-xs font-medium text-[#11111B] dark:text-[#F5F5FA]">{m.sender_name}</p>
                    <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">{m.content}</p>
                  </button>
                ))}
              </div>
            )}

            {data && data.messages.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] px-1">
                  Messages
                </p>
                {data.messages.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`/app/chats/${m.conversation_id}`);
                    }}
                    className="w-full p-2.5 rounded-xl hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] text-left cursor-pointer transition-colors"
                  >
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-[#11111B] dark:text-[#F5F5FA]">{m.sender_name}</span>
                      <span className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] tabular-nums">
                        {new Date(m.created_at).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate mt-0.5">{m.content}</p>
                  </button>
                ))}
              </div>
            )}

            {data && data.users.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] flex items-center gap-1.5 px-1">
                  <User className="h-3.5 w-3.5" />
                  People
                </p>
                {data.users.map((u) => (
                  <div
                    key={u.id}
                    className="w-full p-2.5 rounded-xl hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] flex items-center justify-between gap-3 transition-colors"
                  >
                    <Link
                      to={`/app/profile/${u.username}`}
                      onClick={onClose}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <Avatar src={u.avatar_url} name={u.display_name} size="sm" status={u.online_status} showStatus />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#11111B] dark:text-[#F5F5FA] truncate">
                          {u.display_name}
                        </p>
                        <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] tabular-nums truncate">
                          @{u.username}
                          {u.followers_count !== undefined &&
                            ` · ${u.followers_count} ${u.followers_count === 1 ? 'follower' : 'followers'}`}
                        </p>
                      </div>
                    </Link>
                    {u.follow_state && (
                      <div className="shrink-0">
                        <FollowButton
                          targetUserId={u.id}
                          targetUsername={u.username}
                          targetDisplayName={u.display_name}
                          isPrivateAccount={u.is_private}
                          followState={u.follow_state}
                          isSelf={u.id === currentUser?.id}
                          size="sm"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {data && data.media.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] flex items-center gap-1.5 px-1">
                  <FileText className="h-3.5 w-3.5" />
                  Attachments
                </p>
                {data.media.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`/app/chats/${a.conversation_id}`);
                    }}
                    className="w-full p-2.5 rounded-xl hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] text-left text-xs font-mono text-[#52526B] dark:text-[#A1A1B5] cursor-pointer transition-colors"
                  >
                    {a.file_name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
