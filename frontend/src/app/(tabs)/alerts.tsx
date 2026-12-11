import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { type Alert, hrefFor, useAlerts } from '@/components/AlertsProvider';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { Note } from '@/components/Note';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Sheet } from '@/components/Sheet';
import { supabase } from '@/lib/supabase';
import { ago, dayLabel, OFFLINE, rpcError } from '@/lib/trips';
import { card, colors, fonts, text } from '@/theme';

type Look = { icon: IconName; tile: string; color: string };
const RIDE: Look = { icon: 'car', tile: colors.tile, color: colors.tintInk };
const DELAY: Look = { icon: 'clock', tile: colors.rustTint, color: colors.rust };
const MONEY: Look = { icon: 'wallet', tile: colors.amberTint, color: colors.amber };
const SWAP: Look = { icon: 'swap', tile: colors.tile, color: colors.tintInk };
const BAD: Look = { icon: 'warning', tile: colors.rustTint, color: colors.rust };
const LOOKS: Record<string, Look> = {
  delay: DELAY,
  schedule_change: DELAY,
  settle_up: MONEY,
  payment: MONEY,
  approved: { icon: 'check', tile: colors.greenTint, color: colors.green },
  regroup: SWAP,
  merge_suggested: SWAP,
  merged: SWAP,
  cancelled: BAD,
  declined: BAD,
  join_request: RIDE,
  route_match: RIDE,
  member_left: RIDE,
};

export default function AlertsScreen() {
  const { merge } = useLocalSearchParams<{ merge?: string }>();
  const { alerts, failed, reload, markRead } = useAlerts();
  const [refreshing, setRefreshing] = useState(false);
  const unread = alerts?.filter((a) => !a.read).map((a) => a.id) ?? [];
  const isToday = (a: Alert) => dayLabel(new Date(a.created_at)) === 'Today';
  const groups = alerts && [
    { title: 'Today', items: alerts.filter(isToday) },
    { title: 'Earlier', items: alerts.filter((a) => !isToday(a)) },
  ];
  const closeMerge = useCallback(() => router.setParams({ merge: undefined }), []);

  function open(alert: Alert) {
    markRead([alert.id]);
    const href = hrefFor(alert);
    if (href) router.navigate(href);
  }

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Alerts">
        {unread.length > 0 && (
          <Pressable accessibilityRole="button" hitSlop={12} onPress={() => markRead(unread)}>
            <Text style={styles.link}>Mark all read</Text>
          </Pressable>
        )}
      </ScreenHeader>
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
          <Note title="Couldn’t load alerts" text={OFFLINE}>
            <Button label="Try again" onPress={reload} />
          </Note>
        )}
        {alerts?.length === 0 && !failed && <Note title="No alerts yet" text="Requests, delays and payments for your trips show up here." />}
        {groups?.map(
          ({ title, items }) =>
            items.length > 0 && (
              <View key={title} style={styles.card}>
                <Text accessibilityRole="header" style={text.heading}>
                  {title}
                </Text>
                {items.map((alert, i) => (
                  <Row key={alert.id} alert={alert} line={i > 0} onPress={() => open(alert)} />
                ))}
              </View>
            ),
        )}
      </ScrollView>
      <MergeSheet tripId={merge} onClose={closeMerge} />
    </View>
  );
}

function Row({ alert, line, onPress }: { alert: Alert; line: boolean; onPress: () => void }) {
  const { icon, tile, color } = LOOKS[alert.type] ?? BAD;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${alert.read ? '' : 'New. '}${alert.title}. ${alert.body}`}
      style={({ pressed }) => [styles.row, line && styles.line, pressed && { opacity: 0.6 }]}
      onPress={onPress}>
      <View style={[styles.tile, { backgroundColor: tile }]}>
        <Icon name={icon} size={19} color={color} />
      </View>
      <View style={styles.grow}>
        <View style={styles.rowTop}>
          <Text style={[text.strong, styles.grow]}>{alert.title}</Text>
          {!alert.read && <View style={styles.dot} />}
        </View>
        <Text style={text.body}>{alert.body}</Text>
        <Text style={styles.ago}>{ago(new Date(alert.created_at))}</Text>
      </View>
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
    <Sheet title="Share one cab?" open={!!tripId} onClose={close}>
      <Text accessibilityLiveRegion="polite" style={text.body}>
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
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  link: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, color: colors.tintInk },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },
  card: { ...card, paddingBottom: 2 },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
  line: { borderTopWidth: 1, borderColor: colors.divider },
  tile: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.rust },
  ago: { ...text.body, fontSize: 13, lineHeight: 18 },
  sheetButton: { marginTop: 12 },
});
