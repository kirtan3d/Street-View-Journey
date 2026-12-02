/**
 * Pipeline execution: submit the task, stream SSE progress, drive the
 * pipeline stepper, elapsed timer, live frame flipbook, and error recovery.
 */
import { SSE_STAGE_MAP, STAGE_ORDER } from './config.js';
import { state } from './state.js';
import { DOM } from './dom.js';
import { showToast } from './toast.js';
import { log } from './logger.js';
import { setAct, rawRouteLabel } from './acts.js';
import { addHistoryEntry } from './history.js';
import { clearMapLayers, drawOriginalRouteOnMap, drawMissingCoordsOnMap, updateActiveProgressOnMap } from './map-view.js';
import { confirmCancelDialog } from './confirm-dialog.js';
import { showFrameAtIndex } from './scrubber.js';

function startElapsedTimer() {
  stopElapsedTimer();
  state.pipelineStartTime = Date.now();
  if (DOM.generateElapsed) DOM.generateElapsed.textContent = '00:00';
  state.elapsedTimerId = setInterval(() => {
    const secs = Math.floor((Date.now() - state.pipelineStartTime) / 1000);
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    if (DOM.generateElapsed) DOM.generateElapsed.textContent = `${m}:${s}`;
  }, 1000);
}

function stopElapsedTimer() {
  if (state.elapsedTimerId) {
    clearInterval(state.elapsedTimerId);
    state.elapsedTimerId = null;
  }
}

function resetRibbon() {
  DOM.ribbonSteps.forEach((step) => step.classList.remove('is-active', 'is-done', 'is-error'));
  setCine(0, 'Initializing pipeline…', false);
}

function updateRibbonForStatus(status) {
  const stageKey = SSE_STAGE_MAP[status];
  if (!stageKey) return;

  const idx = STAGE_ORDER.indexOf(stageKey);
  DOM.ribbonSteps.forEach((step, i) => {
    step.classList.toggle('is-active', i === idx);
    step.classList.toggle('is-done', i < idx);
    step.classList.remove('is-error');
  });
}

function failRibbon() {
  const active = DOM.ribbonSteps.find((s) => s.classList.contains('is-active')) || DOM.ribbonSteps[0];
  if (active) {
    active.classList.remove('is-active');
    active.classList.add('is-error');
  }
}

function setCine(percent, note, determinate = true) {
  if (DOM.cineNote && note !== undefined) DOM.cineNote.textContent = note;
  if (DOM.cinePct && percent !== undefined) {
    const rounded = Math.round(percent);
    DOM.cinePct.textContent = `${rounded}%`;
    if (DOM.cineProgressbar) DOM.cineProgressbar.setAttribute('aria-valuenow', String(rounded));
  }
  if (DOM.cineFill) {
    if (determinate) {
      DOM.cineFill.classList.remove('is-indeterminate');
      DOM.cineFill.style.width = `${percent}%`;
    } else {
      DOM.cineFill.classList.add('is-indeterminate');
    }
  }
}

function showGenerateError(title, message) {
  if (!DOM.generateErrorCard) return;
  if (DOM.genErrorTitle) DOM.genErrorTitle.textContent = title;
  if (DOM.genErrorMsg) DOM.genErrorMsg.textContent = message;
  DOM.generateErrorCard.classList.remove('hidden');
}

function hideGenerateError() {
  if (DOM.generateErrorCard) DOM.generateErrorCard.classList.add('hidden');
}

function prepareGenerateStage() {
  clearMapLayers();
  resetRibbon();
  hideGenerateError();

  if (DOM.genRouteTitle) DOM.genRouteTitle.textContent = rawRouteLabel();
  if (DOM.framePreviewImg) {
    DOM.framePreviewImg.classList.add('hidden');
    DOM.framePreviewImg.classList.remove('loaded');
    DOM.framePreviewImg.removeAttribute('src');
  }
  if (DOM.flipShimmer) DOM.flipShimmer.classList.remove('is-hidden');
  if (DOM.flipShimmerText) DOM.flipShimmerText.textContent = 'Waiting for first captured frame…';
  if (DOM.compileLoader) DOM.compileLoader.classList.add('hidden');

  if (DOM.frameCounter) DOM.frameCounter.textContent = '0';
  if (DOM.frameTotalLabel) DOM.frameTotalLabel.textContent = ' / —';
  if (DOM.genGapsCount) DOM.genGapsCount.textContent = '0';
  if (DOM.flipOdoCur) DOM.flipOdoCur.textContent = '0';
  const odoSmall = DOM.flipbook?.querySelector('.flip-odo small');
  if (odoSmall) odoSmall.textContent = ' / 0 frames';

  if (DOM.scrubberContainer) DOM.scrubberContainer.classList.add('hidden');
  if (DOM.frameScrubThumb) DOM.frameScrubThumb.classList.add('hidden');

  if (DOM.outputVideo) {
    DOM.outputVideo.removeAttribute('src');
    DOM.outputVideo.load();
  }
  if (DOM.videoLoader) DOM.videoLoader.classList.add('hidden');
  if (DOM.downloadBtn) DOM.downloadBtn.disabled = true;
  if (DOM.gifDownloadBtn) {
    DOM.gifDownloadBtn.hidden = true;
    DOM.gifDownloadBtn.disabled = true;
  }

  state.currentVideoUrl = null;
  state.currentGifUrl = null;
  state.hasWatchVideo = false;
}

export async function startPipeline() {
  if (state.isProcessing) return;

  if (!state.apiKey && !state.demoMode) {
    showToast('Add your Google Maps API key in Settings first.', 'warn');
    DOM.openSettingsBtn.click();
    return;
  }

  const hasCustom = Array.isArray(state.customCoords) && state.customCoords.length >= 2;
  const rawUrl = DOM.routeUrl.value.trim();
  if (!rawUrl && !hasCustom) {
    showToast('Paste a Google Maps route link or load a GPX/KML track first.', 'warn');
    setAct('route');
    DOM.routeUrl.focus();
    return;
  }

  state.isProcessing = true;
  state.shouldCancel = false;
  state.routeUrl = rawUrl;
  state.samplingInterval = parseInt(DOM.samplingInterval.value, 10);
  state.imageResolution = DOM.imageResolution.value;
  state.searchRadius = parseInt(DOM.searchRadius.value, 10);
  state.videoFps = parseInt(DOM.videoFps.value, 10);
  state.cameraFov = parseInt(DOM.cameraFov?.value, 10) || state.cameraFov || 90;
  state.minCaptureYear = parseInt(DOM.minCaptureYear?.value, 10) || 0;
  state.headingSmoothing = Boolean(DOM.headingSmoothing?.checked);
  state.motionMode = DOM.motionMode?.value || 'none';
  state.makeGif = DOM.gifExport.checked;
  state.showDateOverlay = Boolean(DOM.dateOverlay?.checked);
  state.showMinimapOverlay = Boolean(DOM.minimapOverlay?.checked);
  state.overlayText = DOM.overlayText.value.trim();

  if (DOM.startDriveBtn) {
    DOM.startDriveBtn.classList.add('is-loading');
    DOM.startDriveBtn.disabled = true;
    const lbl = DOM.startDriveBtn.querySelector('.btn-label');
    if (lbl) lbl.textContent = 'Starting pipeline…';
  }

  prepareGenerateStage();
  setAct('generate');
  startElapsedTimer();
  log(`Starting journey: ${rawRouteLabel()}`, 'info');
  setCine(2, 'Submitting task to backend compiler…', false);

  try {
    const response = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: state.apiKey,
        url: rawUrl,
        customCoords: hasCustom ? state.customCoords : undefined,
        routeLabel: state.routeLabel || undefined,
        samplingInterval: state.samplingInterval,
        videoFps: state.videoFps,
        imageResolution: state.imageResolution,
        cameraPitch: state.cameraPitch,
        cameraHeadingOffset: state.cameraHeadingOffset,
        cameraFov: state.cameraFov,
        searchRadius: state.searchRadius,
        minCaptureYear: state.minCaptureYear,
        headingSmoothing: state.headingSmoothing,
        motionMode: state.motionMode,
        makeGif: state.makeGif,
        overlayText: state.overlayText,
        showSpeedHud: DOM.speedHud.checked,
        showDateOverlay: state.showDateOverlay,
        showMinimapOverlay: state.showMinimapOverlay
      })
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      const code = err.code ? `[${err.code}] ` : '';
      throw new Error(`${code}${err.error || 'Failed to submit task to server.'}`);
    }

    const { taskId } = await response.json();
    state.taskId = taskId;
    log(`Task created on server. Task ID: ${taskId}`, 'success');

    if (DOM.cancelBtn) DOM.cancelBtn.disabled = false;

    state.eventSource = new EventSource(`/api/tasks/${taskId}/progress`);
    state.eventSource.onmessage = handleSSEMessage;
    state.eventSource.onerror = () => {
      if (state.eventSource) {
        state.eventSource.close();
        state.eventSource = null;
      }
      log('Lost connection to server stream.', 'warn');
      showToast('Lost connection to the server stream.', 'warn');
    };
  } catch (error) {
    stopElapsedTimer();
    log(`Error starting pipeline: ${error.message}`, 'error');
    failRibbon();
    setCine(0, 'Failed to start task.', true);
    showGenerateError('Could not start recording', error.message);
    state.isProcessing = false;
    if (DOM.cancelBtn) DOM.cancelBtn.disabled = true;
  } finally {
    if (DOM.startDriveBtn) {
      DOM.startDriveBtn.classList.remove('is-loading');
      DOM.startDriveBtn.disabled = false;
      const lbl = DOM.startDriveBtn.querySelector('.btn-label');
      if (lbl) lbl.textContent = 'Start recording';
    }
  }
}

export async function cancelPipeline() {
  if (!state.isProcessing) return;

  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem('svj_ui_prefs') || '{}'); } catch (_) {}

  if (prefs.confirmCancel !== false) {
    const confirmed = await confirmCancelDialog();
    if (!confirmed) return;
  }

  state.shouldCancel = true;
  stopElapsedTimer();
  log('Cancellation requested. Aborting server task.', 'warn');
  showToast('Cancelling render. No further billable API calls will be made.', 'info');
  if (state.taskId) {
    fetch(`/api/tasks/${state.taskId}`, { method: 'DELETE' }).catch(() => {});
  }
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  resetPipelineUI();
}

export function resetPipelineUI() {
  stopElapsedTimer();
  state.isProcessing = false;
  state.shouldCancel = false;
  if (DOM.compileLoader) DOM.compileLoader.classList.add('hidden');
  DOM.frameScrubber.disabled = false;
  DOM.scrubberPrevBtn.disabled = false;
  DOM.scrubberNextBtn.disabled = false;
  setAct('look');
}

function handleSSEMessage(e) {
  if (state.shouldCancel) return;

  let data;
  try {
    data = JSON.parse(e.data);
  } catch (_) {
    return;
  }

  if (data.status) updateRibbonForStatus(data.status);
  if (data.percent !== undefined) {
    setCine(data.percent, data.message, true);
  } else if (data.message) {
    setCine(undefined, data.message);
  }
  if (data.message) log(data.message, 'info');

  if (data.validFrames && data.validFrames.length > 0 && state.validFrames.length === 0) {
    state.validFrames = data.validFrames;
    drawOriginalRouteOnMap();
    if (DOM.mapRecenterBtn) DOM.mapRecenterBtn.classList.remove('hidden');
    if (DOM.frameTotalLabel) DOM.frameTotalLabel.textContent = ` / ${state.validFrames.length}`;
    const odoSmall = DOM.flipbook?.querySelector('.flip-odo small');
    if (odoSmall) odoSmall.textContent = ` / ${state.validFrames.length} frames`;
  }

  if (data.missingCoords && data.missingCoords.length > 0 && state.missingCoords.length === 0) {
    state.missingCoords = data.missingCoords;
    if (DOM.genGapsCount) DOM.genGapsCount.textContent = String(state.missingCoords.length);
    drawMissingCoordsOnMap();
  }

  if (data.status === 'checking_coverage' && DOM.flipShimmerText) {
    DOM.flipShimmerText.textContent = 'Scanning route for Street View coverage…';
  }

  if (data.status === 'downloading') {
    if (DOM.flipShimmer) DOM.flipShimmer.classList.add('is-hidden');
    if (DOM.compileLoader) DOM.compileLoader.classList.add('hidden');
    if (DOM.framePreviewImg) DOM.framePreviewImg.classList.remove('hidden');

    const cur = data.currentFrame ?? 0;
    if (DOM.frameCounter) DOM.frameCounter.textContent = String(cur);
    if (DOM.flipOdoCur) DOM.flipOdoCur.textContent = String(cur);

    const frame = state.validFrames[(data.currentFrame || 1) - 1];
    if (frame && data.currentFrameCoords) {
      const keyQuery = state.apiKey ? `&key=${encodeURIComponent(state.apiKey)}` : '';
      DOM.framePreviewImg.src =
        `/api/streetview/image?pano=${frame.pano}&heading=${data.currentFrameCoords.heading}` +
        `&pitch=${state.cameraPitch}&fov=${state.cameraFov || 90}&size=${state.imageResolution}${keyQuery}`;
    }

    if (data.currentFrameCoords && typeof data.currentFrameCoords.lat === 'number') {
      updateActiveProgressOnMap(
        data.currentFrameCoords.lat,
        data.currentFrameCoords.lng,
        data.currentFrameCoords.heading
      );
    }
  }

  if (data.status === 'compiling' || data.status === 'compiling_gif') {
    if (DOM.flipShimmer) DOM.flipShimmer.classList.add('is-hidden');
    if (DOM.framePreviewImg) DOM.framePreviewImg.classList.add('hidden');
    if (DOM.compileLoader) DOM.compileLoader.classList.remove('hidden');
  }

  if (data.status === 'cancelling') {
    log('Server acknowledged cancellation.', 'warn');
  }

  if (data.status === 'cancelled') {
    stopElapsedTimer();
    log('Task cancelled. No further API calls were made.', 'warn');
    showToast('Journey cancelled. No further billable API calls were made.', 'info');
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    resetPipelineUI();
  }

  if (data.status === 'completed') {
    stopElapsedTimer();
    log('Timelapse video compilation completed.', 'success');
    updateRibbonForStatus('completed');
    DOM.ribbonSteps.forEach((step) => {
      step.classList.remove('is-active');
      step.classList.add('is-done');
    });

    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }

    setCine(100, 'Finished!', true);
    if (DOM.compileLoader) DOM.compileLoader.classList.add('hidden');

    const label = rawRouteLabel();
    const videoUrl = `/api/tasks/${state.taskId}/video`;
    loadWatchMedia(videoUrl, Boolean(data.hasGif), data.hasGif ? `/api/tasks/${state.taskId}/gif` : null, label);

    addHistoryEntry(
      state.taskId,
      label,
      Boolean(data.hasGif),
      state.validFrames.length,
      state.routePreview?.distanceKm || 0
    );

    if (state.validFrames.length > 0) {
      DOM.frameScrubber.max = state.validFrames.length - 1;
      DOM.frameScrubber.value = 0;
      DOM.scrubberCurrentLabel.textContent = `Frame 1 / ${state.validFrames.length}`;
      DOM.scrubberContainer.classList.remove('hidden');
      showFrameAtIndex(0);
    }

    state.isProcessing = false;
    state.shouldCancel = false;
    setAct('watch');
    showToast('Timelapse ready to watch and download.', 'success');
  }

  if (data.status === 'error') {
    stopElapsedTimer();
    const errText = data.message || data.error || 'Unknown server error';
    const d = data.details || {};
    const stageStr = d.stage ? `Stage "${d.stage}"` : 'Pipeline';
    const codeStr = d.code ? ` [${d.code}]` : '';
    log(`Server Error (${stageStr}${codeStr}): ${data.error || errText}`, 'error');
    if (d.hint) log(`Troubleshooting hint: ${d.hint}`, 'warn');
    if (d.stderr) log(`FFmpeg detail: ${d.stderr}`, 'error');

    failRibbon();
    if (DOM.compileLoader) DOM.compileLoader.classList.add('hidden');
    const displayMsg = d.hint ? `${errText} — ${d.hint}` : errText;
    showGenerateError(`${stageStr} failed`, displayMsg);
    showToast(`Generation failed: ${errText}`, 'error', 6000);

    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    state.isProcessing = false;
    if (DOM.cancelBtn) DOM.cancelBtn.disabled = true;
  }
}

/**
 * Load a generated video/gif pair into the Watch theater with loading overlay.
 */
export function loadWatchMedia(videoUrl, hasGif, gifUrl, title) {
  state.currentVideoUrl = videoUrl;
  state.hasWatchVideo = true;

  if (DOM.watchRouteTitle && title) DOM.watchRouteTitle.textContent = title;
  if (DOM.videoLoader) DOM.videoLoader.classList.remove('hidden');

  DOM.outputVideo.src = videoUrl;
  DOM.outputVideo.style.display = 'block';
  DOM.downloadBtn.disabled = false;

  if (hasGif && gifUrl) {
    state.currentGifUrl = gifUrl;
    DOM.gifDownloadBtn.hidden = false;
    DOM.gifDownloadBtn.disabled = false;
  } else {
    state.currentGifUrl = null;
    DOM.gifDownloadBtn.hidden = true;
    DOM.gifDownloadBtn.disabled = true;
  }
}

function triggerDownload(url, filename, successMessage) {
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  log(successMessage, 'success');
  showToast('Download started.', 'success');
}

export function downloadVideo() {
  if (!state.currentVideoUrl) return;
  triggerDownload(state.currentVideoUrl, `streetview_timelapse_${Date.now()}.mp4`, 'MP4 download triggered.');
}

export function downloadGif() {
  if (!state.currentGifUrl) return;
  triggerDownload(state.currentGifUrl, `streetview_timelapse_${Date.now()}.gif`, 'GIF download triggered.');
}
