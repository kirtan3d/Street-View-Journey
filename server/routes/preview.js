/**
 * Route preview endpoint: cheap shape + distance for the Look act.
 * Results are cached per URL (see route-service.previewRoute) so toggling
 * between acts never re-bills a Directions request for the same link.
 * Rate limiting is inherited from the /api/ mount in server/index.js.
 */
const express = require('express');
const { previewRoute } = require('../services/route-service');

const router = express.Router();

router.post('/', async (req, res) => {
  const { url, customCoords, routeLabel, apiKey } = req.body || {};
  const effectiveKey = require('../../config').apiKeyEnv || apiKey;
  const hasCustom = Array.isArray(customCoords) && customCoords.length >= 2;

  if ((!url && !hasCustom) || (!hasCustom && !effectiveKey)) {
    return res.status(400).json({ error: 'Route URL and API key are required.' });
  }

  try {
    const preview = await previewRoute(url, effectiveKey, customCoords, routeLabel);
    res.json(preview);
  } catch (error) {
    console.error('[Preview Error]', error.code || '', error.message);
    res.status(400).json({
      error: error.message || 'Could not preview this route.',
      code: error.code || 'PREVIEW_FAILED',
      hint: error.hint || null
    });
  }
});

module.exports = router;
