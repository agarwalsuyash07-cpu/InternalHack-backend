import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { JourneyMap } from '@/components/JourneyMap';
import { useSession } from '@/lib/auth';
import { dateLabel, isoDate, readRequest, type RideRequest, routeLabel, timeLabel } from '@/lib/journey';
import { loadPlaces, placeOf } from '@/lib/places';
import { forPill, leaveTime, type Pill, ridersLabel, rupees, type Trip } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { useRoute } from '@/lib/use-route';
import { callWorker, WorkerError } from '@/lib/worker';
import { colors, fonts } from '@/theme';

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
  const { top, bottom } = useSafeAreaInsets();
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
      <ScrollView
        contentContainerStyle={{ paddingTop: Math.max(top + 4, 28), paddingBottom: bottom + 24 }}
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
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={14} style={styles.back} onPress={() => router.back()}>
            <Text style={styles.backText}>←</Text>
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            All rides
          </Text>
          <Text style={styles.route}>
            {routeLabel(request.ends)} · {dateLabel(request.when).slice(0, 6)}
          </Text>
        </View>

        <View style={styles.map}>
          <JourneyMap ends={request.ends} when={request.when} />
        </View>

        <View style={styles.pills}>
          {PILLS.map(({ pill: value, label }) => {
            const active = value === pill;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                hitSlop={{ top: 8, bottom: 8 }}
                style={[styles.pill, active && styles.pillActive]}
                onPress={() => setPill(value)}>
                <Text maxFontSizeMultiplier={1.2} style={[styles.pillText, active && { color: colors.white }]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {failed ? (
          <Note title="Couldn’t load rides" text="Check your internet and try again.">
            <Action label="Try again" onPress={load} />
          </Note>
        ) : !shown ? (
          <View accessibilityLabel="Loading rides">
            {[0, 1, 2].map((i) => (
              <View key={i} style={[styles.card, styles.loading]} />
            ))}
          </View>
        ) : trips?.length === 0 ? (
          <NoRides search={search!} q={q} />
        ) : shown.length === 0 ? (
          <Note
            title="No matching rides"
            text={gender === 'undisclosed' ? 'Add your gender in Settings to use this filter.' : 'None of these rides has only riders of your gender.'}
          />
        ) : (
          shown.map((trip) => <TripCard key={trip.trip_id} trip={trip} total={seats[trip.trip_id]} driveSeconds={route?.seconds} q={q} />)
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
        <Text style={styles.time}>
          {timeLabel(leave)}
          {arrive && ` → ${timeLabel(arrive)}`}
        </Text>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {trip.seats_left} {trip.seats_left === 1 ? 'seat' : 'seats'} left
          </Text>
        </View>
      </View>
      <Text style={styles.small}>{[filled, ridersLabel(trip.member_genders)].filter(Boolean).join(' · ')}</Text>
      <Text style={styles.price}>{rupees(trip.per_head_low, trip.per_head_high)} / person</Text>
      <Text style={styles.small}>Est. total {rupees(trip.fare_low, trip.fare_high)}</Text>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, styles.view, pressed && styles.pressed]}
        onPress={() => router.push({ pathname: '/trip/[id]', params: { id: trip.trip_id, q } })}>
        <Text style={styles.buttonText}>View Trip →</Text>
      </Pressable>
    </View>
  );
}

function Note({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <View style={[styles.card, styles.note]}>
      <Text style={styles.time}>{title}</Text>
      <Text style={[styles.small, styles.noteText]}>{text}</Text>
      {children}
    </View>
  );
}

function Action({ label, onPress, busy, quiet }: { label: string; onPress: () => void; busy?: boolean; quiet?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      style={({ pressed }) => [styles.button, styles.action, quiet && styles.quiet, pressed && styles.pressed]}
      onPress={onPress}>
      {busy ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.buttonText}>{label}</Text>}
    </Pressable>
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
      <Action label="Host a trip +" onPress={() => router.push({ pathname: '/host', params: { q } })} />
      {state === 'saved' ? (
        <Text accessibilityLiveRegion="polite" style={[styles.small, styles.noteText]}>
          Done. You’ll see it in Alerts when a ride matches.
        </Text>
      ) : (
        <Action quiet label="Notify me" busy={state === 'busy'} onPress={watch} />
      )}
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={[styles.small, styles.noteText, { color: colors.red }]}>
          {error}
        </Text>
      )}
    </Note>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#faf9f6' },
  header: { paddingTop: 22, alignItems: 'center' },
  back: { position: 'absolute', top: 0, left: 25, zIndex: 1 },
  backText: { fontFamily: fonts.inter, fontSize: 18, lineHeight: 22, color: '#000000' },
  title: { fontFamily: fonts.interBold, fontSize: 15, lineHeight: 18, color: '#000000' },
  route: { marginTop: 3, fontFamily: fonts.inter, fontSize: 12, lineHeight: 15, color: '#64748b' },
  map: { height: 207, marginTop: 11, marginHorizontal: 11, borderRadius: 16, overflow: 'hidden' },

  pills: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 17, marginBottom: 25, marginHorizontal: 11 },
  pill: { width: 80, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 20, backgroundColor: colors.white },
  pillActive: { borderColor: colors.orange, backgroundColor: colors.orange },
  pillText: { fontFamily: fonts.inter, fontSize: 12, color: '#0b0d12' },

  card: {
    minHeight: 175,
    marginHorizontal: 16,
    marginBottom: 18,
    paddingTop: 17,
    paddingHorizontal: 15,
    paddingBottom: 10,
    borderWidth: 1,
    borderColor: '#e4e4e7',
    borderRadius: 16,
    backgroundColor: colors.white,
  },
  loading: { borderWidth: 0, backgroundColor: '#ecebe6' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingRight: 10 },
  time: { flexShrink: 1, marginLeft: 2, fontFamily: fonts.interBold, fontSize: 15, lineHeight: 22, color: '#0b0d12' },
  badge: { minWidth: 80, height: 22, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: '#f5dfdc' },
  badgeText: { fontFamily: fonts.inter, fontSize: 11, color: '#a8382b' },
  small: { marginLeft: 2, fontFamily: fonts.inter, fontSize: 12, lineHeight: 20, color: '#64748b' },
  price: { marginTop: 16, marginLeft: 2, fontFamily: fonts.interBold, fontSize: 18, lineHeight: 22, color: '#0b0d12' },

  button: { height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#facc15' },
  view: { marginTop: 6 },
  buttonText: { fontFamily: fonts.interBold, fontSize: 14, color: '#0b0d12' },
  pressed: { opacity: 0.75 },

  note: { minHeight: 0, alignItems: 'center', paddingTop: 24, paddingBottom: 20 },
  noteText: { textAlign: 'center', lineHeight: 18 },
  action: { alignSelf: 'stretch', marginTop: 14 },
  quiet: { marginTop: 10, borderWidth: 1, borderColor: '#e4e4e7', backgroundColor: colors.white },
});
