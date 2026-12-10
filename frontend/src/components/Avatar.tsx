import { StyleSheet, Text, View } from 'react-native';

import { initials } from '@/lib/trips';
import { fonts } from '@/theme';

export function Avatar({ name, size, color }: { name: string; size: number; color: string }) {
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}>
      <Text allowFontScaling={false} style={[styles.text, { fontSize: size > 40 ? 14 : 12 }]}>
        {initials(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  text: { fontFamily: fonts.interBold, color: '#ffffff' },
});
