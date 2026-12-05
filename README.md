<p align="center">
  <img src="public/icons/icon.svg" alt="Street View Journey logo" width="84" />
</p>

<h1 align="center">Street View Journey</h1>

<p align="center">
  Make dashcam-style Street View MP4s and GIFs from Google Maps routes, map waypoints, or GPX/KML tracks.<br />
  Checks coverage free via metadata first, then renders server-side with FFmpeg.
</p>

---

Paste a directions link, import a track file, or click stops right on the map. The backend queries Google's free Street View Metadata API first to skip empty road segments before spending Static Image credits, snaps every panorama to the road bearing, and stitches synced videos in Node using FFmpeg and local SQLite storage.

---

## Features

- **Five-Act Workspace**: Move through **Route**, **Preview**, **Configure**, **Generate**, and **Watch** on a split map stage, then reset cleanly with **Start New Journey**.
- **Flexible Route Inputs**: Paste `/maps/dir/...` URLs or `maps.app.goo.gl` short links, pick and edit Origin/Waypoints/Destination right on Google Maps (click to add stops, drag pins, reorder, or remove), or load `.gpx` and `.kml` files in your browser.
- **Free Coverage Pre-Check**: Run **Check Street View coverage (Free)** on Preview to inspect availability percentage, red missing-gap pins on the map, and capture dates (`YYYY-MM`) before fetching any Static images.
- **360° Camera Framing Viewfinder & Studio**: Drag inside the inline WebGL preview or open the **360° Studio** modal to test continuous Yaw (`-180°` to `+180°`), vertical Pitch (`-20°` to `+20°`), and Lens FOV (`20°` to `120°`) over a live CC0 360° street sphere ([`public/images/street-360-preview.jpg`](public/images/street-360-preview.jpg)).
- **Sampling, Snap Radius & Era Filters**: Sample frames every `10 m` up to `1 km`, tighten Street View snapping from `5 m` (Pinpoint) to `100 m` (Wide), and skip imagery older than a selected year (`2016+` through `2024+`).
- **Turn Smoothing & Motion Blending**: Apply circular bearing smoothing (`smoothHeadings`) around corners and choose crisp keyframes, `tblend` crossfades, or `minterpolate` 2× FPS motion blending.
- **Bold Sans-Serif Video Overlays & PiP Minimap**: Burn a top-left title, top-right speed HUD, frame-synced bottom-left capture date (`YYYY-MM`), and an antialiased bottom-right Picture-in-Picture route minimap rendered directly in Node. Bold sans-serif system fonts (Segoe UI Bold, Arial Bold, or DejaVu Sans Bold in Docker) resolve automatically.
- **Persistent SQLite History**: Built on Node's native `node:sqlite` (`data/history.db`), finished MP4s, GIFs, snapped coordinates, and render settings remain saved in `data/outputs/` across server restarts with full map/scrubber replay and per-item delete.
- **Stage Error Diagnostics**: Directions errors, Metadata denials, and FFmpeg `stderr` tails emit error codes and hints directly into the alert banner and **Activity Log**.

---

## Quick Start

### Prerequisites
- **Node.js `v22.5+`** (required for built-in `node:sqlite`)
- **npm** (bundled with Node)
- A Google Maps API key with **Directions API**, **Street View Static API**, and **Maps JavaScript API** enabled
- *FFmpeg is bundled via [`@ffmpeg-installer/ffmpeg`](https://www.npmjs.com/package/@ffmpeg-installer/ffmpeg); no system FFmpeg installation required.*

### Installation

```bash
git clone https://github.com/kirtan3d/Street-View-Journey.git
cd Street-View-Journey
cp .env.example .env   # Optional: customize port, storage, or limits
npm install
npm start
```

Open **http://localhost:3000**. Click **API Guide** for Google Cloud key setup or **How to get a route link** on the home screen.

### Docker Deployment

```bash
docker compose up -d --build
```

`Dockerfile` uses `node:22-alpine` with `ttf-dejavu` installed for bold sans-serif text overlays, and `docker-compose.yml` mounts `/app/data` (SQLite database and saved videos) and `/app/temp` (active task scratch files).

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
│   │   ├── streetview.js       # Metadata & Static Image proxy (supports radius 5-100 & fov)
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
├── test/                       # Native node:test suite (geo, route parsing, history DB, minimap)
├── config.js                   # Environment-configurable settings (loads .env automatically)
├── .env.example                # Documented environment variable template
├── CONTRIBUTING.md             # Contributor guide & coding conventions
├── Dockerfile                  # Node 22 Alpine image with DejaVu bold sans fonts
└── docker-compose.yml          # Container service with persistent temp & data volumes
```

---

## Configuration Reference

See [`.env.example`](.env.example) for all environment options:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `GOOGLE_MAPS_API_KEY` | *(unset)* | Optional server-side demo key (use cautiously on public hosts) |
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

- The 360° reference panorama (`public/images/street-360-preview.jpg`) in the Camera Framing Viewfinder is **Urban Street 02** via [Poly Haven](https://polyhaven.com/a/urban_street_02), licensed under **CC0 1.0 Public Domain**.
- Street View exports rely on **Google Maps Platform** imagery governed by Google's [Terms of Service](https://cloud.google.com/maps-platform/terms). Imagery remains the property of Google and its content providers.

## Contributing & License

Pull requests and issues are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR. Licensed under the [MIT License](LICENSE).
