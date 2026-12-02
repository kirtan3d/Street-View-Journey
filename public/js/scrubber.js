/**
 * Frame scrubber and bi-directional video playhead synchronization.
 * Shows a loading shimmer on the scrubber thumbnail while each frame loads.
 */
import { state } from './state.js';
import { DOM } from './dom.js';
import { updateActiveMarkerPosition } from './map-view.js';
import { paintSliderFill } from './look.js';

export function handleScrubberScrub(e) {
  if (DOM.scrubberContainer) {
    DOM.scrubberContainer.classList.add('is-scrubbing');
    clearTimeout(handleScrubberScrub._t);
    handleScrubberScrub._t = setTimeout(() => {
      DOM.scrubberContainer.classList.remove('is-scrubbing');
    }, 350);
  }
  showFrameAtIndex(parseInt(e.target.value, 10));
}

export function handleScrubberPrev() {
  if (state.validFrames.length === 0) return;
  let val = parseInt(DOM.frameScrubber.value, 10);
  if (val > 0) {
    val--;
    DOM.frameScrubber.value = val;
    showFrameAtIndex(val);
  }
}

export function handleScrubberNext() {
  if (state.validFrames.length === 0) return;
  let val = parseInt(DOM.frameScrubber.value, 10);
  if (val < state.validFrames.length - 1) {
    val++;
    DOM.frameScrubber.value = val;
    showFrameAtIndex(val);
  }
}

/**
 * Show the frame at the given index and sync the map cursor to it.
 */
export function showFrameAtIndex(idx) {
  if (state.validFrames.length === 0 || idx < 0 || idx >= state.validFrames.length) return;

  const frame = state.validFrames[idx];
  const keyQuery = state.apiKey ? `&key=${encodeURIComponent(state.apiKey)}` : '';
  const src = `/api/streetview/image?pano=${frame.pano}&heading=${frame.heading}` +
    `&pitch=${state.cameraPitch}&fov=${state.cameraFov || 90}&size=${state.imageResolution}${keyQuery}`;

  if (DOM.scrubThumbWrap) DOM.scrubThumbWrap.classList.add('is-loading');
  DOM.frameScrubThumb.classList.remove('hidden');
  DOM.frameScrubThumb.src = src;

  DOM.framePreviewImg.classList.remove('hidden');
  DOM.framePreviewImg.src = src;

  DOM.frameCounter.textContent = idx + 1;
  DOM.scrubberCurrentLabel.textContent = `Frame ${idx + 1} / ${state.validFrames.length}`;
  paintSliderFill(DOM.frameScrubber);

  updateActiveMarkerPosition(frame.lat, frame.lng, frame.heading, idx);
}

/**
 * Sync the map cursor and frame statistics with the HTML5 video playhead.
 */
export function handleVideoTimeupdate() {
  if (state.validFrames.length === 0 || state.isProcessing) return;

  const time = DOM.outputVideo.currentTime;
  const frameIdx = Math.floor(time * state.videoFps);
  const clampedIdx = Math.max(0, Math.min(state.validFrames.length - 1, frameIdx));

  DOM.frameScrubber.value = clampedIdx;
  paintSliderFill(DOM.frameScrubber);
  DOM.scrubberCurrentLabel.textContent = `Frame ${clampedIdx + 1} / ${state.validFrames.length}`;
  DOM.frameCounter.textContent = clampedIdx + 1;

  updateActiveMarkerPosition(
    state.validFrames[clampedIdx].lat,
    state.validFrames[clampedIdx].lng,
    state.validFrames[clampedIdx].heading,
    clampedIdx
  );
}
