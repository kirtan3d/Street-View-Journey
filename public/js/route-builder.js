/**
 * Route builder helpers:
 *   1. GPX / KML track importer (client-side XML parsing -> state.customCoords)
 *   2. Interactive map-click Origin/Waypoint/Destination route picker & editor
 *      (add points by clicking map, drag pins to adjust, reorder or remove stops)
 *   3. Free Street View Coverage Dry-Run checker (Metadata API, $0)
 */
import { DOM } from './dom.js';
import { state } from './state.js';
import { log } from './logger.js';
import { showToast } from './toast.js';
import { clearMapLayers, drawMissingCoordsOnMap, drawRoutePreview } from './map-view.js';
import { START_COLOR, END_COLOR, ROUTE_COLOR } from './config.js';

let pickClickListener = null;
let pickedWaypoints = [];
let pickerMarkers = [];
let pickerPolyline = null;
let editedFromPreview = false;

/** Parse GPX or KML text into normalized { label, coords: [[lat, lng], ...] }. */
export function parseTrackXml(xmlText, fileName = 'Imported Track') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('File is not valid GPX or KML XML.');
  }

  const lower = fileName.toLowerCase();
  const coords = [];

  if (lower.endsWith('.gpx') || doc.getElementsByTagName('trkpt').length > 0 || doc.getElementsByTagName('rtept').length > 0) {
    const nodes = [
      ...Array.from(doc.getElementsByTagName('trkpt')),
      ...Array.from(doc.getElementsByTagName('rtept'))
    ];
    for (const pt of nodes) {
      const lat = parseFloat(pt.getAttribute('lat'));
      const lon = parseFloat(pt.getAttribute('lon'));
      if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lat, lon]);
    }
  } else {
    const coordNodes = Array.from(doc.getElementsByTagName('coordinates'));
    for (const node of coordNodes) {
      const tokens = node.textContent.trim().split(/\s+/);
      for (const tok of tokens) {
        const parts = tok.split(',');
        if (parts.length >= 2) {
          const lon = parseFloat(parts[0]);
          const lat = parseFloat(parts[1]);
          if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lat, lon]);
        }
      }
    }
  }

  if (coords.length < 2) {
    throw new Error('Track must contain at least 2 geographic points.');
  }

  const nameNode = doc.querySelector('trk > name, Document > name, metadata > name');
  const label = (nameNode && nameNode.textContent.trim()) || fileName.replace(/\.(gpx|kml)$/i, '');
  return { label, coords };
}

/** Clear any custom GPX/KML coordinate state when switching back to URL entry. */
export function clearCustomTrack() {
  state.customCoords = null;
  state.routeLabel = '';
  const pill = document.getElementById('gpx-active-pill');
  if (pill) pill.classList.add('hidden');
}

/** Extract lat,lng pairs if the current URL already contains coordinate path segments. */
function parseLatLngSegmentsFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!u.pathname.includes('/dir/')) return [];
    const segs = u.pathname.split('/dir/')[1]
      .split('/')
      .map((s) => decodeURIComponent(s).trim())
      .filter((s) => s && !s.startsWith('@') && !s.startsWith('data='));
    const pts = [];
    for (const s of segs) {
      const m = s.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (!m) return [];
      const lat = parseFloat(m[1]);
      const lng = parseFloat(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) pts.push([lat, lng]);
    }
    return pts.length >= 2 ? pts : [];
  } catch (_) {
    return [];
  }
}

function hydrateExistingWaypoints() {
  const fromUrl = parseLatLngSegmentsFromUrl(DOM.routeUrl?.value?.trim() || state.routeUrl || '');
  if (fromUrl.length >= 2) return fromUrl.map(([lat, lng]) => [lat, lng]);

  if (state.routePreview?.legsWaypoints?.length >= 2) {
    return state.routePreview.legsWaypoints.map(([lat, lng]) => [lat, lng]);
  }
  if (state.routePreview?.points?.length >= 2) {
    const pts = state.routePreview.points;
    return [
      [pts[0][0], pts[0][1]],
      [pts[pts.length - 1][0], pts[pts.length - 1][1]]
    ];
  }
  if (Array.isArray(state.customCoords) && state.customCoords.length >= 2) {
    const pts = state.customCoords;
    return [
      [pts[0][0], pts[0][1]],
      [pts[pts.length - 1][0], pts[pts.length - 1][1]]
    ];
  }
  return [];
}

function clearPickerVisuals() {
  pickerMarkers.forEach((m) => { if (m) m.map = null; });
  pickerMarkers = [];
  if (pickerPolyline) {
    pickerPolyline.setMap(null);
    pickerPolyline = null;
  }
}

function syncPickedPolylineAndListOnly() {
  if (pickerPolyline) {
    pickerPolyline.setPath(pickedWaypoints.map(([lat, lng]) => ({ lat, lng })));
  }
  renderPickerList();
}

function renderPickerList() {
  const list = document.getElementById('picker-points-list');
  const applyBtn = document.getElementById('picker-apply-btn');
  const undoBtn = document.getElementById('picker-undo-btn');

  if (undoBtn) undoBtn.disabled = pickedWaypoints.length === 0;
  if (applyBtn) applyBtn.disabled = pickedWaypoints.length < 2;
  if (!list) return;

  if (pickedWaypoints.length === 0) {
    list.innerHTML = '<li class="picker-empty">Click anywhere on the map to place Start, optional stops, and Destination.</li>';
    return;
  }

  list.innerHTML = '';
  pickedWaypoints.forEach((pt, idx) => {
    const li = document.createElement('li');
    const isStart = idx === 0;
    const isEnd = idx === pickedWaypoints.length - 1 && pickedWaypoints.length > 1;
    const role = isStart ? 'Start' : (isEnd ? 'End' : `Stop ${idx}`);
    const badgeColor = isStart ? START_COLOR : (isEnd ? END_COLOR : '#ff9f43');

    const focusBtn = document.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className = 'picker-coord-btn';
    focusBtn.title = 'Center map on this waypoint';
    const badge = document.createElement('span');
    badge.className = 'picker-badge';
    badge.style.background = badgeColor;
    badge.textContent = isStart ? 'S' : (isEnd ? 'E' : String(idx));
    const roleEl = document.createElement('strong');
    roleEl.textContent = role;
    const coordEl = document.createElement('span');
    coordEl.className = 'picker-coords';
    coordEl.textContent = `${pt[0].toFixed(5)}, ${pt[1].toFixed(5)}`;
    focusBtn.append(badge, roleEl, coordEl);
    focusBtn.addEventListener('click', () => {
      if (state.mapReady && state.map) state.map.panTo({ lat: pt[0], lng: pt[1] });
    });

    const controls = document.createElement('div');
    controls.className = 'picker-item-actions';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'picker-mini-btn';
    upBtn.textContent = '↑';
    upBtn.setAttribute('aria-label', `Move ${role} up`);
    upBtn.title = 'Move up';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => {
      if (idx === 0) return;
      [pickedWaypoints[idx - 1], pickedWaypoints[idx]] = [pickedWaypoints[idx], pickedWaypoints[idx - 1]];
      renderPickerState();
    });

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'picker-mini-btn';
    downBtn.textContent = '↓';
    downBtn.setAttribute('aria-label', `Move ${role} down`);
    downBtn.title = 'Move down';
    downBtn.disabled = idx === pickedWaypoints.length - 1;
    downBtn.addEventListener('click', () => {
      if (idx >= pickedWaypoints.length - 1) return;
      [pickedWaypoints[idx], pickedWaypoints[idx + 1]] = [pickedWaypoints[idx + 1], pickedWaypoints[idx]];
      renderPickerState();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'picker-mini-btn picker-mini-del';
    delBtn.textContent = '×';
    delBtn.setAttribute('aria-label', `Remove ${role}`);
    delBtn.title = 'Remove waypoint';
    delBtn.addEventListener('click', () => {
      pickedWaypoints.splice(idx, 1);
      renderPickerState();
    });

    controls.append(upBtn, downBtn, delBtn);
    li.append(focusBtn, controls);
    list.appendChild(li);
  });
}

function renderPickerState({ fitBounds = false } = {}) {
  renderPickerList();
  clearPickerVisuals();
  if (!state.mapReady || !state.map || pickedWaypoints.length === 0) return;

  const bounds = new google.maps.LatLngBounds();

  pickedWaypoints.forEach((pt, idx) => {
    const isStart = idx === 0;
    const isEnd = idx === pickedWaypoints.length - 1 && pickedWaypoints.length > 1;
    const color = isStart ? START_COLOR : (isEnd ? END_COLOR : '#ff9f43');

    const pin = document.createElement('div');
    pin.className = 'picker-map-pin is-draggable';
    pin.style.background = color;
    pin.textContent = isStart ? 'S' : (isEnd ? 'E' : String(idx));
    pin.title = 'Drag to reposition waypoint';
    // Shift down 50% from AdvancedMarkerElement's bottom-center anchor so
    // the pin circle centers geometrically on (lat, lng) with a full 26x26 hit box.
    pin.style.transform = 'translateY(50%)';

    bounds.extend({ lat: pt[0], lng: pt[1] });

    if (google.maps.marker?.AdvancedMarkerElement) {
      const m = new google.maps.marker.AdvancedMarkerElement({
        position: { lat: pt[0], lng: pt[1] },
        map: state.map,
        content: pin,
        gmpDraggable: true,
        title: `${isStart ? 'Start' : (isEnd ? 'Destination' : `Stop ${idx}`)} (drag to move)`
      });
      m.addListener('dragend', (ev) => {
        const pos = ev?.latLng || m.position;
        if (!pos) return;
        const lat = typeof pos.lat === 'function' ? pos.lat() : pos.lat;
        const lng = typeof pos.lng === 'function' ? pos.lng() : pos.lng;
        pickedWaypoints[idx] = [lat, lng];
        syncPickedPolylineAndListOnly();
      });
      pickerMarkers.push(m);
    } else {
      const m = new google.maps.Marker({
        position: { lat: pt[0], lng: pt[1] },
        map: state.map,
        draggable: true,
        label: isStart ? 'S' : (isEnd ? 'E' : String(idx))
      });
      m.addListener('dragend', (ev) => {
        if (!ev?.latLng) return;
        pickedWaypoints[idx] = [ev.latLng.lat(), ev.latLng.lng()];
        syncPickedPolylineAndListOnly();
      });
      pickerMarkers.push(m);
    }
  });

  if (pickedWaypoints.length >= 2) {
    pickerPolyline = new google.maps.Polyline({
      path: pickedWaypoints.map(([lat, lng]) => ({ lat, lng })),
      strokeColor: ROUTE_COLOR,
      strokeOpacity: 0.9,
      strokeWeight: 4,
      map: state.map
    });
  }

  if (fitBounds && pickedWaypoints.length >= 2) {
    state.map.fitBounds(bounds, 50);
  }
}

export function stopMapPicking({ restorePreview = false } = {}) {
  if (pickClickListener && window.google?.maps?.event) {
    google.maps.event.removeListener(pickClickListener);
  }
  pickClickListener = null;
  if (DOM.stage) DOM.stage.classList.remove('is-picking');
  const routeAct = document.getElementById('act-route');
  if (routeAct) routeAct.classList.remove('is-picking');
  if (state.map) state.map.setOptions({ draggableCursor: null });
  clearPickerVisuals();

  if (restorePreview && state.routePreview?.points?.length >= 2) {
    drawRoutePreview(state.routePreview.points);
  }
  editedFromPreview = false;
}

export function startMapPicking({ editExisting = true, fromPreview = false } = {}) {
  if (!state.mapReady || !state.map) {
    showToast('Add a Google Maps API key in Settings first so the interactive map loads.', 'warn');
    if (DOM.openSettingsBtn) DOM.openSettingsBtn.click();
    return;
  }

  editedFromPreview = Boolean(fromPreview);
  const existing = editExisting ? hydrateExistingWaypoints() : [];
  pickedWaypoints = existing;

  // Clear preview overlays so only crisp draggable waypoint pins appear on map
  clearMapLayers();

  if (DOM.stage) DOM.stage.classList.add('is-picking');
  const routeAct = document.getElementById('act-route');
  if (routeAct) routeAct.classList.add('is-picking');

  // Ensure Route act and topbar step indicator match cleanly without triggering stopMapPicking
  Object.entries(DOM.acts).forEach(([key, el]) => {
    if (!el) return;
    el.classList.toggle('is-current', key === 'route');
    el.hidden = key !== 'route';
  });
  Object.entries(DOM.actIndicators || {}).forEach(([key, el]) => {
    if (!el) return;
    el.classList.toggle('is-current', key === 'route');
    el.classList.remove('is-done');
    if (key === 'route') el.setAttribute('aria-current', 'step');
    else el.removeAttribute('aria-current');
  });
  if (DOM.stage) DOM.stage.dataset.act = 'route';

  state.map.setOptions({ draggableCursor: 'crosshair' });
  setTimeout(() => {
    google.maps.event.trigger(state.map, 'resize');
    renderPickerState({ fitBounds: existing.length >= 2 });
  }, 240);

  if (pickClickListener) google.maps.event.removeListener(pickClickListener);
  pickClickListener = state.map.addListener('click', (e) => {
    if (!e?.latLng) return;
    if (pickedWaypoints.length >= 25) {
      showToast('Google Directions supports at most 25 waypoints.', 'warn');
      return;
    }
    pickedWaypoints.push([e.latLng.lat(), e.latLng.lng()]);
    renderPickerState();
  });
}

export function wasEditingFromPreview() {
  return editedFromPreview;
}

export function buildPickedRouteUrl() {
  if (pickedWaypoints.length < 2) return '';
  const segs = pickedWaypoints.map(([lat, lng]) => `${lat.toFixed(6)},${lng.toFixed(6)}`);
  return `https://www.google.com/maps/dir/${segs.join('/')}`;
}

export function undoPickedPoint() {
  pickedWaypoints.pop();
  renderPickerState();
}

export function clearPickedPoints() {
  pickedWaypoints = [];
  renderPickerState();
}

/**
 * Run a free Street View Metadata API coverage check along the active route
 * and populate UI coverage badge + missing gap dots on the map.
 */
export async function runCoverageDryRun() {
  const checkBtn = document.getElementById('preview-check-coverage-btn');
  const resultBox = document.getElementById('coverage-dryrun-card');
  const resultText = document.getElementById('coverage-dryrun-text');
  const lookBadge = document.getElementById('look-coverage-badge');

  const url = DOM.routeUrl.value.trim();
  const hasCustom = Array.isArray(state.customCoords) && state.customCoords.length >= 2;
  if (!url && !hasCustom) {
    showToast('Load a route first to check coverage.', 'warn');
    return;
  }
  if (!state.apiKey && !state.demoMode) {
    showToast('Add an API key in Settings to query free Street View metadata.', 'warn');
    return;
  }

  if (checkBtn) {
    checkBtn.disabled = true;
    checkBtn.classList.add('is-loading');
  }
  if (resultBox && resultText) {
    resultBox.classList.remove('hidden');
    resultText.textContent = 'Scanning free Street View metadata along route…';
  }

  try {
    const res = await fetch('/api/coverage/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        customCoords: hasCustom ? state.customCoords : undefined,
        routeLabel: state.routeLabel || undefined,
        apiKey: state.apiKey,
        samplingInterval: state.samplingInterval || 100,
        searchRadius: state.searchRadius || 50,
        minCaptureYear: state.minCaptureYear || 0
      })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.hint ? `${data.error} (${data.hint})` : (data.error || 'Coverage check failed'));
    }

    state.coverageDryRun = data;
    state.missingCoords = data.missingPoints || [];
    drawMissingCoordsOnMap();

    const eraPart = data.dateMin && data.dateMax
      ? (data.dateMin === data.dateMax ? ` · Era ${data.dateMin}` : ` · Era ${data.dateMin} to ${data.dateMax}`)
      : '';
    const yearSkipped = data.filteredByYearCount > 0 ? ` (${data.filteredByYearCount} filtered by year)` : '';
    const summary =
      `${data.coveragePercent}% coverage (${data.coveredCount}/${data.totalSampled} panos` +
      `, ${data.missingCount} gap${data.missingCount === 1 ? '' : 's'}${yearSkipped}${eraPart}) · Free check`;

    if (resultText) resultText.textContent = summary;
    if (lookBadge) {
      lookBadge.textContent = summary;
      lookBadge.classList.remove('hidden');
    }
    log(`Coverage pre-check complete: ${summary}`, 'success');
  } catch (err) {
    if (resultText) resultText.textContent = `Check failed: ${err.message}`;
    log(`Coverage pre-check failed: ${err.message}`, 'error');
    showToast(`Coverage check failed: ${err.message}`, 'error');
  } finally {
    if (checkBtn) {
      checkBtn.disabled = false;
      checkBtn.classList.remove('is-loading');
    }
  }
}
