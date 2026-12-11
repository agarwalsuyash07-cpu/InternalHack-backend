import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { colors, fonts } from '@/theme';

type Props = { label: string; value: number; min: number; max: number; onChange: (value: number) => void };

/** − 1 +. */
export function Stepper({ label, value, min, max, onChange }: Props) {
  const step = (by: number, icon: 'minus' | 'plus', name: string) => {
    const next = value + by;
    const off = next < min || next > max;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} ${label}`}
        accessibilityState={{ disabled: off }}
        disabled={off}
        hitSlop={5}
        style={({ pressed }) => [styles.box, pressed && styles.pressed, off && styles.off]}
        onPress={() => onChange(next)}>
        <Icon name={icon} size={18} />
      </Pressable>
    );
  };
  return (
    <View style={styles.row}>
      {step(-1, 'minus', 'Less')}
      <Text accessibilityLabel={`${label}: ${value}`} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.2} style={styles.value}>
        {value}
      </Text>
      {step(1, 'plus', 'More')}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  box: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.white },
  pressed: { backgroundColor: colors.paper },
  off: { opacity: 0.4 },
  value: { minWidth: 26, textAlign: 'center', fontFamily: fonts.bold, fontSize: 15, color: colors.ink },
});
