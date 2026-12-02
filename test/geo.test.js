const test = require('node:test');
const assert = require('node:assert/strict');
const {
  haversineDistance,
  interpolateCoords,
  calculateBearing,
  decodePolyline,
  smoothHeadings,
  sampleRouteCoordinates
} = require('../server/lib/geo');

test('haversineDistance returns zero for identical coordinates and accurate meter distances', () => {
  assert.equal(haversineDistance([40.758, -73.9855], [40.758, -73.9855]), 0);
  // Times Square to Columbus Circle is ~1.13 km
  const meters = haversineDistance([40.758, -73.9855], [40.7681, -73.9819]);
  assert.ok(meters > 1100 && meters < 1200, `Expected ~1163m, got ${meters}`);
});

test('interpolateCoords computes linear midpoint between two points', () => {
  const mid = interpolateCoords([40, -74], [42, -72], 0.5);
  assert.deepEqual(mid, [41, -73]);
});

test('calculateBearing resolves cardinal compass directions accurately', () => {
  const north = calculateBearing([0, 0], [1, 0]);
  const east = calculateBearing([0, 0], [0, 1]);
  const south = calculateBearing([1, 0], [0, 0]);
  const west = calculateBearing([0, 1], [0, 0]);

  assert.ok(Math.abs(north - 0) < 1e-6);
  assert.ok(Math.abs(east - 90) < 1e-6);
  assert.ok(Math.abs(south - 180) < 1e-6);
  assert.ok(Math.abs(west - 270) < 1e-6);
});

test('decodePolyline matches Google Encoded Polyline Algorithm reference example', () => {
  const encoded = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
  const points = decodePolyline(encoded);
  assert.equal(points.length, 3);
  assert.ok(Math.abs(points[0][0] - 38.5) < 1e-5);
  assert.ok(Math.abs(points[0][1] - -120.2) < 1e-5);
  assert.ok(Math.abs(points[1][0] - 40.7) < 1e-5);
  assert.ok(Math.abs(points[1][1] - -120.95) < 1e-5);
  assert.ok(Math.abs(points[2][0] - 43.252) < 1e-5);
  assert.ok(Math.abs(points[2][1] - -126.453) < 1e-5);
});

test('smoothHeadings uses circular mean across 359/0 degree wraparound', () => {
  const smoothed = smoothHeadings([355, 5, 358, 2], 3);
  assert.equal(smoothed.length, 4);
  for (const h of smoothed) {
    assert.ok(h >= 354 || h <= 6, `Heading ${h} drifted away from North across 0/360 boundary`);
  }
});

test('sampleRouteCoordinates samples along a segment at requested meter intervals and honors maxFrames', () => {
  // ~0.01 deg lat ≈ 1112 m
  const line = [[0, 0], [0.01, 0]];
  const sampled = sampleRouteCoordinates(line, 100);
  assert.ok(sampled.length >= 11 && sampled.length <= 13, `Expected ~12 samples, got ${sampled.length}`);
  assert.deepEqual(sampled[0], [0, 0]);

  const capped = sampleRouteCoordinates(line, 10, 5);
  assert.ok(capped.length <= 6);
});
