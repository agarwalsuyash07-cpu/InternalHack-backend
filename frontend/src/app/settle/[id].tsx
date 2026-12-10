import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { BackHeader } from '@/components/BackHeader';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Segments } from '@/components/Segments';
import { useSession } from '@/lib/auth';
import { group } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { type Contact, equalSplit, firstName, type MemberRow, OFFLINE, restForHost, rpcError, type TripRow } from '@/lib/trips';
import { useLive } from '@/lib/use-live';
import { colors, fonts } from '@/theme';
import type { Tables } from '../../../../types/database';

type Person = { member: MemberRow; name: string; upi: string | null; share?: Tables<'settlements'> };
type Loaded = { trip: TripRow; people: Person[]; report: { amount: number; provider: string } | null };

const CABS = [
  { key: 'uber', label: 'Uber' },
  { key: 'maya', label: 'Maya' },
  { key: 'rapido', label: 'Rapido' },
  { key: 'ola', label: 'Ola' },
  { key: 'red_taxi', label: 'Red Taxi' },
  { key: 'other', label: 'Other' },
];
const digits = (typed: string) => Number(typed.replace(/\D/g, '').slice(0, 6));

export default function SettleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useSession()?.user.id;
  if (!userId) return <Redirect href="/" />;
  return <SettleUp key={id} id={id} userId={userId} />;
}

async function loadSettle(id: string): Promise<Loaded | null> {
  const [trip, members, contacts, shares, report] = await Promise.all([
    supabase.from('trips').select('*').eq('id', id).maybeSingle(),
    supabase.from('trip_members').select('*').eq('trip_id', id).eq('status', 'approved').order('created_at'),
    supabase.rpc('get_member_contacts', { p_trip_id: id }),
    supabase.from('settlements').select('*').eq('trip_id', id),
    supabase.from('fare_reports').select('amount, provider').eq('trip_id', id).limit(1),
  ]);
  const failed = [trip, members, contacts, shares, report].find((r) => r.error)?.error;
  if (failed) throw new Error(failed.message);
  if (!trip.data || !contacts.data?.length) return null;
  const known = contacts.data as Contact[];
  const people = (members.data ?? [])
    .map((member) => {
      const contact = known.find((c) => c.user_id === member.user_id);
      return { member, name: contact?.full_name ?? '', upi: contact?.upi_id ?? null, share: shares.data?.find((s) => s.member_id === member.id) };
    })
    .sort((a, b) => Number(a.member.role === 'host') - Number(b.member.role === 'host')); // Figma lists the host last
  return { trip: trip.data, people, report: report.data?.[0] ?? null };
}

function SettleUp({ id, userId }: { id: string; userId: string }) {
  const { top, bottom } = useSafeAreaInsets();
  const [data, setData] = useState<Loaded | null>();
  const [failed, setFailed] = useState(false);
  const [total, setTotal] = useState(0);
  const [provider, setProvider] = useState('uber');
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await loadSettle(id));
      setFailed(false);
    } catch (e) {
      console.warn('Settle up failed:', e);
      setFailed(true);
    }
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  useLive(
    `settle:${id}`,
    [
      { table: 'settlements', filter: `trip_id=eq.${id}` },
      { table: 'trips', filter: `id=eq.${id}` },
    ],
    load,
  );

  if (!data || !['awaiting_settlement', 'settled'].includes(data.trip.status)) {
    return (
      <View style={styles.screen}>
        <View style={{ paddingTop: Math.max(top + 4, 25) }}>
          <BackHeader title="Settle Up" font={fonts.name} />
        </View>
        {(failed || data !== undefined) && (
          <View style={[styles.card, styles.note]}>
            <Text style={styles.name}>{data === undefined ? 'Couldn’t load this trip' : data ? 'Not time to settle yet' : 'You’re not on this trip'}</Text>
            <Text style={styles.small}>
              {data === undefined ? OFFLINE : data ? 'This opens about an hour after you arrive.' : 'Only people who rode can see the fare.'}
            </Text>
            {data === undefined && <Button label="Try again" style={styles.noteButton} onPress={load} />}
          </View>
        )}
      </View>
    );
  }

  const { trip, people, report } = data;
  const host = people.find((p) => p.member.role === 'host');
  const me = people.find((p) => p.member.user_id === userId);
  const iHost = host !== undefined && host === me;
  const split = people.some((p) => p.share);
  const done = trip.status === 'settled';
  const entering = iHost && !split;
  const hostName = firstName(host?.name);

  const ids = people.map((p) => p.member.id);
  const hostId = host?.member.id ?? '';
  const equal = equalSplit(total, ids, hostId);
  const even = equalSplit(report?.amount ?? 0, ids, hostId);
  const wasCustom = people.some((p) => p.share && p.share.amount !== even[p.member.id]);
  const riders = Object.fromEntries(ids.filter((m) => m !== hostId).map((m) => [m, typed[m] ?? equal[m]]));
  const plan = custom ? { ...riders, [hostId]: restForHost(total, riders) } : equal;

  async function run(key: string, action: PromiseLike<{ error: { message: string } | null }>) {
    setBusy(key);
    setError('');
    const { error: no } = await action;
    if (no) setError(rpcError(no));
    await load();
    setBusy('');
  }

  const splitFare = () => {
    if (total <= 0) return setError('Enter the total fare first.');
    if (plan[hostId] < 0) return setError('The riders’ shares add up to more than the total.');
    run('split', supabase.rpc('submit_settlement', { p_trip_id: id, p_total: total, p_provider: provider, ...(custom && { p_split: plan }) }));
  };
  const pay = () => {
    const query = { pa: host!.upi!, pn: host!.name, am: String(me!.share!.amount), cu: 'INR', tn: 'TROVIO cab fare' };
    const text = Object.entries(query).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
    setError('');
    Linking.openURL(`upi://pay?${text.join('&')}`).catch(() => setError(`No UPI app found. Pay ${host!.upi} from any app, then tap Mark as paid.`));
  };

  const owing = !iHost && me?.share?.status === 'pending';
  const waitingFor = !split
    ? `Waiting for ${hostName} to add the fare`
    : me?.share?.status === 'confirmed'
      ? 'You’re settled  ✓'
      : `Waiting for ${hostName} to confirm`;

  return (
    <View style={styles.screen}>
      <View style={{ paddingTop: Math.max(top + 4, 25) }}>
        <BackHeader title={done ? 'Settle Up - Done' : 'Settle Up'} font={fonts.name}>
          <Badge label={done ? 'Settled' : 'Pending'} tone={done ? 'green' : 'red'} />
        </BackHeader>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <View style={[styles.card, styles.total]}>
          <Text style={styles.label}>Total fare paid</Text>
          <TextInput
            accessibilityLabel="Total fare paid, in rupees"
            style={styles.totalInput}
            editable={entering}
            keyboardType="number-pad"
            value={entering ? (total ? `₹ ${group(total)}` : '') : report ? `₹ ${group(report.amount)}` : ''}
            onChangeText={(text) => {
              setTotal(digits(text));
              setError('');
            }}
            placeholder={entering ? '₹ 0' : 'Not added yet'}
            placeholderTextColor="#94a3b8"
          />
          <Text style={styles.label}>Cab Type</Text>
          <View style={styles.cabs}>
            {CABS.map(({ key, label }) => {
              const on = key === (entering ? provider : report?.provider);
              return (
                <Pressable
                  key={key}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: !entering }}
                  disabled={!entering}
                  hitSlop={{ top: 4, bottom: 4 }}
                  style={[styles.cab, on && styles.cabOn]}
                  onPress={() => setProvider(key)}>
                  <Text maxFontSizeMultiplier={1.1} style={[styles.cabText, on && { color: colors.white }]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {(entering || split) && (
          <Segments options={['Equal split', 'Custom']} value={(split ? wasCustom : custom) ? 1 : 0} onChange={split ? undefined : (i) => setCustom(i === 1)} />
        )}

        <View style={[styles.card, styles.split]}>
          <Text accessibilityRole="header" style={styles.heading}>
            Split Breakdown
          </Text>
          {people.map((p, i) => (
            <View key={p.member.id} style={[styles.person, i > 0 && styles.line]}>
              <Avatar name={p.name} size={36} color={p === host ? colors.orange : '#262d3b'} />
              <View style={styles.grow}>
                <Text style={styles.name}>
                  {p === me && !iHost ? 'You' : firstName(p.name)}
                  {p === host && ' (Host)'}
                </Text>
                <ShareLine person={p} planned={entering && total > 0 ? plan[p.member.id] : undefined} isHost={p === host} />
              </View>
              {entering && custom && p !== host && (
                <TextInput
                  accessibilityLabel={`${firstName(p.name)} pays, in rupees`}
                  style={styles.amount}
                  keyboardType="number-pad"
                  selectTextOnFocus
                  value={`₹${riders[p.member.id]}`}
                  onChangeText={(text) => {
                    setTyped({ ...typed, [p.member.id]: digits(text) });
                    setError('');
                  }}
                />
              )}
              {p.share?.status === 'confirmed' && (
                <View style={styles.settled}>
                  <Text style={styles.settledText}>Settled ✓</Text>
                </View>
              )}
              {iHost && p.share && p.share.status !== 'confirmed' && (
                <Button
                  label="Confirm"
                  look="green"
                  busy={busy === p.share.id}
                  style={styles.rowButton}
                  textStyle={styles.confirmText}
                  onPress={() => run(p.share!.id, supabase.rpc('confirm_paid', { p_settlement_id: p.share!.id }))}
                />
              )}
              {p === me && owing && host?.upi && (
                <Button label="Pay via UPI" style={[styles.rowButton, { width: 105 }]} textStyle={{ fontSize: 13 }} onPress={pay} />
              )}
            </View>
          ))}
        </View>
        {owing && !host?.upi && <Text style={styles.hint}>{hostName} hasn’t added a UPI ID. Pay in cash, then tap Mark as paid.</Text>}
        {iHost && split && !done && <Text style={styles.hint}>Tap Confirm once the money has reached you.</Text>}
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: Math.max(bottom + 8, 40) }]}>
        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}
        {done ? (
          <Button label="Trip Settled  ✓" look="green" />
        ) : entering ? (
          <Button label="Split fare →" busy={busy === 'split'} onPress={splitFare} />
        ) : owing ? (
          <Button label="Mark as paid" busy={busy === 'paid'} onPress={() => run('paid', supabase.rpc('mark_paid', { p_settlement_id: me!.share!.id }))} />
        ) : iHost ? (
          <Button label="View trip" look="plain" onPress={() => router.push({ pathname: '/trip/[id]', params: { id } })} />
        ) : (
          <Button label={waitingFor} look="green" />
        )}
      </View>
    </View>
  );
}

function ShareLine({ person: { share }, planned, isHost }: { person: Person; planned?: number; isHost: boolean }) {
  const red = { color: '#a8382b' };
  if (planned !== undefined && planned < 0) return <Text style={[styles.small, red]}>₹{group(-planned)} over the total</Text>;
  if (planned !== undefined) {
    return (
      <Text style={[styles.small, !isHost && red]}>
        {isHost ? 'Pays' : 'Owes'} ₹{group(planned)}
      </Text>
    );
  }
  if (!share) return null;
  if (share.status === 'pending') return <Text style={[styles.small, red]}>Owes ₹{group(share.amount)}</Text>;
  return (
    <Text style={styles.small}>
      {share.status === 'confirmed' ? 'Paid' : 'Says paid'} · ₹{group(share.amount)}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#faf9f6' },
  grow: { flex: 1 },
  content: { gap: 20, paddingTop: 21, paddingBottom: 20 },
  card: { marginHorizontal: 16, borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 16, backgroundColor: colors.white },
  note: { marginTop: 21, padding: 24, alignItems: 'center' },
  noteButton: { alignSelf: 'stretch', marginTop: 16 },

  total: { paddingTop: 13, paddingLeft: 9, paddingRight: 15, paddingBottom: 10 },
  label: { marginLeft: 6, fontFamily: fonts.interMedium, fontSize: 12, lineHeight: 16, color: '#64748b' },
  totalInput: {
    height: 48,
    marginVertical: 8,
    marginRight: 6,
    paddingVertical: 0,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderColor: '#e4e4e7',
    borderRadius: 12,
    backgroundColor: '#faf9f6',
    fontFamily: fonts.interBold,
    fontSize: 22,
    color: '#0b0d12',
  },
  cabs: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 9, columnGap: 21, marginTop: 8 },
  cab: { width: 67, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 20, backgroundColor: colors.white },
  cabOn: { borderColor: colors.orange, backgroundColor: colors.orange },
  cabText: { fontFamily: fonts.interMedium, fontSize: 12, color: '#000000' },

  split: { minHeight: 250, paddingTop: 14, paddingHorizontal: 12, paddingBottom: 12 },
  heading: { marginLeft: 2, fontFamily: fonts.interBold, fontSize: 14, lineHeight: 17, color: '#0b0d12' },
  person: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 22, paddingLeft: 10 },
  line: { borderTopWidth: 1, borderColor: '#e4e4e7' },
  name: { fontFamily: fonts.interBold, fontSize: 14, lineHeight: 17, color: '#000000' },
  small: { fontFamily: fonts.inter, fontSize: 12, lineHeight: 16, color: '#64748b' },
  rowButton: { width: 88, minHeight: 36, paddingHorizontal: 0, borderRadius: 10 },
  confirmText: { fontFamily: fonts.interMedium, fontSize: 13 },
  settled: { width: 92, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: '#d9e6dc' },
  settledText: { fontFamily: fonts.interMedium, fontSize: 13, color: '#4a6b53' },
  amount: {
    width: 88,
    height: 36,
    paddingVertical: 0,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: '#e4e4e7',
    borderRadius: 10,
    backgroundColor: '#faf9f6',
    fontFamily: fonts.interBold,
    fontSize: 14,
    color: '#0b0d12',
  },
  hint: { marginHorizontal: 20, marginTop: -8, fontFamily: fonts.inter, fontSize: 12, lineHeight: 17, color: '#64748b' },

  bottom: { paddingTop: 10, paddingHorizontal: 16 },
  error: { marginBottom: 8, textAlign: 'center', fontFamily: fonts.inter, fontSize: 13, lineHeight: 18, color: '#a8382b' },
});
