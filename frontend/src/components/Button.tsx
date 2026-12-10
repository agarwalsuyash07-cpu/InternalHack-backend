import { ActivityIndicator, Pressable, type StyleProp, StyleSheet, Text, type TextStyle, type ViewStyle } from 'react-native';

import { fonts } from '@/theme';

const LOOK = {
  yellow: { backgroundColor: '#facc15', color: '#0b0d12' },
  green: { backgroundColor: '#d9e6dc', color: '#4a6b53' },
  plain: { backgroundColor: '#ffffff', color: '#0b0d12' },
  red: { backgroundColor: '#a8382b', color: '#ffffff' },
};

type Props = { label: string; onPress?: () => void; look?: keyof typeof LOOK; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; textStyle?: StyleProp<TextStyle> };

/** The wide button at the bottom of a screen or sheet. Without `onPress` it only states something. */
export function Button({ label, onPress, look = 'yellow', busy, disabled, style, textStyle }: Props) {
  const { backgroundColor, color } = LOOK[look];
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={!onPress || disabled || busy}
      style={({ pressed }) => [styles.button, { backgroundColor }, look === 'plain' && styles.plain, (pressed || disabled) && styles.dim, style]}
      onPress={onPress}>
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.text, { color }, textStyle]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  plain: { borderWidth: 1, borderColor: '#e4e4e7' },
  dim: { opacity: 0.6 },
  text: { fontFamily: fonts.interBold, fontSize: 15, textAlign: 'center' },
});
