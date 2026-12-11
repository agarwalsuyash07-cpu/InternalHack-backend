import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { colors } from '@/theme';

/** The white circle in a corner: alerts, back, close. `dot` marks something unread. */
export function RoundButton({ icon, label, dot, onPress }: { icon: IconName; label: string; dot?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.circle, pressed && styles.pressed]} onPress={onPress}>
      <Icon name={icon} size={20} />
      {dot && <View style={styles.dot} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  circle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 22, backgroundColor: colors.white },
  pressed: { backgroundColor: colors.paper },
  dot: { position: 'absolute', top: 6, right: 6, width: 12, height: 12, borderWidth: 2, borderColor: colors.white, borderRadius: 6, backgroundColor: colors.rust },
});
