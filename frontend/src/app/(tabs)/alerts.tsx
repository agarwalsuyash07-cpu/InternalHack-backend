import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type Alert, hrefFor, useAlerts } from '@/components/AlertsProvider';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import type { ICONS } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { supabase } from '@/lib/supabase';
import { ago, dayLabel, OFFLINE, rpcError } from '@/lib/trips';
import { colors, fonts } from '@/theme';

type Look = { icon: keyof typeof ICONS; size: number; tile: string; color?: string };
const DELAY: Look = { icon: 'trainTime', size: 30, tile: '#f5dfdc' };
const MONEY: Look = { icon: 'wallet', size: 30, tile: '#fef3c7' };
const GOOD: Look = { icon: 'check', size: 30, tile: '#d9e6dc' };
const SWAP: Look = { icon: 'repost', size: 21.5, tile: '#fef0e6' };
const BAD: Look = { icon: 'bellThin', size: 28, tile: '#f5dfdc' };
const LOOKS: Record<string, Look> = {
  delay: DELAY,
  schedule_change: DELAY,
  settle_up: MONEY,
  payment: MONEY,
  approved: GOOD,
  regroup: SWAP,
  merge_suggested: SWAP,
  merged: SWAP,
  cancelled: BAD,
  declined: BAD,
  join_request: { icon: 'car', size: 26, tile: '#fef0e6', color: colors.orange },
  route_match: { icon: 'car', size: 26, tile: '#fef0e6', color: colors.orange },
  member_left: { icon: 'car', size: 26, tile: '#e2e8f0', color: '#64748b' },
};

export default function AlertsScreen() {
  const { top } = useSafeAreaInsets();
  const { merge } = useLocalSearchParams<{ merge?: string }>();
  const { alerts, failed, reload, markRead } = useAlerts();
  const [refreshing, setRefreshing] = useState(false);
  const unread = alerts?.filter((a) => !a.read).map((a) => a.id) ?? [];
  const isToday = (a: Alert) => dayLabel(new Date(a.created_at)) === 'Today';
  const groups = alerts && [
    { title: 'TODAY', items: alerts.filter(isToday) },
    { title: 'EARLIER', items: alerts.filter((a) => !isToday(a)) },
  ];
  const closeMerge = useCallback(() => router.setParams({ merge: undefined }), []);

  function open(alert: Alert) {
    markRead([alert.id]);
    const href = hrefFor(alert);
    if (href) router.navigate(href);
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: Math.max(top + 4, 25) }]}>
        <Text accessibilityRole="header" style={styles.title}>
          Alerts
        </Text>
        {unread.length > 0 && (
          <Pressable accessibilityRole="button" hitSlop={12} onPress={() => markRead(unread)}>
            <Text style={styles.link}>Mark all read</Text>
          </Pressable>
        )}
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await reload();
              setRefreshing(false);
            }}
          />
        }>
        {failed && (
          <Pressable accessibilityRole="button" style={styles.note} onPress={reload}>
            <Text style={styles.cardTitle}>Couldn’t load alerts</Text>
            <Text style={styles.text}>{OFFLINE} Tap to retry.</Text>
          </Pressable>
        )}
        {alerts?.length === 0 && !failed && (
          <View style={styles.note}>
            <Text style={styles.cardTitle}>No alerts yet</Text>
            <Text style={[styles.text, { textAlign: 'center' }]}>Requests, delays and payments for your trips show up here.</Text>
          </View>
        )}
        {groups?.map(
          ({ title, items }) =>
            items.length > 0 && (
              <View key={title}>
                <Text accessibilityRole="header" style={styles.group}>
                  {title}
                </Text>
                {items.map((alert) => (
                  <Card key={alert.id} alert={alert} onPress={() => open(alert)} />
                ))}
              </View>
            ),
        )}
      </ScrollView>
      <MergeSheet tripId={merge} onClose={closeMerge} />
    </View>
  );
}

function Card({ alert, onPress }: { alert: Alert; onPress: () => void }) {
  const { icon, size, tile, color } = LOOKS[alert.type] ?? BAD;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${alert.read ? '' : 'New. '}${alert.title}. ${alert.body}`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.7 }]}
      onPress={onPress}>
      <View style={[styles.tile, { backgroundColor: tile }]}>
        <Icon name={icon} size={size} color={color} />
      </View>
      <View style={styles.grow}>
        <Text style={styles.cardTitle}>{alert.title}</Text>
        <Text style={styles.text}>{alert.body}</Text>
        <Text style={styles.text}>{ago(new Date(alert.created_at))}</Text>
      </View>
      {!alert.read && <View style={styles.dot} />}
    </Pressable>
  );
}

/** Two cabs on the same route: either host can say no, both must say yes. */
function MergeSheet({ tripId, onClose }: { tripId?: string; onClose: () => void }) {
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [answer, setAnswer] = useState('');

  const close = () => {
    setAnswer('');
    onClose();
  };
  async function respond(accept: boolean) {
    setBusy(accept ? 'yes' : 'no');
    const { data, error } = await supabase
      .from('merge_proposals')
      .select('id')
      .or(`keep_trip_id.eq.${tripId},drop_trip_id.eq.${tripId}`)
      .eq('status', 'pending')
      .limit(1);
    const id = data?.[0]?.id;
    if (!id) {
      setBusy(null);
      return setAnswer(error ? OFFLINE : 'This suggestion has already been answered.');
    }
    const result = await supabase.rpc('respond_merge', { p_proposal_id: id, p_accept: accept });
    setBusy(null);
    if (result.error) return setAnswer(rpcError(result.error));
    const said: Record<string, string> = {
      pending: 'Saved. Waiting for the other host to accept.',
      merged: 'Done. You’re in one cab now.',
      declined: 'Declined. Your trip stays as it is.',
      invalid: 'The trips changed and no longer fit in one cab.',
    };
    setAnswer(said[result.data] ?? 'Saved.');
  }

  return (
    <Sheet open={!!tripId} onClose={close}>
      <Text accessibilityRole="header" style={styles.sheetTitle}>
        Share one cab?
      </Text>
      <Text accessibilityLiveRegion="polite" style={styles.sheetText}>
        {answer || 'Another trip goes the same way at about the same time. If both hosts accept, everyone rides in one cab and pays less.'}
      </Text>
      {answer ? (
        <Button label="Close" style={styles.sheetButton} onPress={close} />
      ) : (
        <>
          <Button label="Accept" busy={busy === 'yes'} disabled={busy === 'no'} style={styles.sheetButton} onPress={() => respond(true)} />
          <Button label="Decline" look="plain" busy={busy === 'no'} disabled={busy === 'yes'} style={styles.sheetButton} onPress={() => respond(false)} />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#faf9f6' },
  grow: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 22, paddingRight: 24 },
  title: { fontFamily: fonts.interBold, fontSize: 22, lineHeight: 27, color: '#0b0d12' },
  link: { fontFamily: fonts.interMedium, fontSize: 13, color: colors.orange },
  content: { paddingBottom: 24 },
  group: { marginTop: 20, marginBottom: 8, marginLeft: 22, fontFamily: fonts.interBold, fontSize: 12, lineHeight: 15, color: '#64748b' },
  card: { minHeight: 90, flexDirection: 'row', marginHorizontal: 16, marginBottom: 12, paddingTop: 10, paddingBottom: 12, paddingLeft: 14, paddingRight: 18, borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 16, backgroundColor: colors.white },
  tile: { width: 40, height: 40, marginTop: 14, marginRight: 15, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  cardTitle: { paddingRight: 14, fontFamily: fonts.interBold, fontSize: 12, lineHeight: 19, color: '#000000' },
  text: { marginLeft: 2, fontFamily: fonts.inter, fontSize: 12, lineHeight: 19, color: '#64748b' },
  dot: { position: 'absolute', top: 12, right: 18, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.orange },
  note: { alignItems: 'center', margin: 16, padding: 24, borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 16, backgroundColor: colors.white },
  sheetTitle: { fontFamily: fonts.interBold, fontSize: 18, lineHeight: 22, color: '#0b0d12' },
  sheetText: { marginTop: 6, fontFamily: fonts.inter, fontSize: 14, lineHeight: 20, color: '#64748b' },
  sheetButton: { marginTop: 14 },
});
