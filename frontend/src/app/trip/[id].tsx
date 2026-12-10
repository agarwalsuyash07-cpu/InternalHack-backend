import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { BackHeader } from '@/components/BackHeader';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { JoinSheet } from '@/components/JoinSheet';
import { JourneyMap } from '@/components/JourneyMap';
import { Sheet } from '@/components/Sheet';
import { useSession } from '@/lib/auth';
import { HUBS, timeLabel } from '@/lib/journey';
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
import { colors, fonts } from '@/theme';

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
  const { top, bottom } = useSafeAreaInsets();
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

  const header = (badge?: React.ReactNode) => (
    <View style={{ paddingTop: Math.max(top + 4, 25) }}>
      <BackHeader title="Trip Details">{badge}</BackHeader>
    </View>
  );
  if (!data) {
    const gone = data === null;
    return (
      <View style={styles.screen}>
        {header()}
        {gone || failed ? (
          <View style={[styles.card, styles.note]}>
            <Text style={styles.strong}>{gone ? 'This trip is no longer open' : 'Couldn’t load this trip'}</Text>
            <Text style={styles.small}>{gone ? 'It may be full, over or cancelled.' : OFFLINE}</Text>
            <Button label={gone ? 'Back to Home' : 'Try again'} style={styles.noteButton} onPress={gone ? () => router.navigate('/home') : load} />
          </View>
        ) : (
          <View accessibilityLabel="Loading trip">
            {[200, 70, 85, 110].map((height) => (
              <View key={height} style={[styles.card, styles.loading, { height }]} />
            ))}
          </View>
        )}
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
  const shortHub = (name: string) => name.replace('Railway Station', 'Stn');

  return (
    <View style={styles.screen}>
      {header(<Badge {...badge} />)}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.map}>
          <JourneyMap ends={ends} when={leave} />
        </View>

        <View style={[styles.card, styles.when]}>
          <Text style={styles.strong}>
            {shortTime(leave)} · {weekday(leave)}
          </Text>
          <Text style={styles.route}>
            Pickup: {ends.from.point ? `VIT ${ends.from.name}` : shortHub(ends.from.name)} → {ends.to.point ? `VIT ${ends.to.name}` : shortHub(ends.to.name)}
          </Text>
        </View>

        <View style={[styles.card, styles.fare]}>
          <View style={styles.bar} />
          <Text style={styles.small}>Fair fare</Text>
          <Text style={styles.price}>{each ? `${rupees(...each)} / person` : 'Not worked out yet'}</Text>
          <Text style={styles.small}>{fare ? `Est. ${rupees(...fare)} total · Updates when people join` : 'Check again in a minute'}</Text>
        </View>

        <Text accessibilityRole="header" style={styles.heading}>
          Members ({taken}/{trip.seats_total})
        </Text>
        <View style={styles.people}>
          {people.map((p) => {
            const label = `${firstName(p.name)}${p.role === 'host' ? '(Host)' : ''}${p.seats > 1 ? ` ×${p.seats}` : ''}`;
            const open = p.contact && p.contact.user_id !== userId ? () => setSheet(p) : undefined;
            return (
              <Pressable key={p.key} accessibilityRole={open ? 'button' : undefined} disabled={!open} style={styles.person} onPress={open}>
                <Avatar name={p.name} size={44} color={p.role === 'host' ? colors.orange : '#64748b'} />
                <Text numberOfLines={1} style={styles.personName}>
                  {label}
                </Text>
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
        <Text style={styles.lock}>{approved ? (people.length > 1 ? 'Tap a rider to see their number' : 'Riders show up here when they join') : '🔒 Phone numbers visible after approval'}</Text>

        <View style={[styles.card, styles.updates]}>
          <Text accessibilityRole="header" style={styles.updatesTitle}>
            Live Updates
          </Text>
          {!approved && updates.length === 0 ? (
            <Text style={[styles.small, styles.nothing]}>Visible after approval</Text>
          ) : updates.length === 0 ? (
            <Text style={[styles.small, styles.nothing]}>Nothing new. Delays and changes show up here.</Text>
          ) : (
            <View>
              <View style={styles.thread} />
              {updates.map((u) => (
                <View key={u.at.getTime() + u.text} style={styles.update}>
                  <View style={[styles.dot, { backgroundColor: u.urgent ? '#a8382b' : colors.orange }]} />
                  <Text style={styles.updateText}>
                    {dayLabel(u.at) === 'Today' ? timeLabel(u.at) : dayLabel(u.at)} — {u.text}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: Math.max(bottom + 8, 40) }]}>
        {canSettle(trip, me) ? (
          <Button label={trip.status === 'settled' ? 'View Settle Up →' : 'Settle Up →'} onPress={() => router.push({ pathname: '/settle/[id]', params: { id } })} />
        ) : !isLive(trip) ? (
          trip.merged_into && <Button label="View the merged trip →" onPress={() => router.replace({ pathname: '/trip/[id]', params: { id: trip.merged_into! } })} />
        ) : onTrip ? (
          <Button
            label={host ? 'Cancel Trip' : me.status === 'pending' ? 'Pending Approval' : 'Leave Trip'}
            look={me.status === 'pending' ? 'yellow' : 'plain'}
            onPress={() => setSheet('leave')}
          />
        ) : free > 0 ? (
          <Button label="Request to Join" onPress={() => setSheet('join')} />
        ) : (
          <Button label="Trip Full" disabled />
        )}
      </View>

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
  cancel: { title: 'Cancel this trip?', text: 'Everyone on it is told, and it can’t be undone.', yes: 'Cancel Trip', no: 'Keep it' },
  leave: { title: 'Leave this trip?', text: 'Your seat opens up for someone else.', yes: 'Leave Trip', no: 'Stay' },
  withdraw: { title: 'Waiting for the host', text: 'You’ll get an alert as soon as they answer.', yes: 'Cancel my request', no: 'Keep waiting' },
};

function LeaveSheet({ open, tripId, kind, onClose, onDone }: { open: boolean; tripId: string; kind: keyof typeof LEAVING; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { title, text, yes, no } = LEAVING[kind];

  async function go() {
    setBusy(true);
    const { error: failed } = await supabase.rpc(kind === 'cancel' ? 'cancel_trip' : 'leave_trip', { p_trip_id: tripId });
    setBusy(false);
    setError(failed ? rpcError(failed) : '');
    if (!failed) onDone();
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <Text accessibilityRole="header" style={styles.sheetTitle}>
        {title}
      </Text>
      <Text style={styles.sheetText}>{text}</Text>
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={[styles.sheetText, { color: '#a8382b' }]}>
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
    <Sheet open={person !== null} onClose={onClose}>
      <Text accessibilityRole="header" style={styles.sheetTitle}>
        {person?.name}
      </Text>
      <Text style={styles.sheetText}>{phone ? formatPhone(phone) : 'No phone number added yet.'}</Text>
      {phone && <Button label="Call" style={styles.sheetButton} onPress={() => Linking.openURL(`tel:${phone}`)} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#faf9f6' },
  content: { paddingBottom: 20 },
  map: { height: 200, marginHorizontal: 17, marginBottom: 16, borderRadius: 16, overflow: 'hidden' },
  card: { marginHorizontal: 16, paddingLeft: 21, paddingRight: 14, borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 16, backgroundColor: colors.white },
  loading: { marginBottom: 18, borderWidth: 0, backgroundColor: '#ecebe6' },
  note: { paddingVertical: 24, alignItems: 'center' },
  noteButton: { alignSelf: 'stretch', marginTop: 16 },
  strong: { fontFamily: fonts.interBold, fontSize: 16, lineHeight: 20, color: '#000000' },
  small: { fontFamily: fonts.inter, fontSize: 12, lineHeight: 16, color: '#64748b' },

  when: { minHeight: 70, marginBottom: 18, paddingTop: 11, paddingBottom: 14 },
  route: { marginTop: 3, fontFamily: fonts.inter, fontSize: 13, lineHeight: 17, color: '#64748b' },

  fare: { minHeight: 85, paddingTop: 9, paddingBottom: 8 },
  bar: { position: 'absolute', top: 11, bottom: 12, left: -2, width: 5, borderRadius: 3.2, backgroundColor: colors.orange },
  price: { marginTop: 3, marginBottom: 4, fontFamily: fonts.interBold, fontSize: 20, lineHeight: 25, color: '#0b0d12' },

  heading: { marginTop: 30, marginLeft: 17, fontFamily: fonts.interBold, fontSize: 14, lineHeight: 17, color: '#0b0d12' },
  people: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 17, marginHorizontal: -2 },
  person: { width: '25%', marginBottom: 10, alignItems: 'center' },
  personName: { marginTop: 4, maxWidth: '96%', fontFamily: fonts.inter, fontSize: 12, lineHeight: 15, color: '#000000' },
  open: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#94a3b8', borderRadius: 22 },
  openText: { fontFamily: fonts.interBold, fontSize: 14, color: '#64748b' },
  lock: { marginLeft: 14, fontFamily: fonts.inter, fontSize: 11, lineHeight: 14, color: '#64748b' },

  updates: { minHeight: 110, marginTop: 18, paddingLeft: 9, paddingTop: 14, paddingBottom: 12 },
  updatesTitle: { marginBottom: 4, fontFamily: fonts.interBold, fontSize: 14, lineHeight: 17, color: '#000000' },
  nothing: { marginTop: 8 },
  thread: { position: 'absolute', top: -2, bottom: -4, left: 16, width: 1, backgroundColor: '#94a3b8' },
  update: { flexDirection: 'row', marginBottom: 6 },
  dot: { width: 10, height: 10, marginTop: 4, marginLeft: 11, marginRight: 10, borderRadius: 5 },
  updateText: { flex: 1, fontFamily: fonts.inter, fontSize: 12, lineHeight: 15, color: '#000000' },

  bottom: { paddingTop: 10, paddingHorizontal: 16 },
  sheetTitle: { fontFamily: fonts.interBold, fontSize: 18, lineHeight: 22, color: '#0b0d12' },
  sheetText: { marginTop: 6, fontFamily: fonts.inter, fontSize: 14, lineHeight: 20, color: '#64748b' },
  sheetButton: { marginTop: 14 },
});
