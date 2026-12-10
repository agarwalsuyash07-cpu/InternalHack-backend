import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAlerts } from '@/components/AlertsProvider';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { type JoinRequest, ReviewSheet } from '@/components/ReviewSheet';
import { Segments } from '@/components/Segments';
import { useSession } from '@/lib/auth';
import { dateLabel, routeLabel, timeLabel } from '@/lib/journey';
import { loadPlaces } from '@/lib/places';
import { group, leaveTime, rupees } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { canSettle, dayLabel, firstName, isLive, isPast, type MemberRow, OFFLINE, perPerson, type Rider, statusOf, type TripRow, tripEnds } from '@/lib/trips';
import { colors, fonts } from '@/theme';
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
  const { top } = useSafeAreaInsets();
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
      <ScrollView
        contentContainerStyle={{ paddingTop: Math.max(top + 4, 25), paddingBottom: 24 }}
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
        <Text accessibilityRole="header" style={styles.title}>
          My Trips
        </Text>
        <Segments options={['Upcoming', 'Past']} value={past ? 1 : 0} onChange={(i) => setPast(i === 1)} />
        <View style={styles.filters}>
          {FILTERS.map((f) => (
            <Pressable
              key={f}
              accessibilityRole="button"
              accessibilityState={{ selected: f === filter }}
              hitSlop={{ top: 8, bottom: 8 }}
              style={[styles.filter, f === 'All' && { width: 55 }, f === filter && styles.filterOn]}
              onPress={() => setFilter(f)}>
              <Text maxFontSizeMultiplier={1.2} style={[styles.filterText, f === filter && { color: colors.white }]}>
                {f}
              </Text>
            </Pressable>
          ))}
        </View>

        {!past && waiting.length > 0 && (
          <View style={styles.banner}>
            <View style={styles.grow}>
              <View style={styles.bannerTop}>
                <Icon name="bellThin" size={24} />
                <Text style={styles.bannerTitle}>
                  {waiting.length} Pending Request{waiting.length === 1 ? '' : 's'}
                </Text>
              </View>
              <Text numberOfLines={2} style={styles.bannerText}>
                {waiting.map((r) => firstName(r.name)).join(' & ')} · {routes.length === 1 ? routes[0] : `${routes.length} trips`}
              </Text>
            </View>
            <Pressable accessibilityRole="button" hitSlop={10} style={({ pressed }) => [styles.review, pressed && { opacity: 0.7 }]} onPress={() => router.setParams({ review: '1' })}>
              <Text style={styles.reviewText}>Review →</Text>
            </Pressable>
          </View>
        )}

        {failed ? (
          <View style={[styles.card, styles.note]}>
            <Text style={styles.route}>Couldn’t load your trips</Text>
            <Text style={styles.small}>{OFFLINE}</Text>
            <Button label="Try again" style={styles.noteButton} onPress={load} />
          </View>
        ) : !shown ? (
          <View accessibilityLabel="Loading trips">
            {[0, 1, 2].map((i) => (
              <View key={i} style={[styles.card, styles.loading]} />
            ))}
          </View>
        ) : shown.length === 0 ? (
          <View style={[styles.card, styles.note]}>
            <Text style={styles.route}>{past ? 'No past trips' : 'No trips yet'}</Text>
            <Text style={styles.small}>{past ? 'Trips you finish or leave show up here.' : 'Find a ride or host one from Home.'}</Text>
            {!past && <Button label="Plan a trip" style={styles.noteButton} onPress={() => router.navigate('/home')} />}
          </View>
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

  let action = 'View ›';
  const todo = owes?.status === 'pending' ? 'Pay now ›' : settle && host && !fareSplit ? 'Add fare ›' : settle && host && toConfirm ? 'Confirm payments ›' : null;
  if (todo) action = todo;
  else if (!isPast(trip, me) && trip.fare_low !== null && trip.fare_high !== null) {
    const seats = taken + (me.status === 'pending' ? me.seats : 0);
    action = `${rupees(...perPerson(trip.fare_low, trip.fare_high, seats))} / person ›`;
  }

  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.7 }]}
      onPress={() => router.push({ pathname: settle ? '/settle/[id]' : '/trip/[id]', params: { id: trip.id } })}>
      <View style={styles.row}>
        <View style={styles.grow}>
          <Text numberOfLines={2} style={styles.route}>
            {route}
          </Text>
          <Text style={styles.small}>
            {dayLabel(leave)} · {timeLabel(leave)} · {detail}
          </Text>
        </View>
        <Badge {...statusOf(trip, me, taken)} />
      </View>
      <View style={[styles.row, { alignItems: 'center' }]}>
        <View style={[styles.tag, host && { backgroundColor: '#fef0e6' }]}>
          <Text maxFontSizeMultiplier={1.2} style={[styles.tagText, host && { color: colors.orange }]}>
            {host ? 'Host' : 'Joined'}
          </Text>
        </View>
        <Text style={[styles.action, todo && { color: '#a8382b' }]}>{action}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#faf9f6' },
  grow: { flex: 1 },
  title: { marginLeft: 22, marginBottom: 13, fontFamily: fonts.name, fontSize: 22, lineHeight: 27, color: '#0b0d12' },
  filters: { flexDirection: 'row', gap: 12, marginTop: 13, marginBottom: 21, marginLeft: 16 },
  filter: { width: 60, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 20, backgroundColor: colors.white },
  filterOn: { borderColor: colors.orange, backgroundColor: colors.orange },
  filterText: { fontFamily: fonts.interMedium, fontSize: 11.5, color: '#0b0d12' },

  banner: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginHorizontal: 16,
    marginBottom: 21,
    paddingTop: 8,
    paddingBottom: 10,
    paddingLeft: 16,
    paddingRight: 17,
    borderWidth: 1,
    borderColor: '#a8382b',
    borderRadius: 16,
    backgroundColor: '#f5dfdc',
  },
  bannerTop: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  bannerTitle: { fontFamily: fonts.interBold, fontSize: 14, color: '#a8382b' },
  bannerText: { marginTop: 4, marginLeft: 2, marginRight: 8, fontFamily: fonts.inter, fontSize: 12, lineHeight: 16, color: '#0b0d12' },
  review: { height: 30, marginTop: 13, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 10, backgroundColor: '#a8382b' },
  reviewText: { fontFamily: fonts.interSemi, fontSize: 12, color: colors.white },

  card: {
    minHeight: 115,
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 21,
    paddingTop: 13,
    paddingBottom: 15,
    paddingLeft: 19,
    paddingRight: 17,
    borderWidth: 1,
    borderColor: '#e4e4e7',
    borderRadius: 16,
    backgroundColor: colors.white,
  },
  loading: { borderWidth: 0, backgroundColor: '#ecebe6' },
  note: { alignItems: 'center', justifyContent: 'center', paddingVertical: 24 },
  noteButton: { alignSelf: 'stretch', marginTop: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  route: { fontFamily: fonts.interBold, fontSize: 15, lineHeight: 22, marginVertical: 2, color: '#0b0d12' },
  small: { fontFamily: fonts.inter, fontSize: 12, lineHeight: 16, color: '#64748b' },
  tag: { height: 22, minWidth: 53, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: '#e2e8f0' },
  tagText: { fontFamily: fonts.interBold, fontSize: 12, color: '#64748b' },
  action: { fontFamily: fonts.interBold, fontSize: 13, color: '#0b0d12' },
});
