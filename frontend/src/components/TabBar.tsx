import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { colors, fonts } from '@/theme';

const TABS = {
  home: { label: 'Home', icon: 'home' },
  trips: { label: 'My trips', icon: 'car' },
  alerts: { label: 'Alerts', icon: 'bell' },
  settings: { label: 'Settings', icon: 'gear' },
} as const;

export function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const { bottom } = useSafeAreaInsets();
  const current = state.routes[state.index].name;
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(bottom, 14) }]}>
      {current !== 'home' && <View style={styles.line} />}
      {state.routes.map(({ key, name }) => {
        const { label, icon } = TABS[name as keyof typeof TABS];
        const active = name === current;
        const color = active ? colors.brown : colors.muted;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={styles.tab}
            onPress={() => navigateToTab(key)}>
            <Icon name={icon} size={20} color={color} />
            <Text maxFontSizeMultiplier={1.2} style={[styles.label, { color }]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', paddingLeft: 2, paddingRight: 16, backgroundColor: colors.white },
  line: { position: 'absolute', top: 0, left: 19, right: 31, height: 1, backgroundColor: colors.line },
  tab: { flex: 1, alignItems: 'center', paddingTop: 11 },
  label: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 15, letterSpacing: 0.48 },
});
