import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { FindingRides } from '@/components/FindingRides';
import { JourneyMap } from '@/components/JourneyMap';
import { Note } from '@/components/Note';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useSession } from '@/lib/auth';
import { isoDate, readRequest, type RideRequest, routeLabel, timeLabel } from '@/lib/journey';
import { loadPlaces, placeOf } from '@/lib/places';
import { forPill, leaveTime, type Pill, ridersLabel, rupees, type Trip } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { weekday } from '@/lib/trips';
import { useRoute } from '@/lib/use-route';
import { callWorker, WorkerError } from '@/lib/worker';
import { card, colors, text } from '@/theme';

const PILLS: { pill: Pill; label: string }[] = [
  { pill: 'all', label: 'All rides' },
  { pill: 'seats', label: 'Seats' },
  { pill: 'gender', label: 'Gender' },
  { pill: 'time', label: 'Time' },
];

export default function ResultsScreen() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const request = useMemo(() => readRequest(q), [q]);
  const userId = useSession()?.user.id;
  if (!userId) return <Redirect href="/" />;
  if (!request) return <Redirect href="/home" />;
  return <Results request={request} q={q!} userId={userId} />;
}

function Results({ request, q, userId }: { request: RideRequest; q: string; userId: string }) {
  const { bottom } = useSafeAreaInsets();
  const { route } = useRoute(request.ends, request.when);
  const [trips, setTrips] = useState<Trip[]>();
  const [search, setSearch] = useState<object>();
  const [seats, setSeats] = useState<Record<string, number>>({});
  const [gender, setGender] = useState('undisclosed');
  const [pill, setPill] = useState<Pill>('all');
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const places = await loadPlaces();
      const body = {
        origin: { place_id: placeOf(places, request.ends.from)?.id },
        destination: { place_id: placeOf(places, request.ends.to)?.id },
        date: isoDate(request.when),
        time: request.when.toISOString(),
        flex_minutes: request.flex,
      };
      const [{ results }, me] = await Promise.all([
        callWorker<{ results: Trip[] }>('/search', body),
        supabase.from('profiles').select('gender').eq('id', userId).single(),
      ]);
      // /search sends the seats left; the cards also show how many the cab has.
      const { data } = await supabase.from('trips').select('id, seats_total').in('id', results.map((t) => t.trip_id));
      setSeats(Object.fromEntries((data ?? []).map((t) => [t.id, t.seats_total])));
      if (me.data) setGender(me.data.gender);
      setSearch(body);
      setTrips(results);
      setFailed(false);
    } catch (e) {
      console.warn('Search failed:', e);
      setFailed(true);
    }
  }, [request, userId]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const shown = trips && forPill(trips, pill, gender);

  return (
    <View style={styles.screen}>
      <ScreenHeader back title="Find rides" subtitle={`${routeLabel(request.ends)}\n${weekday(request.when)}, ${timeLabel(request.when)} ± ${request.flex} min`} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottom + 18 }]}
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
        <View style={styles.map}>
          <JourneyMap ends={request.ends} when={request.when} />
        </View>

        {failed ? (
          <Note title="Couldn’t load rides" text="Check your internet and try again.">
            <Button label="Try again" onPress={load} />
          </Note>
        ) : !shown ? (
          <FindingRides />
        ) : trips?.length === 0 ? (
          <NoRides search={search!} q={q} />
        ) : (
          <>
            <View style={styles.pills}>
              {PILLS.map(({ pill: value, label }) => (
                <Chip key={value} label={label} chosen={value === pill} onPress={() => setPill(value)} />
              ))}
            </View>
            {shown.length === 0 ? (
              <Note
                title="No matching rides"
                text={gender === 'undisclosed' ? 'Add your gender in Settings to use this filter.' : 'None of these rides has only riders of your gender.'}
              />
            ) : (
              shown.map((trip) => <TripCard key={trip.trip_id} trip={trip} total={seats[trip.trip_id]} driveSeconds={route?.seconds} q={q} />)
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function TripCard({ trip, total, driveSeconds, q }: { trip: Trip; total?: number; driveSeconds?: number; q: string }) {
  const leave = leaveTime(trip);
  const arrive = driveSeconds && new Date(leave.getTime() + driveSeconds * 1000);
  const filled = total && `${total - trip.seats_left}/${total} filled`;
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={[text.strong, styles.grow]}>
          {timeLabel(leave)}
          {arrive && ` → ${timeLabel(arrive)}`}
        </Text>
        <Badge label={`${trip.seats_left} ${trip.seats_left === 1 ? 'seat' : 'seats'} left`} tone={trip.seats_left === 1 ? 'red' : 'green'} />
      </View>
      <Text style={text.body}>{[filled, ridersLabel(trip.member_genders)].filter(Boolean).join(' · ')}</Text>
      <View style={[styles.row, styles.bottom]}>
        <View style={styles.grow}>
          <Text style={text.heading}>{rupees(trip.per_head_low, trip.per_head_high)}</Text>
          <Text style={text.body}>per person{'\n'}{rupees(trip.fare_low, trip.fare_high)} in all</Text>
        </View>
        <Button label="View trip" icon="arrow" onPress={() => router.push({ pathname: '/trip/[id]', params: { id: trip.trip_id, q } })} />
      </View>
    </View>
  );
}

function NoRides({ search, q }: { search: object; q: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState('');

  async function watch() {
    setState('busy');
    setError('');
    try {
      await callWorker('/watches', search);
      setState('saved');
    } catch (e) {
      const full = e instanceof WorkerError && e.status === 409;
      setError(full ? 'You already have 10 alerts. They end when their day passes.' : 'Could not save. Check your internet and try again.');
      setState('idle');
    }
  }

  return (
    <Note title="No rides yet" text="Be the first to host one, or get an alert when someone does.">
      <Button label="Host a trip" icon="car" iconFirst onPress={() => router.push({ pathname: '/host', params: { q } })} />
      {state === 'saved' ? (
        <Text accessibilityLiveRegion="polite" style={text.body}>
          Done. You’ll see it in Alerts when a ride matches.
        </Text>
      ) : (
        <Button label="Notify me" look="plain" icon="bell" iconFirst busy={state === 'busy'} onPress={watch} />
      )}
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={text.error}>
          {error}
        </Text>
      )}
    </Note>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18 },
  map: { height: 180 },
  // The chips bring their own room for the thumb.
  pills: { flexDirection: 'row', gap: 6, marginVertical: -6 },
  card,
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bottom: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: colors.divider },
});
