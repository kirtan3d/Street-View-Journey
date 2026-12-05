/**
 * Google Maps bootstrap, route rendering, animated preview marker,
 * and Canvas Vector Route Map fallback (used in demoMode without a browser key).
 */
import {
  GMAPS_LOADER_URL, DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM,
  ROUTE_COLOR, ROUTE_ACTIVE_COLOR, START_COLOR, END_COLOR, MISSING_COLOR
} from './config.js';
import { state } from './state.js';
import { DOM } from './dom.js';
import { log } from './logger.js';

/**
 * Initialize the map. With a stored key the Maps JS API loads immediately;
 * without one the map canvas shows a clear onboarding card with a button.
 */
export function initMap() {
  const savedKey = localStorage.getItem('gmaps_api_key');
  if (savedKey) {
    loadGoogleMaps(savedKey);
  } else {
    if (DOM.mapSkeleton) DOM.mapSkeleton.classList.add('is-hidden');
    if (DOM.mapView) {
      DOM.mapView.innerHTML =
        '<div class="map-placeholder">' +
          '<div class="map-placeholder-card">' +
            '<div class="map-placeholder-icon"><svg class="icon" aria-hidden="true"><use href="#i-key"></use></svg></div>' +
            '<strong>Interactive Google Map unavailable</strong>' +
            '<p>Add a Google Maps API key in Settings to render the full tile map. Vector path preview still works in demo mode.</p>' +
            '<button type="button" class="btn btn-sm btn-primary" id="map-open-settings-btn">Open Settings</button>' +
          '</div>' +
        '</div>';
      const btn = document.getElementById('map-open-settings-btn');
      if (btn && DOM.openSettingsBtn) {
        btn.addEventListener('click', () => DOM.openSettingsBtn.click());
      }
    }
  }
}

function showMapErrorCard(title, message) {
  if (DOM.mapSkeleton) DOM.mapSkeleton.classList.add('is-hidden');
  if (!DOM.mapView) return;
  DOM.mapView.innerHTML =
    '<div class="map-placeholder">' +
      '<div class="map-placeholder-card">' +
        '<div class="map-placeholder-icon"><svg class="icon" aria-hidden="true"><use href="#i-warn"></use></svg></div>' +
        `<strong>${title}</strong>` +
        `<p>${message}</p>` +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">' +
          '<button type="button" class="btn btn-sm btn-primary" id="map-open-settings-btn">Open Settings</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="map-open-guide-btn">API Guide</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  const settingsBtn = document.getElementById('map-open-settings-btn');
  if (settingsBtn && DOM.openSettingsBtn) {
    settingsBtn.addEventListener('click', () => DOM.openSettingsBtn.click());
  }
  const guideBtn = document.getElementById('map-open-guide-btn');
  if (guideBtn && DOM.openGuideBtn) {
    guideBtn.addEventListener('click', () => DOM.openGuideBtn.click());
  }
}

/**
 * Inject the Maps JS API script and build the map once available.
 */
export function loadGoogleMaps(key) {
  if (!key || state.mapReady || document.getElementById('gmaps-script')) return;

  if (DOM.mapView) DOM.mapView.innerHTML = '';
  if (DOM.mapSkeleton) DOM.mapSkeleton.classList.remove('is-hidden');

  window.gm_authFailure = () => {
    state.mapReady = false;
    log('Google Maps JavaScript API rejected the API key or is not enabled.', 'error');
    showMapErrorCard(
      'Google Maps could not initialize',
      'Verify your API key and make sure the Maps JavaScript API is enabled in Google Cloud.'
    );
  };

  const script = document.createElement('script');
  script.id = 'gmaps-script';
  script.src = `${GMAPS_LOADER_URL}?key=${encodeURIComponent(key)}&v=weekly&libraries=marker&loading=async`;
  script.async = true;
  script.onerror = () => {
    log('Failed to load the Google Maps JS API. Check your key and network.', 'error');
    showMapErrorCard(
      'Could not load Google Maps',
      'Check your network connection or API key restrictions, then try again.'
    );
  };
  document.head.appendChild(script);

  const waitForApi = setInterval(() => {
    if (window.google && window.google.maps && window.google.maps.Map) {
      clearInterval(waitForApi);
      buildMap();
    }
  }, 200);
  setTimeout(() => {
    clearInterval(waitForApi);
    if (!state.mapReady && DOM.mapSkeleton && !DOM.mapSkeleton.classList.contains('is-hidden')) {
      showMapErrorCard(
        'Map load timed out',
        'Google Maps took too long to respond. Check your connection or API key.'
      );
    }
  }, 20000);
}

function buildMap() {
  const el = DOM.mapView;
  if (!el || state.mapReady) return;

  state.map = new google.maps.Map(el, {
    center: DEFAULT_MAP_CENTER,
    zoom: DEFAULT_MAP_ZOOM,
    mapTypeId: state.mapStyle,
    mapId: 'DEMO_MAP_ID',
    disableDefaultUI: false,
    zoomControl: true,
    mapTypeControl: false,
    scaleControl: true,
    streetViewControl: false,
    fullscreenControl: true,
    clickableIcons: false,
    backgroundColor: '#0b121f'
  });
  state.mapReady = true;

  if (DOM.mapSkeleton) DOM.mapSkeleton.classList.add('is-hidden');
  if (DOM.mapVectorCanvas) DOM.mapVectorCanvas.classList.add('hidden');
  const pillsBar = document.querySelector('.map-style-pills');
  if (pillsBar) pillsBar.classList.remove('hidden');

  if (state.validFrames.length > 0) drawOriginalRouteOnMap();
  else if (state.routePreview?.points?.length > 1) drawRoutePreview(state.routePreview.points);
  if (state.missingCoords.length > 0) drawMissingCoordsOnMap();
}

export function drawOriginalRouteOnMap() {
  if (!state.mapReady || state.validFrames.length < 2) return;

  const points = state.validFrames.map((f) => ({ lat: f.lat, lng: f.lng }));

  state.routePolyline = new google.maps.Polyline({
    path: points,
    geodesic: true,
    strokeColor: ROUTE_COLOR,
    strokeOpacity: 0.5,
    strokeWeight: 5,
    map: state.map
  });

  const bounds = new google.maps.LatLngBounds();
  points.forEach((p) => bounds.extend(p));
  state.map.fitBounds(bounds, 36);

  state.startMarker = new google.maps.marker.AdvancedMarkerElement({
    position: points[0],
    map: state.map,
    title: 'Origin',
    content: buildDotMarker(START_COLOR)
  });

  state.endMarker = new google.maps.marker.AdvancedMarkerElement({
    position: points[points.length - 1],
    map: state.map,
    title: 'Destination',
    content: buildDotMarker(END_COLOR)
  });

  setupActiveMapMarker(points[0].lat, points[0].lng, state.validFrames[0].heading);

  state.activePathPolyline = new google.maps.Polyline({
    path: [],
    geodesic: true,
    strokeColor: ROUTE_ACTIVE_COLOR,
    strokeOpacity: 0.95,
    strokeWeight: 6,
    map: state.map
  });
}

export function drawMissingCoordsOnMap() {
  if (state.missingMarkers && state.missingMarkers.length > 0) {
    state.missingMarkers.forEach((m) => m.setMap(null));
    state.missingMarkers = [];
  }

  if (!state.mapReady) {
    if (state.routePreview?.points?.length > 1) {
      drawVectorRouteCanvas(
        state.routePreview.points,
        0,
        state.routePreview.points[0][0],
        state.routePreview.points[0][1],
        0
      );
    }
    return;
  }

  if (state.missingCoords.length === 0) return;

  state.missingCoords.forEach((coord) => {
    const marker = new google.maps.marker.AdvancedMarkerElement({
      position: { lat: coord[0], lng: coord[1] },
      map: state.map,
      title: 'Street View coverage missing here',
      content: buildDotMarker(MISSING_COLOR, 5)
    });
    state.missingMarkers.push(marker);
  });

  log(`Plotted ${state.missingCoords.length} missing Street View points on the map.`, 'warn');
}

/**
 * Zero-sized anchor wrapper so Google Maps AdvancedMarkerElement pins the
 * exact center of the dot onto (lat, lng) instead of its bottom edge.
 */
function buildDotMarker(color, size = 7) {
  const anchor = document.createElement('div');
  anchor.style.cssText = 'position:relative;width:0;height:0;';
  anchor.innerHTML = `<svg width="${size * 2}" height="${size * 2}" viewBox="0 0 ${size * 2} ${size * 2}" xmlns="http://www.w3.org/2000/svg" style="position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:block;"><circle cx="${size}" cy="${size}" r="${size - 1}" fill="${color}" stroke="#ffffff" stroke-width="2"/></svg>`;
  return anchor;
}

/**
 * Center-anchored directional arrow rotated to the route bearing.
 */
function buildActiveArrowElement(heading) {
  const rotation = (Number(heading) || 0) - 45;
  const anchor = document.createElement('div');
  anchor.style.cssText = 'position:relative;width:0;height:0;';
  anchor.innerHTML = `<div class="map-active-arrow" style="position:absolute;left:0;top:0;transform:translate(-50%,-50%) rotate(${rotation}deg);"><svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:block;"><path d="M21 3 10.5 21l-2.2-7.3L3 11.5 21 3Z" fill="${ROUTE_ACTIVE_COLOR}" stroke="#ffffff" stroke-width="1.6"/></svg></div>`;
  return anchor;
}

export function setupActiveMapMarker(lat, lng, heading) {
  if (!state.mapReady) return;
  if (state.activeMarker) {
    state.activeMarker.setMap(null);
    state.activeMarker = null;
  }

  state.activeMarker = new google.maps.marker.AdvancedMarkerElement({
    position: { lat, lng },
    map: state.map,
    title: 'Current position',
    content: buildActiveArrowElement(heading)
  });

  state.map.panTo({ lat, lng });
}

export function updateActiveProgressOnMap(lat, lng, heading) {
  if (!state.mapReady || !state.activeMarker || !state.activePathPolyline) return;

  state.activeMarker.position = { lat, lng };
  state.activeMarker.content = buildActiveArrowElement(heading);

  const path = state.activePathPolyline.getPath();
  path.push(new google.maps.LatLng(lat, lng));

  const bounds = state.map.getBounds();
  if (bounds && !bounds.contains({ lat, lng })) {
    state.map.panTo({ lat, lng });
  }
}

export function updateActiveMarkerPosition(lat, lng, heading, extendToIndex = -1) {
  if (!state.mapReady) return;

  if (state.activeMarker) {
    state.activeMarker.position = { lat, lng };
    state.activeMarker.content = buildActiveArrowElement(heading);
  } else {
    setupActiveMapMarker(lat, lng, heading);
  }

  if (extendToIndex >= 0 && state.activePathPolyline) {
    const activeCoords = state.validFrames.slice(0, extendToIndex + 1).map((f) => ({ lat: f.lat, lng: f.lng }));
    state.activePathPolyline.setPath(activeCoords);
  } else if (state.map) {
    const bounds = state.map.getBounds();
    if (bounds && !bounds.contains({ lat, lng })) {
      state.map.panTo({ lat, lng });
    }
  }
}

/**
 * Draw the route preview on Google Maps (or fall back to the vector canvas
 * if Google Maps JS API isn't loaded, e.g. demoMode without browser key).
 */
export function drawRoutePreview(points) {
  if (!points || points.length < 2) return;

  if (!state.mapReady) {
    drawVectorRouteCanvas(points, 0, points[0][0], points[0][1], 0);
    return;
  }

  if (DOM.mapVectorCanvas) DOM.mapVectorCanvas.classList.add('hidden');
  clearRoutePreview();

  const path = points.map(([lat, lng]) => ({ lat, lng }));
  state.previewPolyline = new google.maps.Polyline({
    path,
    geodesic: true,
    strokeColor: ROUTE_COLOR,
    strokeOpacity: 0.45,
    strokeWeight: 4,
    map: state.map
  });

  state.previewTrailPolyline = new google.maps.Polyline({
    path: [path[0]],
    geodesic: true,
    strokeColor: ROUTE_ACTIVE_COLOR,
    strokeOpacity: 0.95,
    strokeWeight: 6,
    map: state.map
  });

  state.previewStartMarker = new google.maps.marker.AdvancedMarkerElement({
    position: path[0],
    map: state.map,
    title: 'Origin',
    content: buildDotMarker(START_COLOR)
  });
  state.previewEndMarker = new google.maps.marker.AdvancedMarkerElement({
    position: path[path.length - 1],
    map: state.map,
    title: 'Destination',
    content: buildDotMarker(END_COLOR)
  });
  state.previewAnimatedMarker = new google.maps.marker.AdvancedMarkerElement({
    position: path[0],
    map: state.map,
    title: 'Preview marker',
    content: buildActiveArrowElement(0)
  });

  const bounds = new google.maps.LatLngBounds();
  path.forEach((p) => bounds.extend(p));
  state.map.fitBounds(bounds, 44);
}

/**
 * Update the animated preview marker and progressive trail along the route.
 */
export function updatePreviewMarkerOnMap(points, segIdx, lat, lng, heading) {
  if (!points || points.length < 2) return;

  if (!state.mapReady) {
    drawVectorRouteCanvas(points, segIdx, lat, lng, heading);
    return;
  }

  if (state.previewAnimatedMarker) {
    state.previewAnimatedMarker.position = { lat, lng };
    state.previewAnimatedMarker.content = buildActiveArrowElement(heading);
  }
  if (state.previewTrailPolyline) {
    const trail = points.slice(0, segIdx + 1).map(([plat, plng]) => ({ lat: plat, lng: plng }));
    trail.push({ lat, lng });
    state.previewTrailPolyline.setPath(trail);
  }
}

/**
 * Vector route canvas renderer: draws the real decoded lat/lng route path,
 * start/end markers, glowing progress trail, and directional arrow on a
 * technical cartographic grid whenever Google Maps JS API is unavailable.
 */
function drawVectorRouteCanvas(points, segIdx, curLat, curLng, heading) {
  const canvas = DOM.mapVectorCanvas;
  if (!canvas || points.length < 2) return;

  canvas.classList.remove('hidden');
  const pillsBar = document.querySelector('.map-style-pills');
  if (pillsBar) pillsBar.classList.add('hidden');
  if (DOM.mapRecenterBtn) DOM.mapRecenterBtn.classList.add('hidden');
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(300, Math.round(rect.width));
  const h = Math.max(240, Math.round(rect.height));

  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Subtle cartographic grid
  ctx.strokeStyle = 'rgba(148, 170, 200, 0.07)';
  ctx.lineWidth = 1;
  const step = 44;
  for (let x = step; x < w; x += step) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = step; y < h; y += step) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Compute bounding box
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  const pad = 56;
  const latSpan = Math.max(0.002, maxLat - minLat);
  const lngSpan = Math.max(0.002, maxLng - minLng);
  const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const cosLat = Math.max(0.2, Math.cos(midLatRad));
  const adjLngSpan = lngSpan * cosLat;

  const scale = Math.min((w - pad * 2) / adjLngSpan, (h - pad * 2) / latSpan);
  const ox = (w - adjLngSpan * scale) / 2;
  const oy = (h - latSpan * scale) / 2;

  const project = (lat, lng) => [
    ox + (lng - minLng) * cosLat * scale,
    h - (oy + (lat - minLat) * scale)
  ];

  // Base route polyline
  ctx.beginPath();
  points.forEach(([lat, lng], i) => {
    const [px, py] = project(lat, lng);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = 'rgba(148, 170, 200, 0.35)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Active progressive trail
  const [cx, cy] = project(curLat, curLng);
  ctx.beginPath();
  for (let i = 0; i <= Math.min(segIdx, points.length - 1); i++) {
    const [px, py] = project(points[i][0], points[i][1]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineTo(cx, cy);
  ctx.strokeStyle = '#ff6a00';
  ctx.lineWidth = 5;
  ctx.stroke();

  // Missing Street View gap dots in vector canvas fallback
  if (Array.isArray(state.missingCoords) && state.missingCoords.length > 0) {
    state.missingCoords.forEach(([mlat, mlng]) => {
      const [mx, my] = project(mlat, mlng);
      ctx.beginPath();
      ctx.arc(mx, my, 4, 0, Math.PI * 2);
      ctx.fillStyle = MISSING_COLOR;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    });
  }

  // Origin & Destination markers
  const [sx, sy] = project(points[0][0], points[0][1]);
  const [ex, ey] = project(points[points.length - 1][0], points[points.length - 1][1]);
  [[sx, sy, START_COLOR], [ex, ey, END_COLOR]].forEach(([px, py, color]) => {
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  });

  // Animated directional marker with glow halo
  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 106, 0, 0.22)';
  ctx.fill();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((heading * Math.PI) / 180);
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(7, 8);
  ctx.lineTo(0, 4);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.fillStyle = '#ff6a00';
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();
}

export function recenterMapBounds() {
  if (!state.mapReady || !state.map) return;
  const bounds = new google.maps.LatLngBounds();
  let count = 0;

  if (state.validFrames.length > 0) {
    state.validFrames.forEach((f) => {
      bounds.extend({ lat: f.lat, lng: f.lng });
      count++;
    });
  } else if (state.routePreview?.points?.length > 0) {
    state.routePreview.points.forEach(([lat, lng]) => {
      bounds.extend({ lat, lng });
      count++;
    });
  }

  if (count > 0) state.map.fitBounds(bounds, 40);
}

export function clearRoutePreview() {
  if (state.previewPolyline) { state.previewPolyline.setMap(null); state.previewPolyline = null; }
  if (state.previewTrailPolyline) { state.previewTrailPolyline.setMap(null); state.previewTrailPolyline = null; }
  if (state.previewAnimatedMarker) { state.previewAnimatedMarker.setMap(null); state.previewAnimatedMarker = null; }
  if (state.previewStartMarker) { state.previewStartMarker.setMap(null); state.previewStartMarker = null; }
  if (state.previewEndMarker) { state.previewEndMarker.setMap(null); state.previewEndMarker = null; }
  if (DOM.mapVectorCanvas) DOM.mapVectorCanvas.classList.add('hidden');
}

export function showMapNote(show, text) {
  if (!DOM.mapNote) return;
  DOM.mapNote.classList.toggle('is-hidden', !show);
  if (text && DOM.mapNoteText) DOM.mapNoteText.textContent = text;
}

export function clearMapLayers() {
  clearRoutePreview();
  [state.routePolyline, state.activePathPolyline, state.startMarker, state.endMarker, state.activeMarker]
    .forEach((layer) => {
      if (layer) layer.setMap(null);
    });
  state.routePolyline = null;
  state.activePathPolyline = null;
  state.startMarker = null;
  state.endMarker = null;
  state.activeMarker = null;

  if (state.missingMarkers && state.missingMarkers.length > 0) {
    state.missingMarkers.forEach((marker) => marker.setMap(null));
  }
  state.missingMarkers = [];
  state.missingCoords = [];

  if (DOM.scrubberContainer) DOM.scrubberContainer.classList.add('hidden');
  state.validFrames = [];
}

export function applyMapStyle(style) {
  const valid = ['roadmap', 'satellite', 'hybrid', 'terrain'];
  state.mapStyle = valid.includes(style) ? style : 'roadmap';
  if (state.mapReady && state.map) {
    state.map.setMapTypeId(state.mapStyle);
  }
  if (DOM.mapStylePills) {
    DOM.mapStylePills.forEach((pill) => {
      const active = pill.dataset.mapStyle === state.mapStyle;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', String(active));
    });
  }
}
