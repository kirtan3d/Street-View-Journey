/**
 * Route builder helpers:
 *   1. GPX / KML track importer (client-side XML parsing -> state.customCoords)
 *   2. Interactive map-click Origin/Waypoint/Destination route picker
 *   3. Free Street View Coverage Dry-Run checker (Metadata API, $0)
 */
import { DOM } from './dom.js';
import { state } from './state.js';
import { log } from './logger.js';
import { showToast } from './toast.js';
import { drawMissingCoordsOnMap } from './map-view.js';
import { START_COLOR, END_COLOR, ROUTE_COLOR } from './config.js';

let pickClickListener = null;
let pickedWaypoints = [];
let pickerMarkers = [];
let pickerPolyline = null;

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

function clearPickerVisuals() {
  pickerMarkers.forEach((m) => { if (m) m.map = null; });
  pickerMarkers = [];
  if (pickerPolyline) {
    pickerPolyline.setMap(null);
    pickerPolyline = null;
  }
}

function renderPickerState() {
  const list = document.getElementById('picker-points-list');
  const applyBtn = document.getElementById('picker-apply-btn');
  const undoBtn = document.getElementById('picker-undo-btn');

  if (undoBtn) undoBtn.disabled = pickedWaypoints.length === 0;
  if (applyBtn) applyBtn.disabled = pickedWaypoints.length < 2;

  if (list) {
    if (pickedWaypoints.length === 0) {
      list.innerHTML = '<li class="picker-empty">Click anywhere on the map to place Start, optional Waypoints, and Destination.</li>';
    } else {
      list.innerHTML = pickedWaypoints.map((pt, idx) => {
        const role = idx === 0
          ? 'Start'
          : (idx === pickedWaypoints.length - 1 ? 'Destination' : `Stop ${idx}`);
        return `<li><strong>${role}</strong><span>${pt[0].toFixed(5)}, ${pt[1].toFixed(5)}</span></li>`;
      }).join('');
    }
  }

  clearPickerVisuals();
  if (!state.mapReady || !state.map || pickedWaypoints.length === 0) return;

  pickedWaypoints.forEach((pt, idx) => {
    const color = idx === 0 ? START_COLOR : (idx === pickedWaypoints.length - 1 ? END_COLOR : '#ff9f43');
    const pin = document.createElement('div');
    pin.className = 'picker-map-pin';
    pin.style.background = color;
    pin.textContent = idx === 0 ? 'S' : (idx === pickedWaypoints.length - 1 ? 'E' : String(idx));
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;width:0;height:0;';
    pin.style.transform = 'translate(-50%,-50%)';
    wrap.appendChild(pin);

    if (google.maps.marker?.AdvancedMarkerElement) {
      const m = new google.maps.marker.AdvancedMarkerElement({
        position: { lat: pt[0], lng: pt[1] },
        map: state.map,
        content: wrap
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
}

export function stopMapPicking() {
  if (pickClickListener && window.google?.maps?.event) {
    google.maps.event.removeListener(pickClickListener);
  }
  pickClickListener = null;
  if (DOM.stage) DOM.stage.classList.remove('is-picking');
  const routeAct = document.getElementById('act-route');
  if (routeAct) routeAct.classList.remove('is-picking');
  if (state.map) state.map.setOptions({ draggableCursor: null });
  clearPickerVisuals();
}

export function startMapPicking() {
  if (!state.mapReady || !state.map) {
    showToast('Add a Google Maps API key in Settings first so the interactive map loads.', 'warn');
    if (DOM.openSettingsBtn) DOM.openSettingsBtn.click();
    return;
  }

  pickedWaypoints = [];
  renderPickerState();
  if (DOM.stage) DOM.stage.classList.add('is-picking');
  const routeAct = document.getElementById('act-route');
  if (routeAct) routeAct.classList.add('is-picking');
  state.map.setOptions({ draggableCursor: 'crosshair' });
  setTimeout(() => google.maps.event.trigger(state.map, 'resize'), 240);

  if (pickClickListener) google.maps.event.removeListener(pickClickListener);
  pickClickListener = state.map.addListener('click', (e) => {
    if (!e?.latLng) return;
    pickedWaypoints.push([e.latLng.lat(), e.latLng.lng()]);
    renderPickerState();
  });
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
