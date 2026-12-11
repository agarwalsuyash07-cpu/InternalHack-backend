import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RoundButton } from '@/components/RoundButton';
import { text } from '@/theme';

type Props = { title: string; subtitle?: string; back?: boolean; children?: ReactNode };

/** Top of a screen. Tabs have a large title; screens opened from them have a back button. `children` sit on the right. */
export function ScreenHeader({ title, subtitle, back, children }: Props) {
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: top + 12 }]}>
      {back && <RoundButton icon="back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />}
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={back ? text.heading : text.title}>
          {title}
        </Text>
        {subtitle && <Text style={text.body}>{subtitle}</Text>}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingBottom: 12 },
  grow: { flex: 1 },
});
