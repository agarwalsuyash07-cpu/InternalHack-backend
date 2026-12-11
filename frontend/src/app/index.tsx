import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/Icon';
import { Poster, PosterText, usePosterFrame, Wordmark } from '@/components/Poster';
import { useSession } from '@/lib/auth';
import { colors, fonts } from '@/theme';

// The car's stops along the road in Figma (390x844), one second apart.
const STOP = [0, 1, 2, 3, 4, 5];
const X = [112, 56, 38, 27, 34, 164];
const Y = [620, 531, 530, 493, 494, 496];
const SIZE = [160, 120, 100, 94, 88, 46];

export default function Splash() {
  const session = useSession();
  const { s } = usePosterFrame();
  const stop = useSharedValue(0);

  useEffect(() => {
    stop.value = withTiming(5, { duration: 5000, easing: Easing.linear });
  }, [stop]);

  const car = useAnimatedStyle(() => {
    const size = interpolate(stop.value, STOP, SIZE);
    return {
      transform: [
        { translateX: (interpolate(stop.value, STOP, X) + size / 2 - 80) * s },
        { translateY: (interpolate(stop.value, STOP, Y) + size / 2 - 80) * s },
        { scale: size / 160 },
        // Past the bend the car faces the other way.
        { scaleX: interpolate(stop.value, [4, 4.25], [1, -1], 'clamp') },
      ],
    };
  });

  if (session) return <Redirect href="/complete-profile" />;
  const box = (left: number, top: number) => ({ position: 'absolute', left: left * s, top: top * s }) as const;
  return (
    <Poster>
      <Image source={require('@assets/images/bg.jpg')} style={[box(0, -114), { width: 390 * s, height: 958 * s }]} />
      <Image
        source={require('@assets/images/logo.png')}
        style={[box(116.7, 54.7), styles.logo, { width: 135.4 * s, height: 135.4 * s }]}
      />
      <View style={[box(0, 165), { width: 390 * s }]}>
        <Wordmark s={s} />
      </View>
      <PosterText style={[box(0, 214), styles.tagline, { width: 390 * s, fontSize: 18 * s, lineHeight: 24 * s }]}>Move Together.</PosterText>
      <PosterText style={[box(0, 264), styles.title, { width: 390 * s, fontSize: 28 * s, lineHeight: 35 * s, letterSpacing: -1.1 * s }]}>Find your people.</PosterText>
      <PosterText style={[box(0, 296), styles.title, styles.subtitle, { width: 390 * s, fontSize: 28 * s, lineHeight: 35 * s, letterSpacing: -1.1 * s }]}>Share your ride.</PosterText>
      <Animated.Image
        source={require('@assets/images/car.png')}
        style={[styles.car, { width: 160 * s, height: 160 * s }, car]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Get started"
        onPress={() => router.replace('/login')}
        style={[styles.button, { left: 45 * s, bottom: 36 * s, width: 300 * s, height: 52 * s, gap: 8 * s, borderRadius: 12 * s }]}>
        <PosterText style={[styles.buttonText, { fontSize: 17 * s, lineHeight: 22 * s }]}>Get started</PosterText>
        <Icon name="arrow" size={20 * s} />
      </Pressable>
    </Poster>
  );
}

const styles = StyleSheet.create({
  logo: { transform: [{ rotate: '0.61deg' }] },
  tagline: { textAlign: 'center', fontFamily: fonts.medium, color: colors.slate },
  title: { textAlign: 'center', fontFamily: fonts.extra },
  subtitle: { color: colors.rust },
  car: { position: 'absolute', left: 0, top: 0 },
  button: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.taxiEdge,
    backgroundColor: colors.taxi,
  },
  buttonText: { fontFamily: fonts.bold },
});
