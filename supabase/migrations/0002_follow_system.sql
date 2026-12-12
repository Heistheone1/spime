-- SPIME Follow & Followers System Migration
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.privacy_settings
  ADD COLUMN IF NOT EXISTS follow_list_visibility TEXT NOT NULL DEFAULT 'everyone'
  CHECK (follow_list_visibility IN ('everyone', 'followers', 'nobody'));

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS notify_follows BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  following_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT follows_no_self_follow CHECK (follower_id <> following_id),
  CONSTRAINT follows_unique_pair UNIQUE (follower_id, following_id)
);

CREATE INDEX IF NOT EXISTS idx_follows_following_created
  ON public.follows(following_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_follows_follower_created
  ON public.follows(follower_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.follow_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT follow_requests_no_self CHECK (sender_id <> receiver_id),
  CONSTRAINT follow_requests_unique_pair UNIQUE (sender_id, receiver_id)
);

CREATE INDEX IF NOT EXISTS idx_follow_requests_receiver_status
  ON public.follow_requests(receiver_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_follow_requests_sender_status
  ON public.follow_requests(sender_id, status, created_at DESC);

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "follows_select_non_blocked" ON public.follows
  FOR SELECT USING (
    NOT EXISTS (
      SELECT 1 FROM public.blocked_users b
      WHERE (b.blocker_id = auth.uid() AND b.blocked_id IN (follower_id, following_id))
         OR (b.blocked_id = auth.uid() AND b.blocker_id IN (follower_id, following_id))
    )
  );

CREATE POLICY "follows_insert_self" ON public.follows
  FOR INSERT WITH CHECK (follower_id = auth.uid() AND follower_id <> following_id);

CREATE POLICY "follows_delete_participant" ON public.follows
  FOR DELETE USING (follower_id = auth.uid() OR following_id = auth.uid());

CREATE POLICY "follow_requests_select_participant" ON public.follow_requests
  FOR SELECT USING (sender_id = auth.uid() OR receiver_id = auth.uid());

CREATE POLICY "follow_requests_insert_sender" ON public.follow_requests
  FOR INSERT WITH CHECK (sender_id = auth.uid() AND sender_id <> receiver_id);

CREATE POLICY "follow_requests_update_receiver" ON public.follow_requests
  FOR UPDATE USING (receiver_id = auth.uid());

CREATE POLICY "follow_requests_delete_participant" ON public.follow_requests
  FOR DELETE USING (sender_id = auth.uid() OR receiver_id = auth.uid());
