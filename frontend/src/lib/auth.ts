import type { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { createContext, use, useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';

/** Opens Google sign-in. Returns a message to show, or null when signed in or cancelled. */
export async function signInWithGoogle(): Promise<string | null> {
  const redirectTo = Linking.createURL('auth');
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      queryParams: { hd: 'vitstudent.ac.in', prompt: 'select_account' },
    },
  });
  if (error) return error.message;

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return null;

  // Errors can come back in the query or in the hash.
  const params = new URLSearchParams(result.url.split(/[?#]/).slice(1).join('&'));
  const code = params.get('code');
  if (!code) return params.get('error_description') ?? 'Sign-in failed. Please try again.';
  const exchanged = await supabase.auth.exchangeCodeForSession(code);
  return exchanged.error?.message ?? null;
}

export const SessionContext = createContext<Session | null>(null);
export const useSession = () => use(SessionContext);

/** undefined while the saved session is still loading. */
export function useSessionState(): Session | null | undefined {
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}
