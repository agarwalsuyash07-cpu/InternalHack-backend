import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { GoogleIcon } from '@/components/GoogleIcon';
import { Poster, PosterText, usePosterFrame, Wordmark } from '@/components/Poster';
import { signInWithGoogle, useSession } from '@/lib/auth';
import { colors, fonts } from '@/theme';

/** Fades in while sliding from the element's place in the first login frame. */
function useSlide(enter: SharedValue<number>, dx: number, dy: number) {
  return useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateX: (1 - enter.value) * dx }, { translateY: (1 - enter.value) * dy }],
  }));
}

export default function Login() {
  const session = useSession();
  const { s } = usePosterFrame();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const enter = useSharedValue(0);
  const rock = useSharedValue(0);
  const press = useSharedValue(1);

  useEffect(() => {
    enter.value = withDelay(150, withTiming(1, { duration: 1500, easing: Easing.bezier(0.42, 0, 1, 1) }));
    rock.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.bezier(0.42, 0, 0.58, 1) }), -1, true);
  }, [enter, rock]);

  const wordmark = useSlide(enter, -10 * s, 0);
  const tagline = useSlide(enter, 0, 12 * s);
  const logo = useSlide(enter, -23 * s, 0);
  const card = useSlide(enter, 0, 100 * s);
  const heading = useSlide(enter, 0, 86 * s);
  const form = useSlide(enter, 0, 95 * s);
  const background = useAnimatedStyle(() => ({
    left: (enter.value - 1) * 15 * s,
    top: (-151 + enter.value * 37) * s,
    width: (420 - enter.value * 30) * s,
    height: (1032 - enter.value * 74) * s,
  }));
  const rocking = useAnimatedStyle(() => ({
    transform: [
      { translateX: rock.value * 1.2 * s },
      { translateY: rock.value * 1.2 * s },
      { rotate: `${0.61 + rock.value * 1.02}deg` },
    ],
  }));
  const pressing = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));
  const pressTo = (scale: number) => {
    press.value = withTiming(scale, { duration: 100, easing: Easing.out(Easing.ease) });
  };

  async function signIn() {
    setBusy(true);
    setError('');
    try {
      setError((await signInWithGoogle()) ?? '');
    } catch {
      setError('Could not reach Google. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (session) return <Redirect href="/complete-profile" />;
  const at = (left: number, top: number) => ({ position: 'absolute', left: left * s, top: top * s }) as const;
  // The card hangs from the bottom edge so it stays whole on short phones.
  const low = (left: number, top: number, width: number, height: number) =>
    ({ position: 'absolute', left: left * s, bottom: (844 - top - height) * s, width: width * s, height: height * s }) as const;
  return (
    <Poster>
      <Animated.Image source={require('@assets/images/bg.jpg')} style={[styles.background, background]} />
      <Animated.View style={[at(116.7, 53.7), logo]}>
        <Animated.Image
          source={require('@assets/images/logo.png')}
          style={[{ width: 135.4 * s, height: 135.4 * s }, rocking]}
        />
      </Animated.View>
      <Animated.View style={[at(0, 165), { width: 390 * s }, wordmark]}>
        <Wordmark s={s} />
      </Animated.View>
      <Animated.View style={[at(0, 214), { width: 390 * s }, tagline]}>
        <PosterText style={[styles.tagline, { fontSize: 18 * s, lineHeight: 24 * s }]}>Move Together.</PosterText>
      </Animated.View>
      <Animated.View style={[at(127, 250), styles.badge, { width: 136 * s, height: 26 * s, borderRadius: 6 * s }, tagline]}>
        <PosterText style={[styles.badgeText, { fontSize: 13 * s, lineHeight: 17 * s }]}>
          VIT Campus Pool
        </PosterText>
      </Animated.View>

      <Animated.View style={[low(24, 563, 342, 266), card]}>
        <View style={[styles.card, { borderRadius: 20 * s }]} />
      </Animated.View>
      <Animated.View style={[low(24, 584, 342, 64), heading]}>
        <PosterText style={[styles.title, { fontSize: 28 * s, lineHeight: 35 * s, letterSpacing: -1.1 * s }]}>Find your people.</PosterText>
        <PosterText style={[styles.title, styles.subtitle, { top: 31 * s, fontSize: 28 * s, lineHeight: 35 * s, letterSpacing: -1.1 * s }]}>
          Share your ride.
        </PosterText>
      </Animated.View>

      <Animated.View style={[low(45, 671, 300, 153), form]}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={signIn}
          onPressIn={() => pressTo(0.96)}
          onPressOut={() => pressTo(1)}>
          <Animated.View style={[styles.google, { height: 50 * s, gap: 11 * s, borderRadius: 12 * s }, pressing]}>
            <GoogleIcon size={20 * s} />
            <PosterText style={[styles.googleText, { fontSize: 16 * s, lineHeight: 20 * s }]}>Sign in with Google</PosterText>
          </Animated.View>
        </Pressable>
        <View style={[styles.hint, { top: 73 * s, height: 40 * s, borderRadius: 12 * s }]}>
          <Image
            source={require('@assets/images/shield.png')}
            style={{ width: 20 * s, height: 20 * s }}
          />
          <PosterText style={[styles.hintText, { marginLeft: 6 * s, fontSize: 13 * s, lineHeight: 16 * s }]}>
            Use your official <Text style={styles.strong}>@vitstudent.ac.in</Text> email
          </PosterText>
        </View>
        <PosterText
          accessibilityLiveRegion="polite"
          numberOfLines={2}
          style={[styles.error, { top: 118 * s, fontSize: 12 * s, lineHeight: 16 * s }]}>
          {error}
        </PosterText>
      </Animated.View>
    </Poster>
  );
}

const styles = StyleSheet.create({
  background: { position: 'absolute' },
  tagline: { textAlign: 'center', fontFamily: fonts.medium, color: colors.slate },
  badge: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.tintEdge, backgroundColor: colors.tint },
  badgeText: { fontFamily: fonts.semibold, color: colors.tintInk },
  card: { flex: 1, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fffffff2', boxShadow: '0px 8px 24px #42321c1f' },
  title: { textAlign: 'center', fontFamily: fonts.extra },
  subtitle: { position: 'absolute', left: 0, right: 0, color: colors.rust },
  google: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  googleText: { fontFamily: fonts.bold },
  hint: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.tileEdge,
    backgroundColor: colors.tile,
  },
  hintText: { flexShrink: 1, fontFamily: fonts.regular, color: colors.tintInk },
  strong: { fontFamily: fonts.bold },
  error: { position: 'absolute', left: 0, right: 0, textAlign: 'center', fontFamily: fonts.medium, color: colors.rust },
});
