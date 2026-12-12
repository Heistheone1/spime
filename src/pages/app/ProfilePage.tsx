import React from 'react';
import { useParams, useNavigate, useOutletContext, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  Calendar,
  Check,
  Flag,
  Lock,
  MessageSquare,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatFollowCount } from '../../lib/followLogic';
import type {
  ConversationSummary,
  FollowRequestItem,
  FollowUserListItem,
  ProfileDetailResponse,
} from '../../lib/types';
import { useAuth } from '../../context/AuthContext';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';
import { FollowButton } from '../../components/FollowButton';
import { cn } from '../../lib/utils';

type ProfileTab = 'overview' | 'followers' | 'following' | 'requests';

const LIST_PAGE_SIZE = 20;

export default function ProfilePage({ defaultTab = 'overview' }: { defaultTab?: 'overview' | 'followers' | 'following' }) {
  const { username } = useParams<{ username: string }>();
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const outletCtx = useOutletContext<{ openSearch?: () => void } | null>();
  const queryClient = useQueryClient();

  const [tab, setTab] = React.useState<ProfileTab>(defaultTab);
  const [listSearch, setListSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [listOffset, setListOffset] = React.useState(0);
  const [accumulatedItems, setAccumulatedItems] = React.useState<FollowUserListItem[]>([]);

  React.useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab, username]);

  React.useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(listSearch.trim());
    }, 180);
    return () => clearTimeout(t);
  }, [listSearch]);

  // Reset pagination whenever switching profile, tab, or search term
  React.useEffect(() => {
    setListOffset(0);
    setAccumulatedItems([]);
  }, [username, tab, debouncedSearch]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['profile', username],
    queryFn: () => apiFetch<ProfileDetailResponse>(`/api/profiles/${username}`),
    enabled: Boolean(username),
  });

  const convsQuery = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
  });

  const isSelf = Boolean(data && currentUser?.id === data.profile.id);

  const followRequestsQuery = useQuery({
    queryKey: ['follow-requests'],
    queryFn: () => apiFetch<{ incoming: FollowRequestItem[]; outgoing: FollowRequestItem[] }>('/api/follow-requests'),
    enabled: isSelf,
  });

  const listKind = tab === 'followers' || tab === 'following' ? tab : null;
  const followListQuery = useQuery({
    queryKey: ['follow-list', username, listKind, debouncedSearch, listOffset],
    queryFn: () =>
      apiFetch<{ users: FollowUserListItem[]; total: number; hasMore: boolean }>(
        `/api/profiles/${username}/${listKind}?q=${encodeURIComponent(debouncedSearch)}&limit=${LIST_PAGE_SIZE}&offset=${listOffset}`
      ),
    enabled: Boolean(username && listKind && data?.can_view_lists),
  });

  React.useEffect(() => {
    if (!followListQuery.data) return;
    if (listOffset === 0) {
      setAccumulatedItems(followListQuery.data.users);
    } else {
      setAccumulatedItems((prev) => {
        const seen = new Set(prev.map((item) => item.user.id));
        const next = followListQuery.data!.users.filter((item) => !seen.has(item.user.id));
        return [...prev, ...next];
      });
    }
  }, [followListQuery.data, listOffset]);

  const respondFollowRequestMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'reject' }) =>
      apiFetch(`/api/follow-requests/${id}/respond`, { method: 'POST', json: { action } }),
    onSuccess: async (_res, vars) => {
      toast({
        type: vars.action === 'accept' ? 'success' : 'info',
        title: vars.action === 'accept' ? 'Follow request accepted' : 'Follow request declined',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['follow-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['profile'] }),
        queryClient.invalidateQueries({ queryKey: ['follow-list'] }),
      ]);
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to process request' });
    },
  });

  const removeFollowerMutation = useMutation({
    mutationFn: (followerUserId: string) =>
      apiFetch(`/api/follows/followers/${followerUserId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast({ type: 'info', title: 'Follower removed' });
      setListOffset(0);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profile'] }),
        queryClient.invalidateQueries({ queryKey: ['follow-list'] }),
      ]);
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to remove follower' });
    },
  });

  if (isLoading) return <LoadingState label="Loading profile..." />;
  if (isError || !data) return <ErrorState title="Profile not found" onRetry={() => void refetch()} />;

  const {
    profile,
    isBlocked,
    followers_count,
    following_count,
    follow_state,
    mutual_followers,
    mutual_followers_count,
    can_view_lists,
    lists_restriction_reason,
    can_message,
  } = data;

  const sharedConversations = (convsQuery.data?.conversations || []).filter((c) =>
    c.members.some((m) => m.user_id === profile.id)
  );
  const incomingFollowRequests = followRequestsQuery.data?.incoming || [];

  const switchTab = (next: ProfileTab) => {
    setTab(next);
    if (next === 'overview') {
      navigate(`/app/profile/${profile.username}`);
    } else if (next === 'followers') {
      navigate(`/app/profile/${profile.username}/followers`);
    } else if (next === 'following') {
      navigate(`/app/profile/${profile.username}/following`);
    }
  };

  const handleMessage = async () => {
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/direct', {
        method: 'POST',
        json: { peerUserId: profile.id },
      });
      await queryClient.invalidateQueries({ queryKey: ['conversations'] });
      navigate(`/app/chats/${res.conversation.id}`);
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to start conversation' });
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D] p-4 sm:p-8">
      <div className="max-w-3xl mx-auto rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] overflow-hidden shadow-xs">
        {/* Banner */}
        <div className="h-28 spime-wallpaper-mesh border-b border-[#11111B]/10 dark:border-white/[0.08] relative flex items-start justify-between px-4 sm:px-6 py-3.5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="h-8 px-2.5 rounded-xl bg-white/85 dark:bg-[#101016]/85 backdrop-blur-sm border border-[#11111B]/10 dark:border-white/10 text-xs font-medium text-[#11111B] dark:text-[#F5F5FA] hover:bg-white dark:hover:bg-[#15151E] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2.5">
            {outletCtx?.openSearch && (
              <button
                type="button"
                onClick={() => outletCtx.openSearch?.()}
                aria-label="Search people"
                className="h-8 px-2.5 rounded-xl bg-white/85 dark:bg-[#101016]/85 backdrop-blur-sm border border-[#11111B]/10 dark:border-white/10 text-xs font-medium text-[#11111B] dark:text-[#F5F5FA] hover:border-[#8B5CF6]/45 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Search className="h-3.5 w-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" />
                <span>Find people</span>
              </button>
            )}
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#52526B] dark:text-[#A1A1B5]">
              {profile.is_private ? (
                <>
                  <Lock className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  Private account
                </>
              ) : (
                <>
                  <ShieldCheck className="h-3.5 w-3.5 text-[#8B5CF6]" />
                  SPIME identity
                </>
              )}
            </span>
          </div>
        </div>

        <div className="px-6 sm:px-8 pb-8 space-y-5">
          {/* Avatar overlapping banner cleanly without obscuring name or counters */}
          <div className="relative z-10 -mt-12 flex items-end justify-between">
            <Avatar
              src={profile.avatar_url}
              name={profile.display_name}
              size="xl"
              status={profile.online_status}
              showStatus
              className="ring-4 ring-white dark:ring-[#101016] rounded-full shrink-0 bg-white dark:bg-[#101016]"
            />
          </div>

          {/* Display Name, Handle, Mutual Indicator & Authoritative Counters */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-2xl font-bold text-[#11111B] dark:text-[#F5F5FA] tracking-tight truncate">
                  {profile.display_name}
                </h1>
                {!isSelf && follow_state.is_mutual && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD]">
                    <UserCheck className="h-3.5 w-3.5" />
                    Mutual
                  </span>
                )}
                {!isSelf && !follow_state.is_mutual && follow_state.is_followed_by && (
                  <span className="text-[11px] font-medium text-[#71718A] dark:text-[#A1A1B5]">
                    Follows you
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1">
                <p className="font-mono text-xs text-[#7C3AED] dark:text-[#C4B5FD]">@{profile.username}</p>
                <span className="text-[#11111B]/20 dark:text-white/15">·</span>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" />
                  Joined {new Date(profile.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                </p>
              </div>
            </div>

            {/* Interactive Authoritative Counts */}
            <div className="flex items-center gap-6 shrink-0">
              <button
                type="button"
                onClick={() => switchTab('followers')}
                className="text-left group cursor-pointer focus:outline-none"
                aria-label={`View ${followers_count} followers`}
              >
                <p
                  data-testid="followers-count"
                  className="font-display text-lg font-bold tabular-nums text-[#11111B] dark:text-[#F5F5FA] group-hover:text-[#7C3AED] dark:group-hover:text-[#C4B5FD] transition-colors"
                >
                  {formatFollowCount(followers_count)}
                </p>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5]">
                  {followers_count === 1 ? 'Follower' : 'Followers'}
                </p>
              </button>

              <div className="h-7 w-px bg-[#11111B]/10 dark:bg-white/[0.08]" aria-hidden="true" />

              <button
                type="button"
                onClick={() => switchTab('following')}
                className="text-left group cursor-pointer focus:outline-none"
                aria-label={`View ${following_count} following`}
              >
                <p
                  data-testid="following-count"
                  className="font-display text-lg font-bold tabular-nums text-[#11111B] dark:text-[#F5F5FA] group-hover:text-[#7C3AED] dark:group-hover:text-[#C4B5FD] transition-colors"
                >
                  {formatFollowCount(following_count)}
                </p>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5]">Following</p>
              </button>
            </div>
          </div>

          {/* Incoming Follow Request Banner when viewing requester's profile */}
          {!isSelf && follow_state.has_incoming_request && follow_state.incoming_request_id && (
            <div className="p-3.5 rounded-xl bg-[#8B5CF6]/[0.08] border border-[#8B5CF6]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs font-medium text-[#11111B] dark:text-[#F5F5FA]">
                <span className="font-semibold">{profile.display_name}</span> requested to follow you.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  loading={respondFollowRequestMutation.isPending}
                  onClick={() =>
                    respondFollowRequestMutation.mutate({
                      id: follow_state.incoming_request_id!,
                      action: 'accept',
                    })
                  }
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={respondFollowRequestMutation.isPending}
                  onClick={() =>
                    respondFollowRequestMutation.mutate({
                      id: follow_state.incoming_request_id!,
                      action: 'reject',
                    })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                  Decline
                </Button>
              </div>
            </div>
          )}

          {/* Mutual Followers Indicator */}
          {!isSelf && mutual_followers_count > 0 && (
            <div className="flex items-center gap-2.5 text-xs text-[#52526B] dark:text-[#A1A1B5]">
              <div className="flex -space-x-2">
                {mutual_followers.slice(0, 3).map((mf) => (
                  <Link key={mf.id} to={`/app/profile/${mf.username}`} title={mf.display_name}>
                    <Avatar
                      src={mf.avatar_url}
                      name={mf.display_name}
                      size="xs"
                      className="ring-2 ring-white dark:ring-[#101016] rounded-full"
                    />
                  </Link>
                ))}
              </div>
              <p>
                Followed by{' '}
                <Link
                  to={`/app/profile/${mutual_followers[0].username}`}
                  className="font-medium text-[#11111B] dark:text-[#F5F5FA] hover:underline"
                >
                  {mutual_followers[0].display_name}
                </Link>
                {mutual_followers_count > 1 && (
                  <>
                    {' '}and{' '}
                    <button
                      type="button"
                      onClick={() => switchTab('followers')}
                      className="font-medium text-[#11111B] dark:text-[#F5F5FA] hover:underline cursor-pointer"
                    >
                      {mutual_followers_count - 1} {mutual_followers_count - 1 === 1 ? 'other' : 'others'}
                    </button>
                  </>
                )}{' '}
                you follow
              </p>
            </div>
          )}

          {/* Primary Action Row */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isSelf ? (
              <>
                <Link to="/app/settings/account">
                  <Button size="sm">
                    <Settings className="h-4 w-4" />
                    Edit profile
                  </Button>
                </Link>
                <Link to="/app/settings/privacy">
                  <Button size="sm" variant="secondary">
                    <Lock className="h-4 w-4" />
                    Privacy controls
                  </Button>
                </Link>
              </>
            ) : (
              <>
                <FollowButton
                  targetUserId={profile.id}
                  targetUsername={profile.username}
                  targetDisplayName={profile.display_name}
                  isPrivateAccount={profile.is_private}
                  followState={follow_state}
                  isSelf={isSelf}
                  isBlocked={isBlocked}
                  size="sm"
                />
                <Button size="sm" variant="secondary" onClick={handleMessage} disabled={!can_message}>
                  <MessageSquare className="h-4 w-4" />
                  Message
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (isBlocked) {
                      await apiFetch(`/api/blocked/${profile.id}`, { method: 'DELETE' });
                      toast({ type: 'info', title: 'User unblocked' });
                    } else {
                      await apiFetch('/api/blocked', { method: 'POST', json: { userId: profile.id } });
                      toast({ type: 'info', title: 'User blocked' });
                    }
                    await Promise.all([
                      refetch(),
                      queryClient.invalidateQueries({ queryKey: ['follow-list'] }),
                      queryClient.invalidateQueries({ queryKey: ['follow-requests'] }),
                    ]);
                  }}
                >
                  <Ban className="h-4 w-4" />
                  {isBlocked ? 'Unblock' : 'Block'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await apiFetch('/api/reports', {
                      method: 'POST',
                      json: { reportedUserId: profile.id, reason: 'Profile report' },
                    });
                    toast({ type: 'success', title: 'Report submitted' });
                  }}
                >
                  <Flag className="h-4 w-4" />
                  Report
                </Button>
              </>
            )}
          </div>

          {/* Profile Navigation Tabs */}
          <div className="border-b border-[#11111B]/10 dark:border-white/[0.08] flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['overview', 'Overview'],
                ['followers', `Followers (${followers_count})`],
                ['following', `Following (${following_count})`],
                ...(isSelf && (profile.is_private || incomingFollowRequests.length > 0)
                  ? ([['requests', `Requests (${incomingFollowRequests.length})`]] as Array<[ProfileTab, string]>)
                  : []),
              ] as Array<[ProfileTab, string]>
            ).map(([tId, label]) => (
              <button
                key={tId}
                type="button"
                onClick={() => switchTab(tId)}
                className={cn(
                  'px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer tabular-nums',
                  tab === tId
                    ? 'border-[#8B5CF6] text-[#7C3AED] dark:text-[#C4B5FD]'
                    : 'border-transparent text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          {tab === 'overview' && (
            <div className="space-y-6">
              {profile.bio ? (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                    About
                  </p>
                  <p className="text-sm text-[#11111B] dark:text-[#F5F5FA] leading-relaxed">{profile.bio}</p>
                </div>
              ) : (
                <p className="text-xs text-[#71718A] dark:text-[#717184]">
                  {isSelf ? 'Add a short bio in Account Settings so people know what you work on.' : 'No bio added.'}
                </p>
              )}

              {!isSelf && sharedConversations.length > 0 && (
                <div className="pt-5 border-t border-[#11111B]/10 dark:border-white/[0.08] space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184] flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-[#8B5CF6]" />
                    Shared conversations ({sharedConversations.length})
                  </p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {sharedConversations.slice(0, 6).map((conv) => (
                      <Link
                        key={conv.id}
                        to={conv.type === 'group' ? `/app/groups/${conv.id}` : `/app/chats/${conv.id}`}
                        className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] hover:border-[#8B5CF6]/40 transition-colors"
                      >
                        <Avatar src={conv.avatar_url} name={conv.name} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">{conv.name}</p>
                          <p className="text-[11px] text-[#71718A] dark:text-[#717184] capitalize">{conv.type} thread</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {(tab === 'followers' || tab === 'following') && (
            <div className="space-y-4">
              {!can_view_lists ? (
                <EmptyState
                  icon={<Lock className="h-5 w-5" />}
                  title={tab === 'followers' ? 'Followers list is private' : 'Following list is private'}
                  description={
                    lists_restriction_reason ||
                    'Only authorized followers can view this account’s followers and following lists.'
                  }
                />
              ) : (
                <>
                  <div className="relative">
                    <Search className="h-4 w-4 text-[#71718A] dark:text-[#717184] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={listSearch}
                      onChange={(e) => setListSearch(e.target.value)}
                      placeholder={`Search ${tab}...`}
                      aria-label={`Search ${tab}`}
                      className="w-full h-10 pl-10 pr-4 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:border-[#8B5CF6] focus:outline-none"
                    />
                  </div>

                  {followListQuery.isLoading && listOffset === 0 ? (
                    <div className="space-y-2.5" aria-label="Loading follow list">
                      {[0, 1, 2].map((idx) => (
                        <div
                          key={idx}
                          className="h-16 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] animate-pulse"
                        />
                      ))}
                    </div>
                  ) : followListQuery.isError ? (
                    <ErrorState
                      title={`Unable to load ${tab}`}
                      description={
                        followListQuery.error instanceof Error
                          ? followListQuery.error.message
                          : 'Please try again.'
                      }
                      onRetry={() => void followListQuery.refetch()}
                    />
                  ) : accumulatedItems.length === 0 ? (
                    <EmptyState
                      icon={<Users className="h-5 w-5" />}
                      title={
                        debouncedSearch
                          ? `No matching ${tab}`
                          : tab === 'followers'
                            ? 'No followers yet'
                            : 'Not following anyone yet'
                      }
                      description={
                        debouncedSearch
                          ? 'Try clearing your search or entering another name.'
                          : tab === 'followers'
                            ? 'When people follow this account, they will appear here.'
                            : 'Discover people in Contacts to start following accounts on SPIME.'
                      }
                    />
                  ) : (
                    <>
                      <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06] rounded-xl border border-[#11111B]/10 dark:border-white/[0.08]">
                        {accumulatedItems.map((item) => {
                          const rowIsSelf = currentUser?.id === item.user.id;
                          return (
                            <li
                              key={item.user.id}
                              className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F0EFF7]/60 dark:hover:bg-[#15151E]/60 transition-colors"
                            >
                              <Link
                                to={`/app/profile/${item.user.username}`}
                                className="flex items-center gap-3 min-w-0 flex-1"
                              >
                                <Avatar
                                  src={item.user.avatar_url}
                                  name={item.user.display_name}
                                  size="md"
                                  status={item.user.online_status}
                                  showStatus
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">
                                      {item.user.display_name}
                                    </p>
                                    {item.follow_state.is_mutual && (
                                      <span className="text-[10.5px] font-medium text-[#7C3AED] dark:text-[#C4B5FD] shrink-0">
                                        Mutual
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">
                                    <span className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">
                                      @{item.user.username}
                                    </span>
                                    {item.user.bio && (
                                      <span className="hidden sm:inline"> · {item.user.bio}</span>
                                    )}
                                  </p>
                                </div>
                              </Link>

                              <div className="flex items-center gap-2 shrink-0 pl-[52px] sm:pl-0">
                                {!rowIsSelf && (
                                  <FollowButton
                                    targetUserId={item.user.id}
                                    targetUsername={item.user.username}
                                    targetDisplayName={item.user.display_name}
                                    isPrivateAccount={item.user.is_private}
                                    followState={item.follow_state}
                                    size="sm"
                                  />
                                )}
                                {isSelf && tab === 'followers' && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Remove follower ${item.user.display_name}`}
                                    disabled={removeFollowerMutation.isPending}
                                    onClick={() => removeFollowerMutation.mutate(item.user.id)}
                                  >
                                    <UserMinus className="h-4 w-4 text-[#71718A] hover:text-[#EF4444]" />
                                  </Button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>

                      {followListQuery.data?.hasMore && (
                        <div className="flex justify-center pt-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={followListQuery.isFetching}
                            onClick={() => setListOffset((prev) => prev + LIST_PAGE_SIZE)}
                          >
                            Load more
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'requests' && isSelf && (
            <div className="space-y-3">
              {followRequestsQuery.isLoading ? (
                <LoadingState label="Loading follow requests..." />
              ) : incomingFollowRequests.length === 0 ? (
                <EmptyState
                  icon={<UserCheck className="h-5 w-5" />}
                  title="No pending follow requests"
                  description="When someone requests to follow your private account, they will appear here for approval."
                />
              ) : (
                <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06] rounded-xl border border-[#11111B]/10 dark:border-white/[0.08]">
                  {incomingFollowRequests.map((req) => (
                    <li
                      key={req.id}
                      className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <Link
                        to={`/app/profile/${req.sender?.username}`}
                        className="flex items-center gap-3 min-w-0"
                      >
                        <Avatar
                          src={req.sender?.avatar_url}
                          name={req.sender?.display_name || 'User'}
                          size="md"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">
                            {req.sender?.display_name}
                          </p>
                          <p className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">
                            @{req.sender?.username}
                          </p>
                        </div>
                      </Link>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          loading={respondFollowRequestMutation.isPending}
                          onClick={() => respondFollowRequestMutation.mutate({ id: req.id, action: 'accept' })}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={respondFollowRequestMutation.isPending}
                          onClick={() => respondFollowRequestMutation.mutate({ id: req.id, action: 'reject' })}
                        >
                          <X className="h-3.5 w-3.5" />
                          Decline
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
