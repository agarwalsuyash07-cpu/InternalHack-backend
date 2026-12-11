import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { Field, fieldText } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { Stepper } from '@/components/Stepper';
import { WhenPicker } from '@/components/WhenPicker';
import { timeLabel } from '@/lib/journey';
import { supabase } from '@/lib/supabase';
import { nearestTime, rpcError, shortTime, type TripRow } from '@/lib/trips';
import { colors, text } from '@/theme';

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
  const Vehicle = byAir ? 'Flight' : 'Train';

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
    <Sheet title="Request to join" open={open} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.body} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Field icon={byAir ? 'plane' : 'train'} label={`${Vehicle} number (optional)`}>
          <TextInput
            accessibilityLabel={`${Vehicle} number, optional`}
            style={fieldText.input}
            value={number}
            onChangeText={setNumber}
            placeholder={byAir ? 'e.g. 6E 2341' : 'e.g. 12008'}
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={10}
          />
        </Field>
        <Field icon="clock" chevron label={`${toHub ? 'Departure' : 'Arrival'} time`} value={time ? timeLabel(time) : 'Add time'} empty={!time} onPress={() => setPicking(!picking)} />
        <WhenPicker
          inline
          mode={picking ? 'time' : null}
          value={time ?? leave}
          onChange={(picked) => setTime(nearestTime(leave, picked))}
          onClose={() => setPicking(false)}
        />
        <View style={styles.row}>
          <Text style={styles.label}>Seats needed</Text>
          <Stepper label="seats" value={seats} min={1} max={Math.min(seatsLeft, 6)} onChange={setSeats} />
        </View>
        <View style={[styles.row, styles.line]}>
          <Text style={styles.label}>Large bags</Text>
          <Stepper label="bags" value={bags} min={0} max={Math.min(trip.bags_total, 6)} onChange={setBags} />
        </View>
        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={text.error}>
            {error}
          </Text>
        )}
        <Button label="Send request" busy={busy} onPress={send} />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 0 },
  content: { gap: 10 },
  row: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  line: { paddingTop: 10, borderTopWidth: 1, borderColor: colors.divider },
  label: { ...text.strong, flex: 1 },
});
