import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dateLabel, HUBS, isoDate, nextSlot, pickEnd, readRequest, routeLabel, searchStops, START, timeLabel, VIT_POINTS } from './journey.ts';

const [mainGate, lhj] = VIT_POINTS;
const [katpadi, chennai] = HUBS;

test('one end of a journey is always VIT', () => {
  assert.deepEqual(START, { from: mainGate, to: katpadi });
  // Same side: just replaced.
  assert.deepEqual(pickEnd(START, 'from', lhj), { from: lhj, to: katpadi });
  assert.deepEqual(pickEnd(START, 'to', chennai), { from: mainGate, to: chennai });
  // Starting from a hub turns the trip around, and back again.
  const back = pickEnd(START, 'from', chennai);
  assert.deepEqual(back, { from: chennai, to: mainGate });
  assert.deepEqual(pickEnd(back, 'to', katpadi), { from: mainGate, to: katpadi });
  // Picking VIT as the destination sends you home from the hub you had chosen.
  assert.deepEqual(pickEnd(START, 'to', lhj), { from: katpadi, to: lhj });
});

test('nextSlot is a half hour at least an hour away', () => {
  assert.equal(nextSlot(new Date(2026, 11, 11, 6, 5)).getTime(), new Date(2026, 11, 11, 7, 30).getTime());
  assert.equal(nextSlot(new Date(2026, 11, 11, 6, 30)).getTime(), new Date(2026, 11, 11, 7, 30).getTime());
  assert.equal(nextSlot(new Date(2026, 11, 11, 23, 40)).getTime(), new Date(2026, 11, 12, 1, 0).getTime());
});

test('dates and times read like the design', () => {
  assert.equal(dateLabel(new Date(2026, 11, 12)), '12 Dec 2026');
  assert.equal(timeLabel(new Date(2026, 11, 12, 7, 30)), '07:30 AM');
  assert.equal(timeLabel(new Date(2026, 11, 12, 0, 5)), '12:05 AM');
  assert.equal(timeLabel(new Date(2026, 11, 12, 12, 0)), '12:00 PM');
});

test('searchStops matches names and station codes', () => {
  const stops = [...VIT_POINTS, ...HUBS];
  assert.deepEqual(searchStops(stops, ' chennai ').map((s) => s.cluster), ['MAA', 'MAS']);
  assert.deepEqual(searchStops(stops, 'kpd'), [katpadi]);
  assert.equal(searchStops(stops, '').length, stops.length);
});

test('the day of a trip is the local day, not the UTC one', () => {
  assert.equal(isoDate(new Date(2026, 11, 12, 0, 30)), '2026-12-12');
});

test('a ride request survives the trip through the URL', () => {
  const request = { ends: { from: lhj, to: chennai }, when: new Date(2026, 11, 12, 7, 30), flex: 45 };
  assert.deepEqual(readRequest(JSON.stringify(request)), request);
  assert.equal(readRequest('not json'), null);
  assert.equal(readRequest(undefined), null);
});

test('routeLabel names both ends', () => {
  assert.equal(routeLabel(START), 'VIT Main Gate → Katpadi');
  assert.equal(routeLabel({ from: chennai, to: lhj }), 'Chennai Airport → VIT LH Hostels');
});
