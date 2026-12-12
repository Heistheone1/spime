import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Moon, Volume2, VolumeX } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
import type { NotificationItem } from '../../lib/types';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { useToast } from '../../components/ui/Toast';
import { usePreferences } from '../../context/PreferencesContext';
import { cn } from '../../lib/utils';

type ReadFilter = 'all' | 'unread';
type CategoryFilter = 'all' | 'follows' | 'messages' | 'calls' | 'requests';

export default function NotificationsPage() {
  const { toast } = useToast();
  const { prefs, updatePrefs } = usePreferences();
  const queryClient = useQueryClient();
  const [readFilter, setReadFilter] = React.useState<ReadFilter>('all');
  const [categoryFilter, setCategoryFilter] = React.useState<CategoryFilter>('all');
  const [browserPerm, setBrowserPerm] = React.useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
  });

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    toast({ type: 'success', title: 'All notifications marked read' });
  };

  const requestPush = async () => {
    if (typeof Notification === 'undefined') {
      toast({ type: 'info', title: 'Browser notifications are not supported here' });
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserPerm(perm);
    toast({ type: perm === 'granted' ? 'success' : 'info', title: `Browser notifications: ${perm}` });
  };

  const notifications = data?.notifications || [];
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const filteredNotifications = notifications.filter((n) => {
    if (readFilter === 'unread' && n.is_read) return false;
    const t = n.type.toLowerCase();
    if (categoryFilter === 'follows' && !t.includes('follow')) return false;
    if (categoryFilter === 'messages' && !t.includes('message') && !t.includes('reaction') && !t.includes('mention')) {
      return false;
    }
    if (categoryFilter === 'calls' && !t.includes('call')) return false;
    if (categoryFilter === 'requests' && !t.includes('friend') && !t.includes('group') && !t.includes('request')) {
      return false;
    }
    return true;
  });

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D]">
      <header className="sticky top-0 z-10 bg-[#FAFAFD]/90 dark:bg-[#0D0D13]/90 backdrop-blur-md border-b border-[#11111B]/10 dark:border-white/[0.08]">
        <div className="max-w-4xl mx-auto px-4 sm:px-8 py-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
                  Notifications
                </h1>
                {unreadCount > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-[#7C3AED] dark:text-[#C4B5FD]">
                    {unreadCount} unread
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                Messages, calls, connection requests, and retention policy alerts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {browserPerm !== 'granted' && (
                <Button size="sm" variant="secondary" onClick={requestPush}>
                  Enable browser alerts
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={handleMarkAllRead}>
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08]">
                {(['all', 'unread'] as ReadFilter[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setReadFilter(mode)}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-xs font-medium capitalize cursor-pointer transition-colors',
                      readFilter === mode
                        ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD]'
                        : 'text-[#52526B] dark:text-[#A1A1B5]'
                    )}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08]">
                {(
                  [
                    ['all', 'All types'],
                    ['follows', 'Follows'],
                    ['messages', 'Messages'],
                    ['calls', 'Calls'],
                    ['requests', 'Requests'],
                  ] as Array<[CategoryFilter, string]>
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors',
                      categoryFilter === cat
                        ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD]'
                        : 'text-[#52526B] dark:text-[#A1A1B5]'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updatePrefs({ soundEffects: !prefs.soundEffects })}
                className={cn(
                  'h-8 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                  prefs.soundEffects
                    ? 'border-[#8B5CF6]/35 bg-[#8B5CF6]/12 text-[#7C3AED] dark:text-[#C4B5FD]'
                    : 'border-[#11111B]/10 dark:border-white/[0.08] text-[#71718A] dark:text-[#717184]'
                )}
              >
                {prefs.soundEffects ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                Sounds {prefs.soundEffects ? 'On' : 'Muted'}
              </button>

              <button
                type="button"
                onClick={() => updatePrefs({ quietHoursEnabled: !prefs.quietHoursEnabled })}
                className={cn(
                  'h-8 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors',
                  prefs.quietHoursEnabled
                    ? 'border-[#8B5CF6]/35 bg-[#8B5CF6]/12 text-[#7C3AED] dark:text-[#C4B5FD]'
                    : 'border-[#11111B]/10 dark:border-white/[0.08] text-[#71718A] dark:text-[#717184]'
                )}
              >
                <Moon className="h-3.5 w-3.5" />
                Quiet hours {prefs.quietHoursEnabled ? `${prefs.quietHoursStart}–${prefs.quietHoursEnd}` : 'Off'}
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-4xl mx-auto p-4 sm:p-8">
        <div className="bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl overflow-hidden">
          {isLoading && <LoadingState label="Loading notifications..." />}
          {isError && <ErrorState onRetry={() => void refetch()} />}
          {!isLoading && !isError && filteredNotifications.length === 0 && (
            <EmptyState
              icon={<Bell className="h-5 w-5" />}
              title={unreadCount === 0 && readFilter === 'unread' ? 'No unread notifications' : 'No notifications'}
              description="You are completely caught up."
            />
          )}

          <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
            {filteredNotifications.map((n) => (
              <li
                key={n.id}
                className={cn(
                  'px-5 py-4 flex items-start justify-between gap-4 transition-colors',
                  !n.is_read && 'bg-[#8B5CF6]/[0.06]'
                )}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  {n.actor ? (
                    <Link to={`/app/profile/${n.actor.username}`} className="shrink-0 mt-0.5">
                      <Avatar src={n.actor.avatar_url} name={n.actor.display_name} size="md" />
                    </Link>
                  ) : (
                    <div className="h-10 w-10 rounded-full bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] flex items-center justify-center shrink-0 mt-0.5">
                      <Bell className="h-4 w-4 text-[#8B5CF6]" />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA]">{n.title}</p>
                      {!n.is_read && (
                        <span className="text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD]">New</span>
                      )}
                    </div>
                    <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-1 leading-relaxed">
                      {n.body}
                      {n.actor && (
                        <>
                          {' '}
                          <Link
                            to={`/app/profile/${n.actor.username}`}
                            className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD] hover:underline"
                          >
                            @{n.actor.username}
                          </Link>
                        </>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] mt-1.5 tabular-nums">
                      {new Date(n.created_at).toLocaleString()}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!n.is_read && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' });
                        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
                      }}
                    >
                      Mark read
                    </Button>
                  )}
                  {n.link_url && (
                    <Link
                      to={n.link_url}
                      onClick={async () => {
                        if (!n.is_read) {
                          await apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' });
                          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
                        }
                      }}
                    >
                      <Button size="sm" variant="secondary">
                        Open
                      </Button>
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
