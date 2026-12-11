import { Pressable, StyleSheet, Text } from 'react-native';

import { Icon } from '@/components/Icon';
import { colors, fonts } from '@/theme';

/** One choice in a bottom sheet, ticked when chosen. */
export function SheetOption({ label, chosen, onPress }: { label: string; chosen: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosen }} style={styles.option} onPress={onPress}>
      <Text style={[styles.text, chosen && styles.chosen]}>{label}</Text>
      {chosen && <Icon name="check" size={18} color={colors.tintInk} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { flex: 1, fontFamily: fonts.medium, fontSize: 15, lineHeight: 20, color: colors.ink },
  chosen: { fontFamily: fonts.bold, color: colors.tintInk },
});
