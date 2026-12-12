import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, UserCheck, UserPlus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { determineFollowButtonState } from '../lib/followLogic';
import type { FollowRelationshipState } from '../lib/types';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface FollowButtonProps {
  targetUserId: string;
  targetUsername: string;
  targetDisplayName: string;
  isPrivateAccount?: boolean;
  followState: FollowRelationshipState;
  isSelf?: boolean;
  isBlocked?: boolean;
  size?: 'sm' | 'md';
  onAfterChange?: () => void;
}

export function FollowButton({
  targetUserId,
  targetUsername,
  targetDisplayName,
  isPrivateAccount = false,
  followState,
  isSelf = false,
  isBlocked = false,
  size = 'md',
  onAfterChange,
}: FollowButtonProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [confirmUnfollowOpen, setConfirmUnfollowOpen] = React.useState(false);

  const buttonState = determineFollowButtonState({
    isSelf,
    isFollowing: followState.is_following,
    isRequested: followState.is_requested,
    isFollowedBy: followState.is_followed_by,
  });

  const invalidateFollowQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['profile'] }),
      queryClient.invalidateQueries({ queryKey: ['follow-list'] }),
      queryClient.invalidateQueries({ queryKey: ['follow-requests'] }),
      queryClient.invalidateQueries({ queryKey: ['profiles-discover'] }),
      queryClient.invalidateQueries({ queryKey: ['profiles-search'] }),
      queryClient.invalidateQueries({ queryKey: ['global-search'] }),
      queryClient.invalidateQueries({ queryKey: ['contacts'] }),
    ]);
    onAfterChange?.();
  };

  const followMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; status: 'following' | 'requested' }>('/api/follows', {
        method: 'POST',
        json: { userId: targetUserId },
      }),
    onSuccess: async (res) => {
      await invalidateFollowQueries();
      toast({
        type: 'success',
        title:
          res.status === 'requested'
            ? `Follow request sent to @${targetUsername}`
            : `Following ${targetDisplayName}`,
      });
    },
    onError: (err) => {
      toast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Unable to follow user',
      });
    },
  });

  const unfollowMutation = useMutation({
    mutationFn: () => apiFetch<{ ok: boolean }>(`/api/follows/${targetUserId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setConfirmUnfollowOpen(false);
      await invalidateFollowQueries();
      toast({
        type: 'info',
        title:
          buttonState === 'requested'
            ? `Canceled follow request to @${targetUsername}`
            : `Unfollowed @${targetUsername}`,
      });
    },
    onError: (err) => {
      toast({
        type: 'error',
        title: err instanceof Error ? err.message : 'Unable to update follow status',
      });
    },
  });

  if (buttonState === 'self' || isBlocked) {
    return null;
  }

  const isBusy = followMutation.isPending || unfollowMutation.isPending;

  return (
    <>
      {buttonState === 'following' ? (
        <Button
          size={size}
          variant="secondary"
          loading={unfollowMutation.isPending}
          disabled={isBusy}
          onClick={() => setConfirmUnfollowOpen(true)}
          aria-label={`Following ${targetDisplayName}, click to unfollow`}
        >
          <UserCheck className="h-4 w-4 text-[#7C3AED] dark:text-[#C4B5FD]" />
          Following
        </Button>
      ) : buttonState === 'requested' ? (
        <Button
          size={size}
          variant="outline"
          loading={unfollowMutation.isPending}
          disabled={isBusy}
          onClick={() => unfollowMutation.mutate()}
          aria-label={`Follow request sent to ${targetDisplayName}, click to cancel`}
        >
          <Clock className="h-4 w-4 text-[#71718A] dark:text-[#A1A1B5]" />
          Requested
        </Button>
      ) : (
        <Button
          size={size}
          variant="primary"
          loading={followMutation.isPending}
          disabled={isBusy}
          onClick={() => followMutation.mutate()}
          aria-label={
            buttonState === 'follow_back'
              ? `Follow back ${targetDisplayName}`
              : `Follow ${targetDisplayName}`
          }
        >
          <UserPlus className="h-4 w-4" />
          {buttonState === 'follow_back' ? 'Follow back' : 'Follow'}
        </Button>
      )}

      <Modal
        open={confirmUnfollowOpen}
        onClose={() => {
          if (!unfollowMutation.isPending) setConfirmUnfollowOpen(false);
        }}
        title={`Unfollow @${targetUsername}?`}
        description={
          isPrivateAccount
            ? `If you change your mind, you will need to request to follow ${targetDisplayName} again.`
            : `You will stop seeing ${targetDisplayName} in your following list. You can follow them again anytime.`
        }
        maxWidth="sm"
      >
        <div className="flex items-center justify-end gap-2.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={unfollowMutation.isPending}
            onClick={() => setConfirmUnfollowOpen(false)}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={unfollowMutation.isPending}
            onClick={() => unfollowMutation.mutate()}
          >
            Unfollow
          </Button>
        </div>
      </Modal>
    </>
  );
}
