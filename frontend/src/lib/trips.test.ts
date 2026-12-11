import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ago, canSettle, dayLabel, equalSplit, fitCab, hostWindow, initials, isPast, nearestTime, perPerson, restForHost, rpcError, statusOf, tripEnds, tripUpdates } from './trips.ts';

const status = (trip: string, me?: string, riders = 2) => statusOf({ status: trip }, me && { status: me }, riders).label;

test('the badge follows the trip and my place on it', () => {
  assert.equal(status('open', 'approved', 1), 'Open');
  assert.equal(status('open', 'approved', 2), 'Confirmed');
  assert.equal(status('full', 'approved', 4), 'Confirmed');
  assert.equal(status('full', undefined, 4), 'Full');
  assert.equal(status('open', undefined, 2), 'Open'); // other people's trip: nothing is confirmed for me
  assert.equal(status('open', 'pending', 3), 'Matched');
  assert.equal(status('open', 'needs_regroup', 3), 'Regroup');
  assert.equal(status('open', 'declined', 3), 'Declined');
  assert.equal(status('awaiting_settlement', 'approved'), 'Settle Up');
  assert.equal(status('settled', 'approved'), 'Settled');
  assert.equal(status('cancelled', 'pending'), 'Cancelled');
});

test('trips still to settle count as upcoming', () => {
  assert.equal(isPast({ status: 'awaiting_settlement' }, { status: 'approved' }), false);
  assert.equal(isPast({ status: 'open' }, { status: 'pending' }), false);
  assert.equal(isPast({ status: 'open' }, { status: 'left' }), true);
  assert.equal(isPast({ status: 'awaiting_settlement' }, { status: 'pending' }), true); // never got a seat
  assert.equal(isPast({ status: 'settled' }, { status: 'approved' }), true);
});

test('only people who rode can settle', () => {
  assert.equal(canSettle({ status: 'awaiting_settlement' }, { status: 'approved' }), true);
  assert.equal(canSettle({ status: 'awaiting_settlement' }, { status: 'pending' }), false);
  assert.equal(canSettle({ status: 'open' }, { status: 'approved' }), false);
});

test('the price per person rounds up to 10 rupees like the backend', () => {
  assert.deepEqual(perPerson(1500, 1800, 4), [380, 450]);
  assert.deepEqual(perPerson(1500, 1800, 0), [1500, 1800]);
});

test('an equal split gives the host the leftover rupees', () => {
  assert.deepEqual(equalSplit(1000, ['h', 'a', 'b'], 'h'), { h: 334, a: 333, b: 333 });
});

test('in a custom split the host pays what is left', () => {
  assert.equal(restForHost(1000, { a: 300, b: 250 }), 450);
  assert.equal(restForHost(500, { a: 300, b: 250 }), -50);
});

test('a ticket time lands on the day closest to the cab', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
  assert.deepEqual(nearestTime(at(12, 21), at(1, 2)), at(13, 2)); // 9 PM cab, 2 AM flight
  assert.deepEqual(nearestTime(at(12, 1), at(1, 23, 30)), at(11, 23, 30)); // 1 AM pickup, 11:30 PM arrival
  assert.deepEqual(nearestTime(at(12, 7), at(1, 8, 30)), at(12, 8, 30));
});

test('days are named when they are close', () => {
  const now = new Date(2026, 11, 11, 23, 0);
  assert.equal(dayLabel(new Date(2026, 11, 11, 1, 0), now), 'Today');
  assert.equal(dayLabel(new Date(2026, 11, 10, 23, 30), now), 'Yesterday');
  assert.equal(dayLabel(new Date(2026, 11, 12, 1, 0), now), 'Tomorrow');
  assert.equal(dayLabel(new Date(2026, 11, 18, 4, 30), now), 'Fri, 18 Dec');
});

test('alert ages', () => {
  const now = new Date(2026, 11, 11, 12, 0);
  assert.equal(ago(new Date(2026, 11, 11, 11, 59, 40), now), 'Just now');
  assert.equal(ago(new Date(2026, 11, 11, 11, 50), now), '10m ago');
  assert.equal(ago(new Date(2026, 11, 11, 10, 30), now), '1h ago');
  assert.equal(ago(new Date(2026, 11, 10, 23, 0), now), 'Yesterday');
  assert.equal(ago(new Date(2026, 11, 9, 23, 0), now), '2d ago');
});

test('initials skip the registration number', () => {
  assert.equal(initials('Aivee Lal 23BCE1234'), 'AL');
  assert.equal(initials('Suyash 23BCE1234'), 'SU');
  assert.equal(initials(''), '?');
});

test('a trip row becomes the two ends of a journey', () => {
  const places = [{ cluster_key: 'MAS', label: 'Chennai Central' }];
  assert.deepEqual(tripEnds({ route_key: 'VIT->KPD', pickup_point: 'LHJ' }, places).from, { cluster: 'VIT', chip: 'LHJ', name: 'LHJ', point: 'LHJ' });
  const back = tripEnds({ route_key: 'MAS->VIT', pickup_point: null }, places);
  assert.equal(back.from.name, 'Chennai Central');
  assert.equal(back.to.name, 'Main Gate');
});

test('live updates: newest first, joins included, requests left out', () => {
  const list = tripUpdates(
    [
      { type: 'schedule_change', body: 'Pickup moved', created_at: '2026-12-11T05:12:00Z' },
      { type: 'join_request', body: 'Riya wants to join', created_at: '2026-12-11T06:00:00Z' },
    ],
    [
      { user_id: 'h', role: 'host', status: 'approved', created_at: '2026-12-11T01:00:00Z' },
      { user_id: 'p', role: 'member', status: 'approved', created_at: '2026-12-11T03:45:00Z' },
      { user_id: 'x', role: 'member', status: 'left', created_at: '2026-12-11T04:00:00Z' },
    ],
    { h: 'Aivee', p: 'Paridhi' },
    'h',
  );
  assert.deepEqual(list.map((u) => [u.text, u.urgent]), [['Pickup moved', true], ['Paridhi joined the trip', false]]);
});

test('backend errors read as plain sentences', () => {
  assert.equal(rpcError({ hint: 'TRIP_FULL', message: 'TRIP_FULL: Not enough seats left.' }), 'Not enough seats left.');
  assert.equal(rpcError({ message: 'TypeError: Network request failed' }), 'Check your internet and try again.');
});

test('a vehicle change keeps seats and bags within the cab', () => {
  assert.deepEqual(fitCab('auto', 3, 3), { seats: 2, bags: 2 });
  assert.deepEqual(fitCab('suv', 3, 2), { seats: 3, bags: 2 });
});

test('the host window is the departure plus and minus the flexibility', () => {
  const leave = new Date('2026-12-12T02:00:00Z');
  assert.deepEqual(hostWindow(leave, 30), { window_start: '2026-12-12T01:30:00.000Z', window_end: '2026-12-12T02:30:00.000Z' });
  assert.deepEqual(hostWindow(leave, 0), { window_start: '2026-12-12T01:55:00.000Z', window_end: '2026-12-12T02:05:00.000Z' });
});
