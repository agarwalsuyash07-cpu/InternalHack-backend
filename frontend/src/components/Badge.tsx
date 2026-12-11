import { StyleSheet, Text, View } from 'react-native';

import type { Tone } from '@/lib/trips';
import { colors, fonts } from '@/theme';

const TONES: Record<Tone, { backgroundColor: string; color: string }> = {
  green: { backgroundColor: colors.greenTint, color: colors.green },
  yellow: { backgroundColor: colors.amberTint, color: colors.amber },
  red: { backgroundColor: colors.rustTint, color: colors.rust },
  grey: { backgroundColor: colors.divider, color: colors.slate },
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
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  text: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 },
});
