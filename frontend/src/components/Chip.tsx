import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { colors, fonts } from '@/theme';

type Props = {
  label: string;
  chosen?: boolean;
  icon?: IconName;
  /** Opens something instead of being a choice. */
  dashed?: boolean;
  /** One of a set where exactly one is on. */
  radio?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress: () => void;
};

/** Small choice in a row. The box is small, the touch area is the full 44. */
export function Chip({ label, chosen = false, icon, dashed, radio, disabled, accessibilityLabel, accessibilityHint, onPress }: Props) {
  const color = chosen ? colors.tintInk : colors.muted;
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'button'}
      accessibilityState={radio ? { checked: chosen, disabled } : { selected: chosen, disabled }}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      disabled={disabled}
      style={({ pressed }) => [styles.touch, pressed && styles.pressed, disabled && !chosen && styles.off]}
      onPress={onPress}>
      <View style={[styles.box, chosen && styles.chosen, dashed && styles.dashed]}>
        {icon && <Icon name={icon} size={15} color={color} />}
        <Text maxFontSizeMultiplier={1.2} style={[styles.text, { color }]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  touch: { height: 44, minWidth: 44, justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  off: { opacity: 0.45 },
  box: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 9, borderWidth: 1, borderColor: colors.line, borderRadius: 6, backgroundColor: colors.white },
  chosen: { borderColor: colors.tintEdge, backgroundColor: colors.tint },
  dashed: { paddingHorizontal: 7, borderStyle: 'dashed', borderColor: '#c8c5c0' },
  text: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 18 },
});
