/**
 * Street View proxy routes. These endpoints forward billable Google API
 * calls on behalf of the browser (which must not hold the server key in
 * demo mode). Rate limiting is mounted in server/index.js.
 */
const express = require('express');
const axios = require('axios');

const router = express.Router();

const GOOGLE_SV_METADATA_URL = 'https://maps.googleapis.com/maps/api/streetview/metadata';
const GOOGLE_SV_IMAGE_URL = 'https://maps.googleapis.com/maps/api/streetview';

/**
 * Resolve a short link (maps.app.goo.gl / goo.gl) to its final URL.
 */
router.post('/resolve-url', async (req, res) => {
  const { url } = req.body || {};
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    const response = await axios.get(url, {
      maxRedirects: 10,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      responseType: 'text'
    });
    const finalUrl = response.request.res.responseUrl || response.config.url;
    res.json({ resolvedUrl: finalUrl });
  } catch (error) {
    console.error('[Resolve URL Error]', error.code || '', error.message);
    res.status(500).json({
      error: `Failed to resolve short URL: ${error.code || error.message}`,
      code: 'RESOLVE_URL_FAILED'
    });
  }
});

/**
 * Proxy the free Street View Metadata API (coverage check / pano snapping).
 */
router.get('/metadata', async (req, res) => {
  const { location, pano, key, radius } = req.query;

  if ((!location && !pano) || !key) {
    return res.status(400).json({ error: 'Missing location/pano or API key' });
  }

  try {
    const params = { key };
    if (pano) params.pano = pano;
    else params.location = location;
    // Support configurable panorama search radius (int bounded 5-100).
    const r = parseInt(radius, 10);
    if (!Number.isNaN(r)) params.radius = Math.min(Math.max(r, 5), 100);

    const response = await axios.get(GOOGLE_SV_METADATA_URL, { params, timeout: 10000 });
    res.json(response.data);
  } catch (error) {
    console.error('[Street View Metadata Error]', error.response?.status || '', error.message);
    res.status(500).json({
      error: `Failed to fetch Street View metadata: ${error.message}`,
      code: error.code || 'METADATA_ERROR'
    });
  }
});

/**
 * Proxy Street View Static image requests.
 */
router.get('/image', async (req, res) => {
  const { location, pano, heading, pitch, fov, size, key } = req.query;

  if ((!location && !pano) || !key) {
    return res.status(400).json({ error: 'Missing location/pano or API key' });
  }

  try {
    const params = {
      size: size || '640x480',
      key
    };

    if (pano) params.pano = pano;
    else params.location = location;
    if (heading) params.heading = heading;
    if (pitch) params.pitch = pitch;
    const f = parseInt(fov, 10);
    if (!Number.isNaN(f)) params.fov = Math.min(Math.max(f, 10), 120);

    const response = await axios.get(GOOGLE_SV_IMAGE_URL, {
      params,
      responseType: 'stream',
      timeout: 15000
    });

    res.setHeader('Content-Type', response.headers['content-type'] || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400'); // Cache for 24h

    response.data.pipe(res);
  } catch (error) {
    const upstream = error.response?.status ? ` (HTTP ${error.response.status})` : '';
    console.error(`[Street View Image Error]${upstream}:`, error.message);
    res.status(500).json({
      error: `Failed to fetch Street View image${upstream}: ${error.message}`,
      code: error.code || 'IMAGE_PROXY_ERROR'
    });
  }
});

module.exports = router;
