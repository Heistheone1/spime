// Supabase Edge Function: expire-messages
// Schedule via pg_cron or Supabase Cron every minute to purge expired messages
// Strictly exempts any message recorded in public.message_saved_states (Lifetime Messages)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SECRET_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  const nowIso = new Date().toISOString();

  const { data: savedRows } = await supabase
    .from('message_saved_states')
    .select('message_id');

  const savedIds = (savedRows ?? []).map((r) => r.message_id);

  let query = supabase
    .from('messages')
    .select('id, message_attachments(storage_path)')
    .not('expires_at', 'is', null)
    .lte('expires_at', nowIso);

  if (savedIds.length > 0) {
    query = query.not('id', 'in', `(${savedIds.join(',')})`);
  }

  const { data: expiredMessages, error } = await query;
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  const storagePaths: string[] = [];
  const messageIds: string[] = [];

  for (const msg of expiredMessages ?? []) {
    messageIds.push(msg.id);
    for (const att of msg.message_attachments ?? []) {
      if (att.storage_path) storagePaths.push(att.storage_path);
    }
  }

  if (storagePaths.length > 0) {
    await supabase.storage.from('spime-private-media').remove(storagePaths);
  }

  if (messageIds.length > 0) {
    await supabase.from('messages').delete().in('id', messageIds);
  }

  return new Response(
    JSON.stringify({ deletedMessages: messageIds.length, removedFiles: storagePaths.length }),
    { headers: { 'Content-Type': 'application/json' } }
  );
});
