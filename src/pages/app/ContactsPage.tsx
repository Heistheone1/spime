import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Check, MessageSquare, Search, UserCheck, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary, FollowRequestItem, FriendRequestItem, UserProfile } from '../../lib/types';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { FollowButton } from '../../components/FollowButton';
import { cn } from '../../lib/utils';

export default function ContactsPage({ defaultTab = 'contacts' }: { defaultTab?: 'contacts' | 'discover' }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = React.useState<'contacts' | 'discover'>(defaultTab);
  const [search, setSearch] = React.useState('');
  const [contactFilter, setContactFilter] = React.useState<'all' | 'online'>('all');
  const [contactQuery, setContactQuery] = React.useState('');

  React.useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  const contactsQuery = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: UserProfile[] }>('/api/contacts'),
  });

  const requestsQuery = useQuery({
    queryKey: ['friend-requests'],
    queryFn: () =>
      apiFetch<{
        requests: FriendRequestItem[];
        incoming: FriendRequestItem[];
        outgoing: FriendRequestItem[];
      }>('/api/friend-requests'),
  });

  const followRequestsQuery = useQuery({
    queryKey: ['follow-requests'],
    queryFn: () => apiFetch<{ incoming: FollowRequestItem[]; outgoing: FollowRequestItem[] }>('/api/follow-requests'),
  });

  const discoverQuery = useQuery({
    queryKey: ['profiles-discover', search],
    queryFn: () => apiFetch<{ profiles: UserProfile[] }>(`/api/profiles/search?q=${encodeURIComponent(search)}`),
    enabled: tab === 'discover',
  });

  const sendRequestMutation = useMutation({
    mutationFn: (payload: { receiverId?: string; username?: string }) =>
      apiFetch('/api/friend-requests', { method: 'POST', json: payload }),
    onSuccess: () => {
      toast({ type: 'success', title: 'Connection request sent' });
      void queryClient.invalidateQueries({ queryKey: ['friend-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles-discover'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to send request' });
    },
  });

  const respondMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'reject' }) =>
      apiFetch(`/api/friend-requests/${id}/respond`, { method: 'POST', json: { action } }),
    onSuccess: (_data, vars) => {
      toast({
        type: vars.action === 'accept' ? 'success' : 'info',
        title: vars.action === 'accept' ? 'Contact added' : 'Request declined',
      });
      void queryClient.invalidateQueries({ queryKey: ['friend-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles-discover'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to respond' });
    },
  });

  const respondFollowMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'reject' }) =>
      apiFetch(`/api/follow-requests/${id}/respond`, { method: 'POST', json: { action } }),
    onSuccess: (_data, vars) => {
      toast({
        type: vars.action === 'accept' ? 'success' : 'info',
        title: vars.action === 'accept' ? 'Follow request approved' : 'Follow request declined',
      });
      void queryClient.invalidateQueries({ queryKey: ['follow-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      void queryClient.invalidateQueries({ queryKey: ['follow-list'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to respond to request' });
    },
  });

  const cancelFollowRequestMutation = useMutation({
    mutationFn: (receiverId: string) => apiFetch(`/api/follow-requests/${receiverId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ type: 'info', title: 'Follow request canceled' });
      void queryClient.invalidateQueries({ queryKey: ['follow-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to cancel request' });
    },
  });

  const cancelRequestMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/friend-requests/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast({ type: 'info', title: 'Outgoing request canceled' });
      void queryClient.invalidateQueries({ queryKey: ['friend-requests'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to cancel request' });
    },
  });

  const startDirectChat = async (peerUserId: string) => {
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/direct', {
        method: 'POST',
        json: { peerUserId },
      });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      navigate(`/app/chats/${res.conversation.id}`);
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Could not open conversation' });
    }
  };

  const removeContactMutation = useMutation({
    mutationFn: (contact: UserProfile) => apiFetch(`/api/contacts/${contact.id}`, { method: 'DELETE' }),
    onSuccess: (_data, contact) => {
      toast({ type: 'info', title: `Removed ${contact.display_name}` });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles-discover'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to remove contact' });
    },
  });

  const contacts = contactsQuery.data?.contacts || [];
  const incomingRequests = requestsQuery.data?.incoming || [];
  const outgoingRequests = requestsQuery.data?.outgoing || [];
  const incomingFollows = followRequestsQuery.data?.incoming || [];
  const outgoingFollows = followRequestsQuery.data?.outgoing || [];
  const contactIds = new Set(contacts.map((c) => c.id));
  const onlineCount = contacts.filter((c) => c.online_status === 'online').length;
  const filteredContacts = contacts.filter((c) => {
    if (contactFilter === 'online' && c.online_status !== 'online') return false;
    const q = contactQuery.trim().toLowerCase();
    if (!q) return true;
    return c.display_name.toLowerCase().includes(q) || c.username.toLowerCase().includes(q);
  });

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D]">
      <header className="sticky top-0 z-10 bg-[#FAFAFD]/90 dark:bg-[#0D0D13]/90 backdrop-blur-md border-b border-[#11111B]/10 dark:border-white/[0.08]">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
              Contacts & Connections
            </h1>
            <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
              Private directory on SPIME. Your contact graph is never exposed publicly.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] self-start">
            <button
              type="button"
              onClick={() => setTab('contacts')}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors tabular-nums',
                tab === 'contacts'
                  ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD] shadow-xs'
                  : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
              )}
            >
              Contacts ({contacts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('discover')}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors',
                tab === 'discover'
                  ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD] shadow-xs'
                  : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
              )}
            >
              Find people
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto p-4 sm:p-8 space-y-6">
        {(incomingRequests.length > 0 || outgoingRequests.length > 0) && (
          <section className="bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#11111B]/10 dark:border-white/[0.08] flex items-center justify-between">
              <h2 className="font-display text-sm font-bold">Connection requests</h2>
              <span className="text-[11px] font-mono text-[#71718A] dark:text-[#717184] tabular-nums">
                {incomingRequests.length} incoming · {outgoingRequests.length} sent
              </span>
            </div>
            <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
              {incomingRequests.map((request) => (
                <li key={request.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <Link
                    to={`/app/profile/${request.sender?.username || ''}`}
                    className="flex items-center gap-3 min-w-0"
                  >
                    <Avatar
                      src={request.sender?.avatar_url}
                      name={request.sender?.display_name || 'SPIME member'}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {request.sender?.display_name || 'SPIME member'}
                      </p>
                      <p className="text-[11px] text-[#52526B] dark:text-[#A1A1B5] truncate">
                        @{request.sender?.username || 'member'}
                        {request.message ? ` · ${request.message}` : ' wants to connect'}
                      </p>
                    </div>
                  </Link>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      onClick={() => respondMutation.mutate({ id: request.id, action: 'accept' })}
                      loading={respondMutation.isPending && respondMutation.variables?.id === request.id}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => respondMutation.mutate({ id: request.id, action: 'reject' })}
                    >
                      <X className="h-3.5 w-3.5" />
                      Decline
                    </Button>
                  </div>
                </li>
              ))}
              {outgoingRequests.map((request) => (
                <li key={request.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      src={request.receiver?.avatar_url}
                      name={request.receiver?.display_name || 'SPIME member'}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {request.receiver?.display_name || 'SPIME member'}
                      </p>
                      <p className="text-[11px] text-[#52526B] dark:text-[#A1A1B5] truncate">
                        @{request.receiver?.username || 'member'} · request pending
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => cancelRequestMutation.mutate(request.id)}
                    loading={cancelRequestMutation.isPending}
                  >
                    Cancel request
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(incomingFollows.length > 0 || outgoingFollows.length > 0) && (
          <section className="bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#11111B]/10 dark:border-white/[0.08]">
              <h2 className="font-display text-sm font-bold">Follow requests</h2>
              <p className="text-[11px] text-[#71718A] dark:text-[#717184] mt-0.5">
                Required because these accounts keep their following list private.
              </p>
            </div>
            <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
              {incomingFollows.map((request) => (
                <li key={request.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <Link
                    to={`/app/profile/${request.sender?.username || ''}`}
                    className="flex items-center gap-3 min-w-0"
                  >
                    <Avatar
                      src={request.sender?.avatar_url}
                      name={request.sender?.display_name || 'SPIME member'}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {request.sender?.display_name || 'SPIME member'}
                      </p>
                      <p className="text-[11px] text-[#52526B] dark:text-[#A1A1B5] truncate">
                        @{request.sender?.username || 'member'} wants to follow you
                      </p>
                    </div>
                  </Link>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      onClick={() => respondFollowMutation.mutate({ id: request.id, action: 'accept' })}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => respondFollowMutation.mutate({ id: request.id, action: 'reject' })}
                    >
                      <X className="h-3.5 w-3.5" />
                      Decline
                    </Button>
                  </div>
                </li>
              ))}
              {outgoingFollows.map((request) => (
                <li key={request.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={request.receiver?.display_name || 'SPIME member'} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {request.receiver?.display_name || 'SPIME member'}
                      </p>
                      <p className="text-[11px] text-[#52526B] dark:text-[#A1A1B5] truncate">
                        Follow request pending.
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => cancelFollowRequestMutation.mutate(request.receiver_id)}
                  >
                    Cancel
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === 'contacts' && (
          <div className="bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl overflow-hidden">
            {contacts.length > 0 && (
              <div className="px-5 py-3.5 border-b border-[#11111B]/10 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] self-start">
                  <button
                    type="button"
                    onClick={() => setContactFilter('all')}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors',
                      contactFilter === 'all'
                        ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD]'
                        : 'text-[#52526B] dark:text-[#A1A1B5]'
                    )}
                  >
                    All ({contacts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactFilter('online')}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5',
                      contactFilter === 'online'
                        ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD]'
                        : 'text-[#52526B] dark:text-[#A1A1B5]'
                    )}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                    Online ({onlineCount})
                  </button>
                </div>

                <div className="relative sm:w-64">
                  <Search className="h-3.5 w-3.5 text-[#71718A] dark:text-[#717184] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={contactQuery}
                    onChange={(e) => setContactQuery(e.target.value)}
                    placeholder="Filter contacts..."
                    aria-label="Filter contacts"
                    className="w-full h-9 pl-8.5 pr-3 rounded-xl text-xs bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>
            )}

            {contactsQuery.isLoading && <LoadingState label="Loading contacts..." />}
            {contactsQuery.isError && <ErrorState onRetry={() => void contactsQuery.refetch()} />}
            {!contactsQuery.isLoading && !contactsQuery.isError && contacts.length === 0 && (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No contacts yet"
                description="Search by username or accept incoming requests to build your private contacts."
                action={
                  <Button size="sm" onClick={() => setTab('discover')}>
                    Find people
                  </Button>
                }
              />
            )}
            {!contactsQuery.isLoading && !contactsQuery.isError && contacts.length > 0 && filteredContacts.length === 0 && (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No matching contacts"
                description="Try switching back to All or clearing your filter."
              />
            )}
            <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
              {filteredContacts.map((c) => (
                <li
                  key={c.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#E8E6F3]/40 dark:hover:bg-[#1D1D28]/60 transition-colors"
                >
                  <Link to={`/app/profile/${c.username}`} className="flex items-center gap-3.5 min-w-0">
                    <Avatar src={c.avatar_url} name={c.display_name} size="md" status={c.online_status} showStatus />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">{c.display_name}</p>
                      <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">
                        <span className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">@{c.username}</span>
                        {c.bio ? ` · ${c.bio}` : ''}
                      </p>
                    </div>
                  </Link>

                  <div className="flex items-center gap-2 shrink-0">
                    {c.follow_state && (
                      <FollowButton
                        targetUserId={c.id}
                        targetUsername={c.username}
                        targetDisplayName={c.display_name}
                        isPrivateAccount={c.is_private}
                        followState={c.follow_state}
                        size="sm"
                      />
                    )}
                    <Button size="sm" variant="secondary" onClick={() => void startDirectChat(c.id)}>
                      <MessageSquare className="h-3.5 w-3.5" />
                      Message
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${c.display_name}`}
                      title={`Remove ${c.display_name} from contacts`}
                      onClick={() => removeContactMutation.mutate(c)}
                      loading={removeContactMutation.isPending && removeContactMutation.variables?.id === c.id}
                    >
                      <UserMinus className="h-4 w-4 text-[#71718A] hover:text-[#EF4444]" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}



        {tab === 'discover' && (
          <div className="bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl p-5 space-y-4">
            <div className="relative">
              <Search className="h-4 w-4 text-[#71718A] dark:text-[#717184] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by display name or username..."
                className="w-full h-10 pl-10 pr-4 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>

            {discoverQuery.isLoading ? (
              <LoadingState label="Searching users..." />
            ) : (discoverQuery.data?.profiles.length || 0) === 0 ? (
              <EmptyState
                icon={<Search className="h-5 w-5" />}
                title="No matching users"
                description="Try another name or username."
              />
            ) : (
              <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
                {(discoverQuery.data?.profiles || []).map((p) => {
                  const isContact = contactIds.has(p.id);
                  const incoming = incomingRequests.find((r) => r.sender_id === p.id);
                  const outgoing = outgoingRequests.find((r) => r.receiver_id === p.id);
                  return (
                    <li key={p.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <Link to={`/app/profile/${p.username}`} className="flex items-center gap-3 min-w-0">
                        <Avatar src={p.avatar_url} name={p.display_name} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">{p.display_name}</p>
                          <p className="text-[11px] text-[#71718A] dark:text-[#717184] truncate tabular-nums">
                            <span className="font-mono text-[#7C3AED] dark:text-[#C4B5FD]">@{p.username}</span>
                            {p.followers_count !== undefined && (
                              <> · {p.followers_count} {p.followers_count === 1 ? 'follower' : 'followers'}</>
                            )}
                          </p>
                        </div>
                      </Link>
                      <div className="flex items-center gap-2 shrink-0">
                        {p.follow_state && (
                          <FollowButton
                            targetUserId={p.id}
                            targetUsername={p.username}
                            targetDisplayName={p.display_name}
                            isPrivateAccount={p.is_private}
                            followState={p.follow_state}
                            size="sm"
                          />
                        )}
                        {isContact ? (
                          <>
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#16A34A] dark:text-[#4ADE80]">
                              <UserCheck className="h-3.5 w-3.5" />
                              Connected
                            </span>
                            <Button size="sm" variant="secondary" onClick={() => void startDirectChat(p.id)}>
                              <MessageSquare className="h-3.5 w-3.5" />
                              Message
                            </Button>
                          </>
                        ) : incoming ? (
                          <Button
                            size="sm"
                            onClick={() => respondMutation.mutate({ id: incoming.id, action: 'accept' })}
                            loading={respondMutation.isPending && respondMutation.variables?.id === incoming.id}
                          >
                            <Check className="h-3.5 w-3.5" />
                            Accept request
                          </Button>
                        ) : outgoing ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => cancelRequestMutation.mutate(outgoing.id)}
                          >
                            Requested · Cancel
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => sendRequestMutation.mutate({ receiverId: p.id })}
                            loading={
                              sendRequestMutation.isPending &&
                              sendRequestMutation.variables?.receiverId === p.id
                            }
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            Connect
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
