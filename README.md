# Street View Journey

A Node.js web studio that turns any Google Maps route, interactive map selection, or `.gpx` / `.kml` track into a synchronized H.264 MP4 or animated GIF Street View timelapse. Frames are validated against Google's free Metadata API, rendered server-side with FFmpeg, and synced with an interactive map viewer.

> **Quick summary:** Paste a route link, pick stops directly on the map, or import a GPX/KML file. Check Street View coverage for free, test custom Yaw / Pitch / FOV framing on a live 360° street sphere, and compile an MP4 or GIF with optional speed, date/era, title, and PiP minimap overlays.

---

## Features

- **Five-Act Workspace Flow**: Progress smoothly through **Route** -> **Preview** -> **Configure** -> **Generate** -> **Watch** on a persistent split-stage layout, then return cleanly with **Start New Journey**.
- **Flexible Route Input**:
  - Paste full `/maps/dir/...` URLs or `maps.app.goo.gl` / `goo.gl` short links (auto-expanded on server).
  - **Pick on Map**: Click Start, optional waypoints, and Destination directly on Google Maps.
  - **GPX / KML Import**: Drop `.gpx` or `.kml` track files parsed right in the browser with no extra Maps quota needed for route geometry.
- **Interactive Journey Preview & Free Coverage Pre-Check**:
  - Preview the decoded route path and play/scrub an animated marker at `1×`, `2×`, or `4×` speed.
  - Run a **Check Street View coverage (Free)** dry-run using only the zero-cost Metadata API to inspect exact coverage percentage, missing gap pins on the map, and panorama capture era (`YYYY-MM`) before spending Static Image credits.
- **Live 360° Camera Framing Viewfinder & Studio**:
  - Real-time WebGL rectilinear 360° preview rendered over an actual CC0 street sphere (`public/images/street-360-preview.jpg`), available inline and in an expandable **360° Studio** modal (`#framing-modal`).
  - Drag to aim continuous Yaw (`-180°` to `+180°`) and vertical Pitch (`-20°` to `+20°`), scroll or slide **Lens FOV (`20°–120°`)**, or click spatial presets on the compass rig (`Forward 0°`, `Left -90°`, `Right +90°`, `Rear 180°`).
- **Spacing, Snap Radius & Era Filters**:
  - Sample frames every `10 m` (Ultra dense), `50 m`, `100 m`, `250 m`, `500 m`, or `1 km` (Scenic).
  - Tighten or widen Street View snapping radius (`5 m` Pinpoint, `10 m`, `20 m`, `50 m`, `100 m`).
  - Filter out older Street View imagery by minimum capture year (`2016+` through `2024+`).
- **Stabilization & Motion Options**:
  - Optional circular moving-average **Smooth camera turns** (`smoothHeadings`) to dampen abrupt yaw snaps around sharp corners.
  - Choose between **Crisp keyframes**, **Crossfade blend (`tblend`)**, or **Optical motion blend (`minterpolate` 2× FPS)**.
- **Bold Sans-Serif Video Overlays & PiP Minimap**:
  - Burn a **Title overlay** (top-left), **Estimated Speed HUD** (top-right), dynamic frame-synced **Capture Date / Era overlay** (`YYYY-MM`, bottom-left), and an antialiased **Picture-in-Picture Route Minimap** with live marker (bottom-right).
  - Text overlays automatically resolve bold sans-serif system fonts (Segoe UI Bold / Arial Bold on Windows, DejaVu Sans Bold on Linux/Docker).
- **Persistent SQLite Task History**:
  - Built on Node's native `node:sqlite` (`data/history.db`), saving completed journeys, frame scrubber data, MP4s, and GIFs in `data/outputs/` across restarts with replay and individual or bulk delete.
- **Stage-Level Error Diagnostics**:
  - API endpoints, Directions/Metadata checks, FFmpeg stderr tails, and pipeline stages emit structured error codes and troubleshooting hints directly into the UI alert banner and **Activity Log**.

---

## Quick Start

### Prerequisites
- **Node.js `v22.5+`** (required for built-in `node:sqlite`)
- npm (bundled with Node)
- A Google Maps API key with **Directions API**, **Street View Static API**, and **Maps JavaScript API** enabled
- *FFmpeg is bundled via [`@ffmpeg-installer/ffmpeg`](https://www.npmjs.com/package/@ffmpeg-installer/ffmpeg); no manual FFmpeg installation required.*

### Installation

```bash
git clone https://github.com/YOUR_USERNAME/street-view-journey.git
cd street-view-journey
cp .env.example .env   # Optional: customize port, storage, or limits
npm install
npm start
```

Open **http://localhost:3000**. Click **API Guide** for a step-by-step Google Cloud setup walkthrough or **How to get a route link** on the home screen.

### Docker Deployment

```bash
docker compose up -d --build
```

`Dockerfile` uses `node:22-alpine` with `ttf-dejavu` pre-installed for bold sans-serif overlays, and `docker-compose.yml` mounts `/app/data` (SQLite database & rendered exports) and `/app/temp` (active task scratch files).

---

## Google Cloud Pricing Reference

Google Cloud grants **$200/month in free Maps credit**:

| API | Purpose | List Price | Per Request |
| :--- | :--- | :--- | :--- |
| **Directions API** | Route geometry | $5.00 / 1,000 | **$0.005** |
| **Street View Metadata API** | Dry-run checks, snapping & capture dates | Free | **$0.00** |
| **Street View Static API** | Frame image downloads | $7.00 / 1,000 | **$0.007** |
| **Maps JavaScript API** | Interactive map & waypoint picker | $7.00 / 1,000 | **$0.007** |

---

## Project Structure

```text
├── server/
│   ├── index.js                # Express app, Helmet/CORS/rate-limit, route mounting
│   ├── lib/
│   │   ├── geo.js              # Haversine, geodesic bearings, heading smoothing, sampling
│   │   ├── history-db.js       # Native node:sqlite history database & output storage
│   │   ├── minimap-png.js      # Zero-dependency RGBA -> PNG minimap sequence renderer
│   │   ├── sse.js              # Server-Sent Events progress helpers
│   │   └── task-store.js       # Active pipeline state & scratch cleanup
│   ├── routes/
│   │   ├── coverage.js         # POST /api/coverage/check (free Metadata dry-run)
│   │   ├── preview.js          # POST /api/preview (URL + custom GPX/KML route geometry)
│   │   ├── streetview.js       # Metadata & Static Image proxy (supports radius 5–100 & fov)
│   │   └── tasks.js            # Create/cancel/replay/delete tasks, SSE stream, MP4/GIF
│   └── services/
│       ├── ffmpeg.js           # MP4/GIF compiler, filtergraph builder, stderr diagnostics
│       ├── pipeline.js         # Frame download pool, smoothing, overlays, DB persistence
│       └── route-service.js    # URL resolution, Directions hints, custom GPX/KML geometry
├── public/
│   ├── index.html              # Five-act UI, map picker, 360° Framing Studio modal
│   ├── css/                    # Design tokens & modular responsive stylesheets
│   ├── icons/                  # App icon & favicon SVG
│   ├── images/                 # Direction URL guide shots & CC0 360° street sphere
│   └── js/                     # Modular frontend ES modules (no build step)
├── config.js                   # Environment-configurable settings
├── .env.example                # Documented environment variable template
├── CONTRIBUTING.md             # Contributor guide & coding conventions
├── Dockerfile                  # Node 22 Alpine image with DejaVu bold sans fonts
└── docker-compose.yml          # Container service with persistent temp & data volumes
```

---

## Configuration Reference

See [`.env.example`](.env.example) for all options:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `GOOGLE_MAPS_API_KEY` | *(unset)* | Optional server-side demo key (use with caution on public hosts) |
| `MAX_CONCURRENT_DOWNLOADS` | `3` | Parallel Street View workers (`1–8`) |
| `MAX_FRAMES` | `1500` | Hard frame limit per route (`10–10000`) |
| `TEMP_DIR` | `temp` | Scratch directory for active rendering jobs |
| `DATA_DIR` | `data` | Persistent storage root for SQLite DB & finished exports |
| `DB_FILE` | `history.db` | SQLite database filename or absolute path |
| `HISTORY_LIMIT` | `100` | Max history rows returned (`1–1000`) |
| `GIF_WIDTH` | `640` | GIF width in pixels (`0` preserves video width) |
| `GIF_MAX_DURATION_SEC` | `120` | Max GIF duration in seconds |
| `CROSSFADE_MODE` | `average` | `tblend` mode for crossfade smoothing |
| `OVERLAY_FONT_PATH` | *(auto)* | Optional bold sans-serif `.ttf`/`.otf` path for `drawtext` |

---

## Asset Attributions & Legal Notice

- The 360° reference panorama (`public/images/street-360-preview.jpg`) used inside the Camera Framing Viewfinder is **Urban Street 02** via [Poly Haven](https://polyhaven.com/a/urban_street_02), licensed under **CC0 1.0 Public Domain**.
- Street View exports use **Google Maps Platform** imagery under Google's [Terms of Service](https://cloud.google.com/maps-platform/terms). Imagery remains the property of Google and its content providers.

## Contributing & License

Pull requests and issues are welcome—see [CONTRIBUTING.md](CONTRIBUTING.md). Licensed under the [MIT License](LICENSE).
