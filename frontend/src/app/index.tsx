import { Redirect, router } from 'expo-router';
import { useEffect } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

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
      <View style={box(109, 165)}>
        <Wordmark s={s} />
      </View>
      <PosterText style={[box(121, 214), styles.tagline, { fontSize: 20 * s, lineHeight: 24 * s }]}>Move Together.</PosterText>
      <PosterText style={[box(65, 264), styles.title, { fontSize: 28 * s, lineHeight: 35 * s }]}>Find your people.</PosterText>
      <PosterText style={[box(77, 299), styles.subtitle, { fontSize: 28 * s, lineHeight: 35 * s }]}>Share your ride.</PosterText>
      <Animated.Image
        source={require('@assets/images/car.png')}
        style={[styles.car, { width: 160 * s, height: 160 * s }, car]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Get Started"
        onPress={() => router.replace('/login')}
        style={[styles.button, { left: 45 * s, bottom: 36 * s, width: 300 * s, height: 56 * s, paddingTop: s }]}>
        <PosterText style={[styles.buttonText, { fontSize: 20 * s, lineHeight: 25 * s }]}>Get Started→</PosterText>
      </Pressable>
    </Poster>
  );
}

const styles = StyleSheet.create({
  logo: { transform: [{ rotate: '0.61deg' }] },
  tagline: { fontFamily: fonts.tagline, color: colors.muted },
  title: { fontFamily: fonts.bold },
  subtitle: { fontFamily: fonts.boldItalic, color: colors.brown },
  car: { position: 'absolute', left: 0, top: 0 },
  button: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: colors.yellow,
  },
  buttonText: { fontFamily: fonts.bold, color: '#000000' },
});
