/**
 * Free Street View coverage dry-run endpoint.
 * Samples the route and calls only the free Street View Metadata API ($0)
 * so users can inspect availability %, gap locations, and capture dates
 * before downloading any billable Static images.
 */
const express = require('express');
const axios = require('axios');
const config = require('../../config');
const { sampleRouteCoordinates } = require('../lib/geo');
const { resolveRouteCoordinates, totalDistanceKm } = require('../services/route-service');

const router = express.Router();
const GOOGLE_SV_METADATA_URL = 'https://maps.googleapis.com/maps/api/streetview/metadata';

router.post('/check', async (req, res) => {
  const {
    url,
    customCoords,
    routeLabel,
    apiKey: clientKey,
    samplingInterval = 100,
    searchRadius = 50,
    minCaptureYear = 0
  } = req.body || {};

  const effectiveKey = config.apiKeyEnv || clientKey;
  if ((!url && (!Array.isArray(customCoords) || customCoords.length < 2)) || !effectiveKey) {
    return res.status(400).json({
      error: 'A route URL (or custom coordinates) and Google Maps API key are required for coverage checking.'
    });
  }

  try {
    const resolved = await resolveRouteCoordinates({ url, customCoords, routeLabel, apiKey: effectiveKey });
    const interval = Math.max(5, parseInt(samplingInterval, 10) || 100);
    const radius = Math.min(Math.max(parseInt(searchRadius, 10) || 50, 5), 100);
    const minYear = parseInt(minCaptureYear, 10) || 0;

    const sampled = sampleRouteCoordinates(resolved.coordinates, interval, config.pipeline.maxFrames);
    if (sampled.length > config.pipeline.maxFrames) {
      return res.status(400).json({
        error: `Sampling at ${interval}m produces >${config.pipeline.maxFrames} frames (server limit). Increase camera spacing.`
      });
    }

    const results = new Array(sampled.length);
    let cursor = 0;
    const workers = Math.min(8, sampled.length);

    async function worker() {
      while (cursor < sampled.length) {
        const idx = cursor++;
        const [lat, lng] = sampled[idx];
        try {
          const metaRes = await axios.get(GOOGLE_SV_METADATA_URL, {
            params: { location: `${lat},${lng}`, radius, key: effectiveKey },
            timeout: 10000
          });
          const data = metaRes.data || {};
          if (data.status === 'OK' && data.pano_id) {
            const capDate = data.date || '';
            const capYear = parseInt(capDate.slice(0, 4), 10) || 0;
            if (minYear > 0 && capYear > 0 && capYear < minYear) {
              results[idx] = { ok: false, filteredByYear: true, lat, lng };
            } else {
              results[idx] = {
                ok: true,
                lat: data.location.lat,
                lng: data.location.lng,
                pano: data.pano_id,
                date: capDate
              };
            }
          } else {
            results[idx] = { ok: false, lat, lng, status: data.status };
          }
        } catch (err) {
          results[idx] = { ok: false, lat, lng, error: err.message };
        }
      }
    }

    await Promise.all(Array.from({ length: workers }, () => worker()));

    const validPoints = [];
    const missingPoints = [];
    let filteredByYearCount = 0;
    let dateMin = null;
    let dateMax = null;

    for (const item of results) {
      if (item && item.ok) {
        validPoints.push({ lat: item.lat, lng: item.lng, pano: item.pano, date: item.date });
        if (item.date) {
          if (!dateMin || item.date < dateMin) dateMin = item.date;
          if (!dateMax || item.date > dateMax) dateMax = item.date;
        }
      } else if (item) {
        if (item.filteredByYear) filteredByYearCount++;
        missingPoints.push([item.lat, item.lng]);
      }
    }

    const totalSampled = sampled.length;
    const coveredCount = validPoints.length;
    const coveragePercent = totalSampled > 0 ? Math.round((coveredCount / totalSampled) * 100) : 0;

    res.json({
      origin: resolved.origin,
      destination: resolved.destination,
      distanceKm: Math.round(totalDistanceKm(resolved.coordinates) * 100) / 100,
      totalSampled,
      coveredCount,
      missingCount: missingPoints.length,
      filteredByYearCount,
      coveragePercent,
      dateMin,
      dateMax,
      validPoints,
      missingPoints
    });
  } catch (error) {
    console.error('[Coverage Dry-Run Error]', error.code || '', error.message);
    res.status(400).json({
      error: error.message || 'Coverage check failed.',
      code: error.code || 'COVERAGE_CHECK_FAILED',
      hint: error.hint || null
    });
  }
});

module.exports = router;
