/**
 * Central configuration for Street View Journey.
 *
 * Loads a local .env file when present (Node 20.6+/22+) and allows every option
 * to be overridden via environment variables.
 */
try {
  if (typeof process.loadEnvFile === 'function') process.loadEnvFile();
} catch (_) { /* no .env file is fine */ }

module.exports = {
  // --- Server ---
  port: parseInt(process.env.PORT, 10) || 3000,

  // Optional server-side Google Maps API key. When set, clients may omit
  // their own key ("Demo mode"). Never enable on a public deployment you
  // do not control unless you accept the cost risk.
  apiKeyEnv: process.env.GOOGLE_MAPS_API_KEY || null,

  // --- Rate limiting (per IP) ---
  rateLimit: {
    // Requests allowed per window for proxied Google API endpoints.
    windowMs: 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_MAX, 10) || 120,
    // Task creation is expensive; keep it tighter.
    taskWindowMs: 60 * 1000,
    taskMax: parseInt(process.env.RATE_LIMIT_TASK_MAX, 10) || 6
  },

  // --- Task pipeline ---
  pipeline: {
    // Max concurrent Street View image downloads per task.
    maxConcurrentDownloads: clamp(parseInt(process.env.MAX_CONCURRENT_DOWNLOADS, 10) || 3, 1, 8),
    // Allowed origin hosts for map tiles / fonts if you later self-host them.
    corsOrigin: process.env.CORS_ORIGIN || '*',
    // Hard cap on sampled frames to protect against runaway costs.
    maxFrames: clamp(parseInt(process.env.MAX_FRAMES, 10) || 1500, 10, 10000)
  },

  // --- Temp storage ---
  temp: {
    dir: process.env.TEMP_DIR || 'temp',
    // Purge task directories older than this on startup / periodically (ms).
    expiryMs: 60 * 60 * 1000,
    // How often to run the purge sweep while the server is running (ms).
    sweepIntervalMs: 15 * 60 * 1000
  },

  // --- Persistent history storage (SQLite + saved MP4/GIF outputs) ---
  storage: {
    dir: process.env.DATA_DIR || 'data',
    dbFile: process.env.DB_FILE || 'history.db',
    historyLimit: clamp(parseInt(process.env.HISTORY_LIMIT, 10) || 100, 1, 1000)
  },

  // --- Output ---
  output: {
    mp4Crf: 15,
    // GIF is scaled down to keep sizes sane; 0 disables scaling.
    gifWidth: parseInt(process.env.GIF_WIDTH, 10) || 640,
    // Cap GIF duration in seconds to avoid multi-GB outputs.
    gifMaxDurationSec: parseInt(process.env.GIF_MAX_DURATION_SEC, 10) || 120,
    // tblend mode used when crossfade smoothing is enabled.
    crossfadeMode: process.env.CROSSFADE_MODE || 'average'
  }
};

function clamp(n, min, max) {
  n = parseInt(n, 10);
  if (Number.isNaN(n)) n = min;
  return Math.min(Math.max(n, min), max);
}
