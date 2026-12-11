import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Note } from '@/components/Note';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Segments } from '@/components/Segments';
import { useSession } from '@/lib/auth';
import { group } from '@/lib/results';
import { supabase } from '@/lib/supabase';
import { type Contact, equalSplit, firstName, type MemberRow, OFFLINE, restForHost, rpcError, type TripRow } from '@/lib/trips';
import { useLive } from '@/lib/use-live';
import { card, colors, fonts, footer, text } from '@/theme';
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
  const { bottom } = useSafeAreaInsets();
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
        <ScreenHeader back title="Settle up" />
        <View style={styles.content}>
          {(failed || data !== undefined) && (
            <Note
              title={data === undefined ? 'Couldn’t load this trip' : data ? 'Not time to settle yet' : 'You’re not on this trip'}
              text={data === undefined ? OFFLINE : data ? 'This opens about an hour after you arrive.' : 'Only people who rode can see the fare.'}>
              {data === undefined && <Button label="Try again" onPress={load} />}
            </Note>
          )}
        </View>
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
    const params = Object.entries(query).map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
    setError('');
    Linking.openURL(`upi://pay?${params.join('&')}`).catch(() => setError(`No UPI app found. Pay ${host!.upi} from any app, then tap Mark as paid.`));
  };

  const owing = !iHost && me?.share?.status === 'pending';
  const waitingFor = !split
    ? `Waiting for ${hostName} to add the fare`
    : me?.share?.status === 'confirmed'
      ? 'You’re settled'
      : `Waiting for ${hostName} to confirm`;

  return (
    <View style={styles.screen}>
      <ScreenHeader back title="Settle up">
        <Badge label={done ? 'Settled' : 'Pending'} tone={done ? 'green' : 'red'} />
      </ScreenHeader>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={text.heading}>
            Total fare
          </Text>
          <TextInput
            accessibilityLabel="Total fare paid, in rupees"
            style={styles.totalInput}
            editable={entering}
            keyboardType="number-pad"
            value={entering ? (total ? `₹ ${group(total)}` : '') : report ? `₹ ${group(report.amount)}` : ''}
            onChangeText={(value) => {
              setTotal(digits(value));
              setError('');
            }}
            placeholder={entering ? '₹ 0' : 'Not added yet'}
            placeholderTextColor={colors.muted}
          />
          <View style={styles.cabs}>
            {CABS.map(({ key, label }) => (
              <Chip key={key} radio label={label} chosen={key === (entering ? provider : report?.provider)} disabled={!entering} onPress={() => setProvider(key)} />
            ))}
          </View>
        </View>

        {(entering || split) && (
          <Segments options={['Equal split', 'Custom']} value={(split ? wasCustom : custom) ? 1 : 0} onChange={split ? undefined : (i) => setCustom(i === 1)} />
        )}

        <View style={styles.split}>
          <Text accessibilityRole="header" style={text.heading}>
            Who pays what
          </Text>
          {people.map((p, i) => (
            <View key={p.member.id} style={[styles.person, i > 0 && styles.line]}>
              <Avatar name={p.name} size={40} host={p === host} />
              <View style={styles.grow}>
                <Text style={text.strong}>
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
                  onChangeText={(value) => {
                    setTyped({ ...typed, [p.member.id]: digits(value) });
                    setError('');
                  }}
                />
              )}
              {p.share?.status === 'confirmed' && <Badge label="Settled" tone="green" />}
              {iHost && p.share && p.share.status !== 'confirmed' && (
                <Button label="Confirm" look="green" busy={busy === p.share.id} style={styles.confirm} onPress={() => run(p.share!.id, supabase.rpc('confirm_paid', { p_settlement_id: p.share!.id }))} />
              )}
              {p === me && owing && host?.upi && <Button label="Pay via UPI" onPress={pay} />}
            </View>
          ))}
        </View>
        {owing && !host?.upi && <Text style={text.body}>{hostName} hasn’t added a UPI ID. Pay in cash, then tap Mark as paid.</Text>}
        {iHost && split && !done && <Text style={text.body}>Tap Confirm once the money has reached you.</Text>}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: bottom + 10 }]}>
        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}
        {done ? (
          <Button label="Trip settled" look="green" icon="check" />
        ) : entering ? (
          <Button label="Split fare" icon="arrow" busy={busy === 'split'} onPress={splitFare} />
        ) : owing ? (
          // One yellow button at a time: paying comes first when the host has a UPI ID.
          <Button
            label="Mark as paid"
            look={host?.upi ? 'plain' : 'yellow'}
            busy={busy === 'paid'}
            onPress={() => run('paid', supabase.rpc('mark_paid', { p_settlement_id: me!.share!.id }))}
          />
        ) : iHost ? (
          <Button label="View trip" look="plain" onPress={() => router.push({ pathname: '/trip/[id]', params: { id } })} />
        ) : (
          <Button label={waitingFor} look="green" icon={me?.share?.status === 'confirmed' ? 'check' : undefined} />
        )}
      </View>
    </View>
  );
}

function ShareLine({ person: { share }, planned, isHost }: { person: Person; planned?: number; isHost: boolean }) {
  const red = { color: colors.rust };
  if (planned !== undefined && planned < 0) return <Text style={[text.body, red]}>₹{group(-planned)} over the total</Text>;
  if (planned !== undefined) {
    return (
      <Text style={[text.body, !isHost && red]}>
        {isHost ? 'Pays' : 'Owes'} ₹{group(planned)}
      </Text>
    );
  }
  if (!share) return null;
  if (share.status === 'pending') return <Text style={[text.body, red]}>Owes ₹{group(share.amount)}</Text>;
  return (
    <Text style={text.body}>
      {share.status === 'confirmed' ? 'Paid' : 'Says paid'} · ₹{group(share.amount)}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  grow: { flex: 1 },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 18 },

  card: { ...card, paddingBottom: 8 },
  totalInput: {
    height: 56,
    marginTop: 10,
    marginBottom: 4,
    paddingVertical: 0,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.paper,
    fontFamily: fonts.extra,
    fontSize: 24,
    letterSpacing: -0.7,
    color: colors.ink,
  },
  cabs: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6 },

  split: { ...card, paddingBottom: 4 },
  person: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  line: { borderTopWidth: 1, borderColor: colors.divider },
  confirm: { minWidth: 96 },
  amount: {
    width: 92,
    height: 44,
    paddingVertical: 0,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.paper,
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.ink,
  },

  footer,
  error: { ...text.error, marginBottom: 8 },
});
