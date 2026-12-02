/**
 * In-memory task store plus temp-directory lifecycle helpers.
 * Tasks are keyed by id and hold status, SSE clients and pipeline handles.
 * NOTE: state is process-local by design — run a single instance, or add a
 * shared store if you need horizontal scaling.
 */
const fs = require('fs');
const path = require('path');
const config = require('../../config');

/** In-memory task registry: id -> task record. */
const tasks = {};

/** Resolved scratch directory (absolute). */
const TEMP_DIR = path.isAbsolute(config.temp.dir)
  ? config.temp.dir
  : path.join(__dirname, '..', '..', config.temp.dir);

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

/**
 * Create and register a fresh task record.
 */
function createTask(taskId) {
  tasks[taskId] = {
    id: taskId,
    status: 'pending',
    percent: 0,
    message: 'Task created.',
    validFrames: [],
    videoPath: null,
    gifPath: null,
    params: null,
    error: null,
    cancelled: false,
    ffmpegProc: null,
    createdAt: Date.now(),
    lastAccessedAt: Date.now(),
    clients: [] // active Server-Sent Events connections
  };
  return tasks[taskId];
}

function getTask(id) {
  return tasks[id] || null;
}

/**
 * Remove all JPEGs from a task directory once compilation is done.
 */
function cleanUpJpegs(dir) {
  try {
    fs.readdirSync(dir)
      .filter((file) => file.endsWith('.jpg'))
      .forEach((file) => fs.unlinkSync(path.join(dir, file)));
  } catch (e) {
    console.error('Error cleaning JPEGs:', e.message);
  }
}

/**
 * Delete task directories older than config.temp.expiryMs.
 * Runs at startup and on a periodic sweep.
 */
function cleanOldTempDirs() {
  try {
    const items = fs.readdirSync(TEMP_DIR);
    const now = Date.now();
    items.forEach((item) => {
      const itemPath = path.join(TEMP_DIR, item);
      try {
        const stat = fs.statSync(itemPath);
        if (stat.isDirectory() && now - stat.mtimeMs > config.temp.expiryMs) {
          fs.rmSync(itemPath, { recursive: true, force: true });
          console.log(`Purged expired temp task directory: ${item}`);
        }
      } catch (_) { /* a file disappearing mid-sweep is not an error */ }
    });
  } catch (e) {
    console.error('Error purging temp dirs:', e.message);
  }
}

module.exports = { tasks, TEMP_DIR, createTask, getTask, cleanUpJpegs, cleanOldTempDirs };
