import { StyleSheet, Text, View } from 'react-native';

import { initials } from '@/lib/trips';
import { colors, fonts } from '@/theme';

/** Initials in a circle. Hosts stand out in peach. */
export function Avatar({ name, size = 44, host }: { name: string; size?: number; host?: boolean }) {
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }, host && styles.host]}>
      <Text allowFontScaling={false} style={[styles.text, host && styles.hostText]}>
        {initials(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.divider },
  host: { borderColor: colors.tintEdge, backgroundColor: colors.tint },
  text: { fontFamily: fonts.bold, fontSize: 14, color: colors.slate },
  hostText: { color: colors.tintInk },
});
