import DateTimePicker from '@react-native-community/datetimepicker';
import { Platform } from 'react-native';

import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';

/** `inline` is for use inside a sheet: iPhones can't reliably open a second sheet on top of the first. */
type Props = { mode: 'date' | 'time' | null; value: Date; inline?: boolean; onChange: (when: Date) => void; onClose: () => void };

/** The phone's own picker: a dialog on Android, a wheel in a sheet on iPhone. */
export function WhenPicker({ mode, value, inline, onChange, onClose }: Props) {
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
  const wheel = mode && (
    <DateTimePicker
      mode={mode}
      display="spinner"
      themeVariant="light"
      value={value}
      minimumDate={mode === 'date' ? new Date() : undefined}
      onValueChange={(_event, picked) => onChange(picked)}
    />
  );
  if (inline) return wheel;
  return (
    <Sheet title={mode === 'date' ? 'Pick a date' : 'Pick a time'} open={mode !== null} onClose={onClose}>
      {wheel}
      <Button label="Done" style={{ marginTop: 8 }} onPress={onClose} />
    </Sheet>
  );
}
