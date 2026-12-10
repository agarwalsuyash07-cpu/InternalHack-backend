import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import { Stepper } from '@/components/Stepper';
import { WhenPicker } from '@/components/WhenPicker';
import { timeLabel } from '@/lib/journey';
import { supabase } from '@/lib/supabase';
import { nearestTime, rpcError, shortTime, type TripRow } from '@/lib/trips';
import { fonts } from '@/theme';

type Props = { open: boolean; trip: TripRow; leave: Date; seatsLeft: number; byAir: boolean; onClose: () => void; onSent: () => void };

export function JoinSheet({ open, trip, leave, seatsLeft, byAir, onClose, onSent }: Props) {
  const [number, setNumber] = useState('');
  const [time, setTime] = useState<Date>();
  const [picking, setPicking] = useState(false);
  const [seats, setSeats] = useState(1);
  const [bags, setBags] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toHub = trip.direction === 'to_hub';
  const vehicle = byAir ? 'flight' : 'train';

  async function send() {
    const ticket = number.trim() !== '';
    if (ticket && !time) return setError(`Add your ${vehicle}’s ${toHub ? 'departure' : 'arrival'} time.`);
    if (ticket && toHub && time! <= leave) return setError(`This cab leaves at ${shortTime(leave)}, after your ${vehicle}.`);
    if (ticket && !toHub && time! >= new Date(trip.window_end)) return setError(`This cab leaves before your ${vehicle} arrives.`);
    setBusy(true);
    setError('');
    const { error: failed } = await supabase.rpc('request_join', {
      p_trip_id: trip.id,
      p_seats: seats,
      p_bags: bags,
      ...(ticket && { p_travel_type: vehicle, p_travel_no: number.trim(), p_scheduled_time: time!.toISOString() }),
    });
    setBusy(false);
    if (failed) return setError(rpcError(failed));
    onSent();
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.body} showsVerticalScrollIndicator={false}>
        <Text accessibilityRole="header" style={styles.title}>
          Request to Join
        </Text>
        <TextInput
          accessibilityLabel={`${byAir ? 'Flight' : 'Train'} number, optional`}
          style={[styles.field, styles.input]}
          value={number}
          onChangeText={setNumber}
          placeholder="Train/Flight no. (optional)"
          placeholderTextColor="#64748b"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={10}
        />
        <Pressable accessibilityRole="button" style={styles.field} onPress={() => setPicking(!picking)}>
          <Text style={[styles.fieldText, time && { color: '#0b0d12' }]}>
            {toHub ? 'Departure' : 'Arrival'} time{time ? ` · ${timeLabel(time)}` : ''}
          </Text>
        </Pressable>
        <WhenPicker
          inline
          mode={picking ? 'time' : null}
          value={time ?? leave}
          onChange={(picked) => setTime(nearestTime(leave, picked))}
          onClose={() => setPicking(false)}
        />
        <View style={styles.row}>
          <Text style={styles.label}>Seats needed:</Text>
          <Stepper label="seats" value={seats} min={1} max={Math.min(seatsLeft, 6)} onChange={setSeats} />
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Bags:</Text>
          <Stepper label="bags" value={bags} min={0} max={Math.min(trip.bags_total, 6)} onChange={setBags} />
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
        <Button label="Send Request" busy={busy} onPress={send} />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 0, marginTop: 9, marginBottom: 16, marginHorizontal: -4 },
  title: { marginLeft: 4, marginBottom: 20, fontFamily: fonts.interBold, fontSize: 18, lineHeight: 22, color: '#0b0d12' },
  field: { height: 46, marginBottom: 12, paddingHorizontal: 22, justifyContent: 'center', borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 12 },
  input: { paddingVertical: 0, fontFamily: fonts.inter, fontSize: 12, color: '#0b0d12' },
  fieldText: { fontFamily: fonts.inter, fontSize: 12, color: '#64748b' },
  row: { height: 37, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 7 },
  label: { fontFamily: fonts.interMedium, fontSize: 14, color: '#0b0d12' },
  error: { minHeight: 57, paddingVertical: 12, paddingHorizontal: 7, fontFamily: fonts.inter, fontSize: 12, lineHeight: 18, color: '#a8382b' },
});
