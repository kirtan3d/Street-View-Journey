/**
 * Frontend entry point: checks server health/demoMode, boots map & settings,
 * and wires every interactive workspace surface across all 5 acts.
 */
import { state } from './state.js';
import { DOM } from './dom.js';
import { setAct, goToPreviewAct, goToLookAct, backToRoute, clearRouteValidationError } from './acts.js';
import { initMap, applyMapStyle, recenterMapBounds } from './map-view.js';
import {
  loadSavedApiKey, loadUISettings, setupModals, applyDockSettings,
  rememberDockSettings, updateKeyStatus, saveMapStylePref
} from './settings.js';
import {
  refreshLookSummary, paintSliderFill, updateLookStats,
  updateLookSummary, syncHeadingOffsetUI, updateOverlayCounter
} from './look.js';
import { startPipeline, cancelPipeline, downloadVideo, downloadGif } from './pipeline.js';
import {
  previewCurrentRoute, invalidatePreview, togglePreviewPlayback,
  restartPreviewAnimation, setPreviewSpeed, scrubPreviewTo
} from './route-preview.js';
import { loadHistoryFromServer, clearHistory } from './history.js';
import { clearLogs, copyLogs, log } from './logger.js';
import { showToast } from './toast.js';
import { handleScrubberScrub, handleScrubberPrev, handleScrubberNext, handleVideoTimeupdate } from './scrubber.js';
import { initFramingViewer } from './framing-viewer.js';
import {
  parseTrackXml, clearCustomTrack, startMapPicking, stopMapPicking,
  buildPickedRouteUrl, undoPickedPoint, clearPickedPoints, runCoverageDryRun,
  wasEditingFromPreview
} from './route-builder.js';

async function checkServerHealth() {
  try {
    const res = await fetch('/health');
    if (!res.ok) throw new Error('Server health check failed');
    const data = await res.json();
    state.demoMode = Boolean(data.demoMode);
    updateKeyStatus();
    if (state.demoMode) {
      log('Connected to server (demo mode enabled).', 'info');
    } else {
      log('Connected to server.', 'info');
    }
  } catch (_) {
    updateKeyStatus();
    log('Could not reach /health endpoint.', 'warn');
  }
}

function updateClearButtonVisibility() {
  if (!DOM.routeClearBtn || !DOM.routeUrl) return;
  DOM.routeClearBtn.classList.toggle('hidden', DOM.routeUrl.value.trim().length === 0);
}

function setupEventListeners() {
  if (DOM.statusPill) {
    DOM.statusPill.addEventListener('click', () => DOM.openSettingsBtn.click());
  }

  // --- Act 1: Route ---
  if (DOM.routeForm) {
    DOM.routeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      goToPreviewAct();
    });
  }

  if (DOM.routeUrl) {
    DOM.routeUrl.addEventListener('input', () => {
      clearCustomTrack();
      clearRouteValidationError();
      updateClearButtonVisibility();
      invalidatePreview();
    });
  }

  if (DOM.routeClearBtn) {
    DOM.routeClearBtn.addEventListener('click', () => {
      DOM.routeUrl.value = '';
      clearCustomTrack();
      clearRouteValidationError();
      updateClearButtonVisibility();
      invalidatePreview();
      DOM.routeUrl.focus();
    });
  }

  DOM.exampleDrives.forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.classList.add('is-loading');
      clearCustomTrack();
      DOM.routeUrl.value = btn.getAttribute('data-url');
      clearRouteValidationError();
      updateClearButtonVisibility();
      invalidatePreview();
      try {
        await goToPreviewAct();
      } finally {
        btn.classList.remove('is-loading');
      }
    });
  });

  // Map picker & GPX/KML import on Act 1
  const pickRouteBtn = document.getElementById('pick-route-btn');
  const pickerUndoBtn = document.getElementById('picker-undo-btn');
  const pickerClearBtn = document.getElementById('picker-clear-btn');
  const pickerCancelBtn = document.getElementById('picker-cancel-btn');
  const pickerApplyBtn = document.getElementById('picker-apply-btn');
  const gpxTriggerBtn = document.getElementById('import-gpx-btn');
  const gpxInput = document.getElementById('gpx-file-input');
  const gpxClearBtn = document.getElementById('gpx-clear-btn');

  const previewEditWaypointsBtn = document.getElementById('preview-edit-waypoints-btn');
  if (previewEditWaypointsBtn) {
    previewEditWaypointsBtn.addEventListener('click', () => {
      startMapPicking({ editExisting: true, fromPreview: true });
    });
  }

  if (pickRouteBtn) pickRouteBtn.addEventListener('click', () => startMapPicking({ editExisting: true, fromPreview: false }));
  if (pickerUndoBtn) pickerUndoBtn.addEventListener('click', undoPickedPoint);
  if (pickerClearBtn) pickerClearBtn.addEventListener('click', clearPickedPoints);
  if (pickerCancelBtn) {
    pickerCancelBtn.addEventListener('click', () => {
      const returnToPreview = wasEditingFromPreview();
      stopMapPicking({ restorePreview: returnToPreview });
      if (returnToPreview) setAct('preview');
    });
  }
  if (pickerApplyBtn) {
    pickerApplyBtn.addEventListener('click', () => {
      const builtUrl = buildPickedRouteUrl();
      if (!builtUrl) return;
      clearCustomTrack();
      DOM.routeUrl.value = builtUrl;
      updateClearButtonVisibility();
      clearRouteValidationError();
      invalidatePreview();
      stopMapPicking();
      goToPreviewAct();
    });
  }

  if (gpxTriggerBtn && gpxInput) {
    gpxTriggerBtn.addEventListener('click', () => gpxInput.click());
    gpxInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const xmlText = await file.text();
        const parsed = parseTrackXml(xmlText, file.name);
        state.customCoords = parsed.coords;
        state.routeLabel = parsed.label;
        DOM.routeUrl.value = '';
        updateClearButtonVisibility();
        clearRouteValidationError();
        invalidatePreview();

        const pill = document.getElementById('gpx-active-pill');
        const pillText = document.getElementById('gpx-active-text');
        if (pillText) pillText.textContent = `${parsed.label} (${parsed.coords.length} pts)`;
        if (pill) pill.classList.remove('hidden');

        log(`Imported GPX/KML track "${parsed.label}" with ${parsed.coords.length} coordinates.`, 'success');
        await goToPreviewAct();
      } catch (err) {
        log(`GPX/KML import failed: ${err.message}`, 'error');
        showToast(`Could not import track: ${err.message}`, 'error');
      } finally {
        gpxInput.value = '';
      }
    });
  }
  if (gpxClearBtn) {
    gpxClearBtn.addEventListener('click', () => {
      clearCustomTrack();
      invalidatePreview();
    });
  }

  const coverageBtn = document.getElementById('preview-check-coverage-btn');
  if (coverageBtn) coverageBtn.addEventListener('click', runCoverageDryRun);

  if (DOM.keyChipAddBtn) {
    DOM.keyChipAddBtn.addEventListener('click', () => DOM.openSettingsBtn.click());
  }
  if (DOM.keyChipGuideBtn) {
    DOM.keyChipGuideBtn.addEventListener('click', () => DOM.openGuideBtn.click());
  }

  // --- Act 2: Preview (Path & Animated Marker) ---
  if (DOM.previewBackBtn) DOM.previewBackBtn.addEventListener('click', backToRoute);
  if (DOM.previewRefreshBtn) {
    DOM.previewRefreshBtn.addEventListener('click', () => previewCurrentRoute({ forceRefresh: true }));
  }
  if (DOM.previewActRetryBtn) {
    DOM.previewActRetryBtn.addEventListener('click', () => previewCurrentRoute({ forceRefresh: true }));
  }
  if (DOM.previewPlayBtn) DOM.previewPlayBtn.addEventListener('click', togglePreviewPlayback);
  if (DOM.previewReplayBtn) DOM.previewReplayBtn.addEventListener('click', restartPreviewAnimation);
  if (DOM.previewSpeedBtns) {
    DOM.previewSpeedBtns.forEach((btn) => {
      btn.addEventListener('click', () => setPreviewSpeed(btn.dataset.previewSpeed));
    });
  }
  if (DOM.previewScrubber) {
    paintSliderFill(DOM.previewScrubber);
    DOM.previewScrubber.addEventListener('input', (e) => {
      scrubPreviewTo(parseInt(e.target.value, 10) / 1000);
    });
  }
  if (DOM.previewToLookBtn) DOM.previewToLookBtn.addEventListener('click', goToLookAct);

  // --- Act 3: Configure ---
  DOM.backToRouteBtn.addEventListener('click', backToRoute);
  DOM.startDriveBtn.addEventListener('click', startPipeline);

  if (DOM.refreshPreviewBtn) {
    DOM.refreshPreviewBtn.addEventListener('click', () => previewCurrentRoute({ forceRefresh: true }));
  }
  if (DOM.retryPreviewBtn) {
    DOM.retryPreviewBtn.addEventListener('click', () => previewCurrentRoute({ forceRefresh: true }));
  }

  DOM.samplingInterval.addEventListener('change', (e) => {
    state.samplingInterval = parseInt(e.target.value, 10);
    updateLookSummary();
    updateLookStats();
  });

  DOM.videoFps.addEventListener('input', (e) => {
    state.videoFps = parseInt(e.target.value, 10);
    DOM.fpsValue.textContent = `${state.videoFps} fps`;
    paintSliderFill(e.target);
    updateLookSummary();
    updateLookStats();
  });

  DOM.imageResolution.addEventListener('change', (e) => {
    state.imageResolution = e.target.value;
    updateLookSummary();
  });

  DOM.headingButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cameraHeadingOffset = parseInt(btn.dataset.headingOffset, 10);
      syncHeadingOffsetUI();
    });
  });

  DOM.cameraHeadingOffset.addEventListener('input', (e) => {
    state.cameraHeadingOffset = parseInt(e.target.value, 10);
    syncHeadingOffsetUI();
  });

  DOM.cameraPitch.addEventListener('input', (e) => {
    state.cameraPitch = parseInt(e.target.value, 10);
    syncHeadingOffsetUI();
  });

  if (DOM.cameraFov) {
    DOM.cameraFov.addEventListener('input', (e) => {
      state.cameraFov = parseInt(e.target.value, 10);
      syncHeadingOffsetUI();
    });
  }

  if (DOM.minCaptureYear) {
    DOM.minCaptureYear.addEventListener('change', (e) => {
      state.minCaptureYear = parseInt(e.target.value, 10) || 0;
    });
  }
  if (DOM.headingSmoothing) {
    DOM.headingSmoothing.addEventListener('change', (e) => {
      state.headingSmoothing = e.target.checked;
    });
  }
  if (DOM.motionMode) {
    DOM.motionMode.addEventListener('change', (e) => {
      state.motionMode = e.target.value;
    });
  }

  DOM.searchRadius.addEventListener('change', (e) => {
    state.searchRadius = parseInt(e.target.value, 10);
  });

  DOM.gifExport.addEventListener('change', (e) => {
    state.makeGif = e.target.checked;
  });
  if (DOM.dateOverlay) {
    DOM.dateOverlay.addEventListener('change', (e) => {
      state.showDateOverlay = e.target.checked;
    });
  }
  if (DOM.minimapOverlay) {
    DOM.minimapOverlay.addEventListener('change', (e) => {
      state.showMinimapOverlay = e.target.checked;
    });
  }

  DOM.overlayText.addEventListener('input', (e) => {
    state.overlayText = e.target.value.trim();
    updateOverlayCounter();
  });

  // --- Map Floating Controls ---
  DOM.mapStylePills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const style = pill.dataset.mapStyle;
      applyMapStyle(style);
      saveMapStylePref(style);
    });
  });

  if (DOM.mapRecenterBtn) {
    DOM.mapRecenterBtn.addEventListener('click', recenterMapBounds);
  }

  // --- Act 4: Generate ---
  DOM.cancelBtn.addEventListener('click', cancelPipeline);
  if (DOM.genRetryBtn) DOM.genRetryBtn.addEventListener('click', startPipeline);
  if (DOM.genBackLookBtn) DOM.genBackLookBtn.addEventListener('click', () => setAct('look'));

  // --- Act 5: Watch ---
  DOM.downloadBtn.addEventListener('click', downloadVideo);
  DOM.gifDownloadBtn.addEventListener('click', downloadGif);

  if (DOM.watchEditBtn) DOM.watchEditBtn.addEventListener('click', () => setAct('look'));

  DOM.newJourneyBtn.addEventListener('click', () => {
    backToRoute();
  });

  if (DOM.watchMapToggle) {
    DOM.watchMapToggle.addEventListener('click', () => {
      const focused = DOM.stage.classList.toggle('is-video-focused');
      DOM.watchMapToggle.setAttribute('aria-pressed', String(focused));
      const span = DOM.watchMapToggle.querySelector('span');
      if (span) span.textContent = focused ? 'Show map' : 'Focus video';
      if (!focused && state.mapReady && state.map) {
        setTimeout(() => google.maps.event.trigger(state.map, 'resize'), 280);
      }
    });
  }

  DOM.outputVideo.addEventListener('loadstart', () => {
    if (DOM.videoLoader && DOM.outputVideo.getAttribute('src')) {
      DOM.videoLoader.classList.remove('hidden');
    }
  });
  DOM.outputVideo.addEventListener('waiting', () => {
    if (DOM.videoLoader && DOM.outputVideo.getAttribute('src')) {
      DOM.videoLoader.classList.remove('hidden');
    }
  });
  ['loadeddata', 'canplay', 'playing', 'error'].forEach((evt) => {
    DOM.outputVideo.addEventListener(evt, () => {
      if (DOM.videoLoader) DOM.videoLoader.classList.add('hidden');
    });
  });

  DOM.frameScrubber.addEventListener('input', handleScrubberScrub);
  DOM.scrubberPrevBtn.addEventListener('click', handleScrubberPrev);
  DOM.scrubberNextBtn.addEventListener('click', handleScrubberNext);
  DOM.outputVideo.addEventListener('timeupdate', handleVideoTimeupdate);

  if (DOM.frameScrubThumb) {
    DOM.frameScrubThumb.addEventListener('load', () => {
      if (DOM.scrubThumbWrap) DOM.scrubThumbWrap.classList.remove('is-loading');
    });
    DOM.frameScrubThumb.addEventListener('error', () => {
      if (DOM.scrubThumbWrap) DOM.scrubThumbWrap.classList.remove('is-loading');
    });
  }

  DOM.framePreviewImg.addEventListener('load', () => DOM.framePreviewImg.classList.add('loaded'));
  DOM.framePreviewImg.addEventListener('error', () => DOM.framePreviewImg.classList.remove('loaded'));

  // Header act stepper navigation
  document.querySelectorAll('[data-goto-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.gotoAct;
      if (target === 'route') backToRoute();
      else if (target === 'preview') goToPreviewAct();
      else if (target === 'look') goToLookAct();
      else if (target === 'watch' && state.hasWatchVideo) setAct('watch');
    });
  });

  DOM.cockpitDock.addEventListener('change', rememberDockSettings);
  DOM.cockpitDock.addEventListener('input', rememberDockSettings);

  DOM.clearHistoryBtn.addEventListener('click', clearHistory);
  if (DOM.copyLogsBtn) DOM.copyLogsBtn.addEventListener('click', copyLogs);
  DOM.clearLogsBtn.addEventListener('click', clearLogs);
}

// --- Bootstrap ---
initMap();
loadSavedApiKey();
loadUISettings();
applyDockSettings();
setupEventListeners();
setupModals();
initFramingViewer({
  onChange: () => {
    syncHeadingOffsetUI();
    rememberDockSettings();
  }
});
updateClearButtonVisibility();
refreshLookSummary();
setAct('route');
checkServerHealth();
loadHistoryFromServer();
log('Studio initialized.', 'info');
