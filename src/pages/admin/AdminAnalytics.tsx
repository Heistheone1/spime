import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare, UserPlus, Users, UsersRound, FolderPlus, LifeBuoy } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { ErrorState, LoadingState } from '../../components/ui/StateViews';
import { AdminLayout } from './AdminLayout';
import { cn } from '../../lib/utils';

interface AnalyticsResponse {
  period: '24h' | '7d' | '30d' | '90d';
  since: string;
  newMessages: number;
  activeUsers: number;
  newUsers: number;
  newSpaces: number;
  newConversations: number;
  newSupportRequests: number;
  series: Array<{ bucket: string; messages: number; users: number; spaces: number }>;
}

const PERIODS: Array<{ value: '24h' | '7d' | '30d'; label: string }> = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

function Metric({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] p-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#A1A1B5]">
          {label}
        </p>
        <Icon className="h-4 w-4 text-[#7C3AED] dark:text-[#C4B5FD]" />
      </div>
      <p className="font-display text-2xl font-bold mt-2 tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
}

function ActivityChart({ series, period }: { series: AnalyticsResponse['series']; period: string }) {
  const max = Math.max(1, ...series.map((b) => Math.max(b.messages, b.users, b.spaces)));
  return (
    <div className="rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold">Activity over time</h2>
        <div className="flex items-center gap-4 text-[10.5px] font-medium text-[#52526B] dark:text-[#A1A1B5]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-[#7C3AED] dark:bg-[#8B5CF6]" /> Messages
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-[#22C55E]" /> New users
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-[#F59E0B]" /> Spaces
          </span>
        </div>
      </div>

      <div className="mt-5 flex items-end gap-[3px] h-40" role="img" aria-label="Activity chart">
        {series.map((bucket, idx) => (
          <div key={bucket.bucket} className="flex-1 min-w-0 h-full flex items-end gap-[1px] group relative">
            <div
              className="flex-1 rounded-t-sm bg-[#7C3AED]/75 dark:bg-[#8B5CF6]/75 group-hover:bg-[#7C3AED] dark:group-hover:bg-[#8B5CF6] transition-colors"
              style={{ height: `${(bucket.messages / max) * 100}%` }}
              title={`${bucket.messages} messages`}
            />
            <div
              className="flex-1 rounded-t-sm bg-[#22C55E]/70 group-hover:bg-[#22C55E] transition-colors"
              style={{ height: `${(bucket.users / max) * 100}%` }}
              title={`${bucket.users} new users`}
            />
            <div
              className="flex-1 rounded-t-sm bg-[#F59E0B]/70 group-hover:bg-[#F59E0B] transition-colors"
              style={{ height: `${(bucket.spaces / max) * 100}%` }}
              title={`${bucket.spaces} new spaces`}
            />
            <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 hidden group-hover:block z-10 whitespace-nowrap rounded-md bg-[#11111B] dark:bg-[#F5F5FA] px-2 py-1 text-[10px] font-medium text-white dark:text-[#11111B]">
              {period === '24h'
                ? new Date(bucket.bucket).toLocaleTimeString([], { hour: '2-digit' })
                : new Date(`${bucket.bucket}T00:00:00`).toLocaleDateString()}
            </span>
            {idx === 0 || idx === series.length - 1 ? (
              <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[9px] font-mono text-[#71718A] dark:text-[#717184] whitespace-nowrap">
                {period === '24h'
                  ? new Date(bucket.bucket).toLocaleTimeString([], { hour: '2-digit' })
                  : bucket.bucket.slice(5)}
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <div className="h-5" />
    </div>
  );
}

export default function AdminAnalytics() {
  const [period, setPeriod] = React.useState<'24h' | '7d' | '30d'>('7d');

  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['admin-analytics', period],
    queryFn: () => apiFetch<AnalyticsResponse>(`/api/admin/analytics?period=${period}`),
  });

  return (
    <AdminLayout
      title="Analytics"
      description="Real activity counts from the live database, bucketed for the selected window."
      actions={
        <div className="flex gap-1 p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08]">
          {PERIODS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setPeriod(option.value)}
              className={cn(
                'h-8 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                period === option.value
                  ? 'bg-white dark:bg-[#232332] shadow-sm text-[#11111B] dark:text-[#F5F5FA]'
                  : 'text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      }
    >
      {isPending ? (
        <LoadingState label="Loading analytics..." />
      ) : error || !data ? (
        <ErrorState
          title="Could not load analytics"
          description="The analytics endpoint did not respond. Retry to fetch fresh counts."
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="space-y-6">
          <section className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <Metric label="New messages" value={data.newMessages} icon={MessageSquare} />
            <Metric label="Active users" value={data.activeUsers} icon={Users} />
            <Metric label="New users" value={data.newUsers} icon={UserPlus} />
            <Metric label="New conversations" value={data.newConversations} icon={UsersRound} />
            <Metric label="New spaces" value={data.newSpaces} icon={FolderPlus} />
            <Metric label="Support requests" value={data.newSupportRequests} icon={LifeBuoy} />
          </section>

          <ActivityChart series={data.series} period={data.period} />

          <p className="text-[11px] text-[#71718A] dark:text-[#717184]">
            Window starts {new Date(data.since).toLocaleString()}. Active users counts distinct sessions
            used in the period.
          </p>
        </div>
      )}
    </AdminLayout>
  );
}
