import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FlexSlider } from '@/components/FlexSlider';
import { Icon } from '@/components/Icon';
import { JourneyMap } from '@/components/JourneyMap';
import { StopSheet } from '@/components/StopSheet';
import { WhenPicker } from '@/components/WhenPicker';
import { dateLabel, type Ends, HUBS, nextSlot, pickEnd, type RideRequest, START, type Stop, timeLabel, VIT_POINTS } from '@/lib/journey';
import { colors, fonts } from '@/theme';

export default function Home() {
  const { top } = useSafeAreaInsets();
  const [ends, setEnds] = useState<Ends>(START);
  const [when, setWhen] = useState(() => nextSlot(new Date()));
  const [flex, setFlex] = useState(30);
  const [searching, setSearching] = useState<'from' | 'to'>('from');
  const [searchOpen, setSearchOpen] = useState(false);
  const [picking, setPicking] = useState<'date' | 'time' | null>(null);
  const [error, setError] = useState('');

  const search = (side: 'from' | 'to') => {
    setSearching(side);
    setSearchOpen(true);
  };
  const pick = (side: 'from' | 'to', stop: Stop) => setEnds(pickEnd(ends, side, stop));

  function go(pathname: '/results' | '/host') {
    if (when < new Date()) return setError('Pick a time later than now.');
    setError('');
    const request: RideRequest = { ends, when, flex };
    router.push({ pathname, params: { q: JSON.stringify(request) } });
  }

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: Math.max(top + 4, 24) }]} showsVerticalScrollIndicator={false}>
        <View style={styles.pill}>
          <Text style={styles.pillText}>VIT EXCLUSIVE</Text>
        </View>

        <View style={styles.header}>
          <Image source={require('@assets/images/mark.png')} style={styles.mark} />
          <View style={styles.brand}>
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.2} style={styles.logo}>
              TROVIO<Text style={{ color: colors.red }}>.</Text>
            </Text>
            <Text maxFontSizeMultiplier={1.2} style={styles.tagline}>
              Move Together.
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Alerts" hitSlop={8} onPress={() => router.navigate('/alerts')}>
            <Icon name="bellRing" size={22} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Settings" hitSlop={8} onPress={() => router.navigate('/settings')}>
            <Icon name="badge" size={35} color="#f2c94c" />
          </Pressable>
        </View>

        <View style={styles.map}>
          <JourneyMap ends={ends} when={when} />
        </View>

        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.title}>
            PLAN YOUR JOURNEY
          </Text>

          <Text style={styles.caption}>FROM / START</Text>
          <Field stop={ends.from} size={22} pin="#e87a24" label="From" onPress={() => search('from')} />
          <Chips stops={VIT_POINTS} value={ends.from} onPick={(stop) => pick('from', stop)} onSearch={() => search('from')} />

          <Text style={[styles.caption, { marginTop: 16 }]}>TO/DESTINATION</Text>
          <Field stop={ends.to} size={18} pin="#c84b31" label="To" onPress={() => search('to')} />
          <Chips stops={HUBS} value={ends.to} onPick={(stop) => pick('to', stop)} onSearch={() => search('to')} />

          <View style={styles.whenRow}>
            <Pressable accessibilityRole="button" style={styles.when} onPress={() => setPicking('date')}>
              <Icon name="calendar" size={33} color={colors.brown} />
              <View>
                <Text style={styles.whenLabel}>DATE</Text>
                <Text style={styles.whenValue}>{dateLabel(when)}</Text>
              </View>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.when} onPress={() => setPicking('time')}>
              <Icon name="clock" size={34.5} color={colors.brown} />
              <View>
                <Text style={styles.whenLabel}>TIME</Text>
                <Text style={styles.whenValue}>{timeLabel(when)}</Text>
              </View>
            </Pressable>
          </View>
        </View>

        <View style={styles.flexRow}>
          <Text style={styles.flexTitle}>TIME FLEXIBILITY</Text>
          <Text style={styles.flexValue}>± {flex} min</Text>
        </View>
        <View style={styles.slider}>
          <FlexSlider value={flex} onChange={setFlex} />
        </View>

        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}
        <View style={styles.buttons}>
          <Pressable accessibilityRole="button" style={({ pressed }) => [styles.button, pressed && styles.pressed]} onPress={() => go('/results')}>
            <Text style={styles.buttonText}>Find rides →</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.button, styles.hostButton, pressed && styles.pressed]}
            onPress={() => go('/host')}>
            <Text style={[styles.buttonText, { color: colors.white }]}>Host a trip +</Text>
          </Pressable>
        </View>
      </ScrollView>

      <StopSheet open={searchOpen} value={ends[searching]} onClose={() => setSearchOpen(false)} onPick={(stop) => pick(searching, stop)} />
      <WhenPicker mode={picking} value={when} onChange={setWhen} onClose={() => setPicking(null)} />
    </View>
  );
}

type FieldProps = { stop: Stop; size: number; pin: string; label: string; onPress: () => void };

function Field({ stop, size, pin, label, onPress }: FieldProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${stop.name}. Change`} style={styles.field} onPress={onPress}>
      <Icon name="pin" size={20.35} color={pin} />
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={[styles.fieldText, { fontSize: size, letterSpacing: size * 0.04 }]}>
        {stop.name.toUpperCase()}
      </Text>
      <Icon name="search" size={24} color="#000000" />
    </Pressable>
  );
}

type ChipsProps = { stops: Stop[]; value: Stop; onPick: (stop: Stop) => void; onSearch: () => void };

function Chips({ stops, value, onPick, onSearch }: ChipsProps) {
  return (
    <View style={styles.chips}>
      {stops.map((stop, i) => {
        const active = stop === value;
        return (
          <Pressable
            key={stop.chip}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() => onPick(stop)}>
            <Animated.View style={[styles.chip, { width: i ? 70 : 90 }, active && styles.chipActive]}>
              <Text maxFontSizeMultiplier={1.2} style={[styles.chipText, active && styles.chipTextActive]}>
                {stop.chip}
              </Text>
            </Animated.View>
          </Pressable>
        );
      })}
      <Pressable accessibilityRole="button" accessibilityLabel="Search more places" hitSlop={{ top: 8, bottom: 8 }} style={[styles.chip, { width: 90 }]} onPress={onSearch}>
        <Text maxFontSizeMultiplier={1.2} style={styles.chipText}>
          +SEARCH
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  content: { flexGrow: 1, paddingBottom: 8 },
  pill: { alignSelf: 'flex-start', height: 22, marginLeft: 15, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 999, backgroundColor: colors.brown },
  pillText: { fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.6, color: colors.white },

  header: { height: 49, flexDirection: 'row', alignItems: 'center', gap: 17, paddingLeft: 9, paddingRight: 24 },
  mark: { width: 45, height: 45 },
  brand: { flex: 1, marginLeft: -16 },
  logo: { fontFamily: fonts.logo, fontSize: 18, lineHeight: 18, color: colors.ink },
  tagline: { fontFamily: fonts.tagline, fontSize: 18, lineHeight: 20, color: colors.muted },

  // Takes the height that is left; the card below overlaps its bottom edge.
  map: { flex: 1, minHeight: 126, maxHeight: 172, marginTop: 4, marginHorizontal: 32 },

  card: { marginTop: -16, paddingTop: 8, paddingLeft: 12, paddingRight: 19, paddingBottom: 26, borderRadius: 24, backgroundColor: '#faf8f5' },
  title: { marginBottom: 21, fontFamily: fonts.bold, fontSize: 20, lineHeight: 25, letterSpacing: 1.2, color: colors.ink },
  caption: { marginLeft: 2, marginBottom: 11, fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, letterSpacing: 0.44, color: colors.muted },
  field: {
    height: 48,
    marginRight: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#dfdbd2',
    borderRadius: 12,
    backgroundColor: colors.white,
  },
  fieldText: { flex: 1, fontFamily: fonts.label, color: colors.ink },
  chips: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  chip: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#e8d5b5',
    borderRadius: 8,
    backgroundColor: '#fdf6e7',
    transitionProperty: ['backgroundColor', 'borderColor'],
    transitionDuration: 250,
  },
  chipActive: { borderColor: colors.orange, backgroundColor: colors.orange },
  chipText: { fontFamily: fonts.label, fontSize: 14, letterSpacing: 0.56, color: '#4a4742' },
  chipTextActive: { fontSize: 13, letterSpacing: 0.52, color: colors.ink },

  whenRow: { flexDirection: 'row', gap: 16, marginTop: 18, marginRight: 5 },
  when: {
    flex: 1,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 7,
    borderWidth: 2,
    borderColor: colors.muted,
    borderRadius: 12,
    backgroundColor: colors.white,
  },
  whenLabel: { fontFamily: fonts.label, fontSize: 14, lineHeight: 18, letterSpacing: 0.56, color: colors.muted },
  whenValue: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22, letterSpacing: 0.4, color: colors.ink },

  flexRow: { flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 20 },
  flexTitle: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 18, letterSpacing: 0.56, color: colors.ink },
  flexValue: { fontFamily: fonts.label, fontSize: 14, lineHeight: 18, letterSpacing: 0.56, color: colors.ink },
  slider: { marginTop: 15, marginLeft: 12, marginRight: 19 },
  error: { marginTop: 4, marginHorizontal: 14, fontFamily: fonts.medium, fontSize: 12, color: colors.red },
  buttons: { flexDirection: 'row', gap: 27, marginTop: 9, marginLeft: 12, marginRight: 13 },
  button: { flex: 1, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: colors.yellow },
  hostButton: { backgroundColor: colors.brown },
  pressed: { opacity: 0.75 },
  buttonText: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: 0.6, color: colors.ink },
});
