/**
 * Shared constants: Google Maps loader, SSE-to-ribbon stage mapping, labels,
 * accent palettes and pricing used for the live cost estimate.
 */

// Google Maps JS API is loaded on demand with the user's own key.
export const GMAPS_LOADER_URL = 'https://maps.googleapis.com/maps/api/js';
export const DEFAULT_MAP_CENTER = { lat: 20.5937, lng: 78.9629 }; // India
export const DEFAULT_MAP_ZOOM = 5;

// Brand palette for map overlays
export const ROUTE_COLOR = '#ff6a00';
export const ROUTE_ACTIVE_COLOR = '#ff6a00';
export const START_COLOR = '#10b981';
export const END_COLOR = '#ef4444';
export const MISSING_COLOR = '#ef4444';

// Street View Static API public price per image ($7 per 1,000).
export const SV_STATIC_PRICE_PER_FRAME = 0.007;

/**
 * Maps the server's real SSE statuses onto the five pipeline-ribbon stages.
 * Source of truth: broadcastTaskUpdate() calls in server/services/pipeline.js.
 */
export const SSE_STAGE_MAP = {
  resolving: 'resolve',
  parsing: 'resolve',
  directions: 'route',
  decoding: 'route',
  sampling: 'route',
  checking_coverage: 'coverage',
  downloading: 'download',
  compiling: 'compile',
  compiling_gif: 'compile'
};

export const STAGE_ORDER = ['resolve', 'route', 'coverage', 'download', 'compile'];

export const SPACING_LABELS = {
  10: 'Ultra dense',
  50: 'Dense',
  100: 'Balanced',
  250: 'Moderate',
  500: 'Sparse',
  1000: 'Scenic'
};

export const RESOLUTION_LABELS = {
  '640x480': 'SD',
  '1024x768': 'HD',
  '1280x720': '720p',
  '1920x1080': '1080p'
};

// Accent palettes consumed by Settings > Interface (contrast-verified >= 4.5:1 with #fff)
export const ACCENTS = {
  brand:   { primary: '#c84400', primaryHover: '#a83500', soft: '#ffb380', glow: 'rgba(255, 106, 0, 0.30)' },
  indigo:  { primary: '#4f46e5', primaryHover: '#4338ca', soft: '#a5b4fc', glow: 'rgba(99, 102, 241, 0.30)' },
  cyan:    { primary: '#0e7490', primaryHover: '#155e75', soft: '#67e8f9', glow: 'rgba(6, 182, 212, 0.30)' },
  emerald: { primary: '#047857', primaryHover: '#065f46', soft: '#6ee7b7', glow: 'rgba(16, 185, 129, 0.30)' },
  amber:   { primary: '#b45309', primaryHover: '#92400e', soft: '#fcd34d', glow: 'rgba(245, 158, 11, 0.30)' },
  rose:    { primary: '#e11d48', primaryHover: '#be123c', soft: '#fda4af', glow: 'rgba(244, 63, 94, 0.30)' }
};

// localStorage key for appearance + generation defaults
export const UI_PREFS_KEY = 'svj_ui_prefs';

// localStorage key for the Google Maps API key (it never leaves the browser
// except inside the task request body sent to this app's own server).
export const API_KEY_STORAGE = 'gmaps_api_key';
