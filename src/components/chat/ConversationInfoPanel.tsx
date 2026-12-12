import React from 'react';
import {
  Ban,
  BookmarkCheck,
  Check,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Flag,
  LogOut,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  DISAPPEARING_PRESETS,
  type ConversationSummary,
  type MessageItem,
  type ProfileDetailResponse,
  type UserProfile,
} from '../../lib/types';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { FollowButton } from '../FollowButton';
import { getOrCreateDeviceIdentityFingerprint } from '../../lib/e2ee';
import { formatExpirationLabel } from '../../lib/messagingLogic';
import { apiFetch } from '../../lib/api';
import { useToast } from '../ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { useQuery, useQueryClient } from '@tanstack/react-query';

interface ConversationInfoPanelProps {
  conversation: ConversationSummary;
  messages: MessageItem[];
  onClose: () => void;
  onUpdateExpiration: (seconds: number) => Promise<void>;
  onJumpToMessage?: (id: string) => void;
}

export function ConversationInfoPanel({
  conversation,
  messages,
  onClose,
  onUpdateExpiration,
}: ConversationInfoPanelProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [fingerprint, setFingerprint] = React.useState<string>('Generating...');
  const [copiedKey, setCopiedKey] = React.useState(false);
  const [editingGroup, setEditingGroup] = React.useState(false);
  const [groupName, setGroupName] = React.useState(conversation.name);
  const [groupDesc, setGroupDesc] = React.useState(conversation.description);
  const [addMemberOpen, setAddMemberOpen] = React.useState(false);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [reportReason, setReportReason] = React.useState('Harassment or unwanted contact');

  React.useEffect(() => {
    setGroupName(conversation.name);
    setGroupDesc(conversation.description);
  }, [conversation.id, conversation.name, conversation.description]);

  React.useEffect(() => {
    if (!user) return;
    void getOrCreateDeviceIdentityFingerprint(user.id).then((res) => setFingerprint(res.fingerprint));
  }, [user]);

  const { data: contactsData } = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiFetch<{ contacts: UserProfile[] }>('/api/contacts'),
    enabled: addMemberOpen,
  });

  const peerUsername = conversation.type === 'direct' ? conversation.peer_user?.username : undefined;
  const { data: peerProfileData } = useQuery({
    queryKey: ['profile', peerUsername],
    queryFn: () => apiFetch<ProfileDetailResponse>(`/api/profiles/${peerUsername}`),
    enabled: Boolean(peerUsername),
  });

  const savedMessages = React.useMemo(() => messages.filter((m) => Boolean(m.saved_state)), [messages]);
  const mediaAttachments = React.useMemo(
    () => messages.flatMap((m) => m.attachments.filter((a) => !a.is_view_once)),
    [messages]
  );

  const myMemberRole = conversation.members.find((m) => m.user_id === user?.id)?.role || 'member';
  const canManageGroup = conversation.type === 'group' && (myMemberRole === 'owner' || myMemberRole === 'admin');

  const handleSaveGroup = async () => {
    try {
      await apiFetch(`/api/conversations/${conversation.id}`, {
        method: 'PATCH',
        json: { name: groupName, description: groupDesc },
      });
      setEditingGroup(false);
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      toast({ type: 'success', title: 'Group details updated' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Update failed' });
    }
  };

  const handleAddMember = async (targetUserId: string) => {
    try {
      await apiFetch(`/api/conversations/${conversation.id}/members`, {
        method: 'POST',
        json: { userId: targetUserId },
      });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      toast({ type: 'success', title: 'Member added' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Could not add member' });
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    try {
      await apiFetch(`/api/conversations/${conversation.id}/members/${targetUserId}`, { method: 'DELETE' });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      toast({ type: 'info', title: 'Member removed' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Could not remove member' });
    }
  };

  const handleBlockPeer = async () => {
    if (!conversation.peer_user) return;
    try {
      await apiFetch('/api/blocked', {
        method: 'POST',
        json: { userId: conversation.peer_user.user_id, reason: 'Blocked from chat info' },
      });
      toast({ type: 'info', title: `Blocked @${conversation.peer_user.username}` });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Failed to block user' });
    }
  };

  const handleSubmitReport = async () => {
    const targetId = conversation.peer_user?.user_id || conversation.members.find((m) => m.user_id !== user?.id)?.user_id;
    if (!targetId) return;
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        json: { reportedUserId: targetId, reason: reportReason },
      });
      setReportOpen(false);
      toast({ type: 'success', title: 'Report submitted for moderation review' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Report failed' });
    }
  };

  return (
    <aside className="w-full lg:w-[332px] shrink-0 h-full bg-white dark:bg-[#101016] border-l border-[#11111B]/8 dark:border-white/[0.08] flex flex-col overflow-y-auto">
      <div className="px-4 h-16 border-b border-[#11111B]/8 dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <span className="font-display text-sm font-bold text-[#11111B] dark:text-[#F5F5FA]">Conversation details</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close conversation info"
          className="h-8 w-8 rounded-lg flex items-center justify-center text-[#71718A] hover:text-[#11111B] dark:hover:text-[#F5F5FA] hover:bg-[#F0EFF7] dark:hover:bg-[#1D1D28] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="p-5 space-y-6">
        {/* Identity Header */}
        <div className="flex flex-col items-center text-center">
          {conversation.type === 'direct' && conversation.peer_user?.username ? (
            <Link
              to={`/app/profile/${conversation.peer_user.username}`}
              aria-label={`View ${conversation.peer_user.display_name}'s profile`}
              title={`View ${conversation.peer_user.display_name}'s profile`}
              className="rounded-full hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]/60"
            >
              <Avatar
                src={conversation.avatar_url}
                name={conversation.name}
                size="xl"
                shape="circle"
                status={conversation.peer_user.online_status}
                showStatus
              />
            </Link>
          ) : (
            <Avatar
              src={conversation.avatar_url}
              name={conversation.name}
              size="xl"
              shape={conversation.type === 'group' ? 'squircle' : 'circle'}
              status={conversation.peer_user?.online_status}
              showStatus={conversation.type === 'direct'}
            />
          )}
          {editingGroup ? (
            <div className="w-full mt-3 space-y-2 text-left">
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="w-full px-3 py-1.5 text-sm rounded-lg bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10"
              />
              <textarea
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                rows={2}
                placeholder="Group description"
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10"
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={handleSaveGroup}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditingGroup(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 mt-3">
                <h2 className="font-display text-base font-bold text-[#11111B] dark:text-[#F5F5FA]">{conversation.name}</h2>
                {canManageGroup && (
                  <button
                    type="button"
                    onClick={() => setEditingGroup(true)}
                    aria-label="Edit group info"
                    className="text-[#71718A] hover:text-[#8B5CF6] cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {conversation.peer_user ? (
                <Link
                  to={`/app/profile/${conversation.peer_user.username}`}
                  className="text-xs text-[#7C3AED] dark:text-[#C4B5FD] hover:underline mt-0.5 font-mono font-medium"
                >
                  @{conversation.peer_user.username}
                </Link>
              ) : (
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                  {conversation.members.length} members
                </p>
              )}
              {(conversation.peer_user?.bio || conversation.description) && (
                <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] mt-2.5 leading-relaxed">
                  {conversation.peer_user?.bio || conversation.description}
                </p>
              )}
              {conversation.type === 'direct' && conversation.peer_user && peerProfileData && (
                <div className="mt-3">
                  <FollowButton
                    targetUserId={peerProfileData.profile.id}
                    targetUsername={peerProfileData.profile.username}
                    targetDisplayName={peerProfileData.profile.display_name}
                    isPrivateAccount={peerProfileData.profile.is_private}
                    followState={peerProfileData.follow_state}
                    isSelf={peerProfileData.profile.id === user?.id}
                    isBlocked={peerProfileData.isBlocked}
                    size="sm"
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Disappearing Message Policy */}
        <div className="pt-4 border-t border-[#11111B]/8 dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[#8B5CF6]" />
              Disappearing policy
            </span>
            <span className="text-xs font-mono text-[#7C3AED] dark:text-[#C4B5FD] font-medium">
              {formatExpirationLabel(conversation.expiration_seconds)}
            </span>
          </div>
          <select
            aria-label="Disappearing messages duration"
            value={conversation.expiration_seconds}
            onChange={(e) => void onUpdateExpiration(Number(e.target.value))}
            className="w-full h-9 px-3 rounded-xl text-xs bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 text-[#11111B] dark:text-[#F5F5FA]"
          >
            {DISAPPEARING_PRESETS.map((p) => (
              <option key={p.seconds} value={p.seconds}>
                {p.label}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-[#71718A] dark:text-[#A1A1B5] leading-relaxed">
            New messages expire automatically after the selected timer. Messages marked Keep Forever are exempt.
          </p>
        </div>

        {/* Lifetime Saved Messages in Chat */}
        <div className="pt-4 border-t border-[#11111B]/8 dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] flex items-center gap-1.5">
              <BookmarkCheck className="h-3.5 w-3.5 text-[#F59E0B]" />
              Lifetime messages
            </span>
            <span className="text-xs font-mono tabular-nums text-[#71718A]">{savedMessages.length}</span>
          </div>
          {savedMessages.length === 0 ? (
            <p className="text-xs text-[#71718A] dark:text-[#A1A1B5]">
              No saved lifetime messages in this thread yet.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {savedMessages.slice(0, 5).map((sm) => (
                <div
                  key={sm.id}
                  className="p-2.5 rounded-xl bg-[#F59E0B]/[0.07] border border-[#F59E0B]/25 text-xs"
                >
                  <p className="text-[#11111B] dark:text-[#F5F5FA] line-clamp-2">{sm.content || 'Attachment'}</p>
                  <p className="text-[10px] text-[#B45309] dark:text-[#FBBF24] mt-1">
                    Saved by {sm.saved_state?.saved_by_name}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Group Members */}
        {conversation.type === 'group' && (
          <div className="pt-4 border-t border-[#11111B]/8 dark:border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-[#8B5CF6]" />
                Members
              </span>
              {canManageGroup && (
                <button
                  type="button"
                  onClick={() => setAddMemberOpen((v) => !v)}
                  className="text-xs text-[#7C3AED] dark:text-[#C4B5FD] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <UserPlus className="h-3 w-3" />
                  Add
                </button>
              )}
            </div>

            {addMemberOpen && contactsData && (
              <div className="p-2 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/8 space-y-1.5">
                {contactsData.contacts
                  .filter((c) => !conversation.members.some((m) => m.user_id === c.id))
                  .map((c) => (
                    <div key={c.id} className="flex items-center justify-between text-xs">
                      <span className="truncate">{c.display_name}</span>
                      <Button size="sm" variant="secondary" onClick={() => void handleAddMember(c.id)}>
                        Add
                      </Button>
                    </div>
                  ))}
              </div>
            )}

            <ul className="space-y-2">
              {conversation.members.map((m) => (
                <li key={m.user_id} className="flex items-center justify-between gap-2">
                  <Link to={`/app/profile/${m.username}`} className="flex items-center gap-2 min-w-0 hover:opacity-85">
                    <Avatar src={m.avatar_url} name={m.display_name} size="xs" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#11111B] dark:text-[#F5F5FA] truncate">{m.display_name}</p>
                      <p className="text-[10px] text-[#71718A] capitalize">{m.role}</p>
                    </div>
                  </Link>
                  {canManageGroup && m.user_id !== user?.id && m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveMember(m.user_id)}
                      aria-label={`Remove ${m.display_name}`}
                      className="text-[#71718A] hover:text-[#EF4444] cursor-pointer"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Shared Media */}
        <div className="pt-4 border-t border-[#11111B]/8 dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA]">Shared media & files</span>
            <Link
              to={`/app/media?conversationId=${encodeURIComponent(conversation.id)}`}
              className="text-[11px] font-medium text-[#7C3AED] dark:text-[#C4B5FD] hover:underline inline-flex items-center gap-1"
            >
              View all ({mediaAttachments.length})
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
          {mediaAttachments.length === 0 ? (
            <p className="text-xs text-[#71718A] dark:text-[#A1A1B5]">No shared attachments yet.</p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {mediaAttachments.slice(0, 6).map((att) =>
                att.mime_type.startsWith('image/') ? (
                  <img
                    key={att.id}
                    src={att.url}
                    alt={att.file_name}
                    referrerPolicy="no-referrer"
                    className="h-16 w-full object-cover rounded-lg border border-[#11111B]/10 dark:border-white/10"
                  />
                ) : (
                  <a
                    key={att.id}
                    href={att.url}
                    download={att.file_name}
                    className="h-16 rounded-lg border border-[#11111B]/10 dark:border-white/10 bg-[#F6F6FA] dark:bg-[#15151E] p-1.5 flex items-center justify-center text-[10px] text-center break-all text-[#52526B] dark:text-[#A1A1B5]"
                  >
                    {att.file_name}
                  </a>
                )
              )}
            </div>
          )}
        </div>

        {/* Device Identity Verification */}
        <div className="pt-4 border-t border-[#11111B]/8 dark:border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-[#8B5CF6]" />
              Device identity key
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(fingerprint);
                setCopiedKey(true);
                setTimeout(() => setCopiedKey(false), 1500);
              }}
              aria-label="Copy device fingerprint"
              className="text-[11px] text-[#71718A] hover:text-[#8B5CF6] inline-flex items-center gap-1 cursor-pointer"
            >
              {copiedKey ? <Check className="h-3 w-3 text-[#22C55E]" /> : <Copy className="h-3 w-3" />}
              {copiedKey ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="font-mono text-[11px] leading-relaxed text-[#52526B] dark:text-[#A1A1B5] bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/8 dark:border-white/[0.06] p-2.5 rounded-xl break-all">
            {fingerprint}
          </p>
        </div>

        {/* Actions */}
        <div className="pt-4 border-t border-[#11111B]/8 dark:border-white/[0.08] space-y-2">
          {conversation.type === 'direct' && conversation.peer_user && (
            <Button variant="outline" size="sm" className="w-full justify-start text-[#EF4444]" onClick={handleBlockPeer}>
              <Ban className="h-3.5 w-3.5" />
              Block @{conversation.peer_user.username}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={() => setReportOpen((v) => !v)}
          >
            <Flag className="h-3.5 w-3.5" />
            Report conversation
          </Button>
          {reportOpen && (
            <div className="p-2.5 rounded-xl bg-[#F6F6FA] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/10 space-y-2">
              <input
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/10"
              />
              <Button size="sm" variant="danger" onClick={handleSubmitReport}>
                Submit report
              </Button>
            </div>
          )}
          {conversation.type === 'group' && (
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start text-[#EF4444]"
              onClick={async () => {
                await apiFetch(`/api/conversations/${conversation.id}/leave`, { method: 'POST' });
                void queryClient.invalidateQueries({ queryKey: ['conversations'] });
                onClose();
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Leave group
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
}
