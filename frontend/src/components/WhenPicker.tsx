import DateTimePicker from '@react-native-community/datetimepicker';
import { Platform, Pressable, StyleSheet, Text } from 'react-native';

import { Sheet } from '@/components/Sheet';
import { colors, fonts } from '@/theme';

type Props = { mode: 'date' | 'time' | null; value: Date; onChange: (when: Date) => void; onClose: () => void };

/** The phone's own picker: a dialog on Android, a wheel in a sheet on iPhone. */
export function WhenPicker({ mode, value, onChange, onClose }: Props) {
  if (Platform.OS === 'android') {
    if (!mode) return null;
    return (
      <DateTimePicker
        mode={mode}
        value={value}
        minimumDate={mode === 'date' ? new Date() : undefined}
        onValueChange={(_event, picked) => {
          onClose();
          onChange(picked);
        }}
        onDismiss={onClose}
      />
    );
  }
  return (
    <Sheet open={mode !== null} onClose={onClose}>
      {mode && (
        <DateTimePicker
          mode={mode}
          display="spinner"
          themeVariant="light"
          value={value}
          minimumDate={mode === 'date' ? new Date() : undefined}
          onValueChange={(_event, picked) => onChange(picked)}
        />
      )}
      <Pressable accessibilityRole="button" style={styles.done} onPress={onClose}>
        <Text style={styles.doneText}>Done</Text>
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  done: { height: 48, marginTop: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: colors.yellow },
  doneText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
});
