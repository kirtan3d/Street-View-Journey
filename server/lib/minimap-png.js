/**
 * Dependency-free PNG minimap renderer for Picture-in-Picture MP4 overlays.
 * Uses pure Node built-ins (zlib + Buffer) to render an antialiased dark-glass
 * route trace card with progressive highlight and live position marker per frame.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Minimal CRC32 table for valid PNG chunk framing
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type 0
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 3 })),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function blendPixel(buf, w, h, x, y, r, g, b, a) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= w || iy >= h || a <= 0) return;
  const idx = (iy * w + ix) * 4;
  const sa = a / 255;
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function drawCircle(buf, w, h, cx, cy, radius, r, g, b, a) {
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + radius + 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + radius + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= radius + 0.6) {
        const edge = Math.min(1, Math.max(0, radius + 0.6 - d));
        blendPixel(buf, w, h, x, y, r, g, b, Math.round(a * edge));
      }
    }
  }
}

function drawSegment(buf, w, h, x0, y0, x1, y1, radius, r, g, b, a) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    drawCircle(buf, w, h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, r, g, b, a);
  }
}

function drawCardBackdrop(w, h, radius) {
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = Math.max(radius - x, 0, x - (w - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (h - 1 - radius));
      const d = Math.hypot(dx, dy);
      if (d <= radius) {
        const isBorder = x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || d >= radius - 1.2;
        const idx = (y * w + x) * 4;
        if (isBorder) {
          buf[idx] = 130; buf[idx + 1] = 174; buf[idx + 2] = 204; buf[idx + 3] = 105;
        } else {
          buf[idx] = 5; buf[idx + 1] = 12; buf[idx + 2] = 20; buf[idx + 3] = 205;
        }
      }
    }
  }
  return buf;
}

/**
 * Project coordinates cleanly into [pad..size-pad] with latitude aspect adjustment.
 */
function projectPoints(frames, size, pad) {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const f of frames) {
    if (f.lat < minLat) minLat = f.lat;
    if (f.lat > maxLat) maxLat = f.lat;
    if (f.lng < minLng) minLng = f.lng;
    if (f.lng > maxLng) maxLng = f.lng;
  }
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lngScale = Math.max(0.25, Math.cos(midLatRad));
  const spanLat = Math.max(1e-5, maxLat - minLat);
  const spanLng = Math.max(1e-5, (maxLng - minLng) * lngScale);
  const inner = size - pad * 2;
  const scale = inner / Math.max(spanLat, spanLng);
  const offsetX = pad + (inner - spanLng * scale) / 2;
  const offsetY = pad + (inner - spanLat * scale) / 2;

  return frames.map((f) => ({
    x: offsetX + ((f.lng - minLng) * lngScale) * scale,
    y: offsetY + (maxLat - f.lat) * scale
  }));
}

/**
 * Render minimap_00001.png ... minimap_NNNNN.png into taskDir for FFmpeg overlay.
 * Returns { width, height }.
 */
function generateMinimapSequence(taskDir, validFrames, size = 152) {
  if (!Array.isArray(validFrames) || validFrames.length === 0) return null;
  const pad = 18;
  const pts = projectPoints(validFrames, size, pad);

  // Build static base buffer once (card + full muted route + start/end pins)
  const baseBuf = drawCardBackdrop(size, size, 12);
  for (let i = 0; i < pts.length - 1; i++) {
    drawSegment(baseBuf, size, size, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, 1.4, 148, 190, 218, 125);
  }
  // Start (emerald) & End (red) markers on static base
  drawCircle(baseBuf, size, size, pts[0].x, pts[0].y, 3.2, 16, 185, 129, 240);
  const last = pts[pts.length - 1];
  drawCircle(baseBuf, size, size, last.x, last.y, 3.2, 239, 68, 68, 240);

  // Incrementally paint progressive orange trace onto a running buffer for O(N) speed
  const traceBuf = Buffer.from(baseBuf);

  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      drawSegment(traceBuf, size, size, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, 1.8, 255, 106, 0, 235);
    }
    const frameBuf = Buffer.from(traceBuf);
    // Active moving head marker: white outer halo + #ff6a00 orange core
    drawCircle(frameBuf, size, size, pts[i].x, pts[i].y, 5.2, 255, 255, 255, 255);
    drawCircle(frameBuf, size, size, pts[i].x, pts[i].y, 3.4, 255, 106, 0, 255);

    const png = encodeRgbaPng(size, size, frameBuf);
    const outPath = path.join(taskDir, `minimap_${String(i + 1).padStart(5, '0')}.png`);
    fs.writeFileSync(outPath, png);
  }

  return { width: size, height: size };
}

module.exports = { generateMinimapSequence };
