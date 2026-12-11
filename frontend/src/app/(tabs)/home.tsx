import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAlerts } from '@/components/AlertsProvider';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Field } from '@/components/Field';
import { FlexSlider } from '@/components/FlexSlider';
import { Icon } from '@/components/Icon';
import { JourneyMap } from '@/components/JourneyMap';
import { RoundButton } from '@/components/RoundButton';
import { StopSheet } from '@/components/StopSheet';
import { WhenPicker } from '@/components/WhenPicker';
import { type Ends, HUBS, nextSlot, pickEnd, type RideRequest, START, type Stop, stopName, timeLabel, VIT_POINTS } from '@/lib/journey';
import { weekday } from '@/lib/trips';
import { card, colors, fonts, text } from '@/theme';

export default function Home() {
  const { top } = useSafeAreaInsets();
  const unread = useAlerts().alerts?.some((a) => !a.read);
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
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: top + 12 }]} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View>
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.2} style={styles.logo}>
              Trovio<Text style={{ color: colors.rust }}>.</Text>
            </Text>
            <Text maxFontSizeMultiplier={1.2} style={styles.tagline}>
              VIT Campus Pool
            </Text>
          </View>
          <RoundButton icon="bell" label={unread ? 'Alerts, new' : 'Alerts'} dot={unread} onPress={() => router.navigate('/alerts')} />
        </View>

        <View style={styles.map}>
          <JourneyMap ends={ends} when={when} />
        </View>

        <View style={styles.card}>
          <View style={styles.cardTop}>
            <Text accessibilityRole="header" style={text.heading}>
              Plan your journey
            </Text>
            <View style={styles.tile}>
              <Icon name="route" size={16} color={colors.tintInk} />
            </View>
          </View>

          <Place side="from" stop={ends.from} stops={VIT_POINTS} onPick={pick} onSearch={search} />
          <Place side="to" stop={ends.to} stops={HUBS} onPick={pick} onSearch={search} />

          <View style={styles.when}>
            <Field icon="calendar" chevron accessibilityLabel={`Date: ${weekday(when)}. Change`} value={weekday(when)} style={[styles.half, { flex: 1.1 }]} onPress={() => setPicking('date')} />
            <Field icon="clock" chevron accessibilityLabel={`Time: ${timeLabel(when)}. Change`} value={timeLabel(when)} style={styles.half} onPress={() => setPicking('time')} />
          </View>

          <View style={styles.flex}>
            <Text style={styles.flexTitle}>Time flexibility</Text>
            <View style={styles.flexValue}>
              <Text maxFontSizeMultiplier={1.2} style={styles.flexText}>
                ± {flex} min
              </Text>
            </View>
          </View>
          <FlexSlider value={flex} onChange={setFlex} />
        </View>

        {error !== '' && (
          <Text accessibilityLiveRegion="polite" style={text.error}>
            {error}
          </Text>
        )}
        <Button label="Find rides" icon="arrow" onPress={() => go('/results')} />
        <Button label="Host a trip" look="plain" icon="car" iconFirst onPress={() => go('/host')} />
      </ScrollView>

      <StopSheet
        open={searchOpen}
        title={searching === 'from' ? 'Where from?' : 'Where to?'}
        value={ends[searching]}
        onClose={() => setSearchOpen(false)}
        onPick={(stop) => pick(searching, stop)}
      />
      <WhenPicker mode={picking} value={when} onChange={setWhen} onClose={() => setPicking(null)} />
    </View>
  );
}

type PlaceProps = { side: 'from' | 'to'; stop: Stop; stops: Stop[]; onPick: (side: 'from' | 'to', stop: Stop) => void; onSearch: (side: 'from' | 'to') => void };

function Place({ side, stop, stops, onPick, onSearch }: PlaceProps) {
  const label = side === 'from' ? 'From' : 'To';
  return (
    <View>
      <Field
        icon="pin"
        iconColor={side === 'from' ? colors.orange : colors.rust}
        label={label.toUpperCase()}
        value={stopName(stop)}
        accessibilityLabel={`${label}: ${stopName(stop)}. Change`}
        onPress={() => onSearch(side)}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={styles.chipRow}>
        {stops.map((s) => (
          <Chip key={s.chip} label={s.chip} chosen={s.cluster === stop.cluster && s.name === stop.name} onPress={() => onPick(side, s)} />
        ))}
        <Chip dashed icon="plus" label="Search" accessibilityLabel="Search more places" onPress={() => onSearch(side)} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  content: { gap: 10, paddingHorizontal: 18, paddingBottom: 14 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  logo: { paddingRight: 4, fontFamily: fonts.extra, fontSize: 33, lineHeight: 36, letterSpacing: -2.5, color: colors.ink },
  tagline: { marginTop: 2, fontFamily: fonts.medium, fontSize: 14, lineHeight: 18, color: colors.muted },
  map: { height: 218 },

  card: { ...card, paddingTop: 12, paddingBottom: 6 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  tile: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.tileEdge, borderRadius: 8, backgroundColor: colors.tile },
  chips: { marginHorizontal: -4 },
  chipRow: { gap: 6, paddingHorizontal: 4 },

  // Tighter than other fields, so the date and time fit on a 360-wide phone.
  when: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, gap: 7, paddingHorizontal: 9 },
  flex: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderColor: colors.divider },
  flexTitle: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.ink },
  flexValue: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: colors.tint },
  flexText: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 17, color: colors.tintInk },
});
