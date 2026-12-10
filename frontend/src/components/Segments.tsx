import { Pressable, StyleSheet, Text, View } from 'react-native';

import { fonts } from '@/theme';

/** Choices side by side, the chosen one dark. Read-only without `onChange`. */
export function Segments({ options, value, onChange }: { options: string[]; value: number; onChange?: (index: number) => void }) {
  return (
    <View accessibilityRole="tablist" style={styles.box}>
      {options.map((label, i) => (
        <Pressable
          key={label}
          accessibilityRole="tab"
          accessibilityState={{ selected: i === value, disabled: !onChange }}
          disabled={!onChange}
          hitSlop={{ top: 6, bottom: 6 }}
          style={[styles.option, i === value && styles.on]}
          onPress={() => onChange?.(i)}>
          <Text maxFontSizeMultiplier={1.2} style={[styles.text, i === value && { color: '#ffffff' }]}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 44, flexDirection: 'row', marginHorizontal: 16, padding: 3, borderWidth: 1, borderColor: '#e4e4e7', borderRadius: 12, backgroundColor: '#ffffff' },
  option: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  on: { backgroundColor: '#0b0d12' },
  text: { fontFamily: fonts.interMedium, fontSize: 13, color: '#64748b' },
});
