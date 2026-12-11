import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Field, fieldText } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Stepper } from '@/components/Stepper';
import { WhenPicker } from '@/components/WhenPicker';
import { useSession } from '@/lib/auth';
import { isoDate, readRequest, type RideRequest, stopName, timeLabel } from '@/lib/journey';
import { placeOf, usePlaces } from '@/lib/places';
import { rupees } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { type Cab, CABS, fitCab, hostWindow, nearestTime, OFFLINE, perPerson, rpcError, shortTime, weekday } from '@/lib/trips';
import { callWorker } from '@/lib/worker';
import { card, colors, fonts, footer, text } from '@/theme';

type Estimate = { leave_at: string; fare_low: number; fare_high: number };
const CAB_KEYS = Object.keys(CABS) as Cab[];

export default function HostScreen() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const request = useMemo(() => readRequest(q), [q]);
  const userId = useSession()?.user.id;
  if (!userId) return <Redirect href="/" />;
  if (!request) return <Redirect href="/home" />;
  return <HostForm request={request} userId={userId} />;
}

function HostForm({ request, userId }: { request: RideRequest; userId: string }) {
  const { bottom } = useSafeAreaInsets();
  const { ends, flex } = request;
  const places = usePlaces(request);
  const from = placeOf(places, ends.from);
  const to = placeOf(places, ends.to);
  const toHub = ends.from.cluster === 'VIT';
  const hub = toHub ? to : from;
  const vehicle = hub?.kind === 'airport' ? 'flight' : 'train';
  const Vehicle = vehicle === 'flight' ? 'Flight' : 'Train';

  const [departure, setDeparture] = useState(request.when);
  const [number, setNumber] = useState('');
  const [ticket, setTicket] = useState<Date>();
  const [picking, setPicking] = useState<'departure' | 'ticket' | null>(null);
  const [cab, setCab] = useState<Cab>('sedan');
  const [seats, setSeats] = useState(3);
  const [bags, setBags] = useState(2);
  const [sameGender, setSameGender] = useState(false);
  const [gender, setGender] = useState('');
  const [fare, setFare] = useState<[number, number] | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    supabase
      .from('profiles')
      .select('gender')
      .eq('id', userId)
      .single()
      .then(({ data }) => setGender(data?.gender ?? ''));
  }, [userId]);

  const estimate = (time: Date, direction: 'to_hub' | 'from_hub') =>
    callWorker<Estimate>('/estimate', {
      origin: { place_id: from?.id },
      destination: { place_id: to?.id },
      date: isoDate(time),
      time: time.toISOString(),
      vehicle: cab,
      direction,
    });

  useEffect(() => {
    if (!from || !to) return;
    let live = true;
    setFare(undefined);
    // 'from_hub' reads the time as the cab's own, so the fare is for the right hour.
    estimate(departure, 'from_hub').then(
      (e) => live && setFare([e.fare_low, e.fare_high]),
      () => live && setFare(null),
    );
    return () => {
      live = false;
    };
  }, [from?.id, to?.id, cab, departure.getTime()]);

  /** The ticket decides when the cab has to leave; the departure time can still be changed afterwards. */
  async function chooseTicket(picked: Date) {
    const time = nearestTime(request.when, picked);
    setTicket(time);
    setError('');
    try {
      const { leave_at } = await estimate(time, toHub ? 'to_hub' : 'from_hub');
      setDeparture(new Date(Math.floor(Date.parse(leave_at) / 300_000) * 300_000));
    } catch {
      setError('Could not suggest a departure time. Please set it yourself.');
    }
  }

  async function publish() {
    const hasTicket = number.trim() !== '';
    const window = hostWindow(departure, flex);
    if (!from || !to) return setError(OFFLINE);
    if (new Date(window.window_end) <= new Date()) return setError('Pick a departure time later than now.');
    if (hasTicket && !ticket) return setError(`Add your ${vehicle} time.`);
    if (hasTicket && toHub && departure >= ticket!) return setError(`Your ${vehicle} leaves at ${shortTime(ticket!)}, before this cab.`);
    if (hasTicket && !toHub && departure < ticket!) return setError(`Your ${vehicle} arrives at ${shortTime(ticket!)}, after this cab leaves.`);
    setBusy(true);
    setError('');
    const { data: id, error: failed } = await supabase.rpc('create_trip', {
      payload: {
        origin_place_id: from.id,
        dest_place_id: to.id,
        direction: toHub ? 'to_hub' : 'from_hub',
        ...window,
        vehicle: cab,
        seats_total: seats + 1,
        bags_total: bags,
        gender_pref: sameGender ? 'same' : 'any',
        pickup_point: (toHub ? ends.from : ends.to).point ?? null,
        ...(hasTicket && { travel_type: vehicle, travel_no: number.trim(), scheduled_time: ticket!.toISOString() }),
      },
    });
    setBusy(false);
    if (failed) return setError(rpcError(failed));
    router.replace({ pathname: '/trip/[id]', params: { id } });
  }

  const each = fare && perPerson(...fare, seats + 1);
  const hubName = (toHub ? ends.to : ends.from).name.replace(' Railway Station', '');

  return (
    <View style={styles.screen}>
      <ScreenHeader back title="Host a trip" subtitle="Share your ride and split the fare" />

      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text accessibilityRole="header" style={styles.heading}>
              Your journey
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Change journey" hitSlop={12} onPress={() => router.navigate('/home')}>
              <Text style={styles.link}>Change</Text>
            </Pressable>
          </View>
          <View style={styles.stop}>
            <Icon name="pin" size={19} color={colors.orange} />
            <Text style={styles.stopText}>{stopName(ends.from)}</Text>
          </View>
          <View style={styles.stop}>
            <Icon name="pin" size={19} color={colors.rust} />
            <Text style={styles.stopText}>{stopName(ends.to)}</Text>
          </View>
          <View style={styles.stop}>
            <Icon name="calendar" size={19} color={colors.muted} />
            <Text style={styles.stopText}>{weekday(departure)}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            Departure and ticket
          </Text>
          <Field icon="clock" chevron label="Cab leaves at" value={timeLabel(departure)} onPress={() => setPicking('departure')} />
          <Field icon={vehicle === 'flight' ? 'plane' : 'train'} label={`${Vehicle} number (optional)`}>
            <TextInput
              accessibilityLabel={`${Vehicle} number, optional`}
              style={fieldText.input}
              value={number}
              onChangeText={setNumber}
              placeholder={vehicle === 'train' ? 'e.g. 12008' : 'e.g. 6E 2341'}
              placeholderTextColor={colors.muted}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={10}
            />
          </Field>
          {number.trim() !== '' && (
            <Field
              icon="clock"
              chevron
              label={`${Vehicle} ${toHub ? 'departure' : 'arrival'}`}
              value={ticket ? timeLabel(ticket) : 'Add time'}
              empty={!ticket}
              onPress={() => setPicking('ticket')}
            />
          )}
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            Vehicle and space
          </Text>
          <View style={styles.chips}>
            {CAB_KEYS.map((key) => {
              const off = key === 'auto' && hub?.cluster_key !== 'KPD';
              return (
                <Chip
                  key={key}
                  radio
                  label={CABS[key].label}
                  chosen={cab === key}
                  disabled={off}
                  accessibilityHint={off ? 'Only between VIT and Katpadi' : undefined}
                  onPress={() => {
                    const fit = fitCab(key, CABS[key].seats - 1, bags);
                    setCab(key);
                    setSeats(fit.seats);
                    setBags(fit.bags);
                  }}
                />
              );
            })}
          </View>
          <View style={styles.row}>
            <View style={styles.grow}>
              <Text style={text.strong}>Seats for co-riders</Text>
              <Text style={text.body}>Yours is already counted</Text>
            </View>
            <Stepper label="seats" value={seats} min={1} max={CABS[cab].seats - 1} onChange={setSeats} />
          </View>
          <View style={[styles.row, styles.line]}>
            <Text style={[text.strong, styles.grow]}>Large bags</Text>
            <Stepper label="large bags" value={bags} min={0} max={CABS[cab].bags} onChange={setBags} />
          </View>
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>
            Who can join
          </Text>
          <View style={styles.chips}>
            <Chip radio label="Anyone" chosen={!sameGender} onPress={() => setSameGender(false)} />
            <Chip radio label="Women only" icon="women" chosen={sameGender && gender === 'female'} disabled={gender !== 'female'} onPress={() => setSameGender(true)} />
            <Chip radio label="Men only" icon="men" chosen={sameGender && gender === 'male'} disabled={gender !== 'male'} onPress={() => setSameGender(true)} />
          </View>
          {gender === 'undisclosed' && <Text style={text.body}>Add your gender in Settings to host for one gender only.</Text>}
        </View>

        <View style={[styles.card, styles.fare]}>
          {fare && each ? (
            <>
              <Text style={styles.fareText}>
                With {seats} co-rider{seats === 1 ? '' : 's'}, each of you pays about
              </Text>
              <Text style={text.heading}>{rupees(...each)}</Text>
              <Text style={styles.fareText}>
                {rupees(...fare)} in all, {CABS[cab].label} {toHub ? 'to' : 'from'} {hubName}
              </Text>
            </>
          ) : (
            <Text style={styles.fareText}>{fare === null ? 'Could not estimate the fare. You can still publish your trip.' : 'Estimating the fare…'}</Text>
          )}
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: bottom + 10 }]}>
        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}
        <Button label="Publish trip" icon="arrow" busy={busy} onPress={publish} />
      </View>

      <WhenPicker
        mode={picking && 'time'}
        value={picking === 'ticket' ? (ticket ?? departure) : departure}
        onChange={(picked) => (picking === 'ticket' ? chooseTicket(picked) : setDeparture(nearestTime(departure, picked)))}
        onClose={() => setPicking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },
  card: { ...card, gap: 10 },
  heading: { ...text.heading, flexGrow: 1 },
  link: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, color: colors.tintInk },

  stop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stopText: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, color: colors.ink },

  // The chips bring their own room for the thumb.
  chips: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, marginVertical: -6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { paddingTop: 10, borderTopWidth: 1, borderColor: colors.divider },

  fare: { gap: 2, borderColor: colors.tileEdge, backgroundColor: colors.tile },
  fareText: { ...text.body, color: colors.slate },

  footer,
  error: { ...text.error, marginBottom: 8 },
});
