import Slider from '@react-native-community/slider';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';

/** Figma's track, with the phone's own slider lying invisible on top for touch and screen readers. */
export function FlexSlider({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  const percent = (value / 60) * 100;
  return (
    <View style={styles.box}>
      <View style={styles.track} />
      <View style={styles.range}>
        <View style={[styles.fill, { right: `${100 - percent}%` }]} />
        <View style={[styles.thumb, { left: `${percent}%` }]} />
        <Slider
          accessibilityLabel="Time flexibility in minutes"
          style={styles.touch}
          minimumValue={0}
          maximumValue={60}
          step={5}
          tapToSeek
          value={value}
          onValueChange={onChange}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 44 },
  track: { position: 'absolute', top: 19.5, left: 0, right: 0, height: 5, borderRadius: 2.5, backgroundColor: colors.track },
  // Where the middle of the thumb can be.
  range: { flex: 1, marginHorizontal: 10 },
  fill: { position: 'absolute', top: 19.5, left: -10, height: 5, borderRadius: 2.5, backgroundColor: colors.orange },
  thumb: {
    position: 'absolute',
    top: 12,
    width: 20,
    height: 20,
    marginLeft: -10,
    borderWidth: 2,
    borderColor: colors.white,
    borderRadius: 10,
    backgroundColor: colors.orange,
    boxShadow: `0px 0px 0px 1px ${colors.orangeEdge}, 0px 1px 3px #32221555`,
  },
  // iOS ignores touches below 1% opacity.
  touch: { position: 'absolute', top: 0, left: -12, right: -12, height: 44, opacity: 0.02 },
});
