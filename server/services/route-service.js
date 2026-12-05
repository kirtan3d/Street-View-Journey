/**
 * Route service: URL resolution/parsing, custom GPX/KML coordinate routes,
 * Directions fetching with actionable error diagnostics, polyline decoding,
 * and route previews.
 */
const axios = require('axios');
const { decodePolyline, haversineDistance } = require('../lib/geo');

const GOOGLE_DIRECTIONS_URL = 'https://maps.googleapis.com/maps/api/directions/json';

/** Map Google Directions API status codes to clear user/developer hints. */
function formatDirectionsError(data) {
  const status = data?.status || 'UNKNOWN_ERROR';
  const apiMsg = data?.error_message ? ` (${data.error_message})` : '';
  const hints = {
    REQUEST_DENIED: 'Verify your Google Maps API key is valid, Directions API is enabled, and IP/referrer restrictions allow server requests.',
    ZERO_RESULTS: 'No drivable route was found between these locations. Try street addresses or waypoints along connected roads.',
    NOT_FOUND: 'One or more origin/destination waypoints could not be geocoded.',
    OVER_DAILY_LIMIT: 'Google Cloud billing is missing, expired, or daily quota is reached.',
    OVER_QUERY_LIMIT: 'Rate limit or quota exceeded on your Google Maps API key. Wait briefly and retry.',
    INVALID_REQUEST: 'Directions query was malformed. Check that the route link contains both origin and destination.'
  };
  const hint = hints[status] || 'Check network connectivity and the pasted Google Maps directions link.';
  const err = new Error(`Directions API failed [${status}]${apiMsg}. ${hint}`);
  err.code = `DIRECTIONS_${status}`;
  err.hint = hint;
  return err;
}

/**
 * Resolve short-link redirects and extract origin/destination/waypoints.
 */
async function resolveAndParse(url) {
  let finalUrl = String(url || '').trim();
  if (!finalUrl) {
    const err = new Error('Route URL is empty.');
    err.code = 'EMPTY_URL';
    err.hint = 'Paste a Google Maps directions URL or import a GPX/KML track.';
    throw err;
  }

  if (finalUrl.includes('maps.app.goo.gl') || finalUrl.includes('goo.gl/maps') || finalUrl.includes('goo.gl')) {
    try {
      const response = await axios.get(finalUrl, {
        maxRedirects: 10,
        timeout: 12000,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        responseType: 'text'
      });
      finalUrl = response.request.res.responseUrl || response.config.url;
    } catch (e) {
      const err = new Error(`Could not expand short link (${e.code || e.message}). Open the short link in your browser and paste the full /maps/dir/ URL instead.`);
      err.code = 'SHORT_LINK_RESOLVE_FAILED';
      err.hint = 'Short link redirect timed out or was blocked.';
      throw err;
    }
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(finalUrl);
  } catch (_) {
    const err = new Error(`Invalid URL format: "${finalUrl}". Expected https://www.google.com/maps/dir/...`);
    err.code = 'INVALID_URL';
    err.hint = 'Ensure the URL begins with https://.';
    throw err;
  }

  const originParam = parsedUrl.searchParams.get('origin');
  const destParam = parsedUrl.searchParams.get('destination');

  if (originParam && destParam) {
    const waypointsParam = parsedUrl.searchParams.get('waypoints') || '';
    const clean = (s) => decodeURIComponent(s).replace(/\+/g, ' ').trim();
    return {
      origin: clean(originParam),
      destination: clean(destParam),
      waypoints: waypointsParam
        ? waypointsParam.split('|').filter((w) => w.trim() !== '').map((w) => clean(w))
        : [],
      finalUrl
    };
  }

  if (parsedUrl.pathname.includes('/dir/')) {
    const dirPart = parsedUrl.pathname.split('/dir/')[1];
    const segments = dirPart.split('/')
      .map((seg) => decodeURIComponent(seg).replace(/\+/g, ' ').trim())
      .filter((seg) => seg && !seg.startsWith('@') && !seg.startsWith('data='));

    if (segments.length < 2) {
      const err = new Error('Need at least a starting point and destination inside the /maps/dir/ URL.');
      err.code = 'MISSING_WAYPOINTS';
      err.hint = 'Google Maps single-place links (/maps/place/) are not routes. Open Directions first.';
      throw err;
    }
    return {
      origin: segments[0],
      destination: segments[segments.length - 1],
      waypoints: segments.slice(1, -1),
      finalUrl
    };
  }

  const err = new Error('Not a recognizable Google Maps direction URL (/maps/dir/... or ?origin=...&destination=...).');
  err.code = 'UNRECOGNIZED_ROUTE_URL';
  err.hint = 'Use a Google Maps Directions URL or upload a GPX/KML track.';
  throw err;
}

/** Query the Directions API for the driving route. */
async function fetchDirections({ origin, destination, waypoints, apiKey }) {
  const dirQuery = { origin, destination, key: apiKey };
  if (waypoints && waypoints.length > 0) dirQuery.waypoints = waypoints.join('|');
  try {
    return await axios.get(GOOGLE_DIRECTIONS_URL, { params: dirQuery, timeout: 15000 });
  } catch (e) {
    const err = new Error(`Network failure contacting Google Directions API: ${e.code || e.message}`);
    err.code = e.code || 'DIRECTIONS_NETWORK_ERROR';
    err.hint = 'Check internet connection or firewall/proxy settings on the server.';
    throw err;
  }
}

/** Decode all step polylines of a Directions response into [lat, lng] pairs. */
function decodeRouteGeometry(directionsResponseData) {
  const coordinates = [];
  directionsResponseData.routes[0].legs.forEach((leg) => {
    leg.steps.forEach((step) => {
      coordinates.push(...decodePolyline(step.polyline.points));
    });
  });
  return coordinates;
}

/** Normalize custom [lat, lng] coordinates from GPX/KML imports or map-picked waypoints. */
function normalizeCustomCoords(rawCoords) {
  if (!Array.isArray(rawCoords)) return [];
  const clean = [];
  for (const pt of rawCoords) {
    const lat = Number(Array.isArray(pt) ? pt[0] : pt?.lat);
    const lng = Number(Array.isArray(pt) ? pt[1] : pt?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      clean.push([lat, lng]);
    }
  }
  return clean;
}

/** Resolve full route geometry from either custom coordinates or a Google Maps URL. */
async function resolveRouteCoordinates({ url, customCoords, routeLabel, apiKey }) {
  const custom = normalizeCustomCoords(customCoords);
  if (custom.length >= 2) {
    const first = custom[0];
    const last = custom[custom.length - 1];
    return {
      origin: `${first[0].toFixed(4)}, ${first[1].toFixed(4)}`,
      destination: `${last[0].toFixed(4)}, ${last[1].toFixed(4)}`,
      label: routeLabel || 'Custom GPX/KML Track',
      coordinates: custom
    };
  }

  const parsed = await resolveAndParse(url);
  const response = await fetchDirections({
    origin: parsed.origin,
    destination: parsed.destination,
    waypoints: parsed.waypoints,
    apiKey
  });

  if (response.data.status !== 'OK') {
    throw formatDirectionsError(response.data);
  }

  const coordinates = decodeRouteGeometry(response.data);
  if (coordinates.length < 2) {
    const err = new Error('Google Directions returned an empty polyline.');
    err.code = 'EMPTY_POLYLINE';
    throw err;
  }

  const legs = response.data.routes[0]?.legs || [];
  const legsWaypoints = [];
  legs.forEach((leg, i) => {
    if (i === 0 && leg.start_location) {
      legsWaypoints.push([leg.start_location.lat, leg.start_location.lng]);
    }
    if (leg.end_location) {
      legsWaypoints.push([leg.end_location.lat, leg.end_location.lng]);
    }
  });

  return {
    origin: parsed.origin,
    destination: parsed.destination,
    label: `${parsed.origin} to ${parsed.destination}`,
    coordinates,
    legsWaypoints: legsWaypoints.length >= 2 ? legsWaypoints : [coordinates[0], coordinates[coordinates.length - 1]]
  };
}

/** Route length in kilometers. */
function totalDistanceKm(coordinates) {
  let meters = 0;
  for (let i = 0; i < coordinates.length - 1; i++) {
    meters += haversineDistance(coordinates[i], coordinates[i + 1]);
  }
  return meters / 1000;
}

/** Reduce a coordinate list to at most maxPoints samples. */
function decimate(coordinates, maxPoints = 800) {
  if (coordinates.length <= maxPoints) return coordinates;
  const step = Math.ceil(coordinates.length / maxPoints);
  const out = [];
  for (let i = 0; i < coordinates.length; i += step) out.push(coordinates[i]);
  const last = coordinates[coordinates.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

const previewCache = new Map();
const PREVIEW_TTL_MS = 10 * 60 * 1000;

async function previewRoute(url, apiKey, customCoords, routeLabel) {
  const custom = normalizeCustomCoords(customCoords);
  if (custom.length >= 2) {
    return {
      origin: `${custom[0][0].toFixed(4)}, ${custom[0][1].toFixed(4)}`,
      destination: `${custom[custom.length - 1][0].toFixed(4)}, ${custom[custom.length - 1][1].toFixed(4)}`,
      label: routeLabel || 'Custom Track',
      distanceKm: Math.round(totalDistanceKm(custom) * 100) / 100,
      points: decimate(custom).map(([lat, lng]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))])
    };
  }

  const cacheKey = String(url || '').trim();
  const hit = previewCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < PREVIEW_TTL_MS) return hit.data;

  const resolved = await resolveRouteCoordinates({ url: cacheKey, apiKey });
  const data = {
    origin: resolved.origin,
    destination: resolved.destination,
    distanceKm: Math.round(totalDistanceKm(resolved.coordinates) * 100) / 100,
    legsWaypoints: resolved.legsWaypoints,
    points: decimate(resolved.coordinates).map(([lat, lng]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))])
  };
  previewCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

module.exports = {
  resolveAndParse,
  fetchDirections,
  decodeRouteGeometry,
  resolveRouteCoordinates,
  normalizeCustomCoords,
  totalDistanceKm,
  previewRoute,
  formatDirectionsError
};
