import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { fonts } from '@/theme';

/** Back arrow, centred title, and room for a badge on the right. */
export function BackHeader({ title, font = fonts.interBold, children }: { title: string; font?: string; children?: ReactNode }) {
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={14}
        style={styles.back}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))}>
        <Text style={styles.arrow}>←</Text>
      </Pressable>
      <Text accessibilityRole="header" style={[styles.title, { fontFamily: font }]}>
        {title}
      </Text>
      <View style={styles.right}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { height: 43, paddingTop: 18, alignItems: 'center' },
  back: { position: 'absolute', top: 0, left: 20, zIndex: 1 },
  arrow: { fontFamily: fonts.inter, fontSize: 18, lineHeight: 22, color: '#000000' },
  title: { fontSize: 16, lineHeight: 19, color: '#0b0d12' },
  right: { position: 'absolute', top: -2, right: 13 },
});
