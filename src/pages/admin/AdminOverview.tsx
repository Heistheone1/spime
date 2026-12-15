import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  FolderOpen,
  LifeBuoy,
  MessageSquare,
  Users,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { ErrorState, LoadingState } from '../../components/ui/StateViews';
import { Button } from '../../components/ui/Button';
import { AdminLayout } from './AdminLayout';

interface AdminOverviewData {
  overview: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    totalConversations: number;
    totalMessages: number;
    totalSpaces: number;
    openReports: number;
    messages24h: number;
    newUsers7d: number;
  };
  recentActivity: Array<{
    id: string;
    type: 'message' | 'user' | 'report' | string;
    title: string;
    description: string;
    created_at: string;
  }>;
}

const ACTIVITY_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  message: MessageSquare,
  user: Users,
  report: AlertTriangle,
};

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: number | string;
  hint?: string;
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
      {hint && <p className="text-[11px] text-[#71718A] dark:text-[#717184] mt-1">{hint}</p>}
    </div>
  );
}

export default function AdminOverview() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => apiFetch<AdminOverviewData>('/api/admin/overview'),
  });

  const stats = data?.overview;

  return (
    <AdminLayout
      title="Overview"
      description="Live platform health, moderation load, and recent activity."
      actions={
        <Link to="/app/admin/support">
          <Button variant="secondary" size="sm">
            <LifeBuoy className="h-3.5 w-3.5" />
            Support queue
          </Button>
        </Link>
      }
    >
      {isPending ? (
        <LoadingState label="Loading platform overview..." />
      ) : error || !stats ? (
        <ErrorState
          title="Could not load the overview"
          description="The admin endpoint did not respond. Retry to refresh the metrics."
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="space-y-6">
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Total users" value={stats.totalUsers} hint={`${stats.newUsers7d} joined this week`} icon={Users} />
            <StatCard label="Online now" value={stats.activeUsers} hint={`${stats.suspendedUsers} suspended`} icon={Activity} />
            <StatCard label="Messages (24h)" value={stats.messages24h} hint={`${stats.totalMessages.toLocaleString()} all time`} icon={MessageSquare} />
            <StatCard label="Open reports" value={stats.openReports} hint="Awaiting moderation" icon={AlertTriangle} />
          </section>

          <section className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <StatCard label="Conversations" value={stats.totalConversations} icon={MessageSquare} />
            <StatCard label="Spaces" value={stats.totalSpaces} icon={FolderOpen} />
            <StatCard label="Suspended users" value={stats.suspendedUsers} icon={AlertTriangle} />
          </section>

          <section className="rounded-2xl border border-[#11111B]/8 dark:border-white/[0.08] bg-white dark:bg-[#101016] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#11111B]/8 dark:border-white/[0.06] flex items-center justify-between">
              <h2 className="font-display text-sm font-bold">Recent activity</h2>
              <Link
                to="/app/admin/analytics"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#7C3AED] dark:text-[#C4B5FD] hover:underline"
              >
                View analytics <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {data.recentActivity.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-[#52526B] dark:text-[#A1A1B5]">
                No activity recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-[#11111B]/8 dark:divide-white/[0.06]">
                {data.recentActivity.map((item) => {
                  const Icon = ACTIVITY_ICON[item.type] || Activity;
                  return (
                    <li key={item.id} className="px-5 py-3.5 flex items-start gap-3">
                      <span className="h-8 w-8 rounded-lg bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">{item.title}</p>
                        <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">{item.description}</p>
                      </div>
                      <time
                        className="text-[10.5px] font-mono text-[#71718A] dark:text-[#717184] whitespace-nowrap"
                        dateTime={item.created_at}
                      >
                        {new Date(item.created_at).toLocaleString()}
                      </time>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
