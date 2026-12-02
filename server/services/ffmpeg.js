/**
 * FFmpeg helpers for MP4 and animated GIF compilation.
 * Builds filtergraph script files so complex multi-overlay graphs (minimap,
 * motion smoothing, title, speed HUD, capture-era labels) escape Windows
 * command-line limits safely and attach rich stderr diagnostics on failure.
 */
const fs = require('fs');
const path = require('path');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const ffmpeg = require('fluent-ffmpeg');

ffmpeg.setFfmpegPath(ffmpegPath);

/**
 * Escape a filesystem path so FFmpeg's filtergraph parser accepts it inside
 * quoted options like textfile='...' or fontfile='...' on Windows and Linux.
 */
function escapeGraphPath(p) {
  return String(p)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

/**
 * Write a complete filtergraph string (or filter array) to a script file.
 */
function writeFilterGraph(taskDir, graphOrFilters, name = 'filters') {
  const scriptPath = path.join(taskDir, `${name}.txt`);
  const content = Array.isArray(graphOrFilters)
    ? `[0:v]${graphOrFilters.join(',')}[vout]`
    : String(graphOrFilters);
  fs.writeFileSync(scriptPath, content);
  return scriptPath;
}

/**
 * Compile downloaded frames (plus optional per-frame PNG minimap sequence)
 * into an H.264 MP4.
 */
function compileVideo({
  taskDir,
  videoFilters,
  filterGraph,
  hasMinimap = false,
  videoFps,
  crf,
  onSpawn
}) {
  const scriptPath = writeFilterGraph(taskDir, filterGraph || videoFilters, 'video-filters');

  return new Promise((resolve, reject) => {
    const chain = ffmpeg()
      .input(path.join(taskDir, 'frame_%05d.jpg'))
      .inputFPS(videoFps);

    if (hasMinimap) {
      chain
        .input(path.join(taskDir, 'minimap_%05d.png'))
        .inputFPS(videoFps);
    }

    chain
      .videoCodec('libx264')
      .outputOptions([
        '-pix_fmt yuv420p',
        `-crf ${crf}`,
        '-filter_complex_script', scriptPath,
        '-map', '[vout]'
      ])
      .output(path.join(taskDir, 'timelapse.mp4'))
      .on('start', (commandLine) => {
        console.log(`Spawned FFmpeg: ${commandLine}`);
      });

    const proc = chain
      .on('error', (err, stdout, stderr) => {
        const stderrTail = String(stderr || '')
          .trim()
          .split(/\r?\n/)
          .slice(-8)
          .join(' | ');
        const detailed = new Error(
          stderrTail ? `${err.message} (${stderrTail})` : err.message
        );
        detailed.code = 'FFMPEG_COMPILE_ERROR';
        detailed.stderr = stderrTail;
        detailed.hint = 'Inspect the FFmpeg stderr lines in Activity Log; try disabling optical interpolation or simplifying overlay characters.';
        reject(detailed);
      })
      .on('end', () => resolve())
      .run();

    if (onSpawn) onSpawn(proc);
  });
}

/**
 * Compile a looping animated GIF from the finished MP4 using a two-pass palette.
 */
function compileGif({ taskDir, gifWidth, maxDurationSec }) {
  const gifPath = path.join(taskDir, 'timelapse.gif');
  const palettePath = path.join(taskDir, 'palette.png');
  const scale = gifWidth > 0 ? `scale=${gifWidth}:-1:flags=lanczos,` : '';

  return new Promise((resolve, reject) => {
    ffmpeg(path.join(taskDir, 'timelapse.mp4'))
      .outputOptions([
        '-t', String(maxDurationSec),
        '-vf', `${scale}palettegen=stats_mode=diff`,
        '-y'
      ])
      .output(palettePath)
      .on('error', reject)
      .on('end', () => {
        ffmpeg(path.join(taskDir, 'timelapse.mp4'))
          .outputOptions([
            '-t', String(maxDurationSec),
            '-loop', '0',
            '-filter_complex', `[0:v]${scale.replace(/,$/, '')}[v];[1:v]paletteuse=dither=bayer:bayer_scale=3[v]`,
            '-map', '[v]',
            '-y'
          ])
          .input(palettePath)
          .output(gifPath)
          .on('error', reject)
          .on('end', () => resolve(gifPath))
          .run();
      })
      .run();
  });
}

module.exports = { compileVideo, compileGif, writeFilterGraph, escapeGraphPath };
