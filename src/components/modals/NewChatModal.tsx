import React from 'react';
import { Users, MessageSquarePlus, Search } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary, UserProfile } from '../../lib/types';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { Avatar } from '../ui/Avatar';
import { FollowButton } from '../FollowButton';
import { useToast } from '../ui/Toast';
import { cn } from '../../lib/utils';

export function NewChatModal({
  open,
  onClose,
  initialTab = 'direct',
}: {
  open: boolean;
  onClose: () => void;
  initialTab?: 'direct' | 'group';
}) {
  const [tab, setTab] = React.useState<'direct' | 'group'>(initialTab);
  const [query, setQuery] = React.useState('');
  const [groupName, setGroupName] = React.useState('');
  const [groupDesc, setGroupDesc] = React.useState('');
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();

  const { data } = useQuery({
    queryKey: ['profiles-search', query],
    queryFn: () => apiFetch<{ profiles: UserProfile[] }>(`/api/profiles/search?q=${encodeURIComponent(query)}`),
    enabled: open,
  });

  const startDirect = async (userId: string) => {
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/direct', {
        method: 'POST',
        json: { peerUserId: userId },
      });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      onClose();
      navigate(`/app/chats/${res.conversation.id}`);
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to start chat' });
    } finally {
      setSubmitting(false);
    }
  };

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || selectedIds.length === 0) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/group', {
        method: 'POST',
        json: { name: groupName.trim(), description: groupDesc.trim(), memberIds: selectedIds },
      });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      toast({ type: 'success', title: `Group "${groupName.trim()}" created` });
      onClose();
      setGroupName('');
      setGroupDesc('');
      setSelectedIds([]);
      navigate(`/app/groups/${res.conversation.id}`);
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to create group' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={tab === 'group' ? 'New group channel' : 'New conversation'}>
      <div className="space-y-4">
        <div className="flex gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => setTab('direct')}
            className={cn(
              'flex-1 py-1.5 text-xs font-medium rounded-lg cursor-pointer flex items-center justify-center gap-1.5 transition-colors',
              tab === 'direct'
                ? 'bg-white dark:bg-[#1D1D28] text-[#11111B] dark:text-[#F5F5FA] shadow-xs'
                : 'text-[#52526B] dark:text-[#A1A1B5]'
            )}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            Direct chat
          </button>
          <button
            type="button"
            onClick={() => setTab('group')}
            className={cn(
              'flex-1 py-1.5 text-xs font-medium rounded-lg cursor-pointer flex items-center justify-center gap-1.5 transition-colors',
              tab === 'group'
                ? 'bg-white dark:bg-[#1D1D28] text-[#11111B] dark:text-[#F5F5FA] shadow-xs'
                : 'text-[#52526B] dark:text-[#A1A1B5]'
            )}
          >
            <Users className="h-3.5 w-3.5" />
            New group
          </button>
        </div>

        {tab === 'group' && (
          <div className="space-y-3">
            <Input
              label="Group name"
              placeholder="Design & Acoustic Review"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
            <Input
              label="Description (optional)"
              placeholder="Private team coordination"
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
            />
          </div>
        )}

        <div className="relative">
          <Search className="h-4 w-4 text-[#71718A] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people by name or @username..."
            className="w-full h-9 pl-9 pr-3 rounded-xl text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        <ul className="max-h-56 overflow-y-auto divide-y divide-[#11111B]/6 dark:divide-white/[0.06]">
          {(data?.profiles || []).map((p) => {
            const checked = selectedIds.includes(p.id);
            return (
              <li key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                <Link
                  to={`/app/profile/${p.username}`}
                  onClick={onClose}
                  className="flex items-center gap-3 min-w-0 flex-1 hover:opacity-85 transition-opacity"
                >
                  <Avatar src={p.avatar_url} name={p.display_name} size="sm" status={p.online_status} showStatus />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#11111B] dark:text-[#F5F5FA] truncate">{p.display_name}</p>
                    <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] truncate tabular-nums">
                      @{p.username}
                      {p.followers_count !== undefined && ` · ${p.followers_count} followers`}
                    </p>
                  </div>
                </Link>
                {tab === 'direct' ? (
                  <div className="flex items-center gap-2 shrink-0">
                    {p.follow_state && (
                      <FollowButton
                        targetUserId={p.id}
                        targetUsername={p.username}
                        targetDisplayName={p.display_name}
                        isPrivateAccount={p.is_private}
                        followState={p.follow_state}
                        isSelf={p.id === currentUser?.id}
                        size="sm"
                      />
                    )}
                    <Button size="sm" variant="secondary" disabled={submitting} onClick={() => void startDirect(p.id)}>
                      Message
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant={checked ? 'primary' : 'outline'}
                    onClick={() =>
                      setSelectedIds((prev) => (prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]))
                    }
                  >
                    {checked ? 'Selected' : 'Select'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>

        {tab === 'group' && (
          <Button
            onClick={createGroup}
            loading={submitting}
            disabled={!groupName.trim() || selectedIds.length === 0}
            className="w-full"
          >
            Create group ({selectedIds.length} selected)
          </Button>
        )}
      </div>
    </Modal>
  );
}
