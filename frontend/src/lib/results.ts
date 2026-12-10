/** One trip from the worker's POST /search. */
export type Trip = {
  trip_id: string;
  leave_at: string | null;
  window_start: string;
  window_end: string;
  seats_left: number;
  member_genders: string[];
  fare_low: number;
  fare_high: number;
  per_head_low: number;
  per_head_high: number;
};
export type Pill = 'all' | 'seats' | 'gender' | 'time';

export function leaveTime(trip: Pick<Trip, 'leave_at' | 'window_start' | 'window_end'>): Date {
  if (trip.leave_at) return new Date(trip.leave_at);
  return new Date((Date.parse(trip.window_start) + Date.parse(trip.window_end)) / 2);
}

export function forPill(trips: Trip[], pill: Pill, myGender: string): Trip[] {
  if (pill === 'seats') return [...trips].sort((a, b) => b.seats_left - a.seats_left);
  if (pill === 'time') return [...trips].sort((a, b) => leaveTime(a).getTime() - leaveTime(b).getTime());
  if (pill === 'gender') return myGender === 'undisclosed' ? [] : trips.filter((t) => t.member_genders.every((g) => g === myGender));
  return trips;
}

export function ridersLabel(genders: string[]): string {
  const women = genders.filter((g) => g === 'female').length;
  const men = genders.filter((g) => g === 'male').length;
  const rest = genders.length - women - men;
  return [women && `${women}F`, men && `${men}M`, rest && `${rest} other`].filter(Boolean).join(' · ');
}

// Indian grouping (1,25,000) by hand: not every phone's JavaScript engine ships the en-IN locale.
export const group = (n: number) => String(n).replace(/(\d)(?=(\d\d)+\d$)/g, '$1,');
export const rupees = (low: number, high: number) => (low === high ? `₹${group(low)}` : `₹${group(low)}–${group(high)}`);
