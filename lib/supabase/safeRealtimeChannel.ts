import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

export interface RealtimeChangeBinding {
  event: '*' | 'INSERT' | 'UPDATE' | 'DELETE';
  schema: string;
  table: string;
  filter?: string;
  handler: () => void;
}

/**
 * Supabase throws if you call `.on('postgres_changes')` on a channel that is
 * already subscribed. React effect remounts reuse `supabase.channel(sameTopic)`
 * and crash the whole app ("Application error... while loading 1brun.com").
 *
 * Unique topic per mount + never throw into React.
 */
export function subscribeSafeRealtimeChannel(
  supabase: SupabaseClient,
  topicPrefix: string,
  bindings: RealtimeChangeBinding[],
  onSubscribed?: () => void,
): RealtimeChannel | null {
  const topic = `${topicPrefix}:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  try {
    let channel = supabase.channel(topic);
    for (const binding of bindings) {
      channel = channel.on(
        'postgres_changes',
        {
          event: binding.event,
          schema: binding.schema,
          table: binding.table,
          filter: binding.filter,
        },
        () => {
          binding.handler();
        },
      );
    }
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') onSubscribed?.();
    });
    return channel;
  } catch (err) {
    console.warn('[realtime] subscribe skipped', topicPrefix, err);
    return null;
  }
}

export function removeSafeRealtimeChannel(
  supabase: SupabaseClient,
  channel: RealtimeChannel | null,
): void {
  if (!channel) return;
  try {
    void supabase.removeChannel(channel);
  } catch {
    /* ignore */
  }
}
