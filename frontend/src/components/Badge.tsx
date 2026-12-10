import { StyleSheet, Text, View } from 'react-native';

import type { Tone } from '@/lib/trips';
import { fonts } from '@/theme';

export const TONES: Record<Tone, { backgroundColor: string; color: string }> = {
  green: { backgroundColor: '#d9e6dc', color: '#4a6b53' },
  yellow: { backgroundColor: '#fef3c7', color: '#b45309' },
  red: { backgroundColor: '#f5dfdc', color: '#a8382b' },
  grey: { backgroundColor: '#e2e8f0', color: '#64748b' },
};

export function Badge({ label, tone }: { label: string; tone: Tone }) {
  const { backgroundColor, color } = TONES[tone];
  return (
    <View style={[styles.badge, { backgroundColor }]}>
      <Text maxFontSizeMultiplier={1.2} style={[styles.text, { color }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { minWidth: 80, height: 26, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
  text: { fontFamily: fonts.interMedium, fontSize: 12 },
});
