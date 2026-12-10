import Slider from '@react-native-community/slider';
import { StyleSheet, Text, View } from 'react-native';

import { colors, fonts } from '@/theme';

const STOPS = [0, 15, 30, 45, 60];
const DOTS = [0, 7.5, 15, 22.5, 30, 37.5, 45, 52.5, 60];
const at = (minutes: number) => `${(minutes / 60) * 100}%` as const;

/** Figma's track, with the phone's own slider lying invisible on top for touch and screen readers. */
export function FlexSlider({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  return (
    <View style={styles.box}>
      <View style={styles.track} />
      <View style={[styles.track, { right: undefined, width: at(value), backgroundColor: colors.yellow }]} />
      {DOTS.map((m) => (
        <View key={m} style={[styles.dot, { left: at(m) }, m <= value && { backgroundColor: '#d9a54c' }]} />
      ))}
      <View style={[styles.thumb, { left: at(value) }]} />
      {STOPS.map((m) => (
        <Text key={m} maxFontSizeMultiplier={1.2} style={[styles.label, { left: at(m) }]}>
          ± {m}
        </Text>
      ))}
      <Slider
        accessibilityLabel="Time flexibility in minutes"
        style={styles.touch}
        minimumValue={0}
        maximumValue={60}
        step={15}
        tapToSeek
        value={value}
        onValueChange={onChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 40, marginLeft: 7, marginRight: 5 },
  track: { position: 'absolute', top: 8, left: 0, right: 0, height: 4, backgroundColor: '#ddd8ce' },
  dot: { position: 'absolute', top: 7, width: 6, height: 6, marginLeft: -3, borderRadius: 3, backgroundColor: '#c4bfb5' },
  thumb: {
    position: 'absolute',
    top: 0,
    width: 20,
    height: 20,
    marginLeft: -10,
    borderWidth: 2,
    borderColor: '#d9a54c',
    borderRadius: 10,
    backgroundColor: colors.yellow,
    boxShadow: '0px 2px 4px #0000001f',
  },
  label: {
    position: 'absolute',
    top: 27,
    width: 40,
    marginLeft: -20,
    textAlign: 'center',
    fontFamily: fonts.label,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.36,
    color: colors.muted,
  },
  // iOS ignores touches below 1% opacity.
  touch: { position: 'absolute', top: -10, left: -12, right: -12, height: 40, opacity: 0.02 },
});
