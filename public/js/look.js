/**
 * Configure-act helpers: telemetry formatting, live cost & duration estimate,
 * range-slider fill tracking, and camera heading-offset segmented control sync.
 */
import { SPACING_LABELS, RESOLUTION_LABELS, SV_STATIC_PRICE_PER_FRAME } from './config.js';
import { state } from './state.js';
import { DOM } from './dom.js';
import { renderFramingPreviews } from './framing-viewer.js';

/** Format seconds into a compact human duration like "14s" or "1m 24s". */
function formatDuration(seconds) {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

/** Short human summary of the current output settings. */
export function updateLookSummary() {
  if (!DOM.lookSettingsSummary) return;
  const spacing = SPACING_LABELS[state.samplingInterval] || `${state.samplingInterval} m`;
  const res = RESOLUTION_LABELS[state.imageResolution] || state.imageResolution;
  DOM.lookSettingsSummary.textContent = `${spacing} · ${res} · ${state.videoFps} fps`;
}

/**
 * Update the generic per-100 km cost note when no route preview is loaded yet.
 */
export function updateCostEstimate() {
  if (!DOM.costEstimate) return;
  const span = DOM.costEstimate.querySelector('span');
  if (!span) return;

  if (state.routePreview) {
    const frames = Math.max(1, Math.round((state.routePreview.distanceKm * 1000) / state.samplingInterval));
    const cost = frames * SV_STATIC_PRICE_PER_FRAME;
    span.textContent = `≈ ${frames.toLocaleString()} frames · $${cost.toFixed(2)} est. Google API usage (covered by $200/mo credit).`;
  } else {
    const framesPer100km = Math.round(100000 / state.samplingInterval);
    const cost = framesPer100km * SV_STATIC_PRICE_PER_FRAME;
    span.textContent = `≈ ${framesPer100km.toLocaleString()} frames · $${cost.toFixed(2)} per 100 km at this spacing.`;
  }
}

/**
 * Track the visual fill of a range input in --fill so CSS renders the filled track.
 */
export function paintSliderFill(input) {
  if (!input) return;
  const min = parseFloat(input.min) || 0;
  const max = parseFloat(input.max) || 100;
  const pct = ((parseFloat(input.value) - min) / (max - min)) * 100;
  input.style.setProperty('--fill', `${pct}%`);
}

const DIR_LABELS = {
  0: '0° Forward',
  '-90': '-90° Left window',
  90: '+90° Right window',
  180: '180° Rear'
};

/**
 * Mirror state.cameraHeadingOffset into the spatial direction rig, readout, and hidden range.
 */
export function syncHeadingOffsetUI() {
  if (DOM.cameraHeadingOffset) {
    DOM.cameraHeadingOffset.value = String(state.cameraHeadingOffset);
    paintSliderFill(DOM.cameraHeadingOffset);
  }
  const rig = document.getElementById('direction-rig');
  if (rig) {
    const presetVal = [0, -90, 90, 180].includes(state.cameraHeadingOffset) ? state.cameraHeadingOffset : 'custom';
    rig.dataset.dir = String(presetVal);
    const fovCone = rig.querySelector('.dir-fov');
    if (fovCone) fovCone.style.transform = `rotate(${state.cameraHeadingOffset}deg)`;
  }
  const readout = document.getElementById('heading-offset-readout');
  if (readout) {
    const customText = `${state.cameraHeadingOffset > 0 ? '+' : ''}${state.cameraHeadingOffset}° Custom`;
    readout.textContent = DIR_LABELS[String(state.cameraHeadingOffset)] || customText;
  }
  DOM.headingButtons.forEach((btn) => {
    const isOn = Number(btn.dataset.headingOffset) === state.cameraHeadingOffset;
    btn.classList.toggle('on', isOn);
    btn.setAttribute('aria-pressed', String(isOn));
  });

  if (DOM.cameraPitch) {
    DOM.cameraPitch.value = String(state.cameraPitch);
    paintSliderFill(DOM.cameraPitch);
  }
  if (DOM.pitchValue) {
    DOM.pitchValue.textContent = `${state.cameraPitch > 0 ? '+' : ''}${state.cameraPitch}°`;
  }
  if (DOM.cameraFov) {
    DOM.cameraFov.value = String(state.cameraFov || 90);
    paintSliderFill(DOM.cameraFov);
  }
  if (DOM.fovValue) {
    const fov = state.cameraFov || 90;
    const lensTag = fov <= 55 ? 'Tele' : (fov >= 105 ? 'Wide' : 'Std');
    DOM.fovValue.textContent = `${fov}° (${lensTag})`;
  }
  renderFramingPreviews();
}

/**
 * Update the Configure-act telemetry grid (distance, frames, video duration, cost).
 */
export function updateLookStats() {
  if (state.routePreview) {
    const km = state.routePreview.distanceKm;
    const frames = Math.max(1, Math.round((km * 1000) / state.samplingInterval));
    const durationSec = frames / Math.max(1, state.videoFps);
    const cost = frames * SV_STATIC_PRICE_PER_FRAME;

    if (DOM.lookDistance) DOM.lookDistance.textContent = `${km.toFixed(1)} km`;
    if (DOM.lookFrames) DOM.lookFrames.textContent = frames.toLocaleString();
    if (DOM.lookDuration) DOM.lookDuration.textContent = `~${formatDuration(durationSec)}`;
    if (DOM.lookCost) DOM.lookCost.textContent = `$${cost.toFixed(2)}`;
  } else {
    if (DOM.lookDistance) DOM.lookDistance.textContent = '—';
    if (DOM.lookFrames) DOM.lookFrames.textContent = '—';
    if (DOM.lookDuration) DOM.lookDuration.textContent = '—';
    if (DOM.lookCost) DOM.lookCost.textContent = '—';
  }

  updateCostEstimate();
}

export function updateOverlayCounter() {
  if (!DOM.overlayText || !DOM.overlayCharCount) return;
  DOM.overlayCharCount.textContent = `${DOM.overlayText.value.length} / 80`;
}

export function refreshLookSummary() {
  state.samplingInterval = parseInt(DOM.samplingInterval.value, 10);
  state.videoFps = parseInt(DOM.videoFps.value, 10);
  state.imageResolution = DOM.imageResolution.value;
  paintSliderFill(DOM.videoFps);
  paintSliderFill(DOM.cameraPitch);
  paintSliderFill(DOM.cameraHeadingOffset);
  syncHeadingOffsetUI();
  updateLookSummary();
  updateLookStats();
  updateOverlayCounter();
}
