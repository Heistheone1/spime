import React from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Archive,
  Bell,
  BookmarkCheck,
  Compass,
  FolderOpen,
  LogOut,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  UsersRound,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary, FollowRequestItem, FriendRequestItem, NotificationItem } from '../../lib/types';
import { SpimeLogo } from '../SpimeLogo';
import { Avatar } from '../ui/Avatar';
import { GlobalSearchModal } from '../modals/GlobalSearchModal';
import { NewChatModal } from '../modals/NewChatModal';
import { CallOverlay } from '../calls/CallOverlay';
import { cn } from '../../lib/utils';

export function AppShell() {
  const { user, logout } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [searchOpen, setSearchOpen] = React.useState(false);
  const [newChatModal, setNewChatModal] = React.useState<{ open: boolean; tab: 'direct' | 'group' }>({
    open: false,
    tab: 'direct',
  });
  const [collapsed, setCollapsed] = React.useState<boolean>(() => {
    try {
      return localStorage.getItem('spime_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = React.useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('spime_sidebar_collapsed', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const { data: notifData } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
    enabled: Boolean(user),
  });



  const { data: followReqData } = useQuery({
    queryKey: ['follow-requests'],
    queryFn: () => apiFetch<{ incoming: FollowRequestItem[]; outgoing: FollowRequestItem[] }>('/api/follow-requests'),
    enabled: Boolean(user),
  });

  const { data: convData } = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
    enabled: Boolean(user),
  });

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSidebar]);

  const unreadNotifs = (notifData?.notifications || []).filter((n) => !n.is_read).length;
  const incomingRequests = (followReqData?.incoming || []).length;
  const unreadChats = (convData?.conversations || [])
    .filter((c) => !c.is_archived)
    .reduce((sum, c) => sum + (c.unread_count || 0), 0);

  // Hide mobile bottom tab bar when inside an active conversation so composer sits cleanly in the thumb zone
  const isInsideChatRoom = /^\/app\/(chats|groups|archived)\/[^/]+$/.test(location.pathname);

  const primaryNav = [
    { to: '/app/chats', label: 'Chats', icon: MessageSquare, badge: unreadChats },
    { to: '/app/spaces', label: 'Spaces', icon: Compass, badge: 0 },
    { to: '/app/contacts', label: 'Contacts', icon: Users, badge: incomingRequests },
    { to: '/app/groups', label: 'Groups', icon: UsersRound, badge: 0 },
    { to: '/app/calls', label: 'Calls', icon: Phone, badge: 0 },
    { to: '/app/saved', label: 'Saved Messages', icon: BookmarkCheck, badge: 0 },
    { to: '/app/media', label: 'Media Library', icon: FolderOpen, badge: 0 },
  ];

  const utilityNav = [
    { to: '/app/notifications', label: 'Notifications', icon: Bell, badge: unreadNotifs },
    { to: '/app/archived', label: 'Archived', icon: Archive, badge: 0 },
    { to: '/app/settings', label: 'Settings', icon: Settings, badge: 0 },
    ...(user?.role === 'admin'
      ? [{ to: '/app/admin/overview', label: 'Admin console', icon: ShieldCheck, badge: 0 }]
      : []),
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const renderNavLink = (item: {
    to: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge: number;
  }) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        title={collapsed ? item.label : undefined}
        aria-label={item.label}
        className={({ isActive }) =>
          cn(
            'relative h-10 rounded-xl flex items-center transition-all duration-150 group',
            collapsed ? 'w-11 justify-center mx-auto' : 'w-full px-3 gap-3',
            isActive
              ? 'bg-[#7C3AED]/10 dark:bg-[#8B5CF6]/15 text-[#7C3AED] dark:text-[#C4B5FD] shadow-[inset_0_0_0_1px_rgba(139,92,246,0.22)] font-semibold'
              : 'text-[#52526B] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
          )
        }
      >
        {({ isActive }) => (
          <>
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute -left-2.5 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-[#7C3AED] dark:bg-[#8B5CF6]"
              />
            )}
            <Icon className="h-[18px] w-[18px] shrink-0" />
            {!collapsed && (
              <span className="text-[13px] truncate flex-1">{item.label}</span>
            )}
            {item.badge > 0 && (
              <span
                className={cn(
                  'min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#7C3AED] dark:bg-[#8B5CF6] text-white text-[10px] font-bold tabular-nums flex items-center justify-center',
                  collapsed
                    ? 'absolute -top-0.5 -right-0.5 ring-2 ring-[#FAFAFD] dark:ring-[#0D0D13]'
                    : 'shrink-0'
                )}
              >
                {item.badge}
              </span>
            )}
          </>
        )}
      </NavLink>
    );
  };

  return (
    <div className="h-screen w-full overflow-hidden bg-[#F6F6FA] dark:bg-[#09090D] text-[#11111B] dark:text-[#F5F5FA] flex flex-col md:flex-row">
      {/* Desktop Collapsible Workspace Sidebar */}
      <aside
        className={cn(
          'hidden md:flex flex-col justify-between shrink-0 py-3.5 bg-[#FAFAFD] dark:bg-[#0D0D13] border-r border-[#11111B]/8 dark:border-white/[0.08] z-20 transition-[width] duration-200 ease-out',
          collapsed ? 'w-[72px]' : 'w-[228px]'
        )}
      >
        <div className="flex flex-col gap-3 w-full">
          {/* Top Brand + Collapse Control */}
          <div className={cn('flex items-center px-3', collapsed ? 'justify-center flex-col gap-2.5' : 'justify-between')}>
            <Link to="/app/chats" aria-label="SPIME home" className="p-1">
              <SpimeLogo showWordmark={!collapsed} size="md" />
            </Link>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              className="h-8 w-8 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:text-[#717184] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] transition-colors cursor-pointer"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </div>

          {/* Global Command Search Trigger */}
          <div className="px-2.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Global search"
              title="Search SPIME (Ctrl+K)"
              className={cn(
                'h-9 rounded-xl flex items-center bg-white dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.08] text-[#71718A] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:border-[#8B5CF6]/45 transition-colors cursor-pointer',
                collapsed ? 'w-11 justify-center mx-auto' : 'w-full px-3 justify-between gap-2'
              )}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="text-xs truncate">Search workspace...</span>}
              </span>
              {!collapsed && (
                <kbd className="font-mono text-[10px] text-[#717184] px-1.5 py-0.5 rounded bg-[#F0EFF7] dark:bg-[#1D1D28]">
                  ⌘K
                </kbd>
              )}
            </button>
          </div>

          {/* Primary Workspaces */}
          <nav aria-label="Primary navigation" className="flex flex-col gap-1 w-full px-2.5">
            {primaryNav.map(renderNavLink)}
            <div className="h-px bg-[#11111B]/8 dark:bg-white/[0.08] my-2 mx-1" aria-hidden="true" />
            {utilityNav.map(renderNavLink)}
          </nav>
        </div>

        {/* Bottom Theme + User Identity + Sign out */}
        <div className={cn('flex flex-col gap-2 px-2.5 pt-3 border-t border-[#11111B]/8 dark:border-white/[0.06]')}>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle color theme"
            title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className={cn(
              'h-9 rounded-xl flex items-center text-[#52526B] hover:text-[#11111B] dark:text-[#A1A1B5] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer transition-colors',
              collapsed ? 'w-11 justify-center mx-auto' : 'w-full px-3 gap-3 text-xs font-medium'
            )}
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
            {!collapsed && <span>{resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}</span>}
          </button>

          {user && (
            <div
              className={cn(
                'flex items-center rounded-xl transition-colors',
                collapsed ? 'flex-col gap-2 py-1' : 'justify-between gap-2 p-1.5 bg-white dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.07]'
              )}
            >
              <Link
                to={`/app/profile/${user.username}`}
                aria-label="Your profile"
                title={`${user.display_name} (@${user.username})`}
                className="flex items-center gap-2.5 min-w-0 flex-1"
              >
                <Avatar src={user.avatar_url} name={user.display_name} size="sm" status="online" showStatus />
                {!collapsed && (
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">
                      {user.display_name}
                    </p>
                    <p className="font-mono text-[10.5px] text-[#71718A] dark:text-[#717184] truncate">
                      @{user.username}
                    </p>
                  </div>
                )}
              </Link>

              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Sign out"
                title="Sign out"
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer transition-colors shrink-0"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className={cn('flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden', !isInsideChatRoom && 'pb-16 md:pb-0')}>
        <Outlet
          context={{
            openNewChat: (tab: 'direct' | 'group' = 'direct') => setNewChatModal({ open: true, tab }),
            openSearch: () => setSearchOpen(true),
          }}
        />
      </main>

      {/* Mobile Compact Bottom Navigation (<= 15% viewport height) */}
      {!isInsideChatRoom && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 h-16 bg-[#FAFAFD]/95 dark:bg-[#0D0D13]/95 backdrop-blur-md border-t border-[#11111B]/8 dark:border-white/[0.08] grid grid-cols-5 items-center z-30"
        >
          {[
            { to: '/app/chats', label: 'Chats', icon: MessageSquare, badge: unreadChats },
            { to: '/app/groups', label: 'Groups', icon: UsersRound, badge: 0 },
            { to: '/app/calls', label: 'Calls', icon: Phone, badge: 0 },
            { to: '/app/media', label: 'Media', icon: FolderOpen, badge: 0 },
            { to: '/app/settings', label: 'Settings', icon: Settings, badge: unreadNotifs + incomingRequests },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'flex flex-col items-center justify-center h-full relative text-[10px] font-medium transition-colors',
                    isActive ? 'text-[#7C3AED] dark:text-[#C4B5FD]' : 'text-[#52526B] dark:text-[#A1A1B5]'
                  )
                }
              >
                <Icon className="h-5 w-5" />
                <span className="mt-1">{item.label}</span>
                {item.badge > 0 && (
                  <span className="absolute top-2 right-4 min-w-[15px] h-[15px] px-1 rounded-full bg-[#8B5CF6] text-white text-[9px] font-bold tabular-nums flex items-center justify-center">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>
      )}

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <NewChatModal
        open={newChatModal.open}
        initialTab={newChatModal.tab}
        onClose={() => setNewChatModal((prev) => ({ ...prev, open: false }))}
      />
      <CallOverlay />
    </div>
  );
}
