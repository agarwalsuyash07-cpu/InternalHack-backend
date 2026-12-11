import { type ReactNode } from 'react';
import { StyleSheet, Text, type TextProps, useWindowDimensions, View } from 'react-native';

import { colors, fonts } from '@/theme';

/** Scale and left edge that make the 390x844 Figma frame fill this phone. Centred crop, like the artwork. */
export function usePosterFrame() {
  const { width, height } = useWindowDimensions();
  const s = Math.max(width / 390, height / 844);
  return { s, left: (width - 390 * s) / 2 };
}

/** Full-screen artwork of the splash and login screens. Children use Figma px times `s`. */
export function Poster({ children }: { children: ReactNode }) {
  const { s, left } = usePosterFrame();
  return (
    <View style={styles.screen}>
      <View style={[styles.frame, { left, width: 390 * s }]}>{children}</View>
    </View>
  );
}

/** The frame scales its text itself, so the phone's text size must not scale it twice. */
export function PosterText({ style, ...props }: TextProps) {
  return <Text {...props} allowFontScaling={false} style={[styles.text, style]} />;
}

export function Wordmark({ s }: { s: number }) {
  return (
    <PosterText accessibilityRole="header" style={{ textAlign: 'center', fontFamily: fonts.extra, fontSize: 44 * s, lineHeight: 49 * s, letterSpacing: -3.3 * s }}>
      Trovio<Text style={{ color: colors.rust }}>.</Text>
    </PosterText>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden', backgroundColor: colors.white },
  frame: { position: 'absolute', top: 0, bottom: 0 },
  text: { color: colors.ink, includeFontPadding: false },
});
