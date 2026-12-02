/**
 * Task routes: create, cancel, list, stream progress (SSE) and serve the
 * compiled artifacts. All heavy work happens in server/services/pipeline.js.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const config = require('../../config');
const { tasks, TEMP_DIR, createTask, getTask } = require('../lib/task-store');
const {
  listCompletedTasks,
  getTaskRecord,
  deleteTaskRecord,
  clearAllTaskRecords,
  getTaskOutputDir
} = require('../lib/history-db');
const { sendSSE, broadcastTaskUpdate } = require('../lib/sse');
const { runTimelapseTask } = require('../services/pipeline');

const router = express.Router();

/**
 * Create a new timelapse generation task. Responds immediately with the
 * task id; progress streams over GET /api/tasks/:id/progress (SSE).
 */
router.post('/', (req, res) => {
  const {
    apiKey: clientKey,
    url,
    customCoords,
    routeLabel,
    samplingInterval,
    videoFps,
    imageResolution,
    cameraPitch,
    cameraHeadingOffset,
    cameraFov,
    searchRadius,
    minCaptureYear,
    headingSmoothing,
    motionMode,
    makeGif,
    overlayText,
    crossfadeFrames,
    showSpeedHud,
    showDateOverlay,
    showMinimapOverlay
  } = req.body || {};

  // Server-side key (env var) takes precedence so demo deployments can run
  // without users pasting their own key.
  const apiKey = config.apiKeyEnv || clientKey;
  const hasCustomCoords = Array.isArray(customCoords) && customCoords.length >= 2;

  if (!apiKey || (!url && !hasCustomCoords)) {
    return res.status(400).json({
      error: 'Google Maps API Key and a route URL (or imported GPX/KML track) are required.',
      code: 'MISSING_INPUT'
    });
  }
  if (typeof overlayText === 'string' && overlayText.length > 120) {
    return res.status(400).json({
      error: 'Overlay text is too long (max 120 characters).',
      code: 'OVERLAY_TOO_LONG'
    });
  }

  const parsedFov = Math.min(Math.max(parseInt(cameraFov, 10) || 90, 20), 120);
  const resolvedMotion = motionMode || (crossfadeFrames === true ? 'crossfade' : 'none');

  const taskId = 'task_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  createTask(taskId);

  // Launch the pipeline in the background; it reports via SSE broadcasts.
  runTimelapseTask(taskId, {
    apiKey,
    url: url || '',
    customCoords: hasCustomCoords ? customCoords : null,
    routeLabel: typeof routeLabel === 'string' ? routeLabel.trim() : '',
    samplingInterval: parseInt(samplingInterval, 10) || 100,
    videoFps: parseInt(videoFps, 10) || 10,
    imageResolution: imageResolution || '640x480',
    cameraPitch: parseInt(cameraPitch, 10) || 0,
    cameraHeadingOffset: parseInt(cameraHeadingOffset, 10) || 0,
    cameraFov: parsedFov,
    searchRadius: Math.min(Math.max(parseInt(searchRadius, 10) || 50, 5), 100),
    minCaptureYear: parseInt(minCaptureYear, 10) || 0,
    headingSmoothing: headingSmoothing === true,
    motionMode: resolvedMotion,
    makeGif: makeGif !== false,
    overlayText: (typeof overlayText === 'string' ? overlayText.trim() : ''),
    crossfadeFrames: resolvedMotion === 'crossfade',
    showSpeedHud: showSpeedHud === true,
    showDateOverlay: showDateOverlay === true,
    showMinimapOverlay: showMinimapOverlay === true
  });

  res.json({ success: true, taskId, demoMode: Boolean(config.apiKeyEnv) });
});

/**
 * Clear all persisted task history and stored MP4/GIF outputs.
 */
router.delete('/history', (req, res) => {
  clearAllTaskRecords();
  res.json({ success: true });
});

/**
 * Delete a single persisted task from SQLite and disk.
 */
router.delete('/history/:id', (req, res) => {
  const removed = deleteTaskRecord(req.params.id);
  if (!removed) return res.status(404).json({ error: 'History item not found' });
  res.json({ success: true });
});

/**
 * Cancel a running task server-side. Stops frame downloads and kills any
 * running FFmpeg process (no further billable API calls), then cleans up.
 */
router.delete('/:id', (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  if (task.status === 'completed' || task.status === 'error') {
    return res.json({ success: true, status: task.status, message: 'Task already finished.' });
  }

  task.cancelled = true;
  broadcastTaskUpdate(req.params.id, { status: 'cancelling', message: 'Cancelling task...' });
  // Give the pipeline loop a beat to observe the flag, then hard-stop ffmpeg.
  setTimeout(() => {
    if (task.ffmpegProc) {
      try { task.ffmpegProc.kill('SIGKILL'); } catch (_) { /* already dead */ }
    }
  }, 500);

  res.json({ success: true, status: 'cancelling' });
});

/**
 * List persisted completed tasks from SQLite (survives server restarts).
 */
router.get('/', (req, res) => {
  const list = listCompletedTasks(config.storage.historyLimit);
  res.json({ tasks: list });
});

/**
 * Fetch full details (including snapped validFrames) for a saved history entry
 * so replaying it restores the frame scrubber and synchronized map markers.
 */
router.get('/:id', (req, res) => {
  const record = getTaskRecord(req.params.id);
  if (!record) return res.status(404).json({ error: 'Task not found in history' });
  res.json(record);
});

/**
 * Server-Sent Events progress stream. Sends the current snapshot on
 * connect, then every broadcastTaskUpdate for this task.
 */
router.get('/:id/progress', (req, res) => {
  const { id } = req.params;
  const task = getTask(id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  task.clients.push(res);
  console.log(`Client connected to progress stream for task: ${id}. Active clients: ${task.clients.length}`);

  // Current state instantly, so reconnecting clients resume mid-flight
  sendSSE(res, {
    status: task.status,
    percent: task.percent,
    message: task.message,
    error: task.error,
    validFrames: task.validFrames
  });

  req.on('close', () => {
    if (tasks[id]) {
      tasks[id].clients = tasks[id].clients.filter((client) => client !== res);
      console.log(`Client disconnected from task: ${id}. Active clients: ${tasks[id].clients.length}`);
    }
  });
});

/**
 * Serve the compiled MP4 from persistent storage (falling back to scratch temp).
 */
router.get('/:id/video', (req, res) => {
  const { id } = req.params;
  const persistedPath = path.join(getTaskOutputDir(id), 'timelapse.mp4');
  const tempPath = path.join(TEMP_DIR, id, 'timelapse.mp4');
  const videoPath = fs.existsSync(persistedPath) ? persistedPath : tempPath;

  if (fs.existsSync(videoPath)) {
    const task = getTask(id);
    if (task) task.lastAccessedAt = Date.now();
    res.setHeader('Content-Type', 'video/mp4');
    res.sendFile(videoPath);
  } else {
    res.status(404).send('Video not found. Please verify if compilation succeeded.');
  }
});

/**
 * Serve the compiled animated GIF from persistent storage (or scratch temp).
 */
router.get('/:id/gif', (req, res) => {
  const { id } = req.params;
  const persistedPath = path.join(getTaskOutputDir(id), 'timelapse.gif');
  const tempPath = path.join(TEMP_DIR, id, 'timelapse.gif');
  const gifPath = fs.existsSync(persistedPath) ? persistedPath : tempPath;

  if (fs.existsSync(gifPath)) {
    const task = getTask(id);
    if (task) task.lastAccessedAt = Date.now();
    res.setHeader('Content-Type', 'image/gif');
    res.sendFile(gifPath);
  } else {
    res.status(404).send('GIF not found. Enable "Also export a GIF" when generating.');
  }
});

module.exports = router;
