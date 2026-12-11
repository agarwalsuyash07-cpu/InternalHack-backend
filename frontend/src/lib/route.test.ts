import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodePolyline, directionsUrl, driveLabel, regionFor } from './route.ts';

const vit = { latitude: 12.9692, longitude: 79.1559 };
const chennai = { latitude: 12.9941, longitude: 80.1709 };

test('decodePolyline reads the documented example', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [
    { latitude: 38.5, longitude: -120.2 },
    { latitude: 40.7, longitude: -120.95 },
    { latitude: 43.252, longitude: -126.453 },
  ]);
  assert.deepEqual(decodePolyline(''), []);
});

test('regionFor leaves room around every point', () => {
  const r = regionFor([vit, { latitude: 13.2, longitude: 79.6 }, chennai]);
  for (const p of [vit, chennai, { latitude: 13.2, longitude: 79.6 }]) {
    assert.ok(Math.abs(p.latitude - r.latitude) < r.latitudeDelta * 0.45);
    assert.ok(Math.abs(p.longitude - r.longitude) < r.longitudeDelta * 0.45);
  }
  // One point alone is still a map you can read, not an endless zoom.
  assert.ok(regionFor([vit]).longitudeDelta >= 0.01);
});

test('driveLabel reads like a person would say it', () => {
  assert.equal(driveLabel(20), '1 min drive');
  assert.equal(driveLabel(1080), '18 min drive');
  assert.equal(driveLabel(7200), '2 h drive');
  assert.equal(driveLabel(8700), '2 h 25 min drive');
});

test('directionsUrl opens each phone’s own maps app', () => {
  assert.equal(directionsUrl('ios', vit, chennai), 'https://maps.apple.com/?saddr=12.9692,79.1559&daddr=12.9941,80.1709&dirflg=d');
  assert.equal(
    directionsUrl('android', vit, chennai),
    'https://www.google.com/maps/dir/?api=1&origin=12.9692,79.1559&destination=12.9941,80.1709&travelmode=driving',
  );
});
