import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Stepper } from '@/components/Stepper';
import { WhenPicker } from '@/components/WhenPicker';
import { useSession } from '@/lib/auth';
import { dateLabel, isoDate, readRequest, type RideRequest, type Stop, timeLabel } from '@/lib/journey';
import { placeOf, usePlaces } from '@/lib/places';
import { rupees } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { type Cab, CABS, fitCab, hostWindow, nearestTime, OFFLINE, perPerson, rpcError, shortTime } from '@/lib/trips';
import { callWorker } from '@/lib/worker';
import { colors, fonts } from '@/theme';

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
  const { top, bottom } = useSafeAreaInsets();
  const { ends, flex } = request;
  const places = usePlaces(request);
  const from = placeOf(places, ends.from);
  const to = placeOf(places, ends.to);
  const toHub = ends.from.cluster === 'VIT';
  const hub = toHub ? to : from;
  const vehicle = hub?.kind === 'airport' ? 'flight' : 'train';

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
  const money = (n: number) => rupees(n, n);
  const hubName = (toHub ? ends.to : ends.from).name.replace(' Railway Station', '');

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: Math.max(top + 4, 47) }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} style={styles.back} onPress={() => router.back()}>
          <View style={{ transform: [{ rotate: '90deg' }] }}>
            <Icon name="arrowDown" size={25.5} color="#000000" />
          </View>
        </Pressable>
        <View>
          <Text accessibilityRole="header" style={styles.title}>
            Host a trip
          </Text>
          <Text style={styles.subtitle}>Share your ride and split the fare</Text>
        </View>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <View style={styles.journey}>
          <View style={styles.stops}>
            <View style={styles.pins}>
              <Icon name="pinPlain" size={16} color="#e87a24" />
              <View style={styles.dots} />
              <Icon name="pinPlain" size={16} color="#c84b31" />
            </View>
            <View>
              <Text style={styles.caption}>FROM</Text>
              <Text style={styles.stop}>{stopName(ends.from)}</Text>
              <Text style={[styles.caption, { marginTop: 10 }]}>TO</Text>
              <Text style={styles.stop}>{stopName(ends.to)}</Text>
            </View>
          </View>
          <View style={styles.line} />
          <View style={styles.dateRow}>
            <Icon name="calendar" size={20.5} color={colors.muted} />
            <Text style={styles.date}>DATE: {dateLabel(departure)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Change journey" hitSlop={12} onPress={() => router.navigate('/home')}>
              <Text style={styles.change}>Change</Text>
            </Pressable>
          </View>
        </View>

        <Text style={[styles.section, { fontFamily: fonts.heading, marginTop: 12 }]}>DEPARTURE TIME & TRANSIT</Text>
        <Field icon="clock" size={22} label="Departure Time" onPress={() => setPicking('departure')}>
          <Text style={styles.value}>{timeLabel(departure)}</Text>
        </Field>
        <Field icon="train" size={24} label="Train / Flight(Optional)">
          <TextInput
            accessibilityLabel={`${vehicle === 'train' ? 'Train' : 'Flight'} number, optional`}
            style={[styles.value, styles.input]}
            value={number}
            onChangeText={setNumber}
            placeholder={vehicle === 'train' ? 'Train no. (e.g. 12008)' : 'Flight no. (e.g. 6E 2341)'}
            placeholderTextColor={colors.placeholder}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={10}
          />
        </Field>
        {number.trim() !== '' && (
          <Field icon="clock" size={22} label={`${vehicle === 'train' ? 'Train' : 'Flight'} ${toHub ? 'Departure' : 'Arrival'} Time`} onPress={() => setPicking('ticket')}>
            <Text style={[styles.value, !ticket && { color: colors.placeholder }]}>{ticket ? timeLabel(ticket) : 'Add time'}</Text>
          </Field>
        )}

        <Text style={[styles.section, { fontFamily: fonts.medium, marginLeft: 24, marginTop: 10 }]}>VEHICLE & CAPACITY</Text>
        <View style={styles.cabs}>
          {CAB_KEYS.map((key) => {
            const off = key === 'auto' && hub?.cluster_key !== 'KPD';
            return (
              <Pressable
                key={key}
                accessibilityRole="radio"
                accessibilityState={{ checked: cab === key, disabled: off }}
                accessibilityHint={off ? 'Only between VIT and Katpadi' : undefined}
                disabled={off}
                hitSlop={{ top: 6, bottom: 6 }}
                style={[styles.cab, cab === key && styles.chosen, off && styles.off]}
                onPress={() => {
                  const fit = fitCab(key, CABS[key].seats - 1, bags);
                  setCab(key);
                  setSeats(fit.seats);
                  setBags(fit.bags);
                }}>
                <Text maxFontSizeMultiplier={1.2} style={styles.cabText}>
                  {CABS[key].label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.capacity}>
          <View style={styles.half}>
            <View style={styles.box}>
              <Text style={styles.boxText}>
                <Text style={styles.caption}>Available{'\n'}</Text>Seats
              </Text>
              <Stepper big label="seats" value={seats} min={1} max={CABS[cab].seats - 1} onChange={setSeats} />
            </View>
            <Text style={styles.hint}>Keep 1 for yourself</Text>
          </View>
          <View style={styles.half}>
            <View style={styles.box}>
              <Text style={styles.boxText}>
                <Text style={styles.caption}>Luggage{'\n'}</Text>Capacity
              </Text>
              <Stepper big label="large bags" value={bags} min={0} max={CABS[cab].bags} onChange={setBags} />
            </View>
            <Text style={styles.hint}>Large bags</Text>
          </View>
        </View>

        <Text style={[styles.section, { marginLeft: 23, marginTop: 14 }]}>GENDER PREFERENCE</Text>
        <View style={styles.genders}>
          <GenderPill label="Any Gender" chosen={!sameGender} onPress={() => setSameGender(false)} />
          <GenderPill label="Women only" icon="women" chosen={sameGender && gender === 'female'} off={gender !== 'female'} onPress={() => setSameGender(true)} />
          <GenderPill label="Men only" icon="men" chosen={sameGender && gender === 'male'} off={gender !== 'male'} onPress={() => setSameGender(true)} />
        </View>
        {gender === 'undisclosed' && <Text style={[styles.hint, { marginLeft: 23 }]}>Add your gender in Settings to host for one gender only.</Text>}

        <View style={styles.fare}>
          <Text style={styles.fareTotal}>
            {fare
              ? `Est. total fare: ${money(fare[0])} – ${money(fare[1])} (${CABS[cab].label} ${toHub ? 'to' : 'from'} ${hubName})`
              : fare === null
                ? 'Could not estimate the fare.'
                : 'Estimating the fare…'}
          </Text>
          <Text style={styles.fareEach}>
            {each ? `With ${seats} co-rider${seats === 1 ? '' : 's'}: You pay ~${money(each[0])} – ${money(each[1])} each` : fare === null ? 'You can still publish your trip.' : ' '}
          </Text>
        </View>
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: Math.max(bottom + 8, 36) }]}>
        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}
        <Button label="Publish Trip →" busy={busy} style={styles.publish} textStyle={styles.publishText} onPress={publish} />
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

const stopName = (stop: Stop) => (stop.point ? `VIT ${stop.name}` : stop.name);

function Field({ icon, size, label, onPress, children }: { icon: 'clock' | 'train'; size: number; label: string; onPress?: () => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} accessible={!!onPress} disabled={!onPress} style={styles.field} onPress={onPress}>
      <View style={styles.fieldIcon}>
        <Icon name={icon} size={size} color={colors.muted} />
      </View>
      <View style={styles.grow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        {children}
      </View>
    </Pressable>
  );
}

function GenderPill({ label, icon, chosen, off, onPress }: { label: string; icon?: 'women' | 'men'; chosen: boolean; off?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: chosen, disabled: off }}
      disabled={off}
      hitSlop={{ top: 6, bottom: 6 }}
      style={[styles.gender, chosen && styles.chosen, off && styles.off]}
      onPress={onPress}>
      <Text maxFontSizeMultiplier={1.1} style={styles.genderText}>
        {label}
      </Text>
      {icon && <Icon name={icon} size={22} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  grow: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingLeft: 11, paddingBottom: 10 },
  back: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.heading, fontSize: 14, lineHeight: 17, color: '#000000' },
  subtitle: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, color: colors.muted },
  content: { paddingTop: 8, paddingBottom: 16 },

  journey: { minHeight: 137, marginLeft: 15, marginRight: 25, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, borderWidth: 1, borderColor: '#dfdbd2', borderRadius: 14, backgroundColor: colors.white },
  stops: { flexDirection: 'row', gap: 6 },
  pins: { width: 16, paddingTop: 4, alignItems: 'center' },
  dots: { height: 28, borderLeftWidth: 1, borderStyle: 'dashed', borderColor: '#000000' },
  caption: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 13, color: colors.muted },
  stop: { fontFamily: fonts.label, fontSize: 15, lineHeight: 19, color: colors.ink },
  line: { height: 1, marginTop: 8, marginHorizontal: 5, backgroundColor: colors.line },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, paddingRight: 14 },
  date: { flex: 1, fontFamily: fonts.label, fontSize: 14, lineHeight: 18, color: colors.ink },
  change: { fontFamily: fonts.semibold, fontSize: 13, color: colors.brown },

  section: { marginLeft: 18, marginBottom: 12, fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 0.44, color: colors.muted },
  field: { minHeight: 52, flexDirection: 'row', alignItems: 'center', marginLeft: 18, marginRight: 22, marginBottom: 15, paddingRight: 12, borderWidth: 1, borderColor: '#dfdbd2', borderRadius: 12 },
  fieldIcon: { width: 51, alignItems: 'center' },
  fieldLabel: { fontFamily: fonts.body, fontSize: 11, lineHeight: 14, letterSpacing: 0.44, color: colors.muted },
  value: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 20, letterSpacing: 0.6, color: colors.ink },
  input: { height: 22, padding: 0, lineHeight: undefined },

  cabs: { flexDirection: 'row', gap: 8, marginLeft: 23, marginBottom: 15 },
  cab: { height: 32, paddingHorizontal: 15, justifyContent: 'center', borderRadius: 999 },
  cabText: { fontFamily: fonts.interMedium, fontSize: 13, color: colors.ink },
  chosen: { borderColor: colors.orange, backgroundColor: colors.orange },
  off: { opacity: 0.35 },

  capacity: { flexDirection: 'row', gap: 13, marginLeft: 23, marginRight: 14 },
  half: { flex: 1 },
  box: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 8, paddingRight: 5, borderWidth: 1, borderColor: '#dfdbd2', borderRadius: 12 },
  boxText: { fontFamily: fonts.label, fontSize: 14, lineHeight: 16, color: colors.ink },
  hint: { marginTop: 8, fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, color: colors.muted },

  genders: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginLeft: 23, marginRight: 8 },
  gender: { height: 32, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 11, borderWidth: 1, borderColor: '#dfdbd2', borderRadius: 999 },
  genderText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.ink },

  fare: { minHeight: 66, marginTop: 24, marginLeft: 18, marginRight: 22, paddingHorizontal: 4, paddingVertical: 10, justifyContent: 'center', borderWidth: 1, borderColor: '#4a6b53', borderRadius: 12, backgroundColor: '#d9e6dc' },
  fareTotal: { paddingHorizontal: 4, fontFamily: fonts.label, fontSize: 13, lineHeight: 18, color: colors.ink },
  fareEach: { marginTop: 2, paddingHorizontal: 4, fontFamily: fonts.semibold, fontSize: 14, lineHeight: 19, color: '#4a6b53' },

  bottom: { paddingTop: 8, paddingLeft: 16, paddingRight: 24 },
  error: { marginBottom: 8, textAlign: 'center', fontFamily: fonts.medium, fontSize: 13, lineHeight: 18, color: colors.red },
  publish: { height: 52, borderRadius: 999 },
  publishText: { fontFamily: fonts.bold, fontSize: 17, letterSpacing: 0.68 },
});
