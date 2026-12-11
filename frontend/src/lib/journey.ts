/** One end of a journey. `cluster` is places.cluster_key; `point` is the pickup point inside VIT. */
export type Stop = { cluster: string; chip: string; name: string; point?: string };
export type Ends = { from: Stop; to: Stop };

const VIT = 'VIT';
export const VIT_POINTS: Stop[] = [
  { cluster: VIT, chip: 'Main Gate', name: 'Main Gate', point: 'Main Gate' },
  { cluster: VIT, chip: 'LH Hostels', name: 'LH Hostels', point: 'LH Hostels' },
  { cluster: VIT, chip: 'MH Hostels', name: 'MH Hostels', point: 'MH Hostels' },
];
export const HUBS: Stop[] = [
  { cluster: 'KPD', chip: 'Katpadi', name: 'Katpadi Railway Station' },
  { cluster: 'MAA', chip: 'MAA Airport', name: 'Chennai Airport' },
  { cluster: 'BLR', chip: 'BLR Airport', name: 'Bengaluru Airport' },
  { cluster: 'MAS', chip: 'Chennai Central', name: 'Chennai Central' },
];
export const START: Ends = { from: VIT_POINTS[0], to: HUBS[0] };

/** Every trip has VIT at one end, so picking a stop on VIT's side turns the trip around. */
export function pickEnd(ends: Ends, side: 'from' | 'to', stop: Stop): Ends {
  const other = side === 'from' ? ends.to : ends.from;
  const keep = (other.cluster === VIT) !== (stop.cluster === VIT) ? other : side === 'from' ? ends.from : ends.to;
  return side === 'from' ? { from: stop, to: keep } : { from: keep, to: stop };
}

export function searchStops(stops: Stop[], typed: string): Stop[] {
  const q = typed.trim().toLowerCase();
  return stops.filter((s) => `${s.name} ${s.chip} ${s.cluster}`.toLowerCase().includes(q));
}

/** The first half hour that is at least an hour away. */
export function nextSlot(now: Date): Date {
  const half = 30 * 60_000;
  return new Date(Math.ceil((now.getTime() + 2 * half) / half) * half);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

// shortcut: uses the phone's clock, right while the phone is on Indian time.
export const dateLabel = (d: Date) => `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
export const timeLabel = (d: Date) =>
  `${two(d.getHours() % 12 || 12)}:${two(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
/** YYYY-MM-DD of the local day, as the backend wants it. */
export const isoDate = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

export const stopName = (s: Stop) => (s.point ? `VIT ${s.name}` : s.name);
const shortName = (s: Stop) => stopName(s).replace(' Railway Station', '');
export const routeLabel = ({ from, to }: Ends) => `${shortName(from)} → ${shortName(to)}`;

/** What Home hands to the next screens, as JSON in the `q` parameter. */
export type RideRequest = { ends: Ends; when: Date; flex: number };
export function readRequest(q: string | undefined): RideRequest | null {
  try {
    const request = JSON.parse(q ?? '');
    return { ...request, when: new Date(request.when) };
  } catch {
    return null;
  }
}
