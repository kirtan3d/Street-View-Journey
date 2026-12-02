/**
 * Journey act machine: Route -> Preview -> Configure -> Generate -> Watch.
 * Validates route links inline before advancing and resizes the persistent
 * map layer smoothly across spatial transitions.
 */
import { DOM } from './dom.js';
import { state } from './state.js';
import { showToast } from './toast.js';
import { updateLookSummary, updateLookStats } from './look.js';
import { previewCurrentRoute, pausePreviewAnimation } from './route-preview.js';
import { stopMapPicking } from './route-builder.js';

const ACT_ORDER = ['route', 'preview', 'look', 'generate', 'watch'];

/** Derive a concise "Origin to Destination" label from the current route URL or imported GPX/KML. */
export function rawRouteLabel() {
  if (state.customCoords?.length >= 2 && state.routeLabel) return state.routeLabel;
  const raw = DOM.routeUrl.value.trim();
  if (!raw) return 'Untitled route';
  try {
    const u = new URL(raw);
    const pretty = (s) => decodeURIComponent(s).replace(/\+/g, ' ');
    if (u.pathname.includes('/dir/')) {
      const parts = u.pathname.split('/dir/')[1].split('/').filter((seg) => seg && !seg.startsWith('@') && !seg.startsWith('data='));
      if (parts.length >= 2) return `${pretty(parts[0])} to ${pretty(parts[parts.length - 1])}`;
    }
    const o = u.searchParams.get('origin');
    const d = u.searchParams.get('destination');
    if (o && d) return `${pretty(o)} to ${pretty(d)}`;
  } catch (_) {}
  return raw.length > 48 ? `${raw.slice(0, 45)}…` : raw;
}

/**
 * Validate that a pasted string looks like a Google Maps route/short URL.
 * @param {string} raw
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateRouteUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) {
    return { valid: false, reason: 'Paste a Google Maps directions link first.' };
  }
  let parsed;
  try {
    parsed = new URL(val);
  } catch (_) {
    return { valid: false, reason: 'Enter a full link starting with https:// (for example https://www.google.com/maps/dir/...).' };
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    return { valid: false, reason: 'Only http:// or https:// Google Maps links are supported.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isGoogleMaps =
    host === 'maps.app.goo.gl' ||
    host === 'goo.gl' ||
    host.includes('google.');
  if (!isGoogleMaps) {
    return { valid: false, reason: 'Use a Google Maps directions link (google.com/maps or maps.app.goo.gl).' };
  }
  if (host.includes('google.') && !parsed.pathname.includes('/maps') && !parsed.searchParams.get('origin')) {
    return { valid: false, reason: 'This Google link does not appear to contain route directions (/maps/dir/...).' };
  }
  return { valid: true };
}

export function clearRouteValidationError() {
  if (DOM.pasteField) DOM.pasteField.classList.remove('is-invalid');
  if (DOM.routeUrl) DOM.routeUrl.removeAttribute('aria-invalid');
  if (DOM.routeUrlError) {
    DOM.routeUrlError.textContent = '';
    DOM.routeUrlError.classList.add('hidden');
  }
}

export function showRouteValidationError(message) {
  if (DOM.pasteField) DOM.pasteField.classList.add('is-invalid');
  if (DOM.routeUrl) DOM.routeUrl.setAttribute('aria-invalid', 'true');
  if (DOM.routeUrlError) {
    DOM.routeUrlError.textContent = message;
    DOM.routeUrlError.classList.remove('hidden');
  }
}

/**
 * Transition the stage to the given act.
 * @param {'route'|'preview'|'look'|'generate'|'watch'} name
 * @param {{ force?: boolean }} [options]
 */
export function setAct(name, options = {}) {
  if (!DOM.acts[name]) return;
  if (state.isProcessing && name !== 'generate' && !options.force) {
    showToast('A timelapse is currently generating. Cancel it first to switch views.', 'warn');
    return;
  }

  // Stop the preview marker animation whenever leaving the Preview act
  if (name !== 'preview') {
    pausePreviewAnimation();
  }
  if (name !== 'route') {
    stopMapPicking();
  }

  Object.entries(DOM.acts).forEach(([key, el]) => {
    el.classList.toggle('is-current', key === name);
    el.hidden = key !== name;
  });

  DOM.stage.dataset.act = name;
  if (name !== 'watch') DOM.stage.classList.remove('is-video-focused');

  // Header stepper indicators
  const idx = ACT_ORDER.indexOf(name);
  Object.entries(DOM.actIndicators).forEach(([key, el]) => {
    if (!el) return;
    const keyIdx = ACT_ORDER.indexOf(key);
    el.classList.toggle('is-current', keyIdx === idx);
    el.classList.toggle('is-done', keyIdx < idx);
    el.removeAttribute('aria-current');
    if (keyIdx === idx) el.setAttribute('aria-current', 'step');

    if (key === 'route') {
      el.disabled = state.isProcessing;
    } else if (key === 'preview' || key === 'look') {
      el.disabled = state.isProcessing || (!state.routeUrl && !(state.customCoords?.length >= 2));
    } else if (key === 'watch') {
      el.disabled = state.isProcessing || !state.hasWatchVideo;
    }
  });

  // Map legend & recenter button visibility
  if (DOM.mapLegend) {
    DOM.mapLegend.classList.toggle('hidden', name !== 'generate' && name !== 'watch');
  }
  if (DOM.mapRecenterBtn) {
    const hasRouteData = Boolean(state.routePreview?.points?.length || state.validFrames?.length);
    DOM.mapRecenterBtn.classList.toggle('hidden', name === 'route' || !hasRouteData);
  }

  if ((name === 'preview' || name === 'look' || name === 'generate' || name === 'watch') && state.mapReady && state.map) {
    google.maps.event.trigger(state.map, 'resize');
    setTimeout(() => {
      if (state.mapReady && state.map) google.maps.event.trigger(state.map, 'resize');
    }, 300);
  }
}

/** Validate Route URL (or custom GPX/KML track) and advance Route -> Preview. */
export async function goToPreviewAct() {
  const hasCustom = Array.isArray(state.customCoords) && state.customCoords.length >= 2;
  const url = DOM.routeUrl.value.trim();

  if (!hasCustom) {
    const check = validateRouteUrl(url);
    if (!check.valid) {
      showRouteValidationError(check.reason);
      DOM.routeUrl.focus();
      return;
    }
  }

  clearRouteValidationError();
  state.routeUrl = url;
  if (DOM.previewRouteTitle) DOM.previewRouteTitle.textContent = rawRouteLabel();
  if (DOM.lookRouteName) DOM.lookRouteName.textContent = rawRouteLabel();

  if (DOM.routeContinue) {
    DOM.routeContinue.classList.add('is-loading');
    DOM.routeContinue.disabled = true;
  }

  setAct('preview');
  try {
    await previewCurrentRoute();
  } finally {
    if (DOM.routeContinue) {
      DOM.routeContinue.classList.remove('is-loading');
      DOM.routeContinue.disabled = false;
    }
  }
}

/** Advance to Configure act (from Preview or topbar stepper). */
export async function goToLookAct() {
  const hasCustom = Array.isArray(state.customCoords) && state.customCoords.length >= 2;
  const url = DOM.routeUrl.value.trim();

  if (!hasCustom) {
    const check = validateRouteUrl(url);
    if (!check.valid) {
      showRouteValidationError(check.reason);
      setAct('route');
      DOM.routeUrl.focus();
      return;
    }
  }

  state.routeUrl = url;
  if (DOM.lookRouteName) DOM.lookRouteName.textContent = rawRouteLabel();
  updateLookSummary();
  updateLookStats();
  setAct('look');

  if (!state.routePreview) {
    await previewCurrentRoute();
  }
}

/** Return to Act 1 to edit or start a new route. */
export function backToRoute() {
  setAct('route');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  DOM.routeUrl.focus();
}
