const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svj-db-test-'));
process.env.DATA_DIR = tmpDataDir;
process.env.DB_FILE = 'test-history.db';

const {
  getTaskOutputDir,
  saveCompletedTask,
  listCompletedTasks,
  getTaskRecord,
  deleteTaskRecord,
  clearAllTaskRecords,
  closeDatabase
} = require('../server/lib/history-db');

test('history-db persists, lists, replays, and deletes task records cleanly', (t) => {
  t.after(() => {
    closeDatabase();
    try { fs.rmSync(tmpDataDir, { recursive: true, force: true }); } catch (_) {}
  });
  const id1 = 'task_test_1';
  const id2 = 'task_test_2';
  const dir1 = getTaskOutputDir(id1);
  const dir2 = getTaskOutputDir(id2);
  fs.mkdirSync(dir1, { recursive: true });
  fs.mkdirSync(dir2, { recursive: true });
  const mp4_1 = path.join(dir1, 'timelapse.mp4');
  const mp4_2 = path.join(dir2, 'timelapse.mp4');
  fs.writeFileSync(mp4_1, 'stub-mp4-1');
  fs.writeFileSync(mp4_2, 'stub-mp4-2');

  saveCompletedTask({
    id: id1,
    label: 'Route One',
    origin: 'Start A',
    destination: 'End B',
    routeUrl: 'https://www.google.com/maps/dir/A/B',
    distanceKm: 2.5,
    frameCount: 25,
    skippedGaps: 1,
    hasGif: false,
    videoFile: mp4_1,
    cameraFov: 75,
    showDateOverlay: true,
    showMinimapOverlay: true,
    headingSmoothing: true,
    validFrames: [{ lat: 40.75, lng: -73.98, pano: 'p1', date: '2024-05', heading: 12 }],
    createdAt: 1000
  });

  saveCompletedTask({
    id: id2,
    label: 'Route Two',
    routeUrl: 'https://www.google.com/maps/dir/C/D',
    distanceKm: 5.0,
    frameCount: 50,
    hasGif: false,
    videoFile: mp4_2,
    createdAt: 2000
  });

  const list = listCompletedTasks(10);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, id2);
  assert.equal(list[1].id, id1);

  const loaded = getTaskRecord(id1);
  assert.equal(loaded.cameraFov, 75);
  assert.equal(loaded.showDateOverlay, true);
  assert.equal(loaded.showMinimapOverlay, true);
  assert.equal(loaded.headingSmoothing, true);
  assert.equal(loaded.validFrames[0].date, '2024-05');

  assert.equal(deleteTaskRecord(id1), true);
  assert.equal(fs.existsSync(dir1), false);
  assert.equal(listCompletedTasks(10).length, 1);

  clearAllTaskRecords();
  assert.equal(listCompletedTasks(10).length, 0);
  assert.equal(fs.existsSync(dir2), false);
});
