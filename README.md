# GeoClip Map

**Your geotagged videos and photos on a map.** GeoClip Map is a Windows desktop app that turns drone, GoPro, dashcam and phone videos into colored routes on a map. Click a route to play the clip in a window anchored on the map, with a heading arrow that follows playback. Geotagged photos appear as pins. Everything is stored in your own Dropbox.

![GeoClip Map](docs/screenshots/map-overview.png)

## Features

- **Telemetry import:**
  - DJI `.SRT`, GoPro GPMF (inside the MP4), Novatek and NMEA dashcam GPS (inside the MP4), plus `.GPX`/`.NMEA` sidecars from phones and loggers.
  - Same-name sidecars are found automatically.
  - A **time offset slider** fine-tunes the sync.
- **Map/video sync:**
  - Routes are colored by type, and the video window is anchored on the map.
  - The heading arrow follows playback, and **click-to-seek** works both ways (route → video, scrub bar → arrow).
  - Live speed, altitude, heading and time readout.
- **Swap map and video:**
  - Swap button or **S** / **Ctrl+Shift+S**.
  - In video-large mode the map becomes a picture-in-picture panel that keeps the route, arrow and click-to-seek.
  - The choice is remembered.
- **Photos:**
  - JPEG, HEIC, DNG and DJI JPG. EXIF/XMP GPS, altitude, direction and time are read.
  - Photos show as pins with a thumbnail and a photo viewer anchored on the map.
  - Photos without GPS can be placed by dragging onto the map or matched to a GPX track by timestamp, with camera clock correction.
- **Save frame:** captures the current video frame as a JPEG with GPS, heading, speed and time in its EXIF, uploads it to Dropbox and pins it on the map.
- **Dropbox:**
  - App-folder storage through your own Dropbox app (OAuth PKCE, no secret).
  - Chunked, **resumable uploads up to 350 GB** per file.
  - Playback streams from temporary links, with an optional local cache.
  - The library syncs between PCs.
- **Map:**
  - MapLibre GL with OpenFreeMap styles (Dark, Liberty, Bright, Positron, Fiord) and EOxCloudless satellite.
  - 3D terrain, hillshade and contour lines.
  - A full **Layers** menu whose toggles are saved.
- **Library:** thumbnails, date/month and type filters (Drone, GoPro, Dashcam, Phone, Photo), and search.
- The app version is shown in the header.

## Install (Windows 10/11)

Download from **[Releases](https://github.com/cdrjohnson/geoclip-map/releases/latest)**:

- `GeoClip.Map_<version>_x64-setup.exe`: per-user installer, no admin needed (recommended)
- `GeoClip.Map_<version>_x64_en-US.msi`: MSI installer
- `GeoClip.Map_<version>_x64_portable.zip`: unzip and run `GeoClip Map.exe`

The builds are not code-signed, so SmartScreen may warn. Click **More info → Run anyway**. HEVC/H.265 videos need Microsoft's *HEVC Video Extensions*.

Then connect Dropbox once, using **[docs/DROPBOX_SETUP.md](docs/DROPBOX_SETUP.md)**. The full manual is **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)** ([PDF](docs/USER_GUIDE.pdf)).

## Run from source

Requirements: Node.js 20+, Rust (stable) and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). On Windows that means the MSVC build tools and WebView2.

```bash
npm ci
npm run tauri dev          # desktop app with hot reload
npm run dev                # browser-only UI at http://localhost:1420 (no local file paths / loopback sign-in)
npm run build:tauri        # Windows installers in src-tauri/target/release/bundle/
npm run package:portable   # portable zip after build:tauri
```

Optional: set `VITE_DROPBOX_APP_KEY` at build time to pre-fill the Dropbox App key. Users can always enter their own in Settings.

## Tests

```bash
npm run typecheck
npm test                   # unit tests (vitest): telemetry parsers, EXIF read/write, sync math, photo matching, Dropbox client/uploads, library merge, prefs
npm run fixtures           # generate test videos/photos (needs ffmpeg)
npm run test:e2e           # end-to-end in headless Chrome against a local STUB Dropbox server (tests/stub/dropbox-stub.mjs)
```

The e2e suite runs the real UI against a **stub** Dropbox API, which includes injected 429/500 errors and upload resume. It does not contact real Dropbox, and it runs in Chrome, not in the Windows WebView2 shell.

## Releases

Pushing a tag `desktop-vX.Y.Z` that matches `package.json` runs `.github/workflows/windows-desktop.yml`. The workflow runs the tests, builds on `windows-latest` with tauri-action and publishes a GitHub Release with the NSIS installer, the MSI and the portable zip.

## Data & licenses

- Code: [MIT](LICENSE).
- Street maps: © OpenFreeMap, © OpenMapTiles, data © OpenStreetMap contributors (ODbL).
- Satellite: **EOxCloudless 2025** by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025), **CC BY-NC-SA 4.0, non-commercial use only**. Using the Satellite style commercially needs a commercial EOX license or a different imagery source.
- Terrain: Mapzen terrain tiles on AWS Open Data (terrarium encoding). Contours via [maplibre-contour](https://github.com/onthegomap/maplibre-contour).

## Known limitations

- Tested end-to-end only against a stub Dropbox in Chrome. Test live Dropbox and the Windows shell on a real PC.
- Some dashcams use proprietary or encrypted GPS formats that are not parsed. Use a GPX/NMEA sidecar instead.
- GoPro clips recorded without a GPS lock have no route.
- HEIC/DNG photos show a Dropbox thumbnail after upload rather than a full-resolution preview.
- Save frame needs a source that allows canvas capture. Local files and cache are expected to work, while Dropbox temporary-link streaming may not; the app reports this clearly.
- Files dropped onto the window from Explorer (rather than chosen with Import) have no local path, so after upload they replay from Dropbox or the cache.
