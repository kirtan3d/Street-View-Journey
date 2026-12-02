/**
 * Street View Journey — server entry point.
 *
 * Wires together:
 *   - security headers + CORS + JSON parsing
 *   - per-IP rate limiting (tightest on billable endpoints)
 *   - static frontend hosting
 *   - task routes (create/cancel/list/progress/artifacts)
 *   - Street View proxy routes (metadata, images, short-link resolution)
 */
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const config = require('../config');
const { createRateLimit } = require('./lib/rate-limit');
const { cleanOldTempDirs } = require('./lib/task-store');
const taskRoutes = require('./routes/tasks');
const streetviewRoutes = require('./routes/streetview');
const previewRoutes = require('./routes/preview');
const coverageRoutes = require('./routes/coverage');

const app = express();
const PORT = config.port;

app.use(cors({ origin: config.pipeline.corsOrigin }));
app.use(express.json());

// Security headers (open-source friendly defaults; CSP relaxed because the
// frontend pulls the Google Maps JS API and Google Fonts from CDNs at runtime).
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// Rate limiting: generous global cap on API calls (excluding local MP4/GIF
// byte-range playback), and a tight cap on POST /api/tasks creation only.
const globalApiLimiter = createRateLimit(
  config.rateLimit.windowMs,
  config.rateLimit.max,
  'Too many API requests, please slow down.'
);
const createTaskLimiter = createRateLimit(
  config.rateLimit.taskWindowMs,
  config.rateLimit.taskMax,
  'Too many tasks created. Please wait a moment.'
);

app.use('/api/', (req, res, next) => {
  if (req.method === 'GET' && /^\/tasks\/[^/]+\/(video|gif)$/.test(req.path)) {
    return next();
  }
  return globalApiLimiter(req, res, next);
});
app.post('/api/tasks', createTaskLimiter);
app.use('/api/streetview', createRateLimit(config.rateLimit.windowMs, Math.max(60, Math.floor(config.rateLimit.max / 2)), 'Too many image requests, please slow down.'));

// Serve static frontend assets from 'public' (no caching during development)
app.use(express.static(path.join(__dirname, '..', 'public'), {
  etag: false,
  lastModified: false,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store');
  }
}));

// Purge stale temp task directories at startup, then on a periodic sweep
// so long-running deployments do not accumulate scratch data.
cleanOldTempDirs();
setInterval(cleanOldTempDirs, config.temp.sweepIntervalMs).unref();

// API routes
app.use('/api/tasks', taskRoutes);
app.use('/api/streetview', streetviewRoutes);
app.use('/api/preview', previewRoutes);
app.use('/api/coverage', coverageRoutes);

// Health check endpoint for Docker/load balancers
app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), demoMode: Boolean(config.apiKeyEnv) });
});

// SPA fallback (Express 5 syntax: named wildcard instead of '*')
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Start server
app.listen(PORT, () => {
  console.log('==================================================');
  console.log(' Street View Journey Server Running');
  console.log(` URL: http://localhost:${PORT}`);
  console.log(` Demo mode (server API key): ${config.apiKeyEnv ? 'ON' : 'off'}`);
  console.log(` Concurrency: ${config.pipeline.maxConcurrentDownloads} | Rate limit: ${config.rateLimit.max}/min`);
  console.log('==================================================');
});
