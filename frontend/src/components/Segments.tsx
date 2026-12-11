import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '@/theme';

/** Choices side by side. Read-only without `onChange`. */
export function Segments({ options, value, onChange }: { options: string[]; value: number; onChange?: (index: number) => void }) {
  return (
    <View accessibilityRole="tablist" style={styles.box}>
      {options.map((label, i) => (
        <Pressable
          key={label}
          accessibilityRole="tab"
          accessibilityState={{ selected: i === value, disabled: !onChange }}
          disabled={!onChange}
          hitSlop={{ top: 4, bottom: 4 }}
          style={[styles.option, i === value && styles.on]}
          onPress={() => onChange?.(i)}>
          <Text maxFontSizeMultiplier={1.2} style={[styles.text, i === value && styles.textOn]}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 46, flexDirection: 'row', padding: 4, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.white },
  option: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  on: { backgroundColor: colors.tint },
  text: { fontFamily: fonts.medium, fontSize: 14, color: colors.muted },
  textOn: { fontFamily: fonts.bold, color: colors.tintInk },
});
