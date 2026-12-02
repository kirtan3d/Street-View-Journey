/**
 * Interactive 360° equirectangular camera framing viewfinder (WebGL rectilinear
 * gnomonic projection with 2D canvas fallback). Syncs continuous Yaw (-180..180),
 * Pitch (-20..20), and horizontal FOV (20..120 deg) between the inline preview
 * card and the expanded 360° Framing Studio modal.
 *
 * Uses CC0 equirectangular street panorama: /images/street-360-preview.jpg (Poly Haven).
 */
import { state } from './state.js';

const PANO_URL = '/images/street-360-preview.jpg';
// Base longitudinal offset so yaw=0° faces straight down the long street corridor
const BASE_YAW_RAD = 1.34;

const VERT_SRC = `
  attribute vec2 aPos;
  varying vec2 vNdc;
  void main() {
    vNdc = aPos;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision mediump float;
  varying vec2 vNdc;
  uniform sampler2D uTex;
  uniform float uYaw;
  uniform float uPitch;
  uniform float uFovRad;
  uniform float uAspect;

  const float PI = 3.14159265359;

  void main() {
    float halfW = tan(clamp(uFovRad, 0.25, 2.3) * 0.5);
    float halfH = halfW / max(uAspect, 0.1);

    // Camera-space ray (+Z forward, +X right, +Y up)
    vec3 d = normalize(vec3(vNdc.x * halfW, vNdc.y * halfH, 1.0));

    // Pitch around X-axis
    float cp = cos(uPitch);
    float sp = sin(uPitch);
    vec3 dp = vec3(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp);

    // Yaw around Y-axis
    float cy = cos(uYaw);
    float sy = sin(uYaw);
    vec3 dir = vec3(dp.x * cy + dp.z * sy, dp.y, -dp.x * sy + dp.z * cy);

    float lon = atan(dir.x, dir.z);
    float lat = asin(clamp(dir.y, -1.0, 1.0));

    float u = fract(lon / (2.0 * PI) + 0.5);
    float v = 0.5 - lat / PI;
    gl_FragColor = texture2D(uTex, vec2(u, v));
  }
`;

let panoImage = null;
let panoLoaded = false;
let onChangeCallback = null;

function createSurfaceRenderer(canvas) {
  if (!canvas) return null;
  const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });
  if (!gl) {
    // 2D Canvas fallback when WebGL is disabled
    const ctx2d = canvas.getContext('2d');
    return {
      render(yawDeg, pitchDeg, fovDeg) {
        if (!ctx2d || !panoLoaded) return;
        const w = canvas.width;
        const h = canvas.height;
        ctx2d.fillStyle = '#050c14';
        ctx2d.fillRect(0, 0, w, h);
        const uCenter = (((BASE_YAW_RAD + (yawDeg * Math.PI) / 180) / (2 * Math.PI)) + 0.5 + 10) % 1;
        const sliceFrac = Math.min(0.65, Math.max(0.08, fovDeg / 360));
        const sw = panoImage.width * sliceFrac;
        const sh = Math.min(panoImage.height, panoImage.height * (sliceFrac / (w / h) * 2));
        const pitchOffset = (-pitchDeg / 180) * panoImage.height;
        const sy = Math.max(0, Math.min(panoImage.height - sh, (panoImage.height - sh) / 2 + pitchOffset));
        let sx = (uCenter * panoImage.width) - sw / 2;
        if (sx < 0) sx += panoImage.width;
        if (sx + sw <= panoImage.width) {
          ctx2d.drawImage(panoImage, sx, sy, sw, sh, 0, 0, w, h);
        } else {
          const part1 = panoImage.width - sx;
          const dw1 = (part1 / sw) * w;
          ctx2d.drawImage(panoImage, sx, sy, part1, sh, 0, 0, dw1, h);
          ctx2d.drawImage(panoImage, 0, sy, sw - part1, sh, dw1, 0, w - dw1, h);
        }
      }
    };
  }

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  let texUploaded = false;
  const uYaw = gl.getUniformLocation(prog, 'uYaw');
  const uPitch = gl.getUniformLocation(prog, 'uPitch');
  const uFovRad = gl.getUniformLocation(prog, 'uFovRad');
  const uAspect = gl.getUniformLocation(prog, 'uAspect');

  return {
    render(yawDeg, pitchDeg, fovDeg) {
      if (!panoLoaded) return;
      if (!texUploaded) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, panoImage);
        texUploaded = true;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(prog);
      gl.uniform1f(uYaw, BASE_YAW_RAD + (yawDeg * Math.PI) / 180);
      gl.uniform1f(uPitch, -(pitchDeg * Math.PI) / 180);
      gl.uniform1f(uFovRad, (fovDeg * Math.PI) / 180);
      gl.uniform1f(uAspect, canvas.width / Math.max(1, canvas.height));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  };
}

let inlineRenderer = null;
let modalRenderer = null;

function clampYaw(deg) {
  let y = Math.round(deg);
  if (y > 180) y -= 360;
  if (y < -180) y += 360;
  return y;
}

function clampPitch(deg) {
  return Math.max(-20, Math.min(20, Math.round(deg)));
}

function clampFov(deg) {
  return Math.max(20, Math.min(120, Math.round(deg)));
}

export function renderFramingPreviews() {
  const yaw = Number(state.cameraHeadingOffset) || 0;
  const pitch = Number(state.cameraPitch) || 0;
  const fov = Number(state.cameraFov) || 90;

  if (inlineRenderer) inlineRenderer.render(yaw, pitch, fov);
  const modalEl = document.getElementById('framing-modal');
  if (modalRenderer && modalEl?.open) modalRenderer.render(yaw, pitch, fov);

  const badge = document.getElementById('viewfinder-badge');
  if (badge) {
    badge.textContent = `Yaw ${yaw > 0 ? '+' : ''}${yaw}° · Pitch ${pitch > 0 ? '+' : ''}${pitch}° · FOV ${fov}°`;
  }

  const mYaw = document.getElementById('framing-yaw-slider');
  const mPitch = document.getElementById('framing-pitch-slider');
  const mFov = document.getElementById('framing-fov-slider');
  const mYawOut = document.getElementById('framing-yaw-val');
  const mPitchOut = document.getElementById('framing-pitch-val');
  const mFovOut = document.getElementById('framing-fov-val');

  if (mYaw) mYaw.value = String(yaw);
  if (mPitch) mPitch.value = String(pitch);
  if (mFov) mFov.value = String(fov);
  if (mYawOut) mYawOut.textContent = `${yaw > 0 ? '+' : ''}${yaw}°`;
  if (mPitchOut) mPitchOut.textContent = `${pitch > 0 ? '+' : ''}${pitch}°`;
  if (mFovOut) mFovOut.textContent = `${fov}°`;
}

function attachDragHandlers(canvas, getSensitivity) {
  if (!canvas) return;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const sens = getSensitivity();
    state.cameraHeadingOffset = clampYaw(state.cameraHeadingOffset - dx * sens);
    state.cameraPitch = clampPitch(state.cameraPitch + dy * (sens * 0.5));
    renderFramingPreviews();
    if (onChangeCallback) onChangeCallback();
  });

  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = e.deltaY > 0 ? 4 : -4;
    state.cameraFov = clampFov((state.cameraFov || 90) + step);
    renderFramingPreviews();
    if (onChangeCallback) onChangeCallback();
  }, { passive: false });
}

export function initFramingViewer({ onChange } = {}) {
  onChangeCallback = onChange || null;
  const inlineCanvas = document.getElementById('camera-viewfinder-canvas');
  const modalCanvas = document.getElementById('framing-modal-canvas');
  inlineRenderer = createSurfaceRenderer(inlineCanvas);
  modalRenderer = createSurfaceRenderer(modalCanvas);

  panoImage = new Image();
  panoImage.crossOrigin = 'anonymous';
  panoImage.onload = () => {
    panoLoaded = true;
    const loader = document.getElementById('viewfinder-loading');
    if (loader) loader.classList.add('hidden');
    const modalLoader = document.getElementById('framing-modal-loading');
    if (modalLoader) modalLoader.classList.add('hidden');
    renderFramingPreviews();
  };
  panoImage.src = PANO_URL;

  attachDragHandlers(inlineCanvas, () => 0.32);
  attachDragHandlers(modalCanvas, () => 0.22);

  // Wire expanded Framing Studio controls
  const openBtn = document.getElementById('open-framing-modal-btn');
  const modal = document.getElementById('framing-modal');
  if (openBtn && modal) {
    openBtn.addEventListener('click', () => {
      modal.showModal();
      requestAnimationFrame(() => renderFramingPreviews());
    });
  }

  const yawSlider = document.getElementById('framing-yaw-slider');
  const pitchSlider = document.getElementById('framing-pitch-slider');
  const fovSlider = document.getElementById('framing-fov-slider');
  const gridToggle = document.getElementById('framing-grid-toggle');
  const gridOverlay = document.getElementById('framing-grid-overlay');
  const resetBtn = document.getElementById('framing-reset-btn');

  if (yawSlider) {
    yawSlider.addEventListener('input', (e) => {
      state.cameraHeadingOffset = clampYaw(parseInt(e.target.value, 10));
      renderFramingPreviews();
      if (onChangeCallback) onChangeCallback();
    });
  }
  if (pitchSlider) {
    pitchSlider.addEventListener('input', (e) => {
      state.cameraPitch = clampPitch(parseInt(e.target.value, 10));
      renderFramingPreviews();
      if (onChangeCallback) onChangeCallback();
    });
  }
  if (fovSlider) {
    fovSlider.addEventListener('input', (e) => {
      state.cameraFov = clampFov(parseInt(e.target.value, 10));
      renderFramingPreviews();
      if (onChangeCallback) onChangeCallback();
    });
  }
  if (gridToggle && gridOverlay) {
    gridToggle.addEventListener('change', (e) => {
      gridOverlay.classList.toggle('hidden', !e.target.checked);
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.cameraHeadingOffset = 0;
      state.cameraPitch = 0;
      state.cameraFov = 90;
      renderFramingPreviews();
      if (onChangeCallback) onChangeCallback();
    });
  }

  document.querySelectorAll('[data-framing-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cameraHeadingOffset = parseInt(btn.dataset.framingPreset, 10) || 0;
      renderFramingPreviews();
      if (onChangeCallback) onChangeCallback();
    });
  });

  renderFramingPreviews();
}
