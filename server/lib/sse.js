/**
 * Server-Sent Events helpers. Every broadcast merges the update into the
 * task record and sends the merged snapshot, so late-joining clients and
 * per-frame listeners always see a consistent payload (including the
 * current status — the frontend ribbon depends on that).
 */
const { tasks } = require('./task-store');

function sendSSE(res, data) {
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

/**
 * Merge updateData into the task record and push the merged snapshot to
 * every connected progress listener.
 *
 * IMPORTANT: the payload is built from explicit, serializable fields only.
 * Spreading the whole task record would include `clients` (Express response
 * objects) and `ffmpegProc` (a ChildProcess) — both circular — and
 * JSON.stringify would throw, crashing the server mid-stream.
 */
function broadcastTaskUpdate(taskId, updateData) {
  const task = tasks[taskId];
  if (!task) return;

  Object.assign(task, updateData);

  // Explicit snapshot: only JSON-safe data. updateData is spread last so
  // per-frame telemetry (currentFrame, currentFrameCoords, hasGif, ...)
  // rides along. A stale status message is suppressed when an update
  // carries none (e.g. the validFrames / missingCoords payloads), which
  // otherwise duplicates the previous line in the client\u2019s activity log.
  const payload = {
    status: task.status,
    percent: task.percent,
    error: task.error,
    validFrames: task.validFrames,
    ...updateData
  };
  if (!updateData.message) payload.message = undefined;

  // One dead connection must never break the broadcast for the others.
  task.clients.forEach((client) => {
    try {
      sendSSE(client, payload);
    } catch (_) {
      // The client disconnected mid-write; its close handler will prune it.
    }
  });
}

module.exports = { sendSSE, broadcastTaskUpdate };
