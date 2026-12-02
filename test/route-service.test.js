const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveAndParse,
  normalizeCustomCoords,
  totalDistanceKm
} = require('../server/services/route-service');

test('resolveAndParse extracts origin, destination, and waypoints from /dir/ URLs', async () => {
  const res = await resolveAndParse(
    'https://www.google.com/maps/dir/Times+Square,+NY/Midtown,+NY/Central+Park,+NY/@40.76,-73.98,14z/data=!3m1!4b1'
  );
  assert.equal(res.origin, 'Times Square, NY');
  assert.equal(res.destination, 'Central Park, NY');
  assert.deepEqual(res.waypoints, ['Midtown, NY']);
});

test('resolveAndParse parses query-parameter ?origin=...&destination=... links', async () => {
  const res = await resolveAndParse(
    'https://www.google.com/maps/dir/?api=1&origin=Seattle%2C%20WA&destination=Portland%2C%20OR&waypoints=Tacoma%2C%20WA%7COlympia%2C%20WA'
  );
  assert.equal(res.origin, 'Seattle, WA');
  assert.equal(res.destination, 'Portland, OR');
  assert.deepEqual(res.waypoints, ['Tacoma, WA', 'Olympia, WA']);
});

test('resolveAndParse rejects empty and single-place URLs with structured error codes', async () => {
  await assert.rejects(resolveAndParse(''), (err) => err.code === 'EMPTY_URL');
  await assert.rejects(
    resolveAndParse('https://www.google.com/maps/place/Central+Park'),
    (err) => err.code === 'UNRECOGNIZED_ROUTE_URL' && Boolean(err.hint)
  );
  await assert.rejects(
    resolveAndParse('https://www.google.com/maps/dir/Times+Square'),
    (err) => err.code === 'MISSING_WAYPOINTS'
  );
});

test('normalizeCustomCoords filters invalid entries and accepts tuple or object points', () => {
  const clean = normalizeCustomCoords([
    [40.75, -73.98],
    { lat: 40.76, lng: -73.97 },
    { lat: 999, lng: 0 }, // invalid latitude
    ['abc', 12]
  ]);
  assert.deepEqual(clean, [[40.75, -73.98], [40.76, -73.97]]);
  assert.ok(totalDistanceKm(clean) > 1.2 && totalDistanceKm(clean) < 1.6);
});
