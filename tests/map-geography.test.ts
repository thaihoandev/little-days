import test from 'node:test';
import assert from 'node:assert/strict';
import { isMapLocation, mapCoordinates, longitudeNear } from '../packages/domain/map-geography.js';
import { detectProvince } from '../packages/domain/vietnam-provinces.js';
import type { JournalEntry } from '../packages/domain/journal.js';
test('world map preserves latitude/longitude and chooses the shortest arc across the date line', () => {
  const at = (latitude: number, longitude: number) => ({ label: 'Fixture', latitude, longitude });
  const points = mapCoordinates([at(-17, 178), at(-13, -172)]);
  assert.equal(Math.abs(points[0][1] - points[1][1]), 10);
  assert.deepEqual(
    points.map((p) => p[0]),
    [-17, -13],
  );
  assert.deepEqual(mapCoordinates([at(51, -0.1), at(35, 139)]), [
    [51, -0.1],
    [35, 139],
  ]);
  assert.equal(longitudeNear(178, -177), -182);
  assert.equal(isMapLocation(at(NaN, 12)), false);
  assert.equal(isMapLocation(at(20, 181)), false);
  assert.deepEqual(mapCoordinates([]), []);
});
test('a location label cannot assign an offshore or foreign coordinate to a Vietnam province', () => {
  const entry = {
    kind: 'memory',
    date: '2026-01-01',
    location: { label: 'Hà Nội', latitude: 10, longitude: 109.5 },
  } as JournalEntry;
  assert.equal(detectProvince(entry), null);
  assert.equal(
    detectProvince({ ...entry, location: { label: 'Hà Nội', latitude: 51.5, longitude: -0.12 } }),
    null,
  );
});
