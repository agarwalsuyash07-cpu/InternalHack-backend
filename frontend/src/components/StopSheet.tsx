import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { Sheet } from '@/components/Sheet';
import { SheetOption } from '@/components/SheetOption';
import { HUBS, searchStops, type Stop, VIT_POINTS } from '@/lib/journey';
import { usePlaces } from '@/lib/places';
import { colors, fonts } from '@/theme';

const KNOWN = [...VIT_POINTS, ...HUBS];

type Props = { open: boolean; value: Stop; onClose: () => void; onPick: (stop: Stop) => void };

/** Search over the places the backend knows. The built-in ones still work without a connection. */
export function StopSheet({ open, value, onClose, onPick }: Props) {
  const [typed, setTyped] = useState('');
  const places = usePlaces(open);

  useEffect(() => {
    if (open) setTyped('');
  }, [open]);

  const known = new Set(KNOWN.map((s) => s.cluster));
  const others = places
    .filter((p) => !known.has(p.cluster_key))
    .map((p) => ({ cluster: p.cluster_key, chip: p.cluster_key, name: p.label }));
  const found = searchStops([...KNOWN, ...others], typed);
  return (
    <Sheet open={open} onClose={onClose}>
      <TextInput
        accessibilityLabel="Search places"
        style={styles.input}
        value={typed}
        onChangeText={setTyped}
        placeholder="Search a station or airport"
        placeholderTextColor={colors.placeholder}
        autoCorrect={false}
      />
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
        {found.map((stop) => (
          <SheetOption
            key={stop.cluster + stop.name}
            label={stop.point ? `VIT ${stop.name}` : stop.name}
            chosen={stop.cluster === value.cluster && stop.name === value.name}
            onPress={() => {
              onPick(stop);
              onClose();
            }}
          />
        ))}
        {found.length === 0 && <Text style={styles.none}>No place matches “{typed.trim()}”.</Text>}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  input: {
    height: 48,
    marginBottom: 8,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#dfdbd2',
    borderRadius: 12,
    fontFamily: fonts.label,
    fontSize: 16,
    color: colors.ink,
  },
  list: { flexGrow: 0 },
  none: { paddingVertical: 16, fontFamily: fonts.medium, fontSize: 14, color: colors.muted },
});
