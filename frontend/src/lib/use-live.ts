import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { supabase } from '@/lib/supabase';

/** Calls `onChange` when a row changes in one of the tables, and when the app comes back to the front. */
export function useLive(topic: string, tables: { table: string; filter: string }[], onChange: () => void) {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // One action changes several rows: wait for the last of them.
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 300);
    };
    const channel = supabase.channel(`${topic}:${Math.random()}`);
    for (const { table, filter } of tables) channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, changed);
    channel.subscribe();
    const app = AppState.addEventListener('change', (state) => state === 'active' && changed());
    return () => {
      clearTimeout(timer);
      app.remove();
      supabase.removeChannel(channel);
    };
  }, [topic]);
}
