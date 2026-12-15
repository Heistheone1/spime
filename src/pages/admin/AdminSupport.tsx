import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock3, MessageSquareReply, RefreshCw, ShieldOff, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';
import { AdminLayout } from './AdminLayout';
import { cn } from '../../lib/utils';

type SupportStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

interface SupportRequest {
  id: string;
  category: string;
  description: string;
  status: SupportStatus;
  report_status: string;
  message_id: string | null;
  resolution_notes: string | null;
  created_at: string;
  updated_at: string;
  reporter: { id: string; username: string; display_name: string; avatar_url: string | null };
  reported_user: {
    id: string;
    username: string;
    display_name: string;
    avatar_url: string | null;
    is_suspended: boolean;
  };
}

interface SupportResponse {
  requests: SupportRequest[];
  total: number;
}

const FILTERS: Array<{ value: 'all' | SupportStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

const STATUS_STYLE: Record<SupportStatus, string> = {
  open: 'bg-[#EF4444]/12 text-[#DC2626] dark:text-[#F87171]',
  in_progress: 'bg-[#F59E0B]/14 text-[#B45309] dark:text-[#FBBF24]',
  resolved: 'bg-[#22C55E]/14 text-[#15803D] dark:text-[#4ADE80]',
  closed: 'bg-[#71718A]/14 text-[#52526B] dark:text-[#A1A1B5]',
};

export default function AdminSupport() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<'all' | SupportStatus>('open');
  const [replyTo, setReplyTo] = React.useState<SupportRequest | null>(null);
  const [reply, setReply] = React.useState('');

  const { data, isPending, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-support', filter],
    queryFn: () =>
      apiFetch<SupportResponse>(
        `/api/admin/support/requests${filter === 'all' ? '' : `?status=${filter}`}`
      ),
  });

  const updateMutation = useMutation({
    mutationFn: (variables: { id: string; status?: SupportStatus; response?: string }) =>
      apiFetch<{ ok: boolean }>(`/api/admin/support/requests/${variables.id}`, {
        method: 'PATCH',
        json: {
          ...(variables.status ? { status: variables.status } : {}),
          ...(variables.response ? { response: variables.response } : {}),
        },
      }),
    onSuccess: (_res, variables) => {
      toast({
        type: 'success',
        title: variables.response ? 'Reply sent' : 'Request updated',
        description: variables.response
          ? 'The reporter received a notification with your response.'
          : 'The moderation queue has been updated.',
      });
      setReplyTo(null);
      setReply('');
      void queryClient.invalidateQueries({ queryKey: ['admin-support'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
    },
    onError: (err) => {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Update failed' });
    },
  });

  const requests = data?.requests || [];

  return (
    <AdminLayout
      title="Support & reports"
      description="Every report filed by a member, mapped to the moderation queue."
      actions={
        <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      }
    >
      <div className="flex gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] overflow-x-auto">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setFilter(option.value)}
            className={cn(
              'h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer',
              filter === option.value
                ? 'bg-white dark:bg-[#232332] shadow-sm text-[#11111B] dark:text-[#F5F5FA]'
                : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      {isPending ? (
        <LoadingState label="Loading support requests..." />
      ) : error ? (
        <ErrorState
          title="Could not load the support queue"
          description="The moderation endpoint failed. Retry to load reports."
          onRetry={() => void refetch()}
        />
      ) : requests.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-5 w-5" />}
          title={filter === 'open' ? 'No open reports' : 'Nothing in this queue'}
          description={
            filter === 'open'
              ? 'All member reports have been reviewed. New reports will appear here instantly.'
              : 'Switch the filter to inspect other moderation states.'
          }
        />
      ) : (
        <div className="space-y-3">
          {requests.map((request) => (
            <article
              key={request.id}
              className="rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-sm font-bold">{request.category}</h2>
                    <span
                      className={cn(
                        'inline-flex px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase tracking-wide',
                        STATUS_STYLE[request.status]
                      )}
                    >
                      {request.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-1 line-clamp-3">
                    {request.description || 'No additional details were provided.'}
                  </p>
                </div>
                <time
                  className="text-[10.5px] font-mono text-[#71718A] dark:text-[#717184] whitespace-nowrap"
                  dateTime={request.created_at}
                >
                  {new Date(request.created_at).toLocaleString()}
                </time>
              </div>

              <div className="grid sm:grid-cols-2 gap-2">
                <Link
                  to={`/app/profile/${request.reporter.username}`}
                  className="flex items-center gap-2.5 rounded-xl bg-[#F0EFF7]/60 dark:bg-[#15151E] px-3 py-2 hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28] transition-colors"
                >
                  <Avatar src={request.reporter.avatar_url} name={request.reporter.display_name} size="xs" />
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                      Reporter
                    </p>
                    <p className="text-xs font-semibold truncate">@{request.reporter.username}</p>
                  </div>
                </Link>
                <Link
                  to={`/app/profile/${request.reported_user.username}`}
                  className="flex items-center gap-2.5 rounded-xl bg-[#EF4444]/[0.06] dark:bg-[#EF4444]/10 px-3 py-2 hover:bg-[#EF4444]/10 dark:hover:bg-[#EF4444]/15 transition-colors"
                >
                  <Avatar
                    src={request.reported_user.avatar_url}
                    name={request.reported_user.display_name}
                    size="xs"
                  />
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                      Reported account
                    </p>
                    <p className="text-xs font-semibold truncate">
                      @{request.reported_user.username}
                      {request.reported_user.is_suspended && (
                        <span className="ml-1.5 text-[10px] font-bold uppercase text-[#EF4444]">
                          suspended
                        </span>
                      )}
                    </p>
                  </div>
                </Link>
              </div>

              {request.resolution_notes && (
                <div className="rounded-xl border border-[#11111B]/8 dark:border-white/[0.06] px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                    Staff response
                  </p>
                  <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">{request.resolution_notes}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setReplyTo(request);
                    setReply('');
                  }}
                >
                  <MessageSquareReply className="h-3.5 w-3.5" />
                  Reply to reporter
                </Button>
                {request.status === 'open' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => updateMutation.mutate({ id: request.id, status: 'in_progress' })}
                    loading={updateMutation.isPending && updateMutation.variables?.id === request.id}
                  >
                    <Clock3 className="h-3.5 w-3.5" />
                    Start review
                  </Button>
                )}
                {request.status !== 'resolved' && request.status !== 'closed' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => updateMutation.mutate({ id: request.id, status: 'resolved' })}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Resolve
                  </Button>
                )}
                {request.status !== 'closed' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => updateMutation.mutate({ id: request.id, status: 'closed' })}
                    className="text-[#EF4444] hover:text-[#DC2626]"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Close
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(replyTo)}
        onClose={() => {
          setReplyTo(null);
          setReply('');
        }}
        title="Reply to reporter"
        description="The response is stored on the report and delivered as a notification."
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs text-[#52526B] dark:text-[#A1A1B5]">
            <ShieldOff className="h-3.5 w-3.5" />
            Report: {replyTo?.category}
          </div>
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            rows={4}
            maxLength={500}
            placeholder="Explain what was reviewed and what action was taken..."
            className="w-full rounded-xl px-3 py-2.5 text-sm bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/55"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReplyTo(null)}>
              Cancel
            </Button>
            <Button
              loading={updateMutation.isPending}
              disabled={!reply.trim()}
              onClick={() =>
                replyTo &&
                updateMutation.mutate({ id: replyTo.id, response: reply.trim(), status: 'in_progress' })
              }
            >
              <MessageSquareReply className="h-4 w-4" />
              Send response
            </Button>
          </div>
        </div>
      </Modal>
    </AdminLayout>
  );
}
