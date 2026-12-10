import { Pressable, StyleSheet, Text, View } from 'react-native';

import { fonts } from '@/theme';

type Props = { label: string; value: number; min: number; max: number; big?: boolean; onChange: (value: number) => void };

/** − 1 +. `big` is the one on Host a trip. */
export function Stepper({ label, value, min, max, big, onChange }: Props) {
  const size = big ? 24 : 18;
  const step = (by: number, sign: string, name: string) => {
    const next = value + by;
    const off = next < min || next > max;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} ${label}`}
        accessibilityState={{ disabled: off }}
        disabled={off}
        hitSlop={{ top: 13, bottom: 13, left: 13, right: 13 }}
        style={[styles.box, { width: size, height: size }, big && styles.bigBox, off && { opacity: 0.4 }]}
        onPress={() => onChange(next)}>
        <Text allowFontScaling={false} style={[styles.sign, big && styles.bigSign]}>
          {sign}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={[styles.row, { width: big ? 87 : 90 }]}>
      {step(-1, '-', 'Less')}
      <Text accessibilityLabel={`${label}: ${value}`} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.2} style={[styles.value, big && styles.bigValue]}>
        {value}
      </Text>
      {step(1, '+', 'More')}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  box: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 5, backgroundColor: '#ffffff' },
  bigBox: { borderColor: '#dfdbd2', borderRadius: 6, backgroundColor: '#faf8f5' },
  sign: { fontFamily: fonts.inter, fontSize: 12, lineHeight: 15, color: '#000000' },
  bigSign: { fontFamily: fonts.label, fontSize: 14, lineHeight: 18, color: '#1e1e24' },
  value: { fontFamily: fonts.inter, fontSize: 12, color: '#000000' },
  bigValue: { fontFamily: fonts.semibold, fontSize: 15, color: '#1e1e24' },
});
