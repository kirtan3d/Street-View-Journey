/**
 * Timelapse pipeline: from route URL or GPX/KML coordinates to a compiled MP4
 * (optionally GIF) with capture-date overlays, heading stabilization,
 * optical/crossfade smoothing, Picture-in-Picture route minimap, and full error
 * stage diagnostics.
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const config = require('../../config');
const {
  calculateBearing,
  smoothHeadings,
  sampleRouteCoordinates
} = require('../lib/geo');
const { generateMinimapSequence } = require('../lib/minimap-png');
const { tasks, TEMP_DIR } = require('../lib/task-store');
const { getTaskOutputDir, saveCompletedTask } = require('../lib/history-db');
const { broadcastTaskUpdate } = require('../lib/sse');
const { compileVideo, compileGif, escapeGraphPath } = require('./ffmpeg');
const { resolveRouteCoordinates, totalDistanceKm } = require('./route-service');

const GOOGLE_SV_METADATA_URL = 'https://maps.googleapis.com/maps/api/streetview/metadata';
const GOOGLE_SV_IMAGE_URL = 'https://maps.googleapis.com/maps/api/streetview';

const DUMMY_BLACK_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

/** Resolve a crisp bold sans-serif font file across Windows, macOS, and Linux. */
function resolveBoldSansFontPath() {
  const candidates = [
    process.env.OVERLAY_FONT_PATH,
    'C:/Windows/Fonts/segoeuib.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    '/Library/Fonts/Arial Bold.ttf'
  ].filter(Boolean);

  return candidates.find((p) => fs.existsSync(p)) || null;
}

/** Move a file cleanly across filesystems/Docker volumes (rename with copy+unlink fallback). */
function moveFileSafe(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

/**
 * Group consecutive frames with matching capture date ('YYYY-MM') into
 * timestamp spans so drawtext renders accurate capture era labels synced to frames.
 */
function buildDateOverlayFilters(validFrames, videoFps, fontOption) {
  if (!Array.isArray(validFrames) || validFrames.length === 0) return [];
  const spans = [];
  let curDate = validFrames[0].date || '';
  let startIdx = 0;

  for (let i = 1; i <= validFrames.length; i++) {
    const nextDate = i < validFrames.length ? (validFrames[i].date || '') : null;
    if (nextDate !== curDate) {
      if (curDate) {
        spans.push({ date: curDate, startIdx, endIdx: i - 1 });
      }
      curDate = nextDate;
      startIdx = i;
    }
  }

  return spans.map(({ date, startIdx: s, endIdx: e }) => {
    const t0 = (s / videoFps).toFixed(3);
    const t1 = ((e + 1) / videoFps).toFixed(3);
    const safeLabel = String(date).replace(/:/g, '\\:').replace(/'/g, "\\'");
    return (
      `drawtext=${fontOption}:text='${safeLabel}':enable='between(t,${t0},${t1})'` +
      ':fontcolor=white@0.92:fontsize=20:box=1:boxcolor=black@0.48:boxborderw=9:x=24:y=h-th-24'
    );
  });
}

async function runTimelapseTask(taskId, params) {
  const taskDir = path.join(TEMP_DIR, taskId);
  let currentStage = 'init';

  try {
    fs.mkdirSync(taskDir, { recursive: true });

    // 1–3. Resolve URL/GPX/KML, query Directions if URL, decode geometry
    currentStage = params.customCoords ? 'decoding' : 'resolving';
    broadcastTaskUpdate(taskId, {
      status: params.customCoords ? 'decoding' : 'resolving',
      percent: 10,
      message: params.customCoords ? 'Loading imported route coordinates...' : 'Resolving & tracing route...'
    });

    const resolved = await resolveRouteCoordinates({
      url: params.url,
      customCoords: params.customCoords,
      routeLabel: params.routeLabel,
      apiKey: params.apiKey
    });

    const decodedCoords = resolved.coordinates;

    // 4. Distance-based sampling along geometry
    currentStage = 'sampling';
    broadcastTaskUpdate(taskId, { status: 'sampling', percent: 25, message: 'Sampling route spacing...' });
    const sampledCoords = sampleRouteCoordinates(decodedCoords, params.samplingInterval, config.pipeline.maxFrames);

    if (sampledCoords.length > config.pipeline.maxFrames) {
      const err = new Error(
        `Route produces ${sampledCoords.length} frames, exceeding server cap (${config.pipeline.maxFrames}). Increase camera spacing.`
      );
      err.code = 'MAX_FRAMES_EXCEEDED';
      err.hint = `Choose a spacing wider than ${params.samplingInterval}m or shorten the route.`;
      throw err;
    }

    // 5. Verify Street View coverage (free Metadata API) and snap to panos
    currentStage = 'checking_coverage';
    broadcastTaskUpdate(taskId, {
      status: 'checking_coverage',
      percent: 30,
      message: `Checking coverage... (0/${sampledCoords.length})`
    });

    const validFrames = [];
    const missingCoords = [];
    let metadataDenialError = null;
    const minYear = parseInt(params.minCaptureYear, 10) || 0;
    const checkAborted = () => tasks[taskId] && tasks[taskId].cancelled;

    for (let i = 0; i < sampledCoords.length; i++) {
      if (checkAborted()) throw new Error('Task cancelled by user.');

      const [lat, lng] = sampledCoords[i];

      try {
        const metaRes = await axios.get(GOOGLE_SV_METADATA_URL, {
          params: {
            location: `${lat},${lng}`,
            radius: params.searchRadius,
            key: params.apiKey
          },
          timeout: 12000
        });

        const data = metaRes.data || {};
        if (data.status === 'OK' && data.pano_id) {
          const captureDate = data.date || '';
          const captureYear = parseInt(captureDate.slice(0, 4), 10) || 0;
          if (minYear > 0 && captureYear > 0 && captureYear < minYear) {
            missingCoords.push([lat, lng]);
          } else {
            validFrames.push({
              lat: data.location.lat,
              lng: data.location.lng,
              pano: data.pano_id,
              date: captureDate,
              heading: 0
            });
          }
        } else {
          if ((data.status === 'REQUEST_DENIED' || data.status === 'OVER_QUERY_LIMIT') && !metadataDenialError) {
            metadataDenialError = `${data.status}${data.error_message ? ': ' + data.error_message : ''}`;
          }
          missingCoords.push([lat, lng]);
        }
      } catch (err) {
        if (checkAborted()) throw new Error('Task cancelled by user.');
        console.warn(`[Task ${taskId}] Metadata check failed at ${lat},${lng}:`, err.code || err.message);
        missingCoords.push([lat, lng]);
      }

      if (i % Math.max(1, Math.floor(sampledCoords.length / 10)) === 0 || i === sampledCoords.length - 1) {
        broadcastTaskUpdate(taskId, {
          percent: Math.round(30 + (i / sampledCoords.length) * 15),
          message: `Checking coverage... (${i + 1}/${sampledCoords.length})`
        });
      }
    }

    broadcastTaskUpdate(taskId, { missingCoords });

    if (validFrames.length === 0) {
      const err = new Error(
        metadataDenialError
          ? `Street View Metadata blocked [${metadataDenialError}].`
          : minYear > 0
            ? `No Street View coverage found matching capture year ${minYear}+ within ${params.searchRadius}m.`
            : `No Street View coverage found along this route within ${params.searchRadius}m snap radius.`
      );
      err.code = metadataDenialError ? 'METADATA_ACCESS_ERROR' : 'NO_COVERAGE';
      err.hint = metadataDenialError
        ? 'Check that Street View Static API is enabled and billing is active on your API key.'
        : 'Try widening Panorama snap radius (e.g. 50m or 100m) or lowering the capture year filter.';
      throw err;
    }

    // 6. Auto camera heading + optional circular smoothing
    const rawHeadings = validFrames.map((f, j) => {
      if (j < validFrames.length - 1) {
        return calculateBearing([f.lat, f.lng], [validFrames[j + 1].lat, validFrames[j + 1].lng]);
      }
      return 0;
    });
    if (rawHeadings.length > 1) rawHeadings[rawHeadings.length - 1] = rawHeadings[rawHeadings.length - 2];

    const finalHeadings = params.headingSmoothing ? smoothHeadings(rawHeadings, 3) : rawHeadings;
    for (let j = 0; j < validFrames.length; j++) {
      validFrames[j].heading = (finalHeadings[j] + params.cameraHeadingOffset + 360) % 360;
    }

    broadcastTaskUpdate(taskId, { validFrames });

    // 7. Download frames concurrently
    currentStage = 'downloading';
    const totalFrames = validFrames.length;
    broadcastTaskUpdate(taskId, {
      status: 'downloading',
      percent: 50,
      message: `Downloading images... (0/${totalFrames})`
    });

    let completedCount = 0;
    let failedCount = 0;
    let nextIndex = 0;
    let firstDownloadErr = null;

    async function downloadWorker() {
      while (nextIndex < totalFrames) {
        if (checkAborted()) return;

        const i = nextIndex++;
        const frame = validFrames[i];
        const filePath = path.join(taskDir, `frame_${String(i + 1).padStart(5, '0')}.jpg`);

        try {
          const imageRes = await axios.get(GOOGLE_SV_IMAGE_URL, {
            params: {
              size: params.imageResolution,
              pano: frame.pano,
              heading: frame.heading.toString(),
              pitch: params.cameraPitch.toString(),
              fov: String(params.cameraFov || 90),
              key: params.apiKey
            },
            responseType: 'arraybuffer',
            timeout: 30000
          });
          fs.writeFileSync(filePath, Buffer.from(imageRes.data));
        } catch (err) {
          if (checkAborted()) return;
          const httpStatus = err.response?.status ? `HTTP ${err.response.status}` : (err.code || err.message);
          if (!firstDownloadErr) firstDownloadErr = `Frame ${i + 1}: ${httpStatus}`;
          console.error(`[Task ${taskId}] Download failed for frame ${i + 1} (${httpStatus}): ${err.message}`);
          failedCount++;
          try {
            const prevFrame = path.join(taskDir, `frame_${String(i).padStart(5, '0')}.jpg`);
            if (fs.existsSync(prevFrame)) {
              fs.copyFileSync(prevFrame, filePath);
            } else {
              fs.writeFileSync(filePath, DUMMY_BLACK_JPG);
            }
          } catch (fallbackErr) {
            console.error(`[Task ${taskId}] Fallback write failed frame ${i + 1}:`, fallbackErr.message);
          }
        }

        completedCount++;
        if (completedCount % Math.max(1, Math.floor(totalFrames / 20)) === 0 || completedCount === totalFrames) {
          const lastDone = validFrames[Math.min(nextIndex, totalFrames) - 1];
          broadcastTaskUpdate(taskId, {
            percent: Math.round(50 + (completedCount / totalFrames) * 35),
            message: `Downloading images... (${completedCount}/${totalFrames})`,
            currentFrame: Math.min(nextIndex, totalFrames),
            currentFrameCoords: lastDone
              ? { lat: lastDone.lat, lng: lastDone.lng, heading: lastDone.heading, date: lastDone.date || '' }
              : undefined
          });
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(config.pipeline.maxConcurrentDownloads, totalFrames) }, () => downloadWorker())
    );

    if (checkAborted()) throw new Error('Task cancelled by user.');

    if (failedCount === totalFrames) {
      const err = new Error(`All ${totalFrames} image downloads failed (${firstDownloadErr || 'Unknown HTTP error'}).`);
      err.code = 'ALL_DOWNLOADS_FAILED';
      err.hint = 'Check that Street View Static API is enabled and billing/quota is active for your key.';
      throw err;
    }

    if (failedCount > 0) {
      console.warn(`[Task ${taskId}] ${failedCount}/${totalFrames} frames used fallback substitution (${firstDownloadErr}).`);
    }

    // 8. Build FFmpeg filtergraph & optional PiP route minimap sequence
    currentStage = 'compiling';
    broadcastTaskUpdate(taskId, { status: 'compiling', percent: 90, message: 'Compiling MP4 video via FFmpeg...' });
    const outputVideoPath = path.join(taskDir, 'timelapse.mp4');

    const boldSansFont = resolveBoldSansFontPath();
    const fontOption = boldSansFont
      ? `fontfile='${escapeGraphPath(boldSansFont)}'`
      : "font='Sans'";

    const preOverlayFilters = ['scale=trunc(iw/2)*2:trunc(ih/2)*2'];
    if (params.motionMode === 'crossfade') {
      preOverlayFilters.push(`tblend=all_mode=${config.output.crossfadeMode}:all_opacity=0.6`);
    } else if (params.motionMode === 'minterpolate') {
      const targetOutFps = Math.min(60, Math.max(2, params.videoFps * 2));
      preOverlayFilters.push(`minterpolate=fps=${targetOutFps}:mi_mode=blend`);
    }

    const postOverlayFilters = [];

    if (params.overlayText) {
      const titleFile = path.join(taskDir, 'overlay-title.txt');
      fs.writeFileSync(titleFile, params.overlayText);
      postOverlayFilters.push(
        `drawtext=${fontOption}:textfile='${escapeGraphPath(titleFile)}':fontcolor=white@0.92:fontsize=26:box=1:boxcolor=black@0.48:boxborderw=12:x=24:y=24`
      );
    }

    if (params.showSpeedHud) {
      const kmhPerFrame = (params.samplingInterval * params.videoFps * 3600) / 1000;
      postOverlayFilters.push(
        `drawtext=${fontOption}:text='~${kmhPerFrame.toFixed(0)} km/h':fontcolor=white@0.92:fontsize=22:box=1:boxcolor=black@0.48:boxborderw=10:x=w-tw-24:y=24`
      );
    }

    if (params.showDateOverlay) {
      postOverlayFilters.push(...buildDateOverlayFilters(validFrames, params.videoFps, fontOption));
    }

    let hasMinimap = false;
    if (params.showMinimapOverlay && validFrames.length > 0) {
      const generated = generateMinimapSequence(taskDir, validFrames);
      hasMinimap = Boolean(generated);
    }

    let filterGraph;
    if (hasMinimap) {
      const postChain = postOverlayFilters.length > 0 ? `,${postOverlayFilters.join(',')}` : '';
      filterGraph =
        `[0:v]${preOverlayFilters.join(',')}[base];` +
        `[base][1:v]overlay=W-w-18:H-h-18:eof_action=repeat:shortest=1${postChain}[vout]`;
    } else {
      const allFilters = [...preOverlayFilters, ...postOverlayFilters];
      filterGraph = `[0:v]${allFilters.join(',')}[vout]`;
    }

    await compileVideo({
      taskDir,
      filterGraph,
      hasMinimap,
      videoFps: params.videoFps,
      crf: config.output.mp4Crf,
      onSpawn: (proc) => { tasks[taskId].ffmpegProc = proc; }
    });

    if (checkAborted()) throw new Error('Task cancelled by user.');
    console.log(`Task ${taskId} MP4 compiled successfully.`);

    // 9. Optional GIF export (never fails the MP4)
    if (params.makeGif) {
      broadcastTaskUpdate(taskId, { status: 'compiling_gif', percent: 94, message: 'Compiling animated GIF...' });
      try {
        const gifPath = await compileGif({
          taskDir,
          gifWidth: config.output.gifWidth,
          maxDurationSec: config.output.gifMaxDurationSec
        });
        tasks[taskId].gifPath = gifPath;
      } catch (gifErr) {
        console.warn(`[Task ${taskId}] GIF export failed (${gifErr.message}). MP4 remains available.`);
      }
    }

    // 10. Move compiled artifacts to persistent storage & save SQLite record
    const persistentDir = getTaskOutputDir(taskId);
    fs.mkdirSync(persistentDir, { recursive: true });
    const persistedVideoPath = path.join(persistentDir, 'timelapse.mp4');
    moveFileSafe(outputVideoPath, persistedVideoPath);

    let persistedGifPath = null;
    if (tasks[taskId].gifPath && fs.existsSync(tasks[taskId].gifPath)) {
      persistedGifPath = path.join(persistentDir, 'timelapse.gif');
      moveFileSafe(tasks[taskId].gifPath, persistedGifPath);
    }

    try { fs.rmSync(taskDir, { recursive: true, force: true }); } catch (_) { /* best effort */ }

    const distanceKm = Math.round(totalDistanceKm(decodedCoords) * 100) / 100;
    const missingCount = Array.isArray(tasks[taskId]?.missingCoords) ? tasks[taskId].missingCoords.length : 0;

    saveCompletedTask({
      id: taskId,
      label: resolved.label,
      origin: resolved.origin,
      destination: resolved.destination,
      routeUrl: params.url || 'GPX/KML Custom Track',
      distanceKm,
      frameCount: validFrames.length,
      skippedGaps: missingCount,
      hasGif: Boolean(persistedGifPath),
      videoFile: persistedVideoPath,
      gifFile: persistedGifPath,
      samplingInterval: params.samplingInterval,
      videoFps: params.videoFps,
      resolution: params.imageResolution,
      cameraPitch: params.cameraPitch,
      cameraHeadingOffset: params.cameraHeadingOffset,
      cameraFov: params.cameraFov || 90,
      searchRadius: params.searchRadius,
      overlayText: params.overlayText,
      crossfadeFrames: params.motionMode === 'crossfade',
      showSpeedHud: params.showSpeedHud,
      showDateOverlay: params.showDateOverlay,
      showMinimapOverlay: params.showMinimapOverlay,
      headingSmoothing: params.headingSmoothing,
      validFrames,
      createdAt: (tasks[taskId] && tasks[taskId].createdAt) || Date.now()
    });

    broadcastTaskUpdate(taskId, {
      status: 'completed',
      percent: 100,
      message: 'Timelapse video compiled successfully!',
      videoPath: persistedVideoPath,
      gifPath: persistedGifPath,
      hasGif: Boolean(persistedGifPath)
    });
  } catch (error) {
    console.error(`[Task ${taskId}] Failed at stage "${currentStage}" (${error.code || 'ERROR'}):`, error.message);
    if (error.stderr) console.error(`[Task ${taskId}] FFmpeg stderr:`, error.stderr);

    const wasCancelled = tasks[taskId] && tasks[taskId].cancelled;
    if (wasCancelled) {
      try { fs.rmSync(taskDir, { recursive: true, force: true }); } catch (_) { /* best effort */ }
      broadcastTaskUpdate(taskId, {
        status: 'cancelled',
        percent: 0,
        message: 'Task cancelled. No further API calls were made.',
        error: null
      });
    } else {
      broadcastTaskUpdate(taskId, {
        status: 'error',
        error: error.message,
        message: error.message || 'Task compilation aborted.',
        details: {
          stage: currentStage,
          code: error.code || 'PIPELINE_ERROR',
          hint: error.hint || null,
          stderr: error.stderr || null
        }
      });
    }
  }
}

module.exports = { runTimelapseTask };
