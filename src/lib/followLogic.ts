export type FollowButtonState = 'self' | 'following' | 'requested' | 'follow_back' | 'follow';

export type FollowListVisibility = 'everyone' | 'followers' | 'nobody';

export function validateFollowTarget(
  actorId: string,
  targetId: string,
  isBlocked: boolean
): { allowed: boolean; status: number; error?: string } {
  if (!actorId || !targetId) {
    return { allowed: false, status: 400, error: 'Valid user ID is required.' };
  }
  if (actorId === targetId) {
    return { allowed: false, status: 400, error: 'You cannot follow yourself.' };
  }
  if (isBlocked) {
    return { allowed: false, status: 403, error: 'Following is unavailable due to block settings.' };
  }
  return { allowed: true, status: 200 };
}

export function resolveFollowActionResult(isPrivateAccount: boolean): 'following' | 'requested' {
  return isPrivateAccount ? 'requested' : 'following';
}

export function canViewFollowLists(opts: {
  isSelf: boolean;
  isBlocked: boolean;
  isTargetPrivate: boolean;
  isAcceptedFollower: boolean;
  visibility: FollowListVisibility;
}): { allowed: boolean; reason?: string } {
  if (opts.isSelf) {
    return { allowed: true };
  }
  if (opts.isBlocked) {
    return { allowed: false, reason: 'Follow lists are unavailable.' };
  }
  if (opts.visibility === 'nobody') {
    return { allowed: false, reason: 'This user has restricted access to their followers and following lists.' };
  }
  if (opts.isTargetPrivate && !opts.isAcceptedFollower) {
    return { allowed: false, reason: 'This account is private. Follow to view followers and following lists.' };
  }
  if (opts.visibility === 'followers' && !opts.isAcceptedFollower) {
    return { allowed: false, reason: 'Only accepted followers can view this list.' };
  }
  return { allowed: true };
}

export function determineFollowButtonState(opts: {
  isSelf: boolean;
  isFollowing: boolean;
  isRequested: boolean;
  isFollowedBy: boolean;
}): FollowButtonState {
  if (opts.isSelf) return 'self';
  if (opts.isFollowing) return 'following';
  if (opts.isRequested) return 'requested';
  if (opts.isFollowedBy) return 'follow_back';
  return 'follow';
}

export function clampFollowCount(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function formatFollowCount(count: number): string {
  const safe = clampFollowCount(count);
  if (safe < 1000) return String(safe);
  if (safe < 1_000_000) {
    const k = safe / 1000;
    return `${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}K`;
  }
  const m = safe / 1_000_000;
  return `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
}
