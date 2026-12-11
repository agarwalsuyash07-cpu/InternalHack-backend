import type { Session } from '@supabase/supabase-js';
import { isRunningInExpoGo } from 'expo';
import { getBundleOrigin } from 'expo/internal/bundle-origin';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { createContext, use, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';

/**
 * shortcut: Expo Go 58 on Android reports itself as an installed build, so createURL() returns rideshare-vit://, which
 * nothing on the phone opens. Build the exp:// (exps:// for a tunnel) link here; drop this once Expo Go is fixed.
 */
function redirectUrl() {
  const origin = Platform.OS === 'android' && isRunningInExpoGo() && getBundleOrigin();
  return origin ? `${origin.replace(/^http/, 'exp')}/--/auth` : Linking.createURL('auth');
}

/** Opens Google sign-in. Returns a message to show, or null when signed in or cancelled. */
export async function signInWithGoogle(): Promise<string | null> {
  const redirectTo = redirectUrl();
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
