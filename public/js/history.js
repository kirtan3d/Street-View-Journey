/**
 * Persistent task history drawer: backed by server-side SQLite so saved
 * journeys, videos, GIFs, and frame scrubber maps survive server restarts.
 */
import { DOM } from './dom.js';
import { state } from './state.js';
import { log } from './logger.js';
import { setAct } from './acts.js';
import { showToast } from './toast.js';
import { loadWatchMedia } from './pipeline.js';
import { clearMapLayers, drawOriginalRouteOnMap, updateActiveProgressOnMap } from './map-view.js';
import { showFrameAtIndex } from './scrubber.js';

const MAX_HISTORY = 50;

/** Load persisted task history from SQLite on server startup/page load. */
export async function loadHistoryFromServer() {
  try {
    const res = await fetch('/api/tasks');
    if (!res.ok) return;
    const data = await res.json();
    if (!Array.isArray(data.tasks)) return;

    state.history = data.tasks.slice(0, MAX_HISTORY).map((t) => ({
      id: t.id,
      label: t.label || t.overlayText || t.id,
      frameCount: t.frameCount || 0,
      distanceKm: t.distanceKm || 0,
      hasGif: Boolean(t.hasGif),
      createdAt: t.createdAt || Date.now()
    }));
    renderHistory();
  } catch (err) {
    log(`Could not load saved history: ${err.message}`, 'warn');
  }
}

export function addHistoryEntry(taskId, label, hasGif, frameCount = 0, distanceKm = 0) {
  const existingIdx = state.history.findIndex((e) => e.id === taskId);
  if (existingIdx !== -1) state.history.splice(existingIdx, 1);

  state.history.unshift({
    id: taskId,
    label,
    hasGif: Boolean(hasGif),
    frameCount,
    distanceKm,
    createdAt: Date.now()
  });
  if (state.history.length > MAX_HISTORY) state.history.pop();
  renderHistory();
}

function updateHistoryBadge() {
  if (!DOM.historyCountBadge) return;
  const count = state.history.length;
  DOM.historyCountBadge.textContent = String(count);
  DOM.historyCountBadge.classList.toggle('hidden', count === 0);
}

/** Open a saved history item in Watch mode, restoring its scrubber frames & map path when present. */
async function watchHistoryEntry(entry) {
  state.taskId = entry.id;
  loadWatchMedia(
    `/api/tasks/${entry.id}/video`,
    entry.hasGif,
    entry.hasGif ? `/api/tasks/${entry.id}/gif` : null,
    entry.label
  );

  // Restore saved validFrames & configuration from SQLite for full scrubber + map sync
  try {
    const res = await fetch(`/api/tasks/${entry.id}`);
    if (res.ok) {
      const record = await res.json();
      if (record.samplingInterval) state.samplingInterval = record.samplingInterval;
      if (record.videoFps) state.videoFps = record.videoFps;
      if (record.resolution) state.imageResolution = record.resolution;
      if (typeof record.cameraPitch === 'number') state.cameraPitch = record.cameraPitch;
      if (typeof record.cameraFov === 'number') state.cameraFov = record.cameraFov;

      clearMapLayers();
      state.validFrames = Array.isArray(record.validFrames) ? record.validFrames : [];
      state.missingCoords = [];

      if (state.validFrames.length > 0) {
        state.decodedCoords = state.validFrames.map((f) => [f.lat, f.lng]);
        drawOriginalRouteOnMap();
        updateActiveProgressOnMap(
          state.validFrames[0].lat,
          state.validFrames[0].lng,
          state.validFrames[0].heading
        );
        if (DOM.frameScrubber && DOM.scrubberContainer && DOM.scrubberCurrentLabel) {
          DOM.frameScrubber.max = state.validFrames.length - 1;
          DOM.frameScrubber.value = 0;
          DOM.scrubberCurrentLabel.textContent = `Frame 1 / ${state.validFrames.length}`;
          DOM.scrubberContainer.classList.remove('hidden');
          showFrameAtIndex(0);
        }
      } else if (DOM.scrubberContainer) {
        DOM.scrubberContainer.classList.add('hidden');
      }
    }
  } catch (_) { /* video still plays even if metadata fetch fails */ }

  if (DOM.historyModal && DOM.historyModal.open) DOM.historyModal.close();
  setAct('watch');
}

async function deleteHistoryEntry(taskId) {
  try {
    const res = await fetch(`/api/tasks/history/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Delete failed');
    state.history = state.history.filter((e) => e.id !== taskId);
    renderHistory();
    log(`Deleted journey ${taskId} from history.`, 'info');
    showToast('Journey removed from history.', 'info');
  } catch (err) {
    showToast(`Could not delete journey: ${err.message}`, 'error');
  }
}

export function renderHistory() {
  updateHistoryBadge();
  if (!DOM.historyBody) return;

  if (state.history.length === 0) {
    DOM.historyBody.innerHTML =
      '<div class="empty-state" id="history-empty">' +
        '<div class="empty-state-icon"><svg class="icon" aria-hidden="true"><use href="#i-film"></use></svg></div>' +
        '<strong>No saved journeys yet</strong>' +
        '<p>Record a timelapse and it will stay saved here even after restarting the server.</p>' +
      '</div>';
    return;
  }

  DOM.historyBody.innerHTML = '';
  const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  state.history.forEach((entry) => {
    const card = document.createElement('div');
    card.className = 'strip-item';

    const meta = document.createElement('div');
    meta.className = 'strip-item-meta';

    const name = document.createElement('span');
    name.className = 'strip-item-label';
    name.textContent = entry.label;
    name.title = entry.label;
    meta.appendChild(name);

    const time = document.createElement('span');
    time.className = 'strip-item-time';
    const parts = [];
    if (entry.distanceKm) parts.push(`${entry.distanceKm} km`);
    if (entry.frameCount) parts.push(`${entry.frameCount} frames`);
    parts.push(dateFmt.format(entry.createdAt));
    time.textContent = parts.join(' · ');
    meta.appendChild(time);

    card.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'strip-item-actions';

    const watchBtn = document.createElement('button');
    watchBtn.type = 'button';
    watchBtn.className = 'history-btn';
    watchBtn.textContent = 'Watch';
    watchBtn.addEventListener('click', () => watchHistoryEntry(entry));
    actions.appendChild(watchBtn);

    if (entry.hasGif) {
      const gifBtn = document.createElement('a');
      gifBtn.className = 'history-btn';
      gifBtn.href = `/api/tasks/${entry.id}/gif`;
      gifBtn.download = `${entry.label.replace(/[^\w-]+/g, '_')}.gif`;
      gifBtn.textContent = 'GIF';
      actions.appendChild(gifBtn);
    }

    const dl = document.createElement('a');
    dl.className = 'history-btn history-btn-primary';
    dl.href = `/api/tasks/${entry.id}/video`;
    dl.download = `${entry.label.replace(/[^\w-]+/g, '_')}.mp4`;
    dl.textContent = 'MP4';
    actions.appendChild(dl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'history-btn history-btn-danger';
    delBtn.setAttribute('aria-label', `Delete ${entry.label}`);
    delBtn.title = 'Delete from history';
    delBtn.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-trash"></use></svg>';
    delBtn.addEventListener('click', () => deleteHistoryEntry(entry.id));
    actions.appendChild(delBtn);

    card.appendChild(actions);
    DOM.historyBody.appendChild(card);
  });
}

export async function clearHistory() {
  try {
    const res = await fetch('/api/tasks/history', { method: 'DELETE' });
    if (!res.ok) throw new Error('Clear failed');
    state.history = [];
    renderHistory();
    log('Saved task history and output files cleared.', 'info');
    showToast('Saved history cleared.', 'info');
  } catch (err) {
    showToast(`Could not clear history: ${err.message}`, 'error');
  }
}
