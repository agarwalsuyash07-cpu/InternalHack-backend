import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { Field, fieldText } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { SheetOption } from '@/components/SheetOption';
import { HUBS, searchStops, type Stop, stopName, VIT_POINTS } from '@/lib/journey';
import { usePlaces } from '@/lib/places';
import { colors, text } from '@/theme';

const KNOWN = [...VIT_POINTS, ...HUBS];

type Props = { open: boolean; title: string; value: Stop; onClose: () => void; onPick: (stop: Stop) => void };

/** Search over the places the backend knows. The built-in ones still work without a connection. */
export function StopSheet({ open, title, value, onClose, onPick }: Props) {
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
    <Sheet title={title} open={open} onClose={onClose}>
      <Field icon="search">
        <TextInput
          accessibilityLabel="Search places"
          style={fieldText.input}
          value={typed}
          onChangeText={setTyped}
          placeholder="Search a station or airport"
          placeholderTextColor={colors.muted}
          autoCorrect={false}
        />
      </Field>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
        {found.map((stop) => (
          <SheetOption
            key={stop.cluster + stop.name}
            label={stopName(stop)}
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
  list: { flexGrow: 0, marginTop: 8 },
  none: { ...text.body, paddingVertical: 16 },
});
