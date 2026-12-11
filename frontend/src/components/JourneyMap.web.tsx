import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';

/** The browser preview has no Apple or Google map, only its frame. */
export const JourneyMap = (_props: object) => <View style={styles.box} />;

const styles = StyleSheet.create({
  box: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.divider },
});
