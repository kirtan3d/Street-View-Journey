# Contributing to Street View Journey

Thank you for helping improve **Street View Journey**! Contributions of bug fixes, UI polish, accessibility improvements, documentation updates, and new pipeline capabilities are always welcome.

## Prerequisites

- **Node.js v22.5+** (required for built-in `node:sqlite`)
- **npm** (bundled with Node)
- A Google Maps API key with **Directions API**, **Street View Static API**, and **Maps JavaScript API** enabled (only needed for live map/image tests; `public/images/street-360-preview.jpg` and unit checks run offline).

## Local Development

```bash
git clone https://github.com/YOUR_USERNAME/street-view-journey.git
cd street-view-journey
npm install
npm run dev
```

Open `http://localhost:3000`. The frontend uses native ES modules with zero build step—edits in `public/` take effect on browser refresh.

## Codebase Guidelines

- Keep backend modules under `server/lib/` pure, `server/routes/` thin HTTP handlers, and long-running media/API work in `server/services/`.
- Keep frontend modules under `public/js/` focused on one concern and wire DOM listeners centrally in `public/js/main.js`.
- Never log, store, or transmit a user's Google Maps API key to third parties outside Google Maps API calls.
- Escape dynamic user strings cleanly (`textContent` on frontend DOM nodes; `escapeGraphPath()` + file inputs for FFmpeg filters).
- Check responsive layouts (`1440×900` desktop and `375×812` mobile) and verify accessibility before submitting UI changes.

## Before Opening a Pull Request

Run syntax and module sanity checks:

```bash
node --check server/index.js config.js
```

Describe what changed, how you tested it, and include screenshots when updating UI views.
