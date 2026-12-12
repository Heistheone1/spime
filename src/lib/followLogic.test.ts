import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canViewFollowLists,
  clampFollowCount,
  determineFollowButtonState,
  formatFollowCount,
  resolveFollowActionResult,
  validateFollowTarget,
} from './followLogic';

test('validateFollowTarget blocks self-follow and blocked relationships', () => {
  const selfRes = validateFollowTarget('user-1', 'user-1', false);
  assert.equal(selfRes.allowed, false);
  assert.equal(selfRes.status, 400);

  const blockedRes = validateFollowTarget('user-1', 'user-2', true);
  assert.equal(blockedRes.allowed, false);
  assert.equal(blockedRes.status, 403);

  const okRes = validateFollowTarget('user-1', 'user-2', false);
  assert.equal(okRes.allowed, true);
});

test('resolveFollowActionResult distinguishes public vs private accounts', () => {
  assert.equal(resolveFollowActionResult(false), 'following');
  assert.equal(resolveFollowActionResult(true), 'requested');
});

test('canViewFollowLists enforces privacy rules accurately', () => {
  assert.equal(
    canViewFollowLists({
      isSelf: true,
      isBlocked: false,
      isTargetPrivate: true,
      isAcceptedFollower: false,
      visibility: 'nobody',
    }).allowed,
    true
  );

  assert.equal(
    canViewFollowLists({
      isSelf: false,
      isBlocked: true,
      isTargetPrivate: false,
      isAcceptedFollower: true,
      visibility: 'everyone',
    }).allowed,
    false
  );

  assert.equal(
    canViewFollowLists({
      isSelf: false,
      isBlocked: false,
      isTargetPrivate: true,
      isAcceptedFollower: false,
      visibility: 'everyone',
    }).allowed,
    false
  );

  assert.equal(
    canViewFollowLists({
      isSelf: false,
      isBlocked: false,
      isTargetPrivate: true,
      isAcceptedFollower: true,
      visibility: 'everyone',
    }).allowed,
    true
  );

  assert.equal(
    canViewFollowLists({
      isSelf: false,
      isBlocked: false,
      isTargetPrivate: false,
      isAcceptedFollower: false,
      visibility: 'followers',
    }).allowed,
    false
  );
});

test('determineFollowButtonState resolves all interaction states', () => {
  assert.equal(determineFollowButtonState({ isSelf: true, isFollowing: false, isRequested: false, isFollowedBy: false }), 'self');
  assert.equal(determineFollowButtonState({ isSelf: false, isFollowing: true, isRequested: false, isFollowedBy: true }), 'following');
  assert.equal(determineFollowButtonState({ isSelf: false, isFollowing: false, isRequested: true, isFollowedBy: false }), 'requested');
  assert.equal(determineFollowButtonState({ isSelf: false, isFollowing: false, isRequested: false, isFollowedBy: true }), 'follow_back');
  assert.equal(determineFollowButtonState({ isSelf: false, isFollowing: false, isRequested: false, isFollowedBy: false }), 'follow');
});

test('clampFollowCount and formatFollowCount handle boundaries cleanly', () => {
  assert.equal(clampFollowCount(-4), 0);
  assert.equal(clampFollowCount(Number.NaN), 0);
  assert.equal(formatFollowCount(42), '42');
  assert.equal(formatFollowCount(1250), '1.3K');
  assert.equal(formatFollowCount(2000), '2K');
});
