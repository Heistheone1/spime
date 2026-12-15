import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  Compass,
  Hash,
  Volume2,
  Megaphone,
  BookOpen,
  FolderOpen,
  Users,
  UserPlus,
  Lock,
  Globe,
  Send,
  ArrowLeft,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type {
  SpaceSummary,
  SpaceMember,
  SpaceSection,
  SpaceChannel,
  MessageItem,
  UserProfile,
} from '../../lib/types';
import { useRealtime } from '../../context/RealtimeContext';
import { useAuth } from '../../context/AuthContext';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';
import { LiveVoiceTranslatePanel } from '../../components/ui/LiveVoiceTranslatePanel';
import { cn } from '../../lib/utils';

export default function SpacesPage() {
  const { spaceId, channelId } = useParams<{ spaceId?: string; channelId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { subscribe } = useRealtime();

  const [createOpen, setCreateOpen] = React.useState(false);
  const [discoverOpen, setDiscoverOpen] = React.useState(false);
  const [inviteModalOpen, setInviteModalOpen] = React.useState(false);
  const [addChannelOpen, setAddChannelOpen] = React.useState(false);

  const [spaceName, setSpaceName] = React.useState('');
  const [spaceSlug, setSpaceSlug] = React.useState('');
  const [spaceDesc, setSpaceDesc] = React.useState('');
  const [spaceCategory, setSpaceCategory] = React.useState('community');
  const [isPrivate, setIsPrivate] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  const [newChanName, setNewChanName] = React.useState('');
  const [newChanType, setNewChanType] = React.useState<'text' | 'voice' | 'announcement'>('text');
  const [newChanTopic, setNewChanTopic] = React.useState('');

  const [messageText, setMessageText] = React.useState('');
  const [inviteSelection, setInviteSelection] = React.useState<string[]>([]);

  const spacesQuery = useQuery({
    queryKey: ['spaces'],
    queryFn: () => apiFetch<{ spaces: SpaceSummary[] }>('/api/spaces'),
  });

  const discoverQuery = useQuery({
    queryKey: ['spaces-discover'],
    queryFn: () => apiFetch<{ spaces: SpaceSummary[] }>('/api/spaces/discover'),
    enabled: discoverOpen,
  });

  const activeSpaceQuery = useQuery({
    queryKey: ['space-detail', spaceId],
    queryFn: () => apiFetch<{ space: SpaceSummary; members: SpaceMember[]; sections: SpaceSection[]; channels: SpaceChannel[] }>(`/api/spaces/${spaceId}`),
    enabled: Boolean(spaceId),
  });

  const channels = activeSpaceQuery.data?.channels || [];
  const activeChannel = channels.find((c) => c.id === channelId) || channels[0] || null;

  const messagesQuery = useQuery({
    queryKey: ['space-messages', spaceId, activeChannel?.id],
    queryFn: () =>
      apiFetch<{ messages: MessageItem[] }>(
        `/api/spaces/${spaceId}/channels/${activeChannel!.id}/messages?limit=60`
      ),
    enabled: Boolean(spaceId && activeChannel?.id),
    refetchInterval: 15000,
  });

  const inviteCandidatesQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: UserProfile[] }>('/api/contacts'),
    enabled: inviteModalOpen,
  });

  React.useEffect(() => {
    return subscribe((event, payload) => {
      if (!event.startsWith('space:') || !spaceId) return;
      if (payload.spaceId && payload.spaceId !== spaceId) return;
      void queryClient.invalidateQueries({ queryKey: ['space-detail', spaceId] });
      if (activeChannel?.id) {
        void queryClient.invalidateQueries({
          queryKey: ['space-messages', spaceId, activeChannel.id],
        });
      }
    });
  }, [subscribe, queryClient, spaceId, activeChannel?.id]);

  const handleCreateSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spaceName.trim()) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{ space: SpaceSummary }>('/api/spaces', {
        method: 'POST',
        json: {
          name: spaceName.trim(),
          slug: spaceSlug.trim() || spaceName.trim().toLowerCase().replace(/[^a-z0-9]/g, '-'),
          description: spaceDesc.trim(),
          category: spaceCategory,
          is_private: isPrivate,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['spaces'] });
      setCreateOpen(false);
      setSpaceName('');
      setSpaceSlug('');
      setSpaceDesc('');
      toast({ type: 'success', title: `Space "${res.space.name}" created!` });
      navigate(`/app/spaces/${res.space.id}`);
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to create space' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spaceId || !newChanName.trim()) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/spaces/${spaceId}/channels`, {
        method: 'POST',
        json: {
          name: newChanName.trim(),
          channel_type: newChanType,
          topic: newChanTopic.trim(),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['space-detail', spaceId] });
      setAddChannelOpen(false);
      setNewChanName('');
      setNewChanTopic('');
      toast({ type: 'success', title: 'Channel created successfully' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to create channel' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spaceId || !activeChannel || !messageText.trim()) return;
    try {
      await apiFetch(`/api/spaces/${spaceId}/channels/${activeChannel.id}/messages`, {
        method: 'POST',
        json: { content: messageText.trim(), message_type: 'text' },
      });
      setMessageText('');
      void queryClient.invalidateQueries({
        queryKey: ['space-messages', spaceId, activeChannel.id],
      });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Send failed' });
    }
  };

  const handleInviteMembers = async () => {
    if (!spaceId || inviteSelection.length === 0) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{ added: string[] }>(`/api/spaces/${spaceId}/members`, {
        method: 'POST',
        json: { userIds: inviteSelection },
      });
      await queryClient.invalidateQueries({ queryKey: ['space-detail', spaceId] });
      setInviteModalOpen(false);
      setInviteSelection([]);
      toast({
        type: 'success',
        title:
          res.added.length > 0
            ? `${res.added.length} member${res.added.length === 1 ? '' : 's'} added`
            : 'No new members added',
      });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Invite failed' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveMember = async (memberId: string, name: string) => {
    if (!spaceId) return;
    if (!window.confirm(`Remove ${name} from this Space?`)) return;
    try {
      await apiFetch(`/api/spaces/${spaceId}/members/${memberId}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['space-detail', spaceId] });
      toast({ type: 'success', title: `${name} removed from the Space` });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Remove failed' });
    }
  };

  const handleDeleteSpace = async () => {
    if (!spaceId || !activeSpace) return;
    if (!window.confirm(`Are you sure you want to delete space "${activeSpace.name}"? This action cannot be undone.`)) return;
    try {
      await apiFetch(`/api/spaces/${spaceId}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['spaces'] });
      toast({ type: 'success', title: `Space "${activeSpace.name}" deleted successfully` });
      navigate('/app/spaces');
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to delete space' });
    }
  };

  const spaces = spacesQuery.data?.spaces || [];
  const activeSpace = activeSpaceQuery.data?.space || null;
  const members = activeSpaceQuery.data?.members || [];
  const sections = activeSpaceQuery.data?.sections || [];

  const getChannelIcon = (type: SpaceChannel['channel_type']) => {
    switch (type) {
      case 'voice':
        return <Volume2 className="h-4 w-4 text-[#22C55E]" />;
      case 'announcement':
        return <Megaphone className="h-4 w-4 text-[#F59E0B]" />;
      case 'forum':
        return <BookOpen className="h-4 w-4 text-[#3B82F6]" />;
      case 'media':
        return <FolderOpen className="h-4 w-4 text-[#EC4899]" />;
      default:
        return <Hash className="h-4 w-4 text-[#71718A]" />;
    }
  };

  return (
    <div className="flex h-full w-full min-w-0 bg-[#F6F6FA] dark:bg-[#09090D]">
      {/* Spaces Sidebar Switcher */}
      <aside className="w-20 shrink-0 bg-[#FAFAFD] dark:bg-[#0D0D13] border-r border-[#11111B]/8 dark:border-white/[0.08] flex flex-col items-center py-4 gap-3 z-20">
        <button
          type="button"
          onClick={() => navigate('/app/chats')}
          title="Back to SPIME Chat"
          className="h-12 w-12 rounded-2xl bg-[#7C3AED]/12 text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center hover:bg-[#7C3AED]/20 transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="w-8 h-px bg-[#11111B]/10 dark:bg-white/10 my-1" />

        <div className="flex-1 w-full flex flex-col items-center gap-2 overflow-y-auto px-2">
          {spaces.map((s) => {
            const isCurrent = s.id === spaceId;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => navigate(`/app/spaces/${s.id}`)}
                title={s.name}
                className={cn(
                  'h-12 w-12 rounded-2xl flex items-center justify-center font-display font-bold text-sm transition-all duration-200 cursor-pointer relative group',
                  isCurrent
                    ? 'bg-[#7C3AED] text-white shadow-lg shadow-[#7C3AED]/30 rounded-xl'
                    : 'bg-[#F0EFF7] dark:bg-[#15151E] text-[#11111B] dark:text-[#F5F5FA] hover:rounded-xl hover:bg-[#8B5CF6]/20'
                )}
              >
                {s.avatar_url ? (
                  <img src={s.avatar_url} alt={s.name} className="h-full w-full object-cover rounded-2xl" />
                ) : (
                  s.name.slice(0, 2).toUpperCase()
                )}
                <span className="absolute left-16 bg-[#101016] text-white text-xs font-medium px-2 py-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-50 shadow-xl">
                  {s.name}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            title="Create a new Space"
            className="h-12 w-12 rounded-2xl border-2 border-dashed border-[#11111B]/15 dark:border-white/15 text-[#71718A] hover:text-[#7C3AED] hover:border-[#7C3AED] flex items-center justify-center transition-colors cursor-pointer"
          >
            <Plus className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => setDiscoverOpen(true)}
            title="Discover Spaces"
            className="h-12 w-12 rounded-2xl bg-[#F0EFF7] dark:bg-[#15151E] text-[#52526B] dark:text-[#A1A1B5] hover:text-[#7C3AED] flex items-center justify-center transition-colors cursor-pointer mt-auto"
          >
            <Compass className="h-5 w-5" />
          </button>
        </div>
      </aside>

      {/* Main Spaces Content Area */}
      {!spaceId ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-white dark:bg-[#101016]">
          <div className="max-w-md space-y-4">
            <div className="h-16 w-16 mx-auto rounded-3xl bg-[#7C3AED]/12 flex items-center justify-center text-[#7C3AED]">
              <Compass className="h-8 w-8" />
            </div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
              SPIME Spaces
            </h2>
            <p className="text-sm text-[#52526B] dark:text-[#A1A1B5] leading-relaxed">
              Your people. Your space. Your conversations. Choose a community space from the sidebar or discover public spaces to join.
            </p>
            <div className="flex justify-center gap-3 pt-2">
              <Button onClick={() => setCreateOpen(true)}>Create a Space</Button>
              <Button variant="secondary" onClick={() => setDiscoverOpen(true)}>Discover Spaces</Button>
            </div>
          </div>
        </div>
      ) : activeSpaceQuery.isLoading ? (
        <div className="flex-1 flex items-center justify-center">
          <LoadingState label="Loading Space..." />
        </div>
      ) : activeSpaceQuery.isError || !activeSpace ? (
        <div className="flex-1 flex items-center justify-center">
          <ErrorState title="Space unavailable or private" onRetry={() => void activeSpaceQuery.refetch()} />
        </div>
      ) : (
        <div className="flex flex-1 min-w-0 h-full">
          {/* Channel Navigation Sidebar */}
          <div className="w-64 shrink-0 bg-white dark:bg-[#101016] border-r border-[#11111B]/8 dark:border-white/[0.08] flex flex-col">
            <div className="h-16 px-4 border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar src={activeSpace.avatar_url} name={activeSpace.name} size="sm" shape="squircle" />
                <span className="font-display text-sm font-bold text-[#11111B] dark:text-[#F5F5FA] truncate">
                  {activeSpace.name}
                </span>
              </div>
              {(activeSpace.my_role === 'owner' || activeSpace.my_role === 'admin') && (
                <button
                  type="button"
                  onClick={() => setAddChannelOpen(true)}
                  aria-label="Create channel"
                  className="h-8 w-8 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#7C3AED] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {sections.map((sec) => {
                const secChannels = channels.filter((c) => c.section_id === sec.id);
                return (
                  <div key={sec.id} className="space-y-1">
                    <p className="px-2 text-[10.5px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                      {sec.name}
                    </p>
                    <ul className="space-y-0.5">
                      {secChannels.map((ch) => {
                        const isActive = ch.id === activeChannel?.id;
                        return (
                          <li key={ch.id}>
                            <button
                              type="button"
                              onClick={() => navigate(`/app/spaces/${spaceId}/${ch.id}`)}
                              className={cn(
                                'w-full px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer',
                                isActive
                                  ? 'bg-[#7C3AED]/12 text-[#7C3AED] dark:text-[#C4B5FD] font-semibold'
                                  : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                              )}
                            >
                              {getChannelIcon(ch.channel_type)}
                              <span className="truncate">{ch.name}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>

            {/* Invite button */}
            <div className="p-3 border-t border-[#11111B]/8 dark:border-white/[0.08]">
              <Button size="sm" variant="secondary" className="w-full justify-center" onClick={() => setInviteModalOpen(true)}>
                <UserPlus className="h-4 w-4" />
                Invite members
              </Button>
            </div>
          </div>

          {/* Active Channel Workspace */}
          <div className="flex-1 flex flex-col min-w-0 h-full bg-white dark:bg-[#101016]">
            {activeChannel ? (
              <>
                <header className="h-16 px-6 border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {getChannelIcon(activeChannel.channel_type)}
                    <div className="min-w-0">
                      <h2 className="font-display text-sm font-bold text-[#11111B] dark:text-[#F5F5FA] truncate">
                        {activeChannel.name}
                      </h2>
                      {activeChannel.topic && (
                        <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">{activeChannel.topic}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-[#71718A]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      {members.length} {members.length === 1 ? 'member' : 'members'}
                    </span>
                    {activeSpace?.my_role === 'owner' && (
                      <button
                        type="button"
                        onClick={handleDeleteSpace}
                        title="Delete Space"
                        className="h-8 px-2.5 rounded-lg bg-red-500/10 text-red-500 hover:bg-red-500/20 flex items-center gap-1.5 transition-colors cursor-pointer font-medium"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Space
                      </button>
                    )}
                  </div>
                </header>

                {activeChannel.channel_type === 'voice' ? (
                  <div className="flex-1 p-6 flex flex-col justify-center">
                    <LiveVoiceTranslatePanel channelName={activeChannel.name} />
                  </div>
                ) : (
                  <>
                    <div className="flex-1 overflow-y-auto p-6 space-y-4">
                      {messagesQuery.isLoading ? (
                        <LoadingState label="Loading messages..." />
                      ) : messagesQuery.isError ? (
                        <ErrorState />
                      ) : (messagesQuery.data?.messages || []).length === 0 ? (
                        <EmptyState
                          icon={getChannelIcon(activeChannel.channel_type)}
                          title={`Welcome to #${activeChannel.name}!`}
                          description={activeChannel.topic || 'This is the start of this channel.'}
                        />
                      ) : (
                        (messagesQuery.data?.messages || []).map((msg) => (
                          <div key={msg.id} className="flex gap-3">
                            <Avatar src={msg.sender_avatar} name={msg.sender_name} size="sm" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-xs text-[#11111B] dark:text-[#F5F5FA]">{msg.sender_name}</span>
                                <span className="font-mono text-[10px] text-[#71718A] tabular-nums">
                                  {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              </div>
                              <p className="text-sm text-[#52526B] dark:text-[#A1A1B5] mt-1 break-words">{msg.content}</p>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {activeChannel.channel_type === 'announcement' &&
                    activeSpace?.my_role !== 'owner' &&
                    activeSpace?.my_role !== 'admin' ? (
                      <div className="p-4 border-t border-[#11111B]/8 dark:border-white/[0.08] text-center text-xs text-[#71718A] dark:text-[#717184]">
                        Only Space admins can post announcements.
                      </div>
                    ) : (
                      <form onSubmit={handleSendMessage} className="p-4 border-t border-[#11111B]/8 dark:border-white/[0.08] flex items-center gap-2">
                        <input
                          type="text"
                          value={messageText}
                          onChange={(e) => setMessageText(e.target.value)}
                          placeholder={`Message #${activeChannel.name}...`}
                          className="flex-1 h-11 px-4 rounded-xl text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] focus:outline-none focus:border-[#8B5CF6]"
                        />
                        <Button type="submit" disabled={!messageText.trim()} className="h-11 px-5">
                          <Send className="h-4 w-4" />
                        </Button>
                      </form>
                    )}
                  </>
                )}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState icon={<Hash className="h-6 w-6 text-[#71718A]" />} title="No channel selected" description="Choose a channel from the sidebar." />
              </div>
            )}
          </div>

          {/* Members Sidebar */}
          <aside className="w-64 shrink-0 bg-[#FAFAFD] dark:bg-[#0D0D13] border-l border-[#11111B]/8 dark:border-white/[0.08] p-4 hidden xl:block overflow-y-auto">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] mb-3">
              Members — {members.length}
            </p>
            <ul className="space-y-2">
              {members.map((m) => (
                <li key={m.user_id} className="flex items-center gap-2.5 group">
                  <Avatar src={m.avatar_url} name={m.display_name} size="xs" status={m.online_status} showStatus />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-[#11111B] dark:text-[#F5F5FA] truncate">{m.display_name}</p>
                    <p className="text-[10px] text-[#71718A] capitalize">{m.role}</p>
                  </div>
                  {(activeSpace.my_role === 'owner' || activeSpace.my_role === 'admin') &&
                    m.user_id !== user?.id &&
                    m.role !== 'owner' && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveMember(m.user_id, m.display_name)}
                        title={`Remove ${m.display_name}`}
                        aria-label={`Remove ${m.display_name} from this Space`}
                        className="h-6 w-6 rounded-md flex items-center justify-center text-[#71718A] opacity-0 group-hover:opacity-100 hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-all cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}

      {/* Invite Members Modal */}
      <Modal
        open={inviteModalOpen}
        onClose={() => {
          setInviteModalOpen(false);
          setInviteSelection([]);
        }}
        title={`Invite members to ${activeSpace?.name || 'this Space'}`}
        description="Choose connections from your contacts. They receive a notification and appear in the member list immediately."
      >
        <div className="space-y-4">
          {inviteCandidatesQuery.isLoading ? (
            <LoadingState label="Loading contacts..." />
          ) : inviteCandidatesQuery.isError ? (
            <ErrorState
              title="Could not load contacts"
              onRetry={() => void inviteCandidatesQuery.refetch()}
            />
          ) : (
            (() => {
              const memberIds = new Set(members.map((m) => m.user_id));
              const candidates = (inviteCandidatesQuery.data?.contacts || []).filter(
                (contact) => !memberIds.has(contact.id)
              );
              if (candidates.length === 0) {
                return (
                  <EmptyState
                    icon={<Users className="h-5 w-5" />}
                    title="Everyone is already here"
                    description="All of your connections are already members of this Space. Add new connections from the Contacts page to invite them."
                  />
                );
              }
              return (
                <ul className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {candidates.map((contact) => {
                    const selected = inviteSelection.includes(contact.id);
                    return (
                      <li key={contact.id}>
                        <label
                          className={cn(
                            'flex items-center gap-3 p-2.5 rounded-xl border cursor-pointer transition-colors',
                            selected
                              ? 'border-[#8B5CF6] bg-[#8B5CF6]/10'
                              : 'border-[#11111B]/8 dark:border-white/[0.08] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() =>
                              setInviteSelection((prev) =>
                                selected ? prev.filter((id) => id !== contact.id) : [...prev, contact.id]
                              )
                            }
                            className="h-4 w-4 accent-[#7C3AED]"
                          />
                          <Avatar src={contact.avatar_url} name={contact.display_name} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{contact.display_name}</p>
                            <p className="text-[11px] text-[#71718A] dark:text-[#717184] truncate">
                              @{contact.username}
                            </p>
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              );
            })()
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setInviteModalOpen(false);
                setInviteSelection([]);
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleInviteMembers()}
              loading={submitting}
              disabled={inviteSelection.length === 0}
            >
              <UserPlus className="h-4 w-4" />
              Add {inviteSelection.length > 0 ? inviteSelection.length : ''} member
              {inviteSelection.length === 1 ? '' : 's'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Create Space Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create a Space" description="Spaces are organized communities for your projects, teams, and interests.">
        <form onSubmit={handleCreateSpace} className="space-y-4">
          <Input label="Space Name" placeholder="Kyoto Architecture Studio" value={spaceName} onChange={(e) => setSpaceName(e.target.value)} required />
          <Input label="Identifier Slug" placeholder="kyoto-studio" value={spaceSlug} onChange={(e) => setSpaceSlug(e.target.value)} />
          <Input label="Description" placeholder="Timber detailing and acoustic coordination" value={spaceDesc} onChange={(e) => setSpaceDesc(e.target.value)} />
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA]">Privacy Mode</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIsPrivate(false)}
                className={cn('p-3 rounded-xl border text-left text-xs cursor-pointer', !isPrivate ? 'border-[#8B5CF6] bg-[#8B5CF6]/10 text-[#7C3AED] dark:text-[#C4B5FD] font-semibold' : 'border-[#11111B]/10 dark:border-white/10')}
              >
                <div className="flex items-center gap-1.5 font-medium mb-0.5"><Globe className="h-3.5 w-3.5" /> Public & Discoverable</div>
                <p className="text-[11px] opacity-75">Anyone on SPIME can discover and join.</p>
              </button>
              <button
                type="button"
                onClick={() => setIsPrivate(true)}
                className={cn('p-3 rounded-xl border text-left text-xs cursor-pointer', isPrivate ? 'border-[#8B5CF6] bg-[#8B5CF6]/10 text-[#7C3AED] dark:text-[#C4B5FD] font-semibold' : 'border-[#11111B]/10 dark:border-white/10')}
              >
                <div className="flex items-center gap-1.5 font-medium mb-0.5"><Lock className="h-3.5 w-3.5" /> Private Space</div>
                <p className="text-[11px] opacity-75">Invite-only access. Hidden from discovery.</p>
              </button>
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting} disabled={!spaceName.trim()}>Create Space</Button>
          </div>
        </form>
      </Modal>

      {/* Discover Spaces Modal */}
      <Modal open={discoverOpen} onClose={() => setDiscoverOpen(false)} title="Discover SPIME Spaces" description="Explore public community spaces and join discussions." maxWidth="lg">
        <div className="space-y-4">
          <div className="space-y-2">
            {(discoverQuery.data?.spaces || []).map((s) => (
              <div key={s.id} className="p-4 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar src={s.avatar_url} name={s.name} size="md" shape="squircle" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">{s.name}</p>
                    <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">{s.description || 'Community space'}</p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={s.is_member ? 'secondary' : 'primary'}
                  onClick={async () => {
                    try {
                      if (!s.is_member) {
                        await apiFetch(`/api/spaces/${s.id}/join`, { method: 'POST' });
                        toast({ type: 'success', title: `Joined ${s.name}` });
                      }
                      await queryClient.invalidateQueries({ queryKey: ['spaces'] });
                      await queryClient.invalidateQueries({ queryKey: ['spaces-discover'] });
                      setDiscoverOpen(false);
                      navigate(`/app/spaces/${s.id}`);
                    } catch (err) {
                      toast({
                        type: 'error',
                        title: err instanceof Error ? err.message : 'Unable to join space',
                      });
                    }
                  }}
                >
                  {s.is_member ? 'Open' : 'Join Space'}
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* Add Channel Modal */}
      <Modal open={addChannelOpen} onClose={() => setAddChannelOpen(false)} title="Create Channel">
        <form onSubmit={handleCreateChannel} className="space-y-4">
          <Input label="Channel Name" placeholder="acoustic-reports" value={newChanName} onChange={(e) => setNewChanName(e.target.value)} required />
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA]">Channel Type</label>
            <select
              value={newChanType}
              onChange={(e) => setNewChanType(e.target.value as any)}
              className="w-full h-10 px-3 rounded-xl text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 text-[#11111B] dark:text-[#F5F5FA]"
            >
              <option value="text">Text Conversation</option>
              <option value="voice">Voice Room</option>
              <option value="announcement">Announcement</option>
            </select>
          </div>
          <Input label="Topic (optional)" placeholder="What is this channel about?" value={newChanTopic} onChange={(e) => setNewChanTopic(e.target.value)} />
          <div className="pt-2 flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setAddChannelOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting}>Create Channel</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
