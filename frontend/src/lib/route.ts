export type Point = { latitude: number; longitude: number };

/** Google encoded polyline, precision 5 (what the worker sends). */
export function decodePolyline(line: string): Point[] {
  const points: Point[] = [];
  const sum = [0, 0];
  for (let i = 0, axis = 0; i < line.length; axis = 1 - axis) {
    let value = 0;
    let shift = 0;
    let chunk: number;
    do {
      chunk = line.charCodeAt(i++) - 63;
      value |= (chunk & 0x1f) << shift;
      shift += 5;
    } while (chunk >= 0x20);
    sum[axis] += value & 1 ? ~(value >> 1) : value >> 1;
    if (axis === 1) points.push({ latitude: sum[0] / 1e5, longitude: sum[1] / 1e5 });
  }
  return points;
}

/** The part of the map that shows every point, with extra room on top for the pins. */
export function regionFor(points: Point[]) {
  const lats = points.map((p) => p.latitude);
  const lngs = points.map((p) => p.longitude);
  // Not Math.max(...lats): a long route has thousands of points.
  const span = (xs: number[]) => xs.reduce(([lo, hi], x) => [Math.min(lo, x), Math.max(hi, x)], [xs[0], xs[0]]);
  const [south, north] = span(lats);
  const [west, east] = span(lngs);
  const latitudeDelta = Math.max((north - south) * 1.9, 0.005);
  return {
    latitude: (south + north) / 2 + latitudeDelta * 0.05,
    longitude: (west + east) / 2,
    latitudeDelta,
    longitudeDelta: Math.max((east - west) * 1.3, 0.01),
  };
}

/** "18 min drive", "2 h 25 min drive". */
export function driveLabel(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return `${[hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ')} drive`;
}

/** Driving directions in Apple Maps on iPhone, Google Maps everywhere else. */
export function directionsUrl(os: string, from: Point, to: Point): string {
  const at = (p: Point) => `${p.latitude},${p.longitude}`;
  return os === 'ios'
    ? `https://maps.apple.com/?saddr=${at(from)}&daddr=${at(to)}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&origin=${at(from)}&destination=${at(to)}&travelmode=driving`;
}
