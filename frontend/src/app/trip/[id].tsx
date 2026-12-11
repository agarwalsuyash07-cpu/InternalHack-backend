import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { JoinSheet } from '@/components/JoinSheet';
import { JourneyMap } from '@/components/JourneyMap';
import { Note } from '@/components/Note';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Sheet } from '@/components/Sheet';
import { useSession } from '@/lib/auth';
import { stopName, timeLabel } from '@/lib/journey';
import { loadPlaces, type Place } from '@/lib/places';
import { formatPhone } from '@/lib/profile-rules';
import { leaveTime, rupees } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import {
  canSettle,
  type Contact,
  dayLabel,
  firstName,
  isLive,
  type MemberRow,
  OFFLINE,
  perPerson,
  type Rider,
  rpcError,
  shortTime,
  statusOf,
  type TripRow,
  tripEnds,
  tripUpdates,
  type Update,
  weekday,
} from '@/lib/trips';
import { useLive } from '@/lib/use-live';
import { callWorker } from '@/lib/worker';
import { card, colors, fonts, footer, text } from '@/theme';

type Person = { key: string; name: string; role: string; seats: number; contact?: Contact };
type Loaded = { trip: TripRow; me?: MemberRow; people: Person[]; updates: Update[]; places: Place[]; fare: [number, number] | null };

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useSession()?.user.id;
  if (!userId) return <Redirect href="/" />;
  return <TripDetails key={id} id={id} userId={userId} />;
}

async function loadTrip(id: string, userId: string): Promise<Loaded | null> {
  const [places, trip, members, riders, contacts, alerts] = await Promise.all([
    loadPlaces(),
    supabase.from('trips').select('*').eq('id', id).maybeSingle(),
    supabase.from('trip_members').select('*').eq('trip_id', id),
    supabase.rpc('trip_riders', { p_trip_ids: [id] }),
    supabase.rpc('get_member_contacts', { p_trip_id: id }),
    supabase.from('alerts').select('type, body, created_at').eq('trip_id', id),
  ]);
  const failed = [trip, members, riders, contacts, alerts].find((r) => r.error)?.error;
  if (failed) throw new Error(failed.message);
  if (!trip.data) return null;

  const rows = members.data ?? [];
  const known = (contacts.data ?? []) as Contact[];
  // Contacts only come back for people on the trip; everyone else gets first names.
  const people: Person[] = known.length
    ? rows
        .filter((m) => m.status === 'approved')
        .sort((a, b) => Number(b.role === 'host') - Number(a.role === 'host') || a.created_at.localeCompare(b.created_at))
        .map((m) => {
          const contact = known.find((c) => c.user_id === m.user_id);
          return { key: m.id, name: contact?.full_name ?? '', role: m.role, seats: m.seats, contact };
        })
    : ((riders.data ?? []) as Rider[]).map((r, i) => ({ key: String(i), name: r.first_name, role: r.role, seats: r.seats }));

  const names = Object.fromEntries(known.map((c) => [c.user_id, firstName(c.full_name)]));
  return {
    trip: trip.data,
    me: rows.find((m) => m.user_id === userId),
    people,
    updates: tripUpdates(alerts.data ?? [], rows, names, userId),
    places,
    fare: await fareOf(trip.data),
  };
}

/** The backend fills in a trip's fare when someone joins or moves; until then ask for an estimate. */
async function fareOf(trip: TripRow): Promise<[number, number] | null> {
  if (trip.fare_low !== null && trip.fare_high !== null) return [trip.fare_low, trip.fare_high];
  const at = leaveTime(trip).toISOString();
  const spot = (place_id: string | null, lat: number, lng: number) => (place_id ? { place_id } : { lat, lng });
  try {
    const { fare_low, fare_high } = await callWorker<{ fare_low: number; fare_high: number }>('/estimate', {
      origin: spot(trip.origin_place_id, trip.origin_lat, trip.origin_lng),
      destination: spot(trip.dest_place_id, trip.dest_lat, trip.dest_lng),
      date: trip.date,
      time: at,
      vehicle: trip.vehicle,
      direction: 'from_hub', // this direction reads `time` as the cab's own time, so the fare is for the right hour
    });
    return [fare_low, fare_high];
  } catch {
    return null;
  }
}

function TripDetails({ id, userId }: { id: string; userId: string }) {
  const { bottom } = useSafeAreaInsets();
  const [data, setData] = useState<Loaded | null>();
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<'join' | 'leave' | Person | null>(null);

  const load = useCallback(() => {
    loadTrip(id, userId).then(
      (loaded) => {
        setData(loaded);
        setFailed(false);
      },
      (e) => {
        console.warn('Trip failed:', e.message);
        setFailed(true);
      },
    );
  }, [id, userId]);
  useFocusEffect(load);
  useLive(
    `trip:${id}`,
    [
      { table: 'trips', filter: `id=eq.${id}` },
      { table: 'trip_members', filter: `trip_id=eq.${id}` },
      { table: 'alerts', filter: `user_id=eq.${userId}` },
    ],
    load,
  );

  if (!data) {
    const gone = data === null;
    return (
      <View style={styles.screen}>
        <ScreenHeader back title="Trip details" />
        <View style={styles.content}>
          {gone || failed ? (
            <Note title={gone ? 'This trip is no longer open' : 'Couldn’t load this trip'} text={gone ? 'It may be full, over or cancelled.' : OFFLINE}>
              <Button label={gone ? 'Back to Home' : 'Try again'} onPress={gone ? () => router.navigate('/home') : load} />
            </Note>
          ) : (
            <View accessibilityLabel="Loading trip" style={styles.loadingList}>
              {[200, 74, 96, 150].map((height) => (
                <View key={height} style={[styles.loading, { height }]} />
              ))}
            </View>
          )}
        </View>
      </View>
    );
  }

  const { trip, me, people, updates, places, fare } = data;
  const onTrip = me && ['pending', 'approved', 'needs_regroup'].includes(me.status);
  const approved = me?.status === 'approved';
  const host = approved && me.role === 'host';
  const leave = leaveTime(trip);
  const ends = tripEnds(trip, places);
  const taken = people.reduce((sum, p) => sum + p.seats, 0);
  const free = trip.seats_total - taken;
  const badge = statusOf(trip, isLive(trip) && !onTrip ? null : me, taken);
  const hub = ends.from.cluster === 'VIT' ? ends.to : ends.from;
  const byAir = places.find((p) => p.cluster_key === hub.cluster)?.kind === 'airport';
  const each = fare && perPerson(...fare, taken + (approved ? 0 : 1));
  const action = canSettle(trip, me) ? (
    <Button label={trip.status === 'settled' ? 'View the split' : 'Settle up'} icon="arrow" onPress={() => router.push({ pathname: '/settle/[id]', params: { id } })} />
  ) : !isLive(trip) ? (
    trip.merged_into && <Button label="View the merged trip" icon="arrow" onPress={() => router.replace({ pathname: '/trip/[id]', params: { id: trip.merged_into! } })} />
  ) : onTrip ? (
    <Button
      label={host ? 'Cancel trip' : me.status === 'pending' ? 'Pending approval' : 'Leave trip'}
      look={me.status === 'pending' ? 'yellow' : 'plain'}
      onPress={() => setSheet('leave')}
    />
  ) : free > 0 ? (
    <Button label="Request to join" icon="arrow" onPress={() => setSheet('join')} />
  ) : (
    <Button label="Trip full" disabled />
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader back title="Trip details">
        <Badge {...badge} />
      </ScreenHeader>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.map}>
          <JourneyMap ends={ends} when={leave} />
        </View>

        <View style={styles.card}>
          <Text style={text.heading}>
            {shortTime(leave)}, {weekday(leave)}
          </Text>
          <Text style={text.body}>
            {stopName(ends.from)} → {stopName(ends.to)}
          </Text>
        </View>

        <View style={[styles.card, styles.fare]}>
          <Text style={styles.fareText}>Fair fare per person</Text>
          <Text style={text.heading}>{each ? rupees(...each) : 'Not worked out yet'}</Text>
          <Text style={styles.fareText}>{fare ? `${rupees(...fare)} in all. Updates when people join.` : 'Check again in a minute.'}</Text>
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={text.heading}>
            Riders ({taken}/{trip.seats_total})
          </Text>
          <View style={styles.people}>
            {people.map((p) => {
              const open = p.contact && p.contact.user_id !== userId ? () => setSheet(p) : undefined;
              return (
                <Pressable key={p.key} accessibilityRole={open ? 'button' : undefined} disabled={!open} style={styles.person} onPress={open}>
                  <Avatar name={p.name} host={p.role === 'host'} />
                  <Text numberOfLines={1} style={styles.personName}>
                    {firstName(p.name)}
                    {p.seats > 1 && ` ×${p.seats}`}
                  </Text>
                  {p.role === 'host' && <Text style={styles.host}>Host</Text>}
                </Pressable>
              );
            })}
            {free > 0 && (
              <View style={styles.person}>
                <View style={styles.open}>
                  <Text allowFontScaling={false} style={styles.openText}>
                    +{free}
                  </Text>
                </View>
                <Text style={styles.personName}>Open</Text>
              </View>
            )}
          </View>
          <View style={styles.hint}>
            <Icon name={approved ? 'phone' : 'lock'} size={14} color={colors.muted} />
            <Text style={[text.body, styles.grow]}>
              {approved ? (people.length > 1 ? 'Tap a rider to see their number' : 'Riders show up here when they join') : 'Phone numbers show after approval'}
            </Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={text.heading}>
            Live updates
          </Text>
          {updates.length === 0 ? (
            <Text style={text.body}>{approved ? 'Nothing new. Delays and changes show up here.' : 'Visible after approval'}</Text>
          ) : (
            <View style={styles.updates}>
              {updates.map((u, i) => (
                <View key={u.at.getTime() + u.text} style={styles.update}>
                  {i < updates.length - 1 && <View style={styles.thread} />}
                  <View style={[styles.dot, { backgroundColor: u.urgent ? colors.rust : colors.orange }]} />
                  <View style={styles.grow}>
                    <Text style={styles.updateText}>{u.text}</Text>
                    <Text style={styles.updateTime}>{dayLabel(u.at) === 'Today' ? timeLabel(u.at) : dayLabel(u.at)}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {action && <View style={[styles.footer, { paddingBottom: bottom + 10 }]}>{action}</View>}

      <JoinSheet
        open={sheet === 'join'}
        trip={trip}
        leave={leave}
        seatsLeft={free}
        byAir={byAir}
        onClose={() => setSheet(null)}
        onSent={() => {
          setSheet(null);
          load();
        }}
      />
      <LeaveSheet
        open={sheet === 'leave'}
        tripId={id}
        kind={host ? 'cancel' : me?.status === 'pending' ? 'withdraw' : 'leave'}
        onClose={() => setSheet(null)}
        onDone={() => {
          setSheet(null);
          load();
        }}
      />
      <RiderSheet person={sheet && typeof sheet === 'object' ? sheet : null} onClose={() => setSheet(null)} />
    </View>
  );
}

const LEAVING = {
  cancel: { title: 'Cancel this trip?', text: 'Everyone on it is told, and it can’t be undone.', yes: 'Cancel trip', no: 'Keep it' },
  leave: { title: 'Leave this trip?', text: 'Your seat opens up for someone else.', yes: 'Leave trip', no: 'Stay' },
  withdraw: { title: 'Waiting for the host', text: 'You’ll get an alert as soon as they answer.', yes: 'Cancel my request', no: 'Keep waiting' },
};

function LeaveSheet({ open, tripId, kind, onClose, onDone }: { open: boolean; tripId: string; kind: keyof typeof LEAVING; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { title, text: about, yes, no } = LEAVING[kind];

  async function go() {
    setBusy(true);
    const { error: failed } = await supabase.rpc(kind === 'cancel' ? 'cancel_trip' : 'leave_trip', { p_trip_id: tripId });
    setBusy(false);
    setError(failed ? rpcError(failed) : '');
    if (!failed) onDone();
  }

  return (
    <Sheet title={title} open={open} onClose={onClose}>
      <Text style={text.body}>{about}</Text>
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={text.error}>
          {error}
        </Text>
      )}
      <Button label={no} style={styles.sheetButton} onPress={onClose} />
      <Button label={yes} look={kind === 'withdraw' ? 'plain' : 'red'} busy={busy} style={styles.sheetButton} onPress={go} />
    </Sheet>
  );
}

function RiderSheet({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const phone = person?.contact?.phone;
  return (
    <Sheet title={person?.name ?? ''} open={person !== null} onClose={onClose}>
      <Text style={text.body}>{phone ? formatPhone(phone) : 'No phone number added yet.'}</Text>
      {phone && <Button label="Call" icon="phone" iconFirst style={styles.sheetButton} onPress={() => Linking.openURL(`tel:${phone}`)} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },
  loadingList: { gap: 10 },
  loading: { borderRadius: 20, backgroundColor: colors.divider },
  map: { height: 200 },
  card,

  fare: { borderColor: colors.tileEdge, backgroundColor: colors.tile },
  fareText: { ...text.body, color: colors.slate },

  people: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, marginTop: 12 },
  person: { width: '25%', alignItems: 'center' },
  personName: { marginTop: 6, maxWidth: '96%', fontFamily: fonts.medium, fontSize: 14, lineHeight: 18, color: colors.ink },
  host: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 17, color: colors.tintInk },
  open: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.muted, borderRadius: 22 },
  openText: { fontFamily: fonts.bold, fontSize: 14, color: colors.muted },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderColor: colors.divider },

  updates: { marginTop: 12 },
  update: { flexDirection: 'row', gap: 12, paddingBottom: 12 },
  thread: { position: 'absolute', top: 10, bottom: -5, left: 4.5, width: 1, backgroundColor: colors.line },
  dot: { width: 10, height: 10, marginTop: 5, borderRadius: 5 },
  updateText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, color: colors.ink },
  updateTime: { ...text.body, fontSize: 13, lineHeight: 18 },

  footer,
  sheetButton: { marginTop: 12 },
});
