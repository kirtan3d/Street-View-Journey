/**
 * Geodesic math and Google encoded-polyline decoding used by the pipeline.
 * All coordinates are [lat, lng] pairs in degrees unless noted.
 */

/**
 * Great-circle distance between two coordinates in meters (Haversine).
 */
function haversineDistance(c1, c2) {
  const R = 6371000; // meters, mean Earth radius
  const dLat = ((c2[0] - c1[0]) * Math.PI) / 180;
  const dLng = ((c2[1] - c1[1]) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos((c1[0] * Math.PI) / 180) * Math.cos((c2[0] * Math.PI) / 180) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Linear interpolation between two coordinates.
 */
function interpolateCoords(p1, p2, fraction) {
  return [
    p1[0] + (p2[0] - p1[0]) * fraction,
    p1[1] + (p2[1] - p1[1]) * fraction
  ];
}

/**
 * Initial bearing (heading) from p1 to p2 in degrees, 0 = north, clockwise.
 */
function calculateBearing(p1, p2) {
  const lat1 = (p1[0] * Math.PI) / 180;
  const lng1 = (p1[1] * Math.PI) / 180;
  const lat2 = (p2[0] * Math.PI) / 180;
  const lng2 = (p2[1] * Math.PI) / 180;

  const y = Math.sin(lng2 - lng1) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) -
            Math.sin(lat1) * Math.cos(lat2) * Math.cos(lng2 - lng1);

  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Decode a Google encoded polyline (RFC: developers.google.com/maps/documentation/utilities/polylinealgorithm)
 * into an array of [lat, lng] pairs.
 */
function decodePolyline(encoded) {
  let index = 0, len = encoded.length;
  let lat = 0, lng = 0;
  const coordinates = [];

  while (index < len) {
    let b, shift = 0, result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = ((result & 1) ? ~(result >> 1) : (result >> 1));
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = ((result & 1) ? ~(result >> 1) : (result >> 1));
    lng += dlng;

    coordinates.push([lat / 1e5, lng / 1e5]);
  }
  return coordinates;
}

/**
 * Circular moving average over compass bearings (in degrees) to smooth
 * sudden yaw spikes at curves and intersections while handling 359° -> 0° wrap.
 */
function smoothHeadings(headings, windowSize = 3) {
  if (!Array.isArray(headings) || headings.length < 3) return headings;
  const half = Math.max(1, Math.floor(windowSize / 2));
  return headings.map((_, idx) => {
    let sumSin = 0;
    let sumCos = 0;
    const start = Math.max(0, idx - half);
    const end = Math.min(headings.length - 1, idx + half);
    for (let j = start; j <= end; j++) {
      const rad = (headings[j] * Math.PI) / 180;
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
    }
    const avg = (Math.atan2(sumSin, sumCos) * 180) / Math.PI;
    return (avg + 360) % 360;
  });
}

/**
 * Distance-sample an array of [lat, lng] coordinates every targetMeters.
 */
function sampleRouteCoordinates(decodedCoords, targetMeters, maxFrames) {
  if (!Array.isArray(decodedCoords) || decodedCoords.length < 2) return [];
  const sampledCoords = [decodedCoords[0]];
  let accumulatedDist = 0;
  let lastSampled = decodedCoords[0];
  const targetDist = Math.max(5, Number(targetMeters) || 100);

  for (let i = 0; i < decodedCoords.length - 1; i++) {
    const p1 = decodedCoords[i];
    const p2 = decodedCoords[i + 1];
    const dist = haversineDistance(p1, p2);
    if (dist <= 0) continue;

    let segmentPos = 0;
    while (accumulatedDist + (dist - segmentPos) >= targetDist) {
      const needed = targetDist - accumulatedDist;
      const fraction = (segmentPos + needed) / dist;
      const interpolated = interpolateCoords(p1, p2, fraction);
      sampledCoords.push(interpolated);
      lastSampled = interpolated;
      segmentPos += needed;
      accumulatedDist = 0;
      if (maxFrames && sampledCoords.length > maxFrames) return sampledCoords;
    }
    accumulatedDist += (dist - segmentPos);
  }
  const lastPt = decodedCoords[decodedCoords.length - 1];
  if (haversineDistance(lastSampled, lastPt) > targetDist / 2) {
    sampledCoords.push(lastPt);
  }
  return sampledCoords;
}

module.exports = {
  haversineDistance,
  interpolateCoords,
  calculateBearing,
  decodePolyline,
  smoothHeadings,
  sampleRouteCoordinates
};
