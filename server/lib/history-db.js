/**
 * Persistent SQLite history store powered by Node's built-in node:sqlite module.
 * Stores completed timelapse metadata and manages persistent MP4/GIF output folders
 * under DATA_DIR/outputs so past journeys survive server restarts.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../../config');

const DATA_DIR = path.isAbsolute(config.storage.dir)
  ? config.storage.dir
  : path.join(__dirname, '..', '..', config.storage.dir);

const OUTPUTS_DIR = path.join(DATA_DIR, 'outputs');
const DB_PATH = path.isAbsolute(config.storage.dbFile)
  ? config.storage.dbFile
  : path.join(DATA_DIR, config.storage.dbFile);

fs.mkdirSync(OUTPUTS_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec(`
  CREATE TABLE IF NOT EXISTS tasks_history (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT '',
    destination TEXT NOT NULL DEFAULT '',
    route_url TEXT NOT NULL,
    distance_km REAL NOT NULL DEFAULT 0,
    frame_count INTEGER NOT NULL DEFAULT 0,
    skipped_gaps INTEGER NOT NULL DEFAULT 0,
    has_gif INTEGER NOT NULL DEFAULT 0,
    video_file TEXT NOT NULL,
    gif_file TEXT,
    sampling_interval INTEGER NOT NULL DEFAULT 100,
    video_fps INTEGER NOT NULL DEFAULT 10,
    resolution TEXT NOT NULL DEFAULT '640x480',
    camera_pitch INTEGER NOT NULL DEFAULT 0,
    camera_heading_offset INTEGER NOT NULL DEFAULT 0,
    search_radius INTEGER NOT NULL DEFAULT 50,
    overlay_text TEXT NOT NULL DEFAULT '',
    crossfade_frames INTEGER NOT NULL DEFAULT 0,
    show_speed_hud INTEGER NOT NULL DEFAULT 0,
    valid_frames_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_history_created_at ON tasks_history (created_at DESC);
`);

// Add newer optional schema columns safely for upgrades from earlier DB files
const MIGRATE_COLS = [
  ['camera_fov', 'INTEGER NOT NULL DEFAULT 90'],
  ['show_date_overlay', 'INTEGER NOT NULL DEFAULT 0'],
  ['show_minimap_overlay', 'INTEGER NOT NULL DEFAULT 0'],
  ['heading_smoothing', 'INTEGER NOT NULL DEFAULT 0']
];
for (const [col, def] of MIGRATE_COLS) {
  try { db.exec(`ALTER TABLE tasks_history ADD COLUMN ${col} ${def};`); } catch (_) { /* exists */ }
}

/** Directory where persistent MP4/GIF artifacts for one completed task live. */
function getTaskOutputDir(taskId) {
  return path.join(OUTPUTS_DIR, path.basename(String(taskId)));
}

const insertStmt = db.prepare(`
  INSERT OR REPLACE INTO tasks_history (
    id, label, origin, destination, route_url, distance_km,
    frame_count, skipped_gaps, has_gif, video_file, gif_file,
    sampling_interval, video_fps, resolution, camera_pitch,
    camera_heading_offset, search_radius, overlay_text,
    crossfade_frames, show_speed_hud, camera_fov, show_date_overlay,
    show_minimap_overlay, heading_smoothing, valid_frames_json, created_at
  ) VALUES (
    @id, @label, @origin, @destination, @routeUrl, @distanceKm,
    @frameCount, @skippedGaps, @hasGif, @videoFile, @gifFile,
    @samplingInterval, @videoFps, @resolution, @cameraPitch,
    @cameraHeadingOffset, @searchRadius, @overlayText,
    @crossfadeFrames, @showSpeedHud, @cameraFov, @showDateOverlay,
    @showMinimapOverlay, @headingSmoothing, @validFramesJson, @createdAt
  )
`);

/** Persist a completed task record in SQLite. */
function saveCompletedTask(record) {
  insertStmt.run({
    id: record.id,
    label: record.label || 'Untitled route',
    origin: record.origin || '',
    destination: record.destination || '',
    routeUrl: record.routeUrl || '',
    distanceKm: Number(record.distanceKm) || 0,
    frameCount: Number(record.frameCount) || 0,
    skippedGaps: Number(record.skippedGaps) || 0,
    hasGif: record.hasGif ? 1 : 0,
    videoFile: record.videoFile,
    gifFile: record.gifFile || null,
    samplingInterval: Number(record.samplingInterval) || 100,
    videoFps: Number(record.videoFps) || 10,
    resolution: record.resolution || '640x480',
    cameraPitch: Number(record.cameraPitch) || 0,
    cameraHeadingOffset: Number(record.cameraHeadingOffset) || 0,
    searchRadius: Number(record.searchRadius) || 50,
    overlayText: record.overlayText || '',
    crossfadeFrames: record.crossfadeFrames ? 1 : 0,
    showSpeedHud: record.showSpeedHud ? 1 : 0,
    cameraFov: Number(record.cameraFov) || 90,
    showDateOverlay: record.showDateOverlay ? 1 : 0,
    showMinimapOverlay: record.showMinimapOverlay ? 1 : 0,
    headingSmoothing: record.headingSmoothing ? 1 : 0,
    validFramesJson: JSON.stringify(record.validFrames || []),
    createdAt: Number(record.createdAt) || Date.now()
  });
}

const listStmt = db.prepare(`
  SELECT
    id, label, origin, destination, route_url, distance_km,
    frame_count, skipped_gaps, has_gif, video_file, gif_file,
    sampling_interval, video_fps, resolution, overlay_text, created_at
  FROM tasks_history
  ORDER BY created_at DESC
  LIMIT ?
`);

/** List persisted completed tasks newest first, filtering out orphaned entries whose MP4 is missing. */
function listCompletedTasks(limit = 100) {
  const rows = listStmt.all(Math.max(1, Math.min(Number(limit) || 100, 1000)));
  return rows
    .filter((r) => r.video_file && fs.existsSync(r.video_file))
    .map((r) => ({
      id: r.id,
      status: 'completed',
      label: r.label,
      origin: r.origin,
      destination: r.destination,
      routeUrl: r.route_url,
      distanceKm: r.distance_km,
      frameCount: r.frame_count,
      skippedGaps: r.skipped_gaps,
      hasGif: Boolean(r.has_gif && r.gif_file && fs.existsSync(r.gif_file)),
      samplingInterval: r.sampling_interval,
      videoFps: r.video_fps,
      resolution: r.resolution,
      overlayText: r.overlay_text,
      createdAt: r.created_at
    }));
}

const getOneStmt = db.prepare('SELECT * FROM tasks_history WHERE id = ?');

/** Load a single persisted task with parsed validFrames for replay/map sync. */
function getTaskRecord(taskId) {
  const r = getOneStmt.get(String(taskId));
  if (!r) return null;
  let validFrames = [];
  try {
    validFrames = JSON.parse(r.valid_frames_json || '[]');
  } catch (_) {
    validFrames = [];
  }
  return {
    id: r.id,
    label: r.label,
    origin: r.origin,
    destination: r.destination,
    routeUrl: r.route_url,
    distanceKm: r.distance_km,
    frameCount: r.frame_count,
    skippedGaps: r.skipped_gaps,
    hasGif: Boolean(r.has_gif && r.gif_file && fs.existsSync(r.gif_file)),
    videoFile: r.video_file,
    gifFile: r.gif_file,
    samplingInterval: r.sampling_interval,
    videoFps: r.video_fps,
    resolution: r.resolution,
    cameraPitch: r.camera_pitch,
    cameraHeadingOffset: r.camera_heading_offset,
    searchRadius: r.search_radius,
    overlayText: r.overlay_text,
    crossfadeFrames: Boolean(r.crossfade_frames),
    showSpeedHud: Boolean(r.show_speed_hud),
    cameraFov: r.camera_fov || 90,
    showDateOverlay: Boolean(r.show_date_overlay),
    showMinimapOverlay: Boolean(r.show_minimap_overlay),
    headingSmoothing: Boolean(r.heading_smoothing),
    validFrames,
    createdAt: r.created_at
  };
}

const deleteOneStmt = db.prepare('DELETE FROM tasks_history WHERE id = ?');

/** Remove one persisted task from SQLite and delete its stored MP4/GIF directory. */
function deleteTaskRecord(taskId) {
  const info = deleteOneStmt.run(String(taskId));
  try {
    fs.rmSync(getTaskOutputDir(taskId), { recursive: true, force: true });
  } catch (_) { /* best effort cleanup */ }
  return info.changes > 0;
}

/** Clear all persisted history rows and delete all stored MP4/GIF outputs. */
function clearAllTaskRecords() {
  db.exec('DELETE FROM tasks_history;');
  try {
    const entries = fs.readdirSync(OUTPUTS_DIR);
    for (const entry of entries) {
      fs.rmSync(path.join(OUTPUTS_DIR, entry), { recursive: true, force: true });
    }
  } catch (_) { /* best effort cleanup */ }
}

function closeDatabase() {
  try { db.close(); } catch (_) { /* already closed */ }
}

module.exports = {
  DATA_DIR,
  OUTPUTS_DIR,
  DB_PATH,
  getTaskOutputDir,
  saveCompletedTask,
  listCompletedTasks,
  getTaskRecord,
  deleteTaskRecord,
  clearAllTaskRecords,
  closeDatabase
};
