import { ActivityIndicator, Pressable, type StyleProp, StyleSheet, Text, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/Icon';
import { colors, fonts } from '@/theme';

const LOOK = {
  yellow: { backgroundColor: colors.taxi, borderColor: colors.taxiEdge, color: colors.ink },
  plain: { backgroundColor: colors.white, borderColor: colors.line, color: colors.ink },
  green: { backgroundColor: colors.greenTint, borderColor: colors.greenTint, color: colors.green },
  red: { backgroundColor: colors.rust, borderColor: colors.rust, color: colors.white },
};

type Props = {
  label: string;
  onPress?: () => void;
  look?: keyof typeof LOOK;
  /** Sits after the label; `iconFirst` puts it before. */
  icon?: IconName;
  iconFirst?: boolean;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** Every button with words on it. Without `onPress` it only states something. */
export function Button({ label, onPress, look = 'yellow', icon, iconFirst, busy, disabled, style }: Props) {
  const { color, ...box } = LOOK[look];
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={!onPress || disabled || busy}
      style={({ pressed }) => [styles.button, box, iconFirst && styles.iconFirst, pressed && styles.pressed, disabled && styles.off, style]}
      onPress={onPress}>
      {busy ? (
        <ActivityIndicator color={color} />
      ) : (
        <>
          <Text style={[styles.text, { color }]}>{label}</Text>
          {icon && <Icon name={icon} size={19} color={color} />}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, borderWidth: 1, borderRadius: 12 },
  iconFirst: { flexDirection: 'row-reverse' },
  pressed: { opacity: 0.8 },
  off: { opacity: 0.6 },
  text: { flexShrink: 1, fontFamily: fonts.bold, fontSize: 15, lineHeight: 20, textAlign: 'center' },
});
