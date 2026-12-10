import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';

import type { Ends } from '@/lib/journey';
import { directionsUrl, regionFor } from '@/lib/route';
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
          mapPadding={{ top: 0, right: 0, bottom: 20, left: 4 }}
          userInterfaceStyle="light"
          toolbarEnabled={false}>
          <Polyline
            key={road ? 'road' : 'straight'}
            coordinates={road ?? [start, end]}
            strokeColor={colors.brown}
            strokeWidth={road ? 4 : 3}
            lineDashPattern={road ? undefined : [8, 8]}
          />
          <Marker key={`a${from.id}`} coordinate={start} pinColor="#e87a24" />
          <Marker key={`b${to.id}`} coordinate={end} pinColor="#c84b31" />
        </MapView>
      </View>
      <View style={styles.open}>
        <Text maxFontSizeMultiplier={1.2} style={styles.openText}>
          Open in {APP}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, borderRadius: 20, overflow: 'hidden', backgroundColor: '#f3efe4' },
  open: { position: 'absolute', top: 8, right: 8, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: '#ffffffe6' },
  openText: { fontFamily: fonts.semibold, fontSize: 10, color: colors.brown },
});
