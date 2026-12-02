const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateMinimapSequence } = require('../server/lib/minimap-png');

test('generateMinimapSequence writes valid PNG files for each frame', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'svj-minimap-'));
  const frames = [
    { lat: 40.758, lng: -73.9855 },
    { lat: 40.7648, lng: -73.9796 },
    { lat: 40.7812, lng: -73.9665 }
  ];

  const meta = generateMinimapSequence(dir, frames, 120);
  assert.deepEqual(meta, { width: 120, height: 120 });

  for (let i = 1; i <= frames.length; i++) {
    const file = path.join(dir, `minimap_${String(i).padStart(5, '0')}.png`);
    assert.ok(fs.existsSync(file), `Missing ${file}`);
    const bytes = fs.readFileSync(file);
    // PNG magic header
    assert.deepEqual(Array.from(bytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  }

  fs.rmSync(dir, { recursive: true, force: true });
});
