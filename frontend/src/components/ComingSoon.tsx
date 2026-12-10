import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '@/theme';

/** Stands in for screens that aren't built yet. Delete with the last of them. */
export function ComingSoon({ title }: { title: string }) {
  return (
    <View style={styles.screen}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.text}>This screen isn’t built yet.</Text>
      <Pressable accessibilityRole="button" hitSlop={12} onPress={() => router.navigate('/home')}>
        <Text style={styles.link}>Back to Home</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.white },
  title: { fontFamily: fonts.heading, fontSize: 20, color: colors.ink },
  text: { fontFamily: fonts.medium, fontSize: 13, color: colors.muted },
  link: { marginTop: 12, fontFamily: fonts.semibold, fontSize: 14, color: colors.brown },
});
