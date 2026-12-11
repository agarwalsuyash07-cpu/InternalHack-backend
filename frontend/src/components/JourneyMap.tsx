import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import Svg, { Circle, Path } from 'react-native-svg';

import { Icon } from '@/components/Icon';
import type { Ends, Stop } from '@/lib/journey';
import { directionsUrl, driveLabel, regionFor } from '@/lib/route';
import { useRoute } from '@/lib/use-route';
import { colors, fonts } from '@/theme';

const APP = Platform.OS === 'ios' ? 'Apple Maps' : 'Google Maps';

/** Apple Maps on iPhone, Google Maps on Android, with the road between the two stops. Tap to open it there. */
export function JourneyMap({ ends, when }: { ends: Ends; when: Date }) {
  const { from, to, route } = useRoute(ends, when);
  if (!from || !to) return <View style={styles.box} />;
  const start = { latitude: from.lat, longitude: from.lng };
  const end = { latitude: to.lat, longitude: to.lng };
  const road = route?.road;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Route from ${ends.from.name} to ${ends.to.name}. Open in ${APP}`}
      style={styles.box}
      onPress={() => Linking.openURL(directionsUrl(Platform.OS, start, end))}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <MapView
          style={StyleSheet.absoluteFill}
          region={regionFor([start, end, ...(road ?? [])])}
          mapPadding={{ top: 28, right: 0, bottom: 0, left: 4 }}
          userInterfaceStyle="light"
          toolbarEnabled={false}>
          <Polyline
            key={road ? 'road' : 'straight'}
            coordinates={road ?? [start, end]}
            strokeColor={colors.orange}
            strokeWidth={road ? 4.5 : 3}
            lineDashPattern={road ? undefined : [8, 8]}
          />
          <Marker key={`a${from.id}${ends.from.chip}`} coordinate={start} anchor={MIDDLE}>
            <Pin stop={ends.from} color={colors.orange} />
          </Marker>
          <Marker key={`b${to.id}${ends.to.chip}`} coordinate={end} anchor={MIDDLE}>
            <Pin stop={ends.to} color={colors.rust} />
          </Marker>
        </MapView>
      </View>
      <View style={[styles.tag, styles.preview]}>
        <Icon name="route" size={14} color={colors.tintInk} />
        <Text maxFontSizeMultiplier={1.2} style={styles.previewText}>
          ROUTE PREVIEW
        </Text>
      </View>
      <View style={[styles.tag, styles.open]}>
        <Icon name="navigate" size={15} color={colors.rust} />
      </View>
      {route && (
        <View style={styles.drive}>
          <Text maxFontSizeMultiplier={1.2} style={styles.driveText}>
            {driveLabel(route.seconds)}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const MIDDLE = { x: 0.5, y: 0.5 };

/** The tip sits in the exact middle, so the marker needs no offset on either map. */
function Pin({ stop, color }: { stop: Stop; color: string }) {
  return (
    <View style={styles.pin}>
      <View style={styles.above}>
        <Svg width={26} height={30} viewBox="-13 -29 26 30">
          <Path d="M0 0c-2-3-11-11-11-18a11 11 0 0 1 22 0C11-11 2-3 0 0Z" fill={color} stroke={colors.white} strokeWidth={2} />
          <Circle cy={-18} r={3.4} fill={colors.white} />
        </Svg>
      </View>
      <View style={styles.below}>
        <Text allowFontScaling={false} numberOfLines={1} style={styles.place}>
          {/* Places outside the quick picks have only a station code as their short name. */}
          {stop.chip === stop.cluster ? stop.name : stop.chip}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.divider },
  tag: { position: 'absolute', top: 12, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: '#fffffff2', boxShadow: '0px 1px 2px #2618061a' },
  preview: { left: 12, flexDirection: 'row', gap: 6, paddingHorizontal: 11 },
  previewText: { fontFamily: fonts.bold, fontSize: 12, lineHeight: 16, letterSpacing: 0.3, color: colors.ink },
  open: { right: 12, width: 32 },
  drive: { position: 'absolute', right: 12, bottom: 10, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, backgroundColor: '#faf9f6f2' },
  driveText: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16, color: colors.slate },

  pin: { alignItems: 'center' },
  above: { height: 30, justifyContent: 'flex-end' },
  below: { height: 30, paddingTop: 5 },
  place: { maxWidth: 120, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.white, fontFamily: fonts.semibold, fontSize: 12, lineHeight: 15, color: colors.ink },
});
