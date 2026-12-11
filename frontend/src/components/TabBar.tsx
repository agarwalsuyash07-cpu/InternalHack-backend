import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAlerts } from '@/components/AlertsProvider';
import { Icon } from '@/components/Icon';
import { colors, fonts } from '@/theme';

const TABS = {
  home: { label: 'Home', icon: 'home' },
  trips: { label: 'My Trips', icon: 'trips' },
  alerts: { label: 'Alerts', icon: 'bell' },
  settings: { label: 'Settings', icon: 'settings' },
} as const;

export function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const { bottom } = useSafeAreaInsets();
  const unread = useAlerts().alerts?.some((a) => !a.read);
  const current = state.routes[state.index].name;
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(bottom, 4) }]}>
      {state.routes.map(({ key, name }) => {
        const { label, icon } = TABS[name as keyof typeof TABS];
        const active = name === current;
        const color = active ? colors.tintInk : colors.muted;
        const dot = name === 'alerts' && unread;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityLabel={dot ? 'Alerts, new' : label}
            accessibilityState={{ selected: active }}
            style={styles.tab}
            onPress={() => navigateToTab(key)}>
            <View style={[styles.pill, active && styles.pillActive]}>
              <Icon name={icon} size={19} color={color} />
              {dot && <View style={styles.dot} />}
            </View>
            <Text maxFontSizeMultiplier={1.2} style={[styles.label, active && styles.labelActive, { color }]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', paddingTop: 4, paddingHorizontal: 8, borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  tab: { flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: 2 },
  pill: { width: 40, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  pillActive: { backgroundColor: colors.tint },
  dot: { position: 'absolute', top: 0, right: 8, width: 10, height: 10, borderWidth: 1.5, borderColor: colors.white, borderRadius: 5, backgroundColor: colors.rust },
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 18 },
  labelActive: { fontFamily: fonts.bold },
});
