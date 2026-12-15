import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ExternalLink, Search, ShieldCheck, ShieldOff, UserRoundX } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { UserProfile } from '../../lib/types';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { AdminLayout } from './AdminLayout';
import { cn } from '../../lib/utils';

type AdminUser = UserProfile & { follower_count?: number };
type StatusFilter = 'all' | 'active' | 'suspended';

interface UsersResponse {
  users: AdminUser[];
  total: number;
}

export default function AdminUsers() {
  const { user: me } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [status, setStatus] = React.useState<StatusFilter>('all');
  const [target, setTarget] = React.useState<AdminUser | null>(null);
  const [reason, setReason] = React.useState('');

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['admin-users', debounced, status],
    queryFn: () => {
      const params = new URLSearchParams();
      if (debounced) params.set('search', debounced);
      if (status !== 'all') params.set('status', status);
      return apiFetch<UsersResponse>(`/api/admin/users?${params.toString()}`);
    },
  });

  const suspendMutation = useMutation({
    mutationFn: (variables: { userId: string; action: 'suspend' | 'unsuspend'; reason?: string }) =>
      apiFetch<{ ok: boolean; user: UserProfile }>(`/api/admin/users/${variables.userId}/suspend`, {
        method: 'PATCH',
        json: { action: variables.action, reason: variables.reason || '' },
      }),
    onSuccess: (_res, variables) => {
      toast({
        type: 'success',
        title: variables.action === 'suspend' ? 'User suspended' : 'User restored',
        description:
          variables.action === 'suspend'
            ? 'Their active sessions were revoked.'
            : 'They can sign in and message again.',
      });
      setTarget(null);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Action failed' });
    },
  });

  const users = data?.users || [];
  const suspendedCount = users.filter((u) => u.is_suspended).length;

  return (
    <AdminLayout
      title="Users"
      description="Search accounts, review roles, and suspend or restore access."
    >
      <div className="rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71718A]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username, display name, or email"
              className="pl-9"
              aria-label="Search users"
            />
          </div>
          <div className="flex gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08]">
            {(['all', 'active', 'suspended'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setStatus(option)}
                className={cn(
                  'h-8 px-3 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer',
                  status === option
                    ? 'bg-white dark:bg-[#232332] shadow-sm text-[#11111B] dark:text-[#F5F5FA]'
                    : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                )}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-[#71718A] dark:text-[#717184]">
          {data ? `${data.total} account${data.total === 1 ? '' : 's'} match` : 'Loading accounts...'}
          {status === 'all' && users.length > 0 ? ` · ${suspendedCount} shown suspended` : ''}
        </p>
      </div>

      {isPending ? (
        <LoadingState label="Loading users..." />
      ) : error ? (
        <ErrorState
          title="Could not load users"
          description="The user directory endpoint failed. Retry to try again."
          onRetry={() => void refetch()}
        />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<UserRoundX className="h-5 w-5" />}
          title="No accounts found"
          description="Adjust the search term or status filter to see more accounts."
        />
      ) : (
        <div className="rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#11111B]/8 dark:divide-white/[0.06]">
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                  <th className="px-4 py-3 font-semibold">Account</th>
                  <th className="px-4 py-3 font-semibold hidden md:table-cell">Email</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold hidden lg:table-cell">Followers</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#11111B]/8 dark:divide-white/[0.06]">
                {users.map((user) => {
                  const isSelf = user.id === me?.id;
                  return (
                    <tr key={user.id} className="hover:bg-[#F0EFF7]/40 dark:hover:bg-[#1D1D28]/50 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar src={user.avatar_url} name={user.display_name} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{user.display_name}</p>
                            <p className="text-[11px] text-[#71718A] dark:text-[#717184] truncate">
                              @{user.username}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell text-xs text-[#52526B] dark:text-[#A1A1B5]">
                        {user.email || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase tracking-wide',
                            user.role === 'admin'
                              ? 'bg-[#7C3AED]/12 text-[#7C3AED] dark:bg-[#8B5CF6]/18 dark:text-[#C4B5FD]'
                              : 'bg-[#F0EFF7] text-[#52526B] dark:bg-white/[0.06] dark:text-[#A1A1B5]'
                          )}
                        >
                          {user.role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase tracking-wide',
                            user.is_suspended
                              ? 'bg-[#EF4444]/12 text-[#EF4444]'
                              : 'bg-[#22C55E]/12 text-[#16A34A] dark:text-[#4ADE80]'
                          )}
                        >
                          {user.is_suspended ? 'Suspended' : 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell text-xs tabular-nums text-[#52526B] dark:text-[#A1A1B5]">
                        {user.follower_count ?? 0}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            to={`/app/profile/${user.username}`}
                            className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]"
                            aria-label={`View ${user.username}'s profile`}
                            title="View profile"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                          {isSelf ? (
                            <span className="text-[10.5px] text-[#71718A] dark:text-[#717184] px-2">
                              You
                            </span>
                          ) : user.role === 'admin' ? (
                            <span className="text-[10.5px] text-[#71718A] dark:text-[#717184] px-2">
                              Protected
                            </span>
                          ) : user.is_suspended ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                suspendMutation.mutate({ userId: user.id, action: 'unsuspend' })
                              }
                              loading={
                                suspendMutation.isPending &&
                                suspendMutation.variables?.userId === user.id
                              }
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Restore
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => {
                                setTarget(user);
                                setReason('');
                              }}
                            >
                              <ShieldOff className="h-3.5 w-3.5" />
                              Suspend
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(target)}
        onClose={() => {
          setTarget(null);
          setReason('');
        }}
        title={`Suspend @${target?.username || ''}`}
        description="Suspending revokes every active session immediately. The account can be restored at any time."
      >
        <div className="space-y-4">
          <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">
            Reason (stored in the moderation log)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="Policy violation, abuse report, spam..."
              className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/55"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={suspendMutation.isPending}
              onClick={() =>
                target && suspendMutation.mutate({ userId: target.id, action: 'suspend', reason })
              }
            >
              <ShieldOff className="h-4 w-4" />
              Suspend account
            </Button>
          </div>
        </div>
      </Modal>
    </AdminLayout>
  );
}
