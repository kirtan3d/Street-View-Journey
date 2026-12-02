/**
 * Mutable application state.
 */
export const state = {
  apiKey: '',
  demoMode: false,
  routeUrl: '',
  customCoords: null, // optional [[lat, lng], ...] from GPX/KML upload
  routeLabel: '',
  samplingInterval: 100, // meters
  videoFps: 10,
  imageResolution: '640x480',
  cameraPitch: 0,
  cameraHeadingOffset: 0,
  cameraFov: 90,
  searchRadius: 50,
  minCaptureYear: 0,
  headingSmoothing: false,
  motionMode: 'none', // 'none' | 'crossfade' | 'minterpolate'
  makeGif: true,
  showDateOverlay: false,
  showMinimapOverlay: false,
  overlayText: '',
  coverageDryRun: null,

  // Pipeline state
  isProcessing: false,
  shouldCancel: false,
  hasWatchVideo: false,
  taskId: null,
  eventSource: null,
  elapsedTimerId: null,
  pipelineStartTime: 0,
  validFrames: [], // array of { lat, lng, heading, pano }
  missingCoords: [], // array of [lat, lng] for skipped points
  routePreview: null, // { origin, destination, distanceKm, points }
  currentVideoUrl: null,
  currentGifUrl: null,
  history: [], // completed tasks: { id, label, hasGif, frameCount, createdAt }

  // Google Maps & Preview elements
  map: null,
  mapReady: false,
  mapStyle: 'roadmap',
  previewPolyline: null,
  previewTrailPolyline: null,
  previewAnimatedMarker: null,
  previewStartMarker: null,
  previewEndMarker: null,
  routePolyline: null,
  activePathPolyline: null,
  startMarker: null,
  endMarker: null,
  activeMarker: null,
  missingMarkers: []
};
