import assert from 'node:assert/strict';
import { test } from 'node:test';

import { forPill, leaveTime, ridersLabel, rupees, type Trip } from './results.ts';

const trip = (id: string, seats_left: number, member_genders: string[], leave: string | null) =>
  ({
    trip_id: id,
    seats_left,
    member_genders,
    leave_at: leave && `2026-12-12T${leave}:00Z`,
    window_start: '2026-12-12T02:00:00Z',
    window_end: '2026-12-12T03:00:00Z',
  }) as Trip;
const trips = [trip('a', 2, ['female', 'male'], '02:45'), trip('b', 4, ['female'], null), trip('c', 1, ['female', 'female'], '02:15')];
const ids = (list: Trip[]) => list.map((t) => t.trip_id).join('');

test('each pill sorts or filters the trips', () => {
  assert.equal(ids(forPill(trips, 'all', 'female')), 'abc'); // the backend's best match first
  assert.equal(ids(forPill(trips, 'seats', 'female')), 'bac');
  assert.equal(ids(forPill(trips, 'time', 'female')), 'cba');
  assert.equal(ids(forPill(trips, 'gender', 'female')), 'bc');
  assert.equal(ids(forPill(trips, 'gender', 'undisclosed')), '');
  assert.equal(ids(trips), 'abc');
});

test('a trip without a set time leaves mid-window', () => {
  assert.equal(leaveTime(trips[1]).toISOString(), '2026-12-12T02:30:00.000Z');
});

test('labels read like the design', () => {
  assert.equal(ridersLabel(['male', 'female', 'female']), '2F · 1M');
  assert.equal(ridersLabel(['female']), '1F');
  assert.equal(ridersLabel(['male', 'undisclosed', 'other']), '1M · 2 other');
  assert.equal(rupees(1500, 1800), '₹1,500–1,800');
  assert.equal(rupees(375, 375), '₹375');
  assert.equal(rupees(125000, 130000), '₹1,25,000–1,30,000');
});
