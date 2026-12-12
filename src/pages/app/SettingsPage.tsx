import React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  HardDrive,
  Lock,
  Palette,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { usePreferences } from '../../context/PreferencesContext';
import { apiFetch, uploadWithProgress } from '../../lib/api';
import {
  DISAPPEARING_PRESETS,
  type ActiveSessionItem,
  type ChatPreferences,
  type ModerationReportItem,
  type PrivacySettings,
  type ThemeMode,
  type UserProfile,
  type UserSettings,
} from '../../lib/types';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useToast } from '../../components/ui/Toast';
import { cn } from '../../lib/utils';

type SettingsSection = 'account' | 'privacy' | 'security' | 'notifications' | 'appearance' | 'storage' | 'moderation';

const WALLPAPER_OPTIONS: Array<{ id: ChatPreferences['chatWallpaper']; label: string; previewClass: string }> = [
  { id: 'mesh', label: 'SPIME Mesh', previewClass: 'spime-wallpaper-mesh' },
  { id: 'obsidian', label: 'Obsidian Grid', previewClass: 'spime-wallpaper-obsidian' },
  { id: 'aurora', label: 'Violet Aurora', previewClass: 'spime-wallpaper-aurora' },
  { id: 'clean', label: 'Clean Matte', previewClass: 'spime-wallpaper-clean' },
];

export default function SettingsPage() {
  const { user, settings, privacy, refreshMe, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { prefs, updatePrefs, resetPrefs } = usePreferences();
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const sectionFromPath = (location.pathname.split('/')[3] || 'account') as SettingsSection;
  const activeSection: SettingsSection = [
    'account',
    'privacy',
    'security',
    'notifications',
    'appearance',
    'storage',
    'moderation',
  ].includes(sectionFromPath)
    ? sectionFromPath
    : 'account';

  const [displayName, setDisplayName] = React.useState(user?.display_name || '');
  const [username, setUsername] = React.useState(user?.username || '');
  const [bio, setBio] = React.useState(user?.bio || '');
  const [savingAccount, setSavingAccount] = React.useState(false);

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [deletePassword, setDeletePassword] = React.useState('');

  React.useEffect(() => {
    if (user) {
      setDisplayName(user.display_name);
      setUsername(user.username);
      setBio(user.bio);
    }
  }, [user]);

  const sessionsQuery = useQuery({
    queryKey: ['sessions'],
    queryFn: () => apiFetch<{ sessions: ActiveSessionItem[] }>('/api/settings/sessions'),
    enabled: activeSection === 'security',
  });

  const blockedQuery = useQuery({
    queryKey: ['blocked-users'],
    queryFn: () =>
      apiFetch<{ blocked: Array<{ block_id: string; reason: string; user: UserProfile }> }>('/api/blocked'),
    enabled: activeSection === 'privacy',
  });

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () =>
      apiFetch<{ supabaseConfigured: boolean; livekitConfigured: boolean; storageMode: string }>('/api/health'),
    enabled: activeSection === 'storage',
  });

  const adminQuery = useQuery({
    queryKey: ['admin-reports'],
    queryFn: () => apiFetch<{ reports: ModerationReportItem[] }>('/api/admin/reports'),
    enabled: activeSection === 'moderation' && user?.role === 'admin',
  });

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAccount(true);
    try {
      await apiFetch('/api/profiles/me', {
        method: 'PATCH',
        json: { display_name: displayName, username, bio },
      });
      await refreshMe();
      toast({ type: 'success', title: 'Account profile saved' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to save profile' });
    } finally {
      setSavingAccount(false);
    }
  };

  const handleAvatarUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const uploaded = await uploadWithProgress(file, file.name, () => {});
      await apiFetch('/api/profiles/me', {
        method: 'PATCH',
        json: { avatar_url: uploaded.url },
      });
      await refreshMe();
      toast({ type: 'success', title: 'Profile picture updated' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Upload failed' });
    }
  };

  const updateUserSettings = async (patch: Partial<UserSettings>) => {
    try {
      await apiFetch('/api/settings/user', { method: 'PATCH', json: patch });
      await refreshMe();
      toast({ type: 'success', title: 'Settings updated' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to update settings' });
    }
  };

  const updatePrivacySettings = async (patch: Partial<PrivacySettings> & { is_private?: boolean }) => {
    try {
      await apiFetch('/api/settings/privacy', { method: 'PATCH', json: patch });
      await refreshMe();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profile'] }),
        queryClient.invalidateQueries({ queryKey: ['follow-requests'] }),
      ]);
      toast({ type: 'success', title: 'Privacy preferences saved' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to update privacy' });
    }
  };

  const navItems: Array<{ id: SettingsSection; label: string; to: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'account', label: 'Account', to: '/app/settings/account', icon: User },
    { id: 'privacy', label: 'Privacy & Blocked', to: '/app/settings/privacy', icon: Lock },
    { id: 'security', label: 'Security & Sessions', to: '/app/settings/security', icon: Shield },
    { id: 'notifications', label: 'Notifications', to: '/app/settings/notifications', icon: Bell },
    { id: 'appearance', label: 'Appearance & Chat', to: '/app/settings/appearance', icon: Palette },
    { id: 'storage', label: 'Storage & Architecture', to: '/app/settings/storage', icon: HardDrive },
  ];

  if (user?.role === 'admin') {
    navItems.push({ id: 'moderation', label: 'Moderation', to: '/app/settings/moderation', icon: ShieldAlert });
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D]">
      <header className="sticky top-0 z-10 bg-[#FAFAFD]/90 dark:bg-[#0D0D13]/90 backdrop-blur-md border-b border-[#11111B]/10 dark:border-white/[0.08]">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 py-4 flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
              Settings
            </h1>
            <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
              Identity, privacy controls, security sessions, chat personalization, and defaults.
            </p>
          </div>
          {user && (
            <div className="hidden sm:flex items-center gap-2.5 text-right">
              <div>
                <p className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA]">{user.display_name}</p>
                <p className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">@{user.username}</p>
              </div>
              <Avatar src={user.avatar_url} name={user.display_name} size="sm" />
            </div>
          )}
        </div>
      </header>

      <div className="max-w-5xl mx-auto p-4 sm:p-8 grid md:grid-cols-12 gap-6">
        <aside className="md:col-span-4 lg:col-span-3">
          <nav className="flex md:flex-col gap-1 overflow-x-auto pb-2 md:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <NavLink
                  key={item.id}
                  to={item.to}
                  className={cn(
                    'flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-colors border',
                    isActive
                      ? 'bg-white dark:bg-[#101016] text-[#7C3AED] dark:text-[#C4B5FD] border-[#8B5CF6]/25 dark:border-[#8B5CF6]/35 shadow-xs'
                      : 'border-transparent text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-white/70 dark:hover:bg-[#15151E]'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>
        </aside>

        <section className="md:col-span-8 lg:col-span-9 bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] rounded-2xl p-6 sm:p-7 space-y-6">
          {activeSection === 'account' && user && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">Account profile</h2>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  Your private email (<span className="font-mono">{user.email}</span>) is never shown to other users.
                </p>
              </div>

              <div className="flex items-center gap-4">
                <Avatar src={user.avatar_url} name={user.display_name} size="xl" />
                <label className="cursor-pointer">
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleAvatarUpload(e.target.files?.[0])}
                  />
                  <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28] text-[#11111B] dark:text-[#F5F5FA] transition-colors">
                    <Upload className="h-3.5 w-3.5" />
                    Upload profile photo
                  </span>
                </label>
              </div>

              <form onSubmit={handleSaveAccount} className="space-y-4 max-w-md">
                <Input label="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                <Input label="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Bio</label>
                  <textarea
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full p-3 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
                <Button type="submit" loading={savingAccount}>
                  Save changes
                </Button>
              </form>
            </div>
          )}

          {activeSection === 'privacy' && privacy && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">Privacy & blocked users</h2>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  Control follow approvals, list visibility, and who can initiate conversations with you.
                </p>
              </div>

              {user && (
                <label className="flex items-center justify-between p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-sm cursor-pointer">
                  <div className="pr-4">
                    <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Private account (approve followers)</p>
                    <p className="text-xs text-[#71718A] dark:text-[#717184] mt-0.5">
                      When enabled, people must send a follow request that you approve before following you or seeing your follower lists.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(user.is_private)}
                    onChange={(e) => void updatePrivacySettings({ is_private: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6] shrink-0"
                  />
                </label>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                {(
                  [
                    ['online_visibility', 'Online status visibility'],
                    ['last_seen_visibility', 'Last seen visibility'],
                    ['avatar_visibility', 'Profile picture visibility'],
                    ['bio_visibility', 'Bio visibility'],
                  ] as Array<[keyof PrivacySettings, string]>
                ).map(([field, label]) => (
                  <div key={field} className="space-y-1.5">
                    <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">{label}</label>
                    <select
                      value={String(privacy[field])}
                      onChange={(e) => void updatePrivacySettings({ [field]: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="contacts">Contacts only</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>
                ))}

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">
                    Followers & following lists
                  </label>
                  <select
                    value={privacy.follow_list_visibility || 'everyone'}
                    onChange={(e) =>
                      void updatePrivacySettings({
                        follow_list_visibility: e.target.value as PrivacySettings['follow_list_visibility'],
                      })
                    }
                    className="w-full h-10 px-3 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="followers">Followers only</option>
                    <option value="nobody">Only me</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Who can contact me</label>
                  <select
                    value={privacy.who_can_contact}
                    onChange={(e) => void updatePrivacySettings({ who_can_contact: e.target.value as 'everyone' | 'contacts' })}
                    className="w-full h-10 px-3 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="contacts">Contacts only</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Who can add me to groups</label>
                  <select
                    value={privacy.who_can_add_groups}
                    onChange={(e) => void updatePrivacySettings({ who_can_add_groups: e.target.value as 'everyone' | 'contacts' })}
                    className="w-full h-10 px-3 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="contacts">Contacts only</option>
                  </select>
                </div>
              </div>

              <div className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06] border-t border-[#11111B]/10 dark:border-white/[0.08]">
                <label className="flex items-center justify-between py-3.5 text-sm cursor-pointer">
                  <span className="text-[#11111B] dark:text-[#F5F5FA]">Send read receipts</span>
                  <input
                    type="checkbox"
                    checked={Boolean(privacy.read_receipts)}
                    onChange={(e) => void updatePrivacySettings({ read_receipts: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>
                <label className="flex items-center justify-between py-3.5 text-sm cursor-pointer">
                  <span className="text-[#11111B] dark:text-[#F5F5FA]">Show typing indicators</span>
                  <input
                    type="checkbox"
                    checked={Boolean(privacy.typing_indicators)}
                    onChange={(e) => void updatePrivacySettings({ typing_indicators: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>
              </div>

              <div className="pt-4 border-t border-[#11111B]/10 dark:border-white/[0.08] space-y-3">
                <h3 className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA]">Blocked accounts</h3>
                {(blockedQuery.data?.blocked.length || 0) === 0 ? (
                  <p className="text-xs text-[#71718A] dark:text-[#717184]">You have not blocked any accounts.</p>
                ) : (
                  <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06] rounded-xl border border-[#11111B]/10 dark:border-white/[0.08]">
                    {(blockedQuery.data?.blocked || []).map((b) => (
                      <li key={b.block_id} className="flex items-center justify-between p-3.5">
                        <div>
                          <p className="text-sm font-medium text-[#11111B] dark:text-[#F5F5FA]">{b.user.display_name}</p>
                          <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184]">@{b.user.username}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            await apiFetch(`/api/blocked/${b.user.id}`, { method: 'DELETE' });
                            void blockedQuery.refetch();
                            toast({ type: 'info', title: `Unblocked @${b.user.username}` });
                          }}
                        >
                          Unblock
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {activeSection === 'security' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">Security & active sessions</h2>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  Manage password credentials, two-factor preferences, active browser sessions, and account deletion.
                </p>
              </div>

              {settings && (
                <label className="flex items-center justify-between p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-sm cursor-pointer">
                  <div>
                    <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Two-factor authentication preference</p>
                    <p className="text-xs text-[#71718A] dark:text-[#717184]">Require verification challenge on new devices</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.two_factor_enabled)}
                    onChange={(e) => void updateUserSettings({ two_factor_enabled: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch('/api/auth/change-password', {
                      method: 'POST',
                      json: { current_password: currentPassword, new_password: newPassword },
                    });
                    setCurrentPassword('');
                    setNewPassword('');
                    toast({ type: 'success', title: 'Password updated' });
                  } catch (err) {
                    toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to change password' });
                  }
                }}
                className="space-y-3 max-w-md pt-4 border-t border-[#11111B]/10 dark:border-white/[0.08]"
              >
                <h3 className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA]">Change password</h3>
                <Input
                  label="Current password"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
                <Input
                  label="New password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <Button type="submit" size="sm">
                  Update password
                </Button>
              </form>

              <div className="pt-4 border-t border-[#11111B]/10 dark:border-white/[0.08] space-y-3">
                <h3 className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA]">Active sessions</h3>
                <ul className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06] rounded-xl border border-[#11111B]/10 dark:border-white/[0.08]">
                  {(sessionsQuery.data?.sessions || []).map((s) => (
                    <li
                      key={s.id}
                      className="p-3.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#11111B] dark:text-[#F5F5FA] truncate">
                          {s.user_agent}{' '}
                          {s.is_current && (
                            <span className="text-[#7C3AED] dark:text-[#C4B5FD] font-semibold">(Current session)</span>
                          )}
                        </p>
                        <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] tabular-nums mt-0.5">
                          IP {s.ip_address} · Last active {new Date(s.last_used_at).toLocaleString()}
                        </p>
                      </div>
                      {!s.is_current && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await apiFetch(`/api/settings/sessions/${s.id}`, { method: 'DELETE' });
                            void sessionsQuery.refetch();
                            toast({ type: 'info', title: 'Session revoked' });
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-4 border-t border-[#11111B]/10 dark:border-white/[0.08] space-y-3 max-w-md">
                <h3 className="text-sm font-semibold text-[#EF4444] flex items-center gap-1.5">
                  <Trash2 className="h-4 w-4" />
                  Delete account
                </h3>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5]">
                  Permanently removes your SPIME account, sessions, and private profile. Enter your password to confirm.
                </p>
                <Input
                  type="password"
                  placeholder="Confirm your password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                />
                <Button
                  variant="danger"
                  size="sm"
                  disabled={!deletePassword}
                  onClick={async () => {
                    try {
                      await apiFetch('/api/auth/account', { method: 'DELETE', json: { password: deletePassword } });
                      await logout();
                      navigate('/welcome');
                    } catch (err) {
                      toast({ type: 'error', title: err instanceof Error ? err.message : 'Deletion failed' });
                    }
                  }}
                >
                  Delete my account permanently
                </Button>
              </div>
            </div>
          )}

          {activeSection === 'notifications' && settings && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">Notification preferences</h2>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  Choose which private events trigger alerts, sound chimes, and quiet hours.
                </p>
              </div>

              <div className="divide-y divide-[#11111B]/10 dark:divide-white/[0.06] max-w-lg rounded-xl border border-[#11111B]/10 dark:border-white/[0.08]">
                {(
                  [
                    ['notify_follows', 'New followers & follow requests'],
                    ['notify_messages', 'New message alerts'],
                    ['notify_calls', 'Incoming and missed call alerts'],
                    ['notify_reactions', 'Message reactions'],
                  ] as Array<[keyof UserSettings, string]>
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between px-4 py-3.5 text-sm cursor-pointer hover:bg-[#F0EFF7]/70 dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <span className="text-[#11111B] dark:text-[#F5F5FA]">{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[key])}
                      onChange={(e) => void updateUserSettings({ [key]: e.target.checked })}
                      className="h-4 w-4 accent-[#8B5CF6]"
                    />
                  </label>
                ))}
              </div>

              <div className="space-y-3 max-w-lg pt-2 border-t border-[#11111B]/10 dark:border-white/[0.08]">
                <h3 className="text-sm font-semibold text-[#11111B] dark:text-[#F5F5FA]">Sounds & quiet hours</h3>

                <label className="flex items-center justify-between p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-sm cursor-pointer">
                  <div>
                    <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Message & call sound effects</p>
                    <p className="text-xs text-[#71718A] dark:text-[#717184]">Play subtle audio chimes for incoming messages and calls</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.soundEffects}
                    onChange={(e) => updatePrefs({ soundEffects: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>

                <div className="p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] space-y-3">
                  <label className="flex items-center justify-between text-sm cursor-pointer">
                    <div>
                      <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Quiet hours</p>
                      <p className="text-xs text-[#71718A] dark:text-[#717184]">Suppress chimes during your scheduled rest window</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.quietHoursEnabled}
                      onChange={(e) => updatePrefs({ quietHoursEnabled: e.target.checked })}
                      className="h-4 w-4 accent-[#8B5CF6]"
                    />
                  </label>

                  {prefs.quietHoursEnabled && (
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#11111B]/10 dark:border-white/[0.08]">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#52526B] dark:text-[#A1A1B5]">Start</label>
                        <input
                          type="time"
                          value={prefs.quietHoursStart}
                          onChange={(e) => updatePrefs({ quietHoursStart: e.target.value })}
                          className="w-full h-9 px-2.5 rounded-xl text-xs font-mono bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#52526B] dark:text-[#A1A1B5]">End</label>
                        <input
                          type="time"
                          value={prefs.quietHoursEnd}
                          onChange={(e) => updatePrefs({ quietHoursEnd: e.target.value })}
                          className="w-full h-9 px-2.5 rounded-xl text-xs font-mono bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeSection === 'appearance' && settings && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08] flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">
                    Appearance & chat experience
                  </h2>
                  <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                    Personalize SPIME theme, chat wallpaper, bubble geometry, density, and defaults.
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={resetPrefs}>
                  Reset defaults
                </Button>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Theme</label>
                <div className="grid grid-cols-3 gap-2.5 max-w-md">
                  {(['dark', 'light', 'system'] as ThemeMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setTheme(mode);
                        void updateUserSettings({ theme: mode });
                      }}
                      className={cn(
                        'py-2.5 px-3 rounded-xl border text-sm font-medium capitalize cursor-pointer transition-colors',
                        theme === mode
                          ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD]'
                          : 'border-[#11111B]/10 dark:border-white/[0.09] text-[#52526B] dark:text-[#A1A1B5] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28]'
                      )}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Chat wallpaper</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {WALLPAPER_OPTIONS.map((wp) => {
                    const active = prefs.chatWallpaper === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => {
                          updatePrefs({ chatWallpaper: wp.id });
                          void updateUserSettings({ chat_wallpaper: wp.id });
                        }}
                        className={cn(
                          'rounded-xl border overflow-hidden text-left cursor-pointer transition-all',
                          active
                            ? 'border-[#8B5CF6] ring-2 ring-[#8B5CF6]/30'
                            : 'border-[#11111B]/10 dark:border-white/[0.08] hover:border-[#8B5CF6]/40'
                        )}
                      >
                        <div className={cn('h-14 w-full border-b border-[#11111B]/10 dark:border-white/[0.08]', wp.previewClass)} />
                        <div className="px-2.5 py-2 bg-[#F0EFF7] dark:bg-[#15151E]">
                          <p className="text-xs font-medium text-[#11111B] dark:text-[#F5F5FA]">{wp.label}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Bubble style</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['rounded', 'elevated', 'minimal'] as ChatPreferences['bubbleStyle'][]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        onClick={() => updatePrefs({ bubbleStyle: style })}
                        className={cn(
                          'py-2 px-2 rounded-xl border text-xs font-medium capitalize cursor-pointer transition-colors',
                          prefs.bubbleStyle === style
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD]'
                            : 'border-[#11111B]/10 dark:border-white/[0.08] text-[#52526B] dark:text-[#A1A1B5]'
                        )}
                      >
                        {style}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Message density</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['comfortable', 'compact'] as ChatPreferences['density'][]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => updatePrefs({ density: d })}
                        className={cn(
                          'py-2 px-2 rounded-xl border text-xs font-medium capitalize cursor-pointer transition-colors',
                          prefs.density === d
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD]'
                            : 'border-[#11111B]/10 dark:border-white/[0.08] text-[#52526B] dark:text-[#A1A1B5]'
                        )}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">Font size</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['sm', 'Small'],
                        ['md', 'Default'],
                        ['lg', 'Large'],
                      ] as Array<[ChatPreferences['fontSize'], string]>
                    ).map(([sz, label]) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => updatePrefs({ fontSize: sz })}
                        className={cn(
                          'py-2 px-2 rounded-xl border text-xs font-medium cursor-pointer transition-colors',
                          prefs.fontSize === sz
                            ? 'border-[#8B5CF6] bg-[#8B5CF6]/14 text-[#7C3AED] dark:text-[#C4B5FD]'
                            : 'border-[#11111B]/10 dark:border-white/[0.08] text-[#52526B] dark:text-[#A1A1B5]'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 max-w-lg">
                <label className="flex items-center justify-between p-3.5 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-sm cursor-pointer">
                  <div>
                    <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Press Enter to send</p>
                    <p className="text-xs text-[#71718A] dark:text-[#717184]">Use Shift+Enter for a newline inside composer</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.enterToSend}
                    onChange={(e) => updatePrefs({ enterToSend: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>

                <label className="flex items-center justify-between p-3.5 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-sm cursor-pointer">
                  <div>
                    <p className="font-medium text-[#11111B] dark:text-[#F5F5FA]">Reduced motion</p>
                    <p className="text-xs text-[#71718A] dark:text-[#717184]">Minimize animations and transitions across SPIME</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.reducedMotion}
                    onChange={(e) => updatePrefs({ reducedMotion: e.target.checked })}
                    className="h-4 w-4 accent-[#8B5CF6]"
                  />
                </label>
              </div>

              <div className="space-y-2 max-w-md">
                <label className="block text-xs font-medium text-[#52526B] dark:text-[#A1A1B5]">
                  Default disappearing message timer for new chats
                </label>
                <select
                  value={settings.default_disappearing_seconds}
                  onChange={(e) => void updateUserSettings({ default_disappearing_seconds: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-xl text-sm bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA]"
                >
                  {DISAPPEARING_PRESETS.map((p) => (
                    <option key={p.seconds} value={p.seconds}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {activeSection === 'storage' && settings && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">Storage & infrastructure</h2>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  Media handling and connected backend services.
                </p>
              </div>

              <label className="flex items-center justify-between p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-sm cursor-pointer max-w-md">
                <span className="text-[#11111B] dark:text-[#F5F5FA]">Auto-download media attachments</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.auto_download_media)}
                  onChange={(e) => void updateUserSettings({ auto_download_media: e.target.checked })}
                  className="h-4 w-4 accent-[#8B5CF6]"
                />
              </label>

              {healthQuery.data && (
                <div className="p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-xs space-y-2.5 max-w-lg">
                  <p className="font-semibold text-[#11111B] dark:text-[#F5F5FA]">Active backend configuration</p>
                  <p className="text-[#52526B] dark:text-[#A1A1B5]">
                    Database & Auth:{' '}
                    <span className="font-medium text-[#11111B] dark:text-[#F5F5FA]">
                      {healthQuery.data.supabaseConfigured
                        ? 'External Supabase connected'
                        : 'Built-in Express + SQLite + WebSocket active (Supabase migrations included in /supabase)'}
                    </span>
                  </p>
                  <p className="text-[#52526B] dark:text-[#A1A1B5]">
                    Media calling:{' '}
                    <span className="font-medium text-[#11111B] dark:text-[#F5F5FA]">
                      {healthQuery.data.livekitConfigured
                        ? 'LiveKit SFU token generation active'
                        : 'WebRTC peer signaling active (set LIVEKIT_URL / KEY / SECRET for SFU)'}
                    </span>
                  </p>
                  <p className="text-[#52526B] dark:text-[#A1A1B5]">
                    Encryption status: Web Crypto ECDH P-256 identity fingerprints active; full Double-Ratchet message payload E2EE architecture documented in{' '}
                    <code className="font-mono text-[11px] text-[#7C3AED] dark:text-[#C4B5FD]">/docs/E2EE_ARCHITECTURE.md</code>.
                  </p>
                </div>
              )}
            </div>
          )}

          {activeSection === 'moderation' && user?.role === 'admin' && (
            <div className="space-y-5">
              <div className="pb-4 border-b border-[#11111B]/10 dark:border-white/[0.08]">
                <h2 className="font-display text-lg font-bold text-[#11111B] dark:text-[#F5F5FA]">Platform moderation</h2>
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  Admin-only abuse reports and account suspension actions.
                </p>
              </div>

              {(adminQuery.data?.reports.length || 0) === 0 ? (
                <p className="text-xs text-[#71718A] dark:text-[#717184]">No abuse reports submitted.</p>
              ) : (
                <ul className="space-y-3">
                  {(adminQuery.data?.reports || []).map((r) => (
                    <li
                      key={r.id}
                      className="p-4 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] space-y-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#11111B] dark:text-[#F5F5FA]">
                          <span className="font-mono text-[#7C3AED] dark:text-[#C4B5FD]">@{r.reported_username}</span> reported by{' '}
                          <span className="font-mono">@{r.reporter_username}</span>
                        </span>
                        <span className="text-[#71718A] dark:text-[#717184] capitalize">{r.status}</span>
                      </div>
                      <p className="text-[#52526B] dark:text-[#A1A1B5]">Reason: {r.reason}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            await apiFetch(`/api/admin/reports/${r.id}`, {
                              method: 'PATCH',
                              json: { status: 'resolved' },
                            });
                            void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
                            toast({ type: 'success', title: 'Report marked resolved' });
                          }}
                        >
                          Resolve report
                        </Button>
                        <Button
                          size="sm"
                          variant={r.reported_is_suspended ? 'outline' : 'danger'}
                          onClick={async () => {
                            await apiFetch(`/api/admin/users/${r.reported_user_id}/suspend`, {
                              method: 'POST',
                              json: { suspend: !r.reported_is_suspended, reason: r.reason },
                            });
                            void queryClient.invalidateQueries({ queryKey: ['admin-reports'] });
                            toast({
                              type: 'info',
                              title: r.reported_is_suspended ? 'User unsuspended' : 'User suspended',
                            });
                          }}
                        >
                          {r.reported_is_suspended ? 'Unsuspend user' : 'Suspend user'}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
