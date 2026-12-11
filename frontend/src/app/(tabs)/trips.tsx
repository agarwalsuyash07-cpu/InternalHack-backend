import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAlerts } from '@/components/AlertsProvider';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon } from '@/components/Icon';
import { Note } from '@/components/Note';
import { type JoinRequest, ReviewSheet } from '@/components/ReviewSheet';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Segments } from '@/components/Segments';
import { useSession } from '@/lib/auth';
import { dateLabel, routeLabel, timeLabel } from '@/lib/journey';
import { loadPlaces } from '@/lib/places';
import { group, leaveTime, rupees } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { canSettle, dayLabel, firstName, isLive, isPast, type MemberRow, OFFLINE, perPerson, type Rider, statusOf, type TripRow, tripEnds } from '@/lib/trips';
import { card, colors, fonts, text } from '@/theme';
import type { Tables } from '../../../../types/database';

type Item = { trip: TripRow; me: MemberRow; route: string; taken: number; mine?: Tables<'settlements'>; fareSplit: boolean; toConfirm: boolean };
type Loaded = { items: Item[]; requests: JoinRequest[] };

function rowsOf<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error || data === null) throw new Error(error?.message ?? 'No data');
  return data;
}

async function loadTrips(userId: string): Promise<Loaded> {
  const [places, mine] = await Promise.all([
    loadPlaces(),
    supabase.from('trip_members').select('*, trips(*)').eq('user_id', userId).order('created_at', { ascending: false }).limit(100).then(rowsOf),
  ]);
  const ids = mine.map((m) => m.trip_id);
  const hosting = mine.filter((m) => m.role === 'host' && m.status === 'approved' && isLive(m.trips)).map((m) => m.trip_id);
  const [riders, settlements, pending] = await Promise.all([
    supabase.rpc('trip_riders', { p_trip_ids: ids }).then(rowsOf),
    supabase.from('settlements').select('*').in('trip_id', ids).then(rowsOf),
    supabase.from('trip_members').select('*').in('trip_id', hosting).eq('status', 'pending').order('created_at').then(rowsOf),
  ]);
  const people = await supabase
    .from('public_profiles')
    .select('id, full_name')
    .in('id', pending.map((p) => p.user_id))
    .then(rowsOf);

  const items = mine.map(({ trips: trip, ...me }) => {
    const split = settlements.filter((s) => s.trip_id === trip.id);
    return {
      trip,
      me,
      route: routeLabel(tripEnds(trip, places)),
      taken: (riders as Rider[]).filter((r) => r.trip_id === trip.id).reduce((sum, r) => sum + r.seats, 0),
      mine: split.find((s) => s.member_id === me.id),
      fareSplit: split.length > 0,
      toConfirm: split.some((s) => s.status === 'marked_paid'),
    };
  });
  const requests = pending.map((member) => {
    const { trip, route } = items.find((i) => i.trip.id === member.trip_id)!;
    return {
      member,
      name: people.find((p) => p.id === member.user_id)?.full_name ?? 'Someone',
      trip: `${route.replace(/VIT [^→]+?(?= →|$)/, 'VIT')} (${dateLabel(leaveTime(trip)).slice(0, 6)})`,
    };
  });
  return { items, requests };
}

const FILTERS = ['All', 'Hosted', 'Joined'] as const;
const closeReview = () => router.setParams({ review: undefined });

export default function Trips() {
  const userId = useSession()?.user.id;
  const { review } = useLocalSearchParams<{ review?: string }>();
  const newest = useAlerts().alerts?.[0]?.id;
  const [data, setData] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  const [past, setPast] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setData(await loadTrips(userId));
      setFailed(false);
    } catch (e) {
      console.warn('Trips failed:', e);
      setFailed(true);
    }
  }, [userId]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load, newest]), // a change to one of my trips comes with an alert
  );

  const waiting = data?.requests ?? [];
  const routes = [...new Set(waiting.map((r) => r.trip))];
  const leave = (i: Item) => leaveTime(i.trip).getTime();
  const shown = data?.items
    .filter((i) => isPast(i.trip, i.me) === past)
    .filter((i) => filter === 'All' || (i.me.role === 'host') === (filter === 'Hosted'))
    .sort((a, b) => (past ? leave(b) - leave(a) : Number(isLive(b.trip)) - Number(isLive(a.trip)) || leave(a) - leave(b)));

  return (
    <View style={styles.screen}>
      <ScreenHeader title="My Trips" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }>
        <Segments options={['Upcoming', 'Past']} value={past ? 1 : 0} onChange={(i) => setPast(i === 1)} />
        <View style={styles.filters}>
          {FILTERS.map((f) => (
            <Chip key={f} label={f} chosen={f === filter} onPress={() => setFilter(f)} />
          ))}
        </View>

        {!past && waiting.length > 0 && (
          <View style={styles.banner}>
            <View style={styles.grow}>
              <Text style={styles.bannerTitle}>
                {waiting.length} pending request{waiting.length === 1 ? '' : 's'}
              </Text>
              <Text numberOfLines={2} style={styles.bannerText}>
                {waiting.map((r) => firstName(r.name)).join(' & ')} · {routes.length === 1 ? routes[0] : `${routes.length} trips`}
              </Text>
            </View>
            <Button label="Review" onPress={() => router.setParams({ review: '1' })} />
          </View>
        )}

        {failed ? (
          <Note title="Couldn’t load your trips" text={OFFLINE}>
            <Button label="Try again" onPress={load} />
          </Note>
        ) : !shown ? (
          <View accessibilityLabel="Loading trips" style={styles.loadingList}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.loading} />
            ))}
          </View>
        ) : shown.length === 0 ? (
          <Note title={past ? 'No past trips' : 'No trips yet'} text={past ? 'Trips you finish or leave show up here.' : 'Find a ride or host one from Home.'}>
            {!past && <Button label="Plan a trip" icon="arrow" onPress={() => router.navigate('/home')} />}
          </Note>
        ) : (
          shown.map((item) => <TripCard key={item.trip.id} item={item} />)
        )}
      </ScrollView>
      <ReviewSheet
        open={review !== undefined && waiting.length > 0}
        requests={waiting}
        onClose={closeReview}
        onAnswered={async () => {
          if (waiting.length === 1) closeReview();
          await load();
        }}
      />
    </View>
  );
}

function TripCard({ item: { trip, me, route, taken, mine, fareSplit, toConfirm } }: { item: Item }) {
  const leave = leaveTime(trip);
  const host = me.role === 'host';
  const settle = canSettle(trip, me);
  const owes = settle && !host && mine && mine.amount > 0 ? mine : null;

  let detail = `${taken}/${trip.seats_total} seats`;
  if (owes) detail = `You ${owes.status === 'pending' ? 'owe' : 'paid'} ₹${group(owes.amount)}`;
  else if (settle && !host && !fareSplit) detail = 'Waiting for the fare';

  let action = 'View';
  const todo = owes?.status === 'pending' ? 'Pay now' : settle && host && !fareSplit ? 'Add fare' : settle && host && toConfirm ? 'Confirm payments' : null;
  if (todo) action = todo;
  else if (!isPast(trip, me) && trip.fare_low !== null && trip.fare_high !== null) {
    const seats = taken + (me.status === 'pending' ? me.seats : 0);
    action = `${rupees(...perPerson(trip.fare_low, trip.fare_high, seats))} / person`;
  }

  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={() => router.push({ pathname: settle ? '/settle/[id]' : '/trip/[id]', params: { id: trip.id } })}>
      <View style={styles.row}>
        <Text numberOfLines={2} style={[text.strong, styles.grow]}>
          {route}
        </Text>
        <Badge {...statusOf(trip, me, taken)} />
      </View>
      <Text style={styles.when}>
        {dayLabel(leave)} · {timeLabel(leave)} · {detail}
      </Text>
      <View style={[styles.row, styles.bottom]}>
        <Text style={[text.body, styles.grow]}>{host ? 'You’re hosting' : 'You’re a rider'}</Text>
        <Text style={[styles.action, todo && { color: colors.rust }]}>{action}</Text>
        <Icon name="next" size={16} color={todo ? colors.rust : colors.ink} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },
  // The chips bring their own room for the thumb.
  filters: { flexDirection: 'row', gap: 6, marginVertical: -6 },

  banner: { ...card, flexDirection: 'row', alignItems: 'center', gap: 12, borderColor: colors.tintEdge, backgroundColor: colors.tint },
  bannerTitle: { ...text.strong, color: colors.tintInk },
  bannerText: { ...text.body, color: colors.slate },

  loadingList: { gap: 10 },
  loading: { height: 122, borderRadius: 20, backgroundColor: colors.divider },

  card,
  pressed: { backgroundColor: colors.paper },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  when: { ...text.body, marginTop: 2 },
  bottom: { gap: 4, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: colors.divider },
  action: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, color: colors.ink },
});
