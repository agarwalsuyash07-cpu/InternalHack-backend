import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { SvgXml } from 'react-native-svg';

import { card, colors, text } from '@/theme';

const TAXI = `<svg viewBox="0 0 66 36">
<path d="M8 21h5l7-11h24l8 11 8 3v7H5v-6Z" fill="#FACC15" stroke="#0B0D12" stroke-width="2" stroke-linejoin="round"/>
<path d="m18 21 5-7h18l6 7Z" fill="#fff8d2" stroke="#0B0D12" stroke-width="1.5"/>
<path d="M32 14v7M28 10V6h10v4" fill="#FACC15" stroke="#0B0D12" stroke-width="1.5"/>
<circle cx="16" cy="30" r="5" fill="#0B0D12"/><circle cx="50" cy="30" r="5" fill="#0B0D12"/>
</svg>`;
const LENGTH = 66;

/** Shown while the search runs: Figma's taxi drives past until the rides are there. */
export function FindingRides() {
  const still = useReducedMotion();
  const [road, setRoad] = useState(0);
  const way = useSharedValue(still ? 0.5 : 0);
  useEffect(() => {
    if (!still) way.value = withRepeat(withTiming(1, { duration: 2200, easing: Easing.inOut(Easing.sin) }), -1);
  }, [still, way]);
  // In from beyond the left edge, out past the right one, so the loop has no visible jump.
  const taxi = useAnimatedStyle(() => ({ transform: [{ translateX: way.value * (road + LENGTH) - LENGTH }] }));

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Finding rides" style={styles.card}>
      <Text style={text.heading}>Finding rides…</Text>
      <Text style={text.body}>Checking your route and time window.</Text>
      <View style={styles.road} onLayout={(e) => setRoad(e.nativeEvent.layout.width)}>
        <View style={styles.line} />
        <Animated.View style={[styles.taxi, taxi]}>
          <SvgXml xml={TAXI} width={LENGTH} height={36} />
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card,
  road: { height: 64, marginTop: 14, borderWidth: 1, borderColor: colors.line, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.paper },
  line: { position: 'absolute', left: 8, right: 8, bottom: 11, borderTopWidth: 2, borderStyle: 'dashed', borderColor: '#a8a092' },
  taxi: { position: 'absolute', left: 0, bottom: 12 },
});
