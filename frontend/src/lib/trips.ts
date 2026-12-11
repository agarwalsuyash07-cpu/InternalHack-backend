import type { Tables } from '../../../types/database';
import { type Ends, HUBS, type Stop, timeLabel, VIT_POINTS } from './journey.ts';

export type TripRow = Tables<'trips'>;
export type MemberRow = Tables<'trip_members'>;
/** A row of the trip_riders RPC. */
export type Rider = { trip_id: string; first_name: string; gender: string; role: string; seats: number };
export type Contact = { user_id: string; full_name: string; phone: string | null; upi_id: string | null };

export type Tone = 'green' | 'yellow' | 'red' | 'grey';
type Has = { status: string };

/** The badge on a trip: what it means for me when I'm on it, else how full it is. */
export function statusOf(trip: Has, me: Has | null | undefined, riders: number): { label: string; tone: Tone } {
  if (trip.status === 'cancelled') return { label: 'Cancelled', tone: 'red' };
  if (trip.status === 'merged') return { label: 'Merged', tone: 'grey' };
  if (me?.status === 'left') return { label: 'Left', tone: 'grey' };
  if (me?.status === 'removed') return { label: 'Removed', tone: 'red' };
  if (me?.status === 'declined') return { label: 'Declined', tone: 'red' };
  if (trip.status === 'settled') return { label: 'Settled', tone: 'green' };
  if (trip.status === 'completed') return { label: 'Completed', tone: 'green' };
  if (trip.status === 'awaiting_settlement') return { label: 'Settle Up', tone: 'red' };
  if (me?.status === 'pending') return { label: 'Matched', tone: 'yellow' };
  if (me?.status === 'needs_regroup') return { label: 'Regroup', tone: 'red' };
  if (!me && trip.status === 'full') return { label: 'Full', tone: 'grey' };
  return me && riders > 1 ? { label: 'Confirmed', tone: 'green' } : { label: 'Open', tone: 'yellow' };
}

export const isLive = (trip: Has) => ['open', 'full', 'confirmed'].includes(trip.status);
export const canSettle = (trip: Has, me?: Has | null) =>
  ['awaiting_settlement', 'settled'].includes(trip.status) && me?.status === 'approved';

export function isPast(trip: Has, me: Has): boolean {
  if (isLive(trip)) return !['pending', 'approved', 'needs_regroup'].includes(me.status);
  return !(trip.status === 'awaiting_settlement' && me.status === 'approved');
}

/** Each rider's part, rounded up to ₹10 like per_head in the worker's fares.py. */
export function perPerson(low: number, high: number, seats: number): [number, number] {
  const share = (n: number) => Math.ceil(n / Math.max(1, seats) / 10) * 10;
  return [share(low), share(high)];
}

/** Same as the backend: whole rupees, the leftover goes to the host. Keys are trip_members ids. */
export function equalSplit(total: number, memberIds: string[], hostId: string): Record<string, number> {
  const each = Math.floor(total / memberIds.length);
  return Object.fromEntries(memberIds.map((id) => [id, id === hostId ? total - each * (memberIds.length - 1) : each]));
}
export const restForHost = (total: number, riders: Record<string, number>) =>
  total - Object.values(riders).reduce((sum, n) => sum + n, 0);

const DAY = 86_400_000;
/** The moment closest to `near` with the clock time of `picked`: a 2 AM flight belongs to the night after a 9 PM cab. */
export function nearestTime(near: Date, picked: Date): Date {
  const day = (n: number) => new Date(near.getFullYear(), near.getMonth(), near.getDate() + n, picked.getHours(), picked.getMinutes());
  const gap = (d: Date) => Math.abs(d.getTime() - near.getTime());
  return [day(-1), day(0), day(1)].reduce((best, d) => (gap(d) < gap(best) ? d : best));
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysUntil = (d: Date, now: Date) => Math.round((midnight(d) - midnight(now)) / DAY);

export const weekday = (d: Date) => `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
export function dayLabel(d: Date, now = new Date()): string {
  return { [-1]: 'Yesterday', 0: 'Today', 1: 'Tomorrow' }[daysUntil(d, now)] ?? weekday(d);
}
/** "7:10 AM", for running text. */
export const shortTime = (d: Date) => timeLabel(d).replace(/^0/, '');

export function ago(d: Date, now = new Date()): string {
  const days = -daysUntil(d, now);
  if (days === 1) return 'Yesterday';
  if (days > 1) return `${days}d ago`;
  const minutes = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

export const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || 'Someone';
/** "Aivee Lal 23BCE1234" → "AL": VIT accounts end in a registration number. */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  return ((words.length > 1 ? words[0][0] + words[1][0] : words[0]?.slice(0, 2)) ?? '?').toUpperCase();
}

export function tripEnds(trip: Pick<TripRow, 'route_key' | 'pickup_point'>, places: { cluster_key: string; label: string }[]): Ends {
  const stop = (cluster: string): Stop => {
    if (cluster === 'VIT') {
      const point = trip.pickup_point;
      return point ? { cluster, chip: point, name: point, point } : VIT_POINTS[0];
    }
    const name = places.find((p) => p.cluster_key === cluster)?.label ?? cluster;
    return HUBS.find((h) => h.cluster === cluster) ?? { cluster, chip: cluster, name };
  };
  const [from, to] = trip.route_key.split('->');
  return { from: stop(from), to: stop(to) };
}

export type Update = { at: Date; text: string; urgent: boolean };
const URGENT = ['delay', 'schedule_change', 'regroup', 'cancelled'];
const IN_UPDATES = [...URGENT, 'member_left', 'merged'];

export function tripUpdates(
  alerts: Pick<Tables<'alerts'>, 'type' | 'body' | 'created_at'>[],
  members: Pick<MemberRow, 'user_id' | 'role' | 'status' | 'created_at'>[],
  names: Record<string, string>,
  myId: string,
): Update[] {
  const told = alerts.filter((a) => IN_UPDATES.includes(a.type)).map((a) => ({ at: new Date(a.created_at), text: a.body, urgent: URGENT.includes(a.type) }));
  // shortcut: the time of the request, not of the approval; the backend keeps no join time.
  const joined = members
    .filter((m) => m.role !== 'host' && m.status === 'approved')
    .map((m) => ({ at: new Date(m.created_at), text: `${m.user_id === myId ? 'You' : (names[m.user_id] ?? 'Someone')} joined the trip`, urgent: false }));
  return [...told, ...joined].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 5);
}

export const OFFLINE = 'Check your internet and try again.';
/** Backend errors come as "CODE: plain sentence" with the code in `hint`. */
export const rpcError = (error: { hint?: string | null; message: string }) =>
  /^[A-Z_]+: /.test(error.message) ? error.message.replace(/^[A-Z_]+: /, '') : OFFLINE;

/** Seats and large bags per cab, copied from app_config.vehicle_capacities; the backend checks them again. */
export const CABS = {
  sedan: { label: 'Sedan', seats: 4, bags: 3 },
  auto: { label: 'Auto', seats: 3, bags: 2 },
  suv: { label: 'SUV', seats: 6, bags: 4 },
  hatchback: { label: 'Hatchback', seats: 4, bags: 2 },
};
export type Cab = keyof typeof CABS;
/** `seats` are the ones for co-riders: one is always the host's own. */
export const fitCab = (cab: Cab, seats: number, bags: number) => ({
  seats: Math.min(seats, CABS[cab].seats - 1),
  bags: Math.min(bags, CABS[cab].bags),
});

/** The backend needs a range, so "± 0" becomes ± 5 minutes. */
export function hostWindow(leave: Date, flex: number) {
  const ms = Math.max(flex, 5) * 60_000;
  return { window_start: new Date(leave.getTime() - ms).toISOString(), window_end: new Date(leave.getTime() + ms).toISOString() };
}
