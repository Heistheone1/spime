import React from 'react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Plus, UsersRound } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { ConversationSummary } from '../../lib/types';
import { ConversationList } from '../../components/chat/ConversationList';
import { MessageThread } from '../../components/chat/MessageThread';
import { EmptyState } from '../../components/ui/StateViews';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { useRealtime } from '../../context/RealtimeContext';
import { useAuth } from '../../context/AuthContext';

export default function ChatsPage({ mode = 'chats' }: { mode?: 'chats' | 'groups' | 'archived' }) {
  const { conversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { setActiveCall } = useRealtime();
  const { openNewChat, openSearch } = useOutletContext<{
    openNewChat: (tab?: 'direct' | 'group') => void;
    openSearch: () => void;
  }>();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['conversations'],
    queryFn: () => apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
  });

  const conversations = data?.conversations || [];
  const activeConversation = conversations.find((c) => c.id === conversationId) || null;

  const baseRoute = mode === 'groups' ? '/app/groups' : mode === 'archived' ? '/app/archived' : '/app/chats';

  const handleMemberStateChange = async (
    id: string,
    patch: Partial<{ is_pinned: boolean; is_muted: boolean; is_archived: boolean; unread_count: number }>
  ) => {
    try {
      await apiFetch(`/api/conversations/${id}/member-state`, { method: 'PATCH', json: patch });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Update failed' });
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      if (conversationId === id) {
        navigate(baseRoute);
      }
      toast({ type: 'info', title: 'Conversation removed' });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  const handleStartCall = async (type: 'audio' | 'video') => {
    if (!activeConversation) return;
    const peer =
      activeConversation.peer_user ||
      activeConversation.members.find((m) => m.user_id !== user?.id) ||
      null;

    try {
      const res = await apiFetch<{
        call: { id: string; room_name: string; call_type: 'audio' | 'video' };
      }>('/api/calls/initiate', {
        method: 'POST',
        json: {
          conversationId: activeConversation.id,
          calleeId: peer?.user_id || null,
          callType: type,
        },
      });
      setActiveCall({
        callId: res.call.id,
        conversationId: activeConversation.id,
        roomName: res.call.room_name,
        callType: type,
        peerId: peer?.user_id || '',
        peerName: activeConversation.name,
        peerAvatar: activeConversation.avatar_url,
        direction: 'outgoing',
        status: 'ringing',
      });
    } catch (err) {
      toast({ type: 'error', title: err instanceof Error ? err.message : 'Unable to start call' });
    }
  };

  return (
    <div className="flex h-full w-full min-w-0">
      {/* Left Conversation Directory */}
      <div
        className={
          activeConversation
            ? 'hidden md:block w-80 lg:w-[336px] shrink-0 h-full'
            : 'w-full md:w-80 lg:w-[336px] shrink-0 h-full'
        }
      >
        <ConversationList
          conversations={conversations}
          activeId={conversationId}
          loading={isLoading}
          error={isError}
          onRetry={() => void refetch()}
          onSelect={(id) => navigate(`${baseRoute}/${id}`)}
          onNewChat={() => openNewChat(mode === 'groups' ? 'group' : 'direct')}
          onOpenSearch={openSearch}
          onMemberStateChange={handleMemberStateChange}
          onDeleteConversation={handleDeleteConversation}
          mode={mode}
        />
      </div>

      {/* Center Active Thread + Optional Contextual Info Panel */}
      <div
        className={
          activeConversation
            ? 'flex-1 min-w-0 flex h-full'
            : 'hidden md:flex flex-1 min-w-0 h-full items-center justify-center spime-thread-bg'
        }
      >
        {activeConversation ? (
          <MessageThread
            conversation={activeConversation}
            allConversations={conversations}
            onBackMobile={() => navigate(baseRoute)}
            onStartCall={(type) => void handleStartCall(type)}
          />
        ) : (
          <EmptyState
            icon={mode === 'groups' ? <UsersRound className="h-5 w-5" /> : <MessageSquare className="h-5 w-5" />}
            title={mode === 'groups' ? 'Select a group channel' : 'Select a conversation'}
            description={
              mode === 'groups'
                ? 'Choose a private group workspace or create a new group conversation.'
                : 'Choose a thread from the directory or start a new private message or group conversation.'
            }
            action={
              <Button onClick={() => openNewChat(mode === 'groups' ? 'group' : 'direct')}>
                <Plus className="h-4 w-4" />
                {mode === 'groups' ? 'New group' : 'New conversation'}
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
}
