/**
 * Settings, API key status, demo-mode awareness, and appearance preferences.
 */
import { ACCENTS, UI_PREFS_KEY, API_KEY_STORAGE } from './config.js';
import { state } from './state.js';
import { DOM } from './dom.js';
import { showToast } from './toast.js';
import { log } from './logger.js';
import { loadGoogleMaps, applyMapStyle } from './map-view.js';
import { previewCurrentRoute } from './route-preview.js';

const DOCK_PREFS_KEY = 'svj_dock_prefs';

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Reflect API-key & demoMode state across Act 1 banners and the header status pill.
 */
export function updateKeyStatus() {
  const hasKey = Boolean(state.apiKey);
  const ready = hasKey || state.demoMode;

  if (DOM.keyChip) DOM.keyChip.classList.toggle('hidden', ready);
  if (DOM.demoChip) DOM.demoChip.classList.toggle('hidden', !state.demoMode || hasKey);
  if (DOM.settingsDemoNote) DOM.settingsDemoNote.classList.toggle('hidden', !state.demoMode);

  if (DOM.statusPill && DOM.statusPillText) {
    DOM.statusPill.classList.remove('is-booting', 'is-ready', 'is-warn');
    if (hasKey) {
      DOM.statusPill.classList.add('is-ready');
      DOM.statusPillText.textContent = 'API key ready';
    } else if (state.demoMode) {
      DOM.statusPill.classList.add('is-ready');
      DOM.statusPillText.textContent = 'Demo mode ready';
    } else {
      DOM.statusPill.classList.add('is-warn');
      DOM.statusPillText.textContent = 'Add API key';
    }
  }
}

export function loadSavedApiKey() {
  const savedKey = localStorage.getItem(API_KEY_STORAGE);
  state.apiKey = savedKey || '';
  updateKeyStatus();
}

export function applyAccent(name) {
  const a = ACCENTS[name];
  if (!a) return;
  const root = document.documentElement;
  root.style.setProperty('--primary', a.primary);
  root.style.setProperty('--primary-hover', a.primaryHover);
  root.style.setProperty('--secondary-soft', a.soft);
  root.style.setProperty('--primary-glow', a.glow);
  root.style.setProperty('--primary-tint', hexToRgba(a.primary, 0.16));
  root.style.setProperty('--primary-ring', hexToRgba(a.soft, 0.45));
  root.style.setProperty('--border-focus', a.soft);
  root.style.setProperty('--shadow-focus', `0 0 0 3px ${hexToRgba(a.primary, 0.28)}`);
  syncSwatches(name);
}

function syncSwatches(name) {
  if (!DOM.accentSwatches) return;
  DOM.accentSwatches.forEach((btn) => {
    const selected = btn.dataset.accent === name;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-checked', String(selected));
  });
}

export function loadUISettings() {
  let prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem(UI_PREFS_KEY) || '{}');
  } catch (_) { prefs = {}; }

  if (prefs.accent && ACCENTS[prefs.accent]) applyAccent(prefs.accent);
  if (prefs.mapStyle) applyMapStyle(prefs.mapStyle);
  document.body.classList.toggle('force-reduced-motion', Boolean(prefs.reducedMotion));
  return prefs;
}

export function saveMapStylePref(style) {
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(UI_PREFS_KEY) || '{}'); } catch (_) {}
  prefs.mapStyle = style;
  try { localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
}

export function rememberDockSettings() {
  const prefs = {
    samplingInterval: DOM.samplingInterval.value,
    videoFps: DOM.videoFps.value,
    imageResolution: DOM.imageResolution.value,
    headingOffset: DOM.cameraHeadingOffset.value,
    pitch: DOM.cameraPitch.value,
    fov: DOM.cameraFov?.value || '90',
    searchRadius: DOM.searchRadius.value,
    minCaptureYear: DOM.minCaptureYear?.value || '0',
    headingSmoothing: DOM.headingSmoothing?.checked || false,
    motionMode: DOM.motionMode?.value || 'none',
    makeGif: DOM.gifExport.checked,
    speedHud: DOM.speedHud.checked,
    showDateOverlay: DOM.dateOverlay?.checked || false,
    showMinimapOverlay: DOM.minimapOverlay?.checked || false,
    overlayText: DOM.overlayText.value
  };
  try {
    localStorage.setItem(DOCK_PREFS_KEY, JSON.stringify(prefs));
  } catch (_) {}
}

export function applyDockSettings() {
  let prefs = {};
  try {
    prefs = JSON.parse(localStorage.getItem(DOCK_PREFS_KEY) || '{}');
  } catch (_) { prefs = {}; }

  if (prefs.samplingInterval) DOM.samplingInterval.value = prefs.samplingInterval;
  if (prefs.videoFps) { DOM.videoFps.value = prefs.videoFps; DOM.fpsValue.textContent = `${prefs.videoFps} fps`; }
  if (prefs.imageResolution) DOM.imageResolution.value = prefs.imageResolution;
  if (prefs.headingOffset !== undefined) state.cameraHeadingOffset = parseInt(prefs.headingOffset, 10) || 0;
  if (prefs.pitch !== undefined) {
    DOM.cameraPitch.value = prefs.pitch;
    state.cameraPitch = parseInt(prefs.pitch, 10) || 0;
    DOM.pitchValue.textContent = `${state.cameraPitch > 0 ? '+' : ''}${state.cameraPitch}°`;
  }
  if (prefs.fov !== undefined && DOM.cameraFov) {
    DOM.cameraFov.value = prefs.fov;
    state.cameraFov = parseInt(prefs.fov, 10) || 90;
  }
  if (prefs.searchRadius) DOM.searchRadius.value = prefs.searchRadius;
  if (prefs.minCaptureYear !== undefined && DOM.minCaptureYear) {
    DOM.minCaptureYear.value = prefs.minCaptureYear;
    state.minCaptureYear = parseInt(prefs.minCaptureYear, 10) || 0;
  }
  if (typeof prefs.headingSmoothing === 'boolean' && DOM.headingSmoothing) {
    DOM.headingSmoothing.checked = prefs.headingSmoothing;
    state.headingSmoothing = prefs.headingSmoothing;
  }
  if (prefs.motionMode && DOM.motionMode) {
    DOM.motionMode.value = prefs.motionMode;
    state.motionMode = prefs.motionMode;
  }
  if (typeof prefs.makeGif === 'boolean') DOM.gifExport.checked = prefs.makeGif;
  if (typeof prefs.speedHud === 'boolean') DOM.speedHud.checked = prefs.speedHud;
  if (typeof prefs.showDateOverlay === 'boolean' && DOM.dateOverlay) {
    DOM.dateOverlay.checked = prefs.showDateOverlay;
    state.showDateOverlay = prefs.showDateOverlay;
  }
  if (typeof prefs.showMinimapOverlay === 'boolean' && DOM.minimapOverlay) {
    DOM.minimapOverlay.checked = prefs.showMinimapOverlay;
    state.showMinimapOverlay = prefs.showMinimapOverlay;
  }
  if (typeof prefs.overlayText === 'string') DOM.overlayText.value = prefs.overlayText;

  state.samplingInterval = parseInt(DOM.samplingInterval.value, 10);
  state.videoFps = parseInt(DOM.videoFps.value, 10);
  state.imageResolution = DOM.imageResolution.value;
  state.searchRadius = parseInt(DOM.searchRadius.value, 10);
  state.makeGif = DOM.gifExport.checked;
}

export function setupModals() {
  const settingsModal = DOM.settingsModal;
  const guideModal = DOM.guideModal;
  const urlGuideModal = DOM.urlGuideModal;
  const framingModal = DOM.framingModal;
  const historyModal = DOM.historyModal;
  const logsModal = DOM.logsModal;
  if (!settingsModal || !guideModal) return;

  DOM.openSettingsBtn.addEventListener('click', () => openSettings(settingsModal));
  DOM.openGuideBtn.addEventListener('click', () => guideModal.showModal());
  if (DOM.openUrlGuideBtn && urlGuideModal) {
    DOM.openUrlGuideBtn.addEventListener('click', () => urlGuideModal.showModal());
  }
  if (DOM.openHistoryBtn && historyModal) {
    DOM.openHistoryBtn.addEventListener('click', () => historyModal.showModal());
  }
  if (DOM.openLogsBtn && logsModal) {
    DOM.openLogsBtn.addEventListener('click', () => {
      if (DOM.logAlertDot) DOM.logAlertDot.classList.add('hidden');
      logsModal.showModal();
    });
  }

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dlg = document.getElementById(btn.dataset.close);
      if (dlg) dlg.close();
    });
  });

  [settingsModal, guideModal, urlGuideModal, framingModal, historyModal, logsModal].filter(Boolean).forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  // Settings tabs (roving tabindex per APG)
  const tabs = Array.from(settingsModal.querySelectorAll('.settings-tab'));
  const panels = Array.from(settingsModal.querySelectorAll('.settings-panel'));

  function selectTab(tab) {
    tabs.forEach((t) => {
      const selected = t === tab;
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
    });
    panels.forEach((p) => p.classList.toggle('active', p.id === tab.getAttribute('aria-controls')));
    tab.focus();
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) { e.preventDefault(); selectTab(next); }
    });
  });

  // Accent swatches synced with hidden select
  if (DOM.accentSwatches) {
    DOM.accentSwatches.forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.accent;
        const select = document.getElementById('settings-accent');
        if (select) select.value = name;
        syncSwatches(name);
      });
    });
  }

  document.getElementById('settings-save-btn').addEventListener('click', () => saveSettings(settingsModal));

  const keyToggle = document.getElementById('settings-key-toggle');
  keyToggle.addEventListener('click', () => {
    const input = document.getElementById('settings-api-key');
    const use = document.querySelector('#settings-key-toggle use');
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    keyToggle.setAttribute('aria-pressed', String(isPassword));
    keyToggle.setAttribute('aria-label', isPassword ? 'Hide API key' : 'Show API key');
    if (use) use.setAttribute('href', isPassword ? '#i-eye-off' : '#i-eye');
  });

  document.getElementById('settings-api-key').addEventListener('input', updateSettingsKeyStatus);
}

function updateSettingsKeyStatus() {
  const msg = document.getElementById('settings-key-msg');
  const val = document.getElementById('settings-api-key').value.trim();
  if (val) {
    msg.innerHTML = '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-check"></use></svg> Key loaded. Stored locally in this browser.';
    msg.className = 'input-subtext text-success';
  } else if (state.demoMode) {
    msg.innerHTML = '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-check"></use></svg> Using server demo key.';
    msg.className = 'input-subtext text-success';
  } else {
    msg.innerHTML = '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-warn"></use></svg> Not set. The app cannot load routes or images without a key.';
    msg.className = 'input-subtext text-warning';
  }
}

function openSettings(settingsModal) {
  document.getElementById('settings-api-key').value = state.apiKey || '';
  updateSettingsKeyStatus();

  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem(UI_PREFS_KEY) || '{}'); } catch (_) {}
  const accent = (prefs.accent && ACCENTS[prefs.accent]) ? prefs.accent : 'brand';
  document.getElementById('settings-accent').value = accent;
  syncSwatches(accent);
  const validMapStyles = ['roadmap', 'satellite', 'hybrid', 'terrain'];
  const mapStyle = validMapStyles.includes(prefs.mapStyle) ? prefs.mapStyle : (state.mapStyle || 'roadmap');
  document.getElementById('settings-map-style').value = mapStyle;
  document.getElementById('settings-reduced-motion').checked = Boolean(prefs.reducedMotion);
  document.getElementById('settings-forget-key').checked = Boolean(prefs.forgetKey);
  document.getElementById('settings-confirm-cancel').checked = prefs.confirmCancel !== false;

  settingsModal.showModal();
}

function saveSettings(settingsModal) {
  const keyInput = document.getElementById('settings-api-key');
  const key = keyInput.value.trim();
  const prefs = {
    accent: document.getElementById('settings-accent').value,
    mapStyle: document.getElementById('settings-map-style').value,
    reducedMotion: document.getElementById('settings-reduced-motion').checked,
    forgetKey: document.getElementById('settings-forget-key').checked,
    confirmCancel: document.getElementById('settings-confirm-cancel').checked
  };

  if (prefs.forgetKey) {
    localStorage.removeItem(API_KEY_STORAGE);
    state.apiKey = '';
  } else if (key) {
    const keyChanged = key !== localStorage.getItem(API_KEY_STORAGE);
    localStorage.setItem(API_KEY_STORAGE, key);
    state.apiKey = key;
    if (keyChanged) {
      const old = document.getElementById('gmaps-script');
      if (old) old.remove();
      state.mapReady = false;
      loadGoogleMaps(key);
      if (DOM.stage?.dataset.act === 'look') {
        previewCurrentRoute({ forceRefresh: true });
      }
    }
  } else {
    localStorage.removeItem(API_KEY_STORAGE);
    state.apiKey = '';
  }

  updateKeyStatus();
  localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs));

  applyAccent(prefs.accent);
  document.body.classList.toggle('force-reduced-motion', prefs.reducedMotion);
  applyMapStyle(prefs.mapStyle);

  settingsModal.close();
  showToast('Settings saved.', 'success');
  log('Settings saved.', 'success');
}
