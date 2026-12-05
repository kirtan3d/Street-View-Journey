/**
 * Route preview & animated path flythrough engine for Act 2 (Preview) and
 * shared telemetry for Act 3 (Configure).
 */
import { state } from './state.js';
import { DOM } from './dom.js';
import {
  drawRoutePreview, clearRoutePreview, showMapNote, updatePreviewMarkerOnMap
} from './map-view.js';
import { updateLookStats, paintSliderFill } from './look.js';

let lastPreviewUrl = '';

// Marker animation state (owned cleanly by this module)
const anim = {
  rafId: null,
  playing: false,
  progress: 0, // 0..1
  speed: 1,
  lastTs: 0,
  cumDist: [0],
  totalDist: 0
};

function computeBearing(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const phi1 = lat1 * rad;
  const phi2 = lat2 * rad;
  const dLambda = (lng2 - lng1) * rad;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function buildCumulativeDistances(points) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dLat = points[i][0] - points[i - 1][0];
    const dLng = (points[i][1] - points[i - 1][1]) * Math.cos(((points[i][0] + points[i - 1][0]) / 2) * (Math.PI / 180));
    total += Math.hypot(dLat, dLng);
    cum.push(total);
  }
  anim.cumDist = cum;
  anim.totalDist = total || 1;
}

function samplePointAtProgress(points, fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  const target = f * anim.totalDist;
  const cum = anim.cumDist;

  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }

  const segStart = cum[lo];
  const segEnd = cum[hi];
  const segLen = Math.max(1e-9, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (target - segStart) / segLen));

  const [lat1, lng1] = points[lo];
  const [lat2, lng2] = points[hi];
  const lat = lat1 + (lat2 - lat1) * t;
  const lng = lng1 + (lng2 - lng1) * t;
  const heading = computeBearing(lat1, lng1, lat2, lng2);
  return { segIdx: lo, lat, lng, heading };
}

function renderAnimFrame() {
  const points = state.routePreview?.points;
  if (!points || points.length < 2) return;

  const { segIdx, lat, lng, heading } = samplePointAtProgress(points, anim.progress);
  updatePreviewMarkerOnMap(points, segIdx, lat, lng, heading);

  if (DOM.previewScrubber) {
    DOM.previewScrubber.value = String(Math.round(anim.progress * 1000));
    paintSliderFill(DOM.previewScrubber);
  }
  if (DOM.previewProgressReadout) {
    const pct = Math.round(anim.progress * 100);
    const km = ((state.routePreview.distanceKm || 0) * anim.progress).toFixed(1);
    DOM.previewProgressReadout.textContent = `${pct}% · ${km} km`;
  }
}

function syncPlayButtonUI() {
  if (!DOM.previewPlayBtn) return;
  DOM.previewPlayBtn.setAttribute('aria-pressed', String(anim.playing));
  const playSvg = DOM.previewPlayBtn.querySelector('[data-icon="play"]');
  const pauseSvg = DOM.previewPlayBtn.querySelector('[data-icon="pause"]');
  const label = DOM.previewPlayBtn.querySelector('.btn-label');
  if (playSvg) playSvg.setAttribute('data-visible', String(!anim.playing));
  if (pauseSvg) pauseSvg.setAttribute('data-visible', String(anim.playing));
  if (label) label.textContent = anim.playing ? 'Pause' : (anim.progress >= 0.999 ? 'Replay' : 'Play path');
}

function tickPreviewAnimation(ts) {
  if (!anim.playing) return;
  if (!anim.lastTs) anim.lastTs = ts;
  const dt = Math.min(0.1, (ts - anim.lastTs) / 1000);
  anim.lastTs = ts;

  // Base full-route flythrough duration = 10 seconds at 1x
  anim.progress += (dt * anim.speed) / 10;
  if (anim.progress >= 1) {
    anim.progress = 1;
    renderAnimFrame();
    pausePreviewAnimation();
    return;
  }

  renderAnimFrame();
  anim.rafId = requestAnimationFrame(tickPreviewAnimation);
}

export function startPreviewAnimation() {
  const points = state.routePreview?.points;
  if (!points || points.length < 2) return;
  if (anim.progress >= 0.999) anim.progress = 0;

  anim.playing = true;
  anim.lastTs = 0;
  syncPlayButtonUI();
  if (anim.rafId) cancelAnimationFrame(anim.rafId);
  anim.rafId = requestAnimationFrame(tickPreviewAnimation);
}

export function pausePreviewAnimation() {
  anim.playing = false;
  anim.lastTs = 0;
  if (anim.rafId) {
    cancelAnimationFrame(anim.rafId);
    anim.rafId = null;
  }
  syncPlayButtonUI();
}

export function togglePreviewPlayback() {
  if (anim.playing) pausePreviewAnimation();
  else startPreviewAnimation();
}

export function restartPreviewAnimation() {
  anim.progress = 0;
  renderAnimFrame();
  startPreviewAnimation();
}

export function setPreviewSpeed(speed) {
  anim.speed = Number(speed) || 1;
  if (DOM.previewSpeedBtns) {
    DOM.previewSpeedBtns.forEach((btn) => {
      const active = Number(btn.dataset.previewSpeed) === anim.speed;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
}

export function scrubPreviewTo(fraction) {
  pausePreviewAnimation();
  anim.progress = Math.max(0, Math.min(1, fraction));
  renderAnimFrame();
}

function setPreviewLoading(isLoading) {
  if (DOM.previewPanel) DOM.previewPanel.dataset.loading = String(isLoading);
  if (DOM.lookTelemetry) DOM.lookTelemetry.dataset.loading = String(isLoading);
  if (DOM.refreshPreviewBtn) DOM.refreshPreviewBtn.disabled = isLoading;
  if (DOM.previewRefreshBtn) DOM.previewRefreshBtn.disabled = isLoading;
}

function hidePreviewError() {
  if (DOM.previewErrorBanner) DOM.previewErrorBanner.classList.add('hidden');
  if (DOM.previewActError) DOM.previewActError.classList.add('hidden');
}

function showPreviewError(title, message) {
  if (DOM.previewErrorBanner) {
    if (DOM.previewErrorTitle) DOM.previewErrorTitle.textContent = title;
    if (DOM.previewErrorMsg) DOM.previewErrorMsg.textContent = message;
    DOM.previewErrorBanner.classList.remove('hidden');
  }
  if (DOM.previewActError) {
    if (DOM.previewActErrorTitle) DOM.previewActErrorTitle.textContent = title;
    if (DOM.previewActErrorMsg) DOM.previewActErrorMsg.textContent = message;
    DOM.previewActError.classList.remove('hidden');
  }
}

function populatePreviewStats(data) {
  if (!data) {
    if (DOM.previewOriginLabel) DOM.previewOriginLabel.textContent = 'Origin';
    if (DOM.previewDestLabel) DOM.previewDestLabel.textContent = 'Destination';
    if (DOM.previewStatDistance) DOM.previewStatDistance.textContent = '—';
    if (DOM.previewStatPoints) DOM.previewStatPoints.textContent = '—';
    if (DOM.previewStatFrames) DOM.previewStatFrames.textContent = '—';
    return;
  }

  const label = `${data.origin} to ${data.destination}`;
  if (DOM.previewRouteTitle) DOM.previewRouteTitle.textContent = label;
  if (DOM.lookRouteName) DOM.lookRouteName.textContent = label;
  if (DOM.previewOriginLabel) DOM.previewOriginLabel.textContent = data.origin;
  if (DOM.previewDestLabel) DOM.previewDestLabel.textContent = data.destination;

  const frames = Math.max(1, Math.round((data.distanceKm * 1000) / (state.samplingInterval || 100)));
  if (DOM.previewStatDistance) DOM.previewStatDistance.textContent = `${data.distanceKm.toFixed(1)} km`;
  if (DOM.previewStatPoints) DOM.previewStatPoints.textContent = (data.points?.length || 0).toLocaleString();
  if (DOM.previewStatFrames) DOM.previewStatFrames.textContent = frames.toLocaleString();

  const stopsCountEl = document.getElementById('preview-stops-count');
  if (stopsCountEl) {
    const stopsCount = data.legsWaypoints?.length || 2;
    const span = stopsCountEl.querySelector('span');
    if (span) span.textContent = `${stopsCount} stops · Drag or add`;
  }
}

function initPreviewPathVisuals(data) {
  if (!data?.points || data.points.length < 2) return;
  buildCumulativeDistances(data.points);
  anim.progress = 0;
  drawRoutePreview(data.points);
  renderAnimFrame();

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.body.classList.contains('force-reduced-motion');
  if (!reduceMotion && DOM.stage?.dataset.act === 'preview') {
    startPreviewAnimation();
  } else {
    pausePreviewAnimation();
  }
}

/**
 * Fetch (or reuse cached) preview for the current route link, draw the path,
 * and start the animated marker flythrough when on the Preview act.
 * @param {{ forceRefresh?: boolean }} [opts]
 */
export async function previewCurrentRoute(opts = {}) {
  const hasCustom = Array.isArray(state.customCoords) && state.customCoords.length >= 2;
  const url = DOM.routeUrl.value.trim();
  if (!url && !hasCustom) return;

  const cacheKey = hasCustom ? `custom:${state.routeLabel}:${state.customCoords.length}` : url;
  hidePreviewError();

  if (!opts.forceRefresh && cacheKey === lastPreviewUrl && state.routePreview) {
    setPreviewLoading(false);
    populatePreviewStats(state.routePreview);
    updateLookStats();
    initPreviewPathVisuals(state.routePreview);
    if (DOM.mapRecenterBtn) DOM.mapRecenterBtn.classList.remove('hidden');
    return;
  }

  if (!hasCustom && !state.apiKey && !state.demoMode) {
    setPreviewLoading(false);
    populatePreviewStats(null);
    updateLookStats();
    showPreviewError(
      'API key needed for route preview',
      'Add a Google Maps API key in Settings to trace the path and animate the journey preview.'
    );
    return;
  }

  setPreviewLoading(true);
  showMapNote(true, hasCustom ? 'Loading GPX/KML path geometry…' : 'Tracing route geometry…');

  try {
    const response = await fetch('/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        customCoords: hasCustom ? state.customCoords : undefined,
        routeLabel: state.routeLabel || undefined,
        apiKey: state.apiKey
      })
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      const hint = err.hint ? ` Hint: ${err.hint}` : '';
      const code = err.code ? `[${err.code}] ` : '';
      throw new Error(`${code}${err.error || 'Could not trace this Google Maps route.'}${hint}`);
    }
    const data = await response.json();
    state.routePreview = data;
    lastPreviewUrl = cacheKey;
    showMapNote(false);
    setPreviewLoading(false);
    populatePreviewStats(data);
    updateLookStats();
    initPreviewPathVisuals(data);
    if (DOM.mapRecenterBtn) DOM.mapRecenterBtn.classList.remove('hidden');
  } catch (err) {
    showMapNote(false);
    setPreviewLoading(false);
    state.routePreview = null;
    populatePreviewStats(null);
    updateLookStats();
    showPreviewError('Could not preview route', err.message || 'Check your route link or API key.');
    log(`Route preview error: ${err.message}`, 'error');
  }
}

export function invalidatePreview() {
  pausePreviewAnimation();
  lastPreviewUrl = '';
  state.routePreview = null;
  state.coverageDryRun = null;
  clearRoutePreview();
  hidePreviewError();
  populatePreviewStats(null);
  const dryRunCard = document.getElementById('coverage-dryrun-card');
  if (dryRunCard) dryRunCard.classList.add('hidden');
  const lookBadge = document.getElementById('look-coverage-badge');
  if (lookBadge) lookBadge.classList.add('hidden');
  if (DOM.mapRecenterBtn) DOM.mapRecenterBtn.classList.add('hidden');
}
