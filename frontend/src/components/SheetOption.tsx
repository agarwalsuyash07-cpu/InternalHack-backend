import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, fonts } from '@/theme';

/** One choice in a bottom sheet. */
export function SheetOption({ label, chosen, onPress }: { label: string; chosen: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosen }} style={styles.option} onPress={onPress}>
      <Text style={[styles.text, chosen && styles.chosen]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  option: { minHeight: 48, justifyContent: 'center' },
  text: { fontFamily: fonts.medium, fontSize: 16, color: colors.stoneDark },
  chosen: { fontFamily: fonts.heading, color: colors.brown },
});
