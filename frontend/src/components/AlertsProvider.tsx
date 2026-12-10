import { type Href, router, usePathname } from 'expo-router';
import { createContext, type ReactNode, use, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, { SlideInUp, SlideOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { useLive } from '@/lib/use-live';
import { colors, fonts } from '@/theme';
import type { Tables } from '../../../types/database';

export type Alert = Tables<'alerts'>;
type Alerts = { alerts?: Alert[]; failed: boolean; reload: () => Promise<void>; markRead: (ids: string[]) => void };

const AlertsContext = createContext<Alerts>({ failed: false, reload: async () => {}, markRead: () => {} });
export const useAlerts = () => use(AlertsContext);

/** Where tapping an alert leads. */
export function hrefFor({ type, trip_id }: Alert): Href | null {
  if (!trip_id) return null;
  if (type === 'join_request') return '/trips?review=1';
  if (type === 'settle_up' || type === 'payment') return { pathname: '/settle/[id]', params: { id: trip_id } };
  if (type === 'merge_suggested') return { pathname: '/alerts', params: { merge: trip_id } };
  return { pathname: '/trip/[id]', params: { id: trip_id } };
}

/** Keeps the signed-in person's alerts up to date and shows new ones as a banner on every other screen. */
export function AlertsProvider({ children }: { children: ReactNode }) {
  const userId = useSession()?.user.id;
  return userId ? (
    <Live key={userId} userId={userId}>
      {children}
    </Live>
  ) : (
    children
  );
}

function Live({ userId, children }: { userId: string; children: ReactNode }) {
  const { top } = useSafeAreaInsets();
  const path = usePathname();
  const [alerts, setAlerts] = useState<Alert[]>();
  const [failed, setFailed] = useState(false);
  const [banner, setBanner] = useState<Alert | null>(null);
  const seen = useRef<Set<string>>(undefined);

  const reload = useCallback(async () => {
    const { data, error } = await supabase.from('alerts').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
    setFailed(!!error);
    if (!data) return;
    setAlerts(data);
    const fresh = seen.current && data.find((a) => !a.read && !seen.current!.has(a.id));
    if (fresh) setBanner(fresh);
    seen.current = new Set(data.map((a) => a.id));
  }, [userId]);
  useEffect(() => {
    reload();
  }, [reload]);
  useLive(`alerts:${userId}`, [{ table: 'alerts', filter: `user_id=eq.${userId}` }], reload);

  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(null), 6000);
    return () => clearTimeout(timer);
  }, [banner]);

  const markRead = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setAlerts((all) => all?.map((a) => (ids.includes(a.id) ? { ...a, read: true } : a)));
    supabase
      .from('alerts')
      .update({ read: true })
      .in('id', ids)
      .then(({ error }) => error && console.warn('Not marked as read:', error.message));
  }, []);

  return (
    <AlertsContext value={{ alerts, failed, reload, markRead }}>
      {children}
      {banner && path !== '/alerts' && (
        <Animated.View entering={SlideInUp.duration(250)} exiting={SlideOutUp.duration(200)} style={[styles.holder, { top: top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLiveRegion="assertive"
            style={styles.banner}
            onPress={() => {
              const href = hrefFor(banner);
              markRead([banner.id]);
              setBanner(null);
              if (href) router.push(href);
            }}>
            <Text numberOfLines={1} style={styles.title}>
              {banner.title}
            </Text>
            <Text numberOfLines={2} style={styles.body}>
              {banner.body}
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </AlertsContext>
  );
}

const styles = StyleSheet.create({
  holder: { position: 'absolute', left: 12, right: 12, zIndex: 10 },
  banner: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16, backgroundColor: '#0b0d12', boxShadow: '0px 6px 16px #00000033' },
  title: { fontFamily: fonts.interBold, fontSize: 13, lineHeight: 17, color: colors.white },
  body: { marginTop: 2, fontFamily: fonts.inter, fontSize: 12, lineHeight: 16, color: '#cbd5e1' },
});
