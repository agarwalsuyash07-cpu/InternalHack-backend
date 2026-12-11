import type { ReactNode } from 'react';
import { Pressable, type StyleProp, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { colors, fonts } from '@/theme';

type Props = {
  icon: IconName;
  iconColor?: string;
  label?: string;
  value?: string;
  /** Grey value: nothing chosen yet. */
  empty?: boolean;
  chevron?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  /** A text input in place of `value`, styled with `fieldText.input`. */
  children?: ReactNode;
};

/** The off-white box a person fills in: icon, small label, value. */
export function Field({ icon, iconColor = colors.muted, label, value, empty, chevron, accessibilityLabel, style, onPress, children }: Props) {
  const inside = (
    <>
      <Icon name={icon} size={19} color={iconColor} />
      <View style={styles.grow}>
        {label && <Text style={styles.label}>{label}</Text>}
        {children ?? (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[fieldText.value, empty && { color: colors.muted }]}>
            {value}
          </Text>
        )}
      </View>
      {chevron && <Icon name="chevron" size={14} color={colors.muted} />}
    </>
  );
  // A disabled button around a text input would mark the input as disabled for screen readers.
  if (!onPress) return <View style={[styles.box, style]}>{inside}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.box, pressed && styles.pressed, style]}
      onPress={onPress}>
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 5, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  pressed: { borderColor: colors.tintEdge, backgroundColor: colors.tint },
  grow: { flex: 1 },
  label: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 16, letterSpacing: 0.35, color: colors.muted },
});

const value = { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink } as const;
export const fieldText = StyleSheet.create({
  value: { ...value, lineHeight: 20 },
  // A line height would push typed text off centre on iPhones.
  input: { ...value, height: 24, padding: 0 },
});
