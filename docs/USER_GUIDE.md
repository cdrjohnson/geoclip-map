# GeoClip Map — User Guide

*Version 1.1.0 · Windows 10/11*

GeoClip Map puts your geotagged **videos** (drone, GoPro, dashcam, phone) and **photos** on a map. Each video becomes a colored route line and each photo a pin. Click a route to play the video in a window on the map while a **heading arrow** follows the playback. Click anywhere on the route to jump the video to that spot. Your files are stored in **your own Dropbox**.

![GeoClip Map main window](screenshots/map-overview.png)

*Screenshots in this guide use generated test clips.*

---

## 1. Install

Download from the [latest release](https://github.com/cdrjohnson/geoclip-map/releases/latest):

| File | Use it when |
|---|---|
| `GeoClip.Map_1.1.0_x64-setup.exe` | Normal install for your Windows user. No admin rights needed. **Recommended.** |
| `GeoClip.Map_1.1.0_x64_en-US.msi` | You prefer an MSI package. |
| `GeoClip.Map_1.1.0_x64_portable.zip` | No install: unzip anywhere (e.g. a USB drive) and run `GeoClip Map.exe`. |

- **SmartScreen:** the builds are not code-signed, so Windows may say *"Windows protected your PC"*. Click **More info → Run anyway**.
- **WebView2** is required. It is built into Windows 11 and most Windows 10 PCs.
- **HEVC / H.265 videos** (many newer drones, GoPros and phones) need Microsoft's *HEVC Video Extensions* from the Microsoft Store to play. H.264 videos play out of the box.

## 2. Connect Dropbox

GeoClip Map uses your own Dropbox app, so files go straight from your PC to your Dropbox. The one-time setup is in **[DROPBOX_SETUP.md](DROPBOX_SETUP.md)**. In short:

1. At <https://www.dropbox.com/developers/apps>, create an app with **Scoped access** and **App folder** access.
2. **Permissions:** tick `account_info.read`, `files.metadata.read`, `files.metadata.write`, `files.content.read` and `files.content.write`.
3. **Settings → OAuth 2:** set *Allow public clients (PKCE)* to **Allow** and add the redirect URI `http://127.0.0.1:53682/`.
4. In GeoClip Map, open **Settings** (gear icon), paste the **App key** and click **Connect**. Approve in the browser.

The top bar then shows **Dropbox connected**. You can use GeoClip Map before connecting: imported items stay on this PC and upload as soon as you connect.

## 3. The window

| Area | What it is |
|---|---|
| **Header** | **GeoClip Map** with the app version next to it (for example **v1.1.0**), clip search, **Street / Satellite**, **3D**, Dropbox status and Settings. |
| **Library** (left) | All videos and photos, with date and type filters, the **Folders** tree, thumbnails, upload progress and the **Import** button. |
| **Map** | Routes, start pins, photo pins, the **Layers** menu and zoom buttons. Map credits are shown at the bottom. |
| **Status bar** | Item count, current map style, uploads and Dropbox account. |

The version in the header always matches the installed release. Mention it when reporting a problem.

## 4. Import videos

Click **Import videos & photos** and select your files. You can select videos, their GPS files and photos all at once.

- In the Windows app, GPS files that sit **next to a video with the same name** are found automatically, e.g. `DJI_0042.MP4` + `DJI_0042.SRT`.
- GPS is read automatically from these sources:

| Camera | Where the GPS is | What to select |
|---|---|---|
| **DJI drones** | `.SRT` subtitle file next to the video | the `.MP4` (the `.SRT` is found automatically) |
| **GoPro** (HERO5 and later, MAX) | inside the MP4 (GPMF telemetry) | just the `.MP4` |
| **Dashcams** (Novatek-based, Viofo, many others) | inside the MP4 (Novatek GPS atoms or NMEA text) | just the `.MP4` |
| **Android phone / GPS logger** | separate `.GPX` or `.NMEA` file from a GPS-logging app | the video **and** the `.GPX`/`.NMEA` |

The **Import** window lists every item with the GPS source it found and the number of GPS points:

![Import window](screenshots/import-dialog.png)

- Change the **type** (Drone, GoPro, Dashcam, Phone / GPS) if the guess is wrong. The type sets the route color.
- **Add GPS file…** attaches a `.SRT`, `.GPX` or `.NMEA` file to a video by hand.
- "No GPS found" means the camera didn't record a position. This is common for GoPro clips filmed before the GPS got a lock. Add a GPX/NMEA file recorded at the same time, or keep the clip in the library without a route.
- Click **Add N items**. Videos appear on the map immediately and upload to Dropbox in the background.

> GPX and NMEA files contain clock times. GeoClip Map lines them up with the video's recording time. If the clocks disagree, for example because the camera clock was never set, the track is started with the video and you can fine-tune it with the **time offset** slider (section 6).

## 5. Import photos

Photos are imported the same way (**Import videos & photos**). Supported formats are **JPEG** (including **DJI drone JPGs**), **HEIC/HEIF** (iPhone) and **DNG/TIFF**.

GeoClip Map reads from the photo's EXIF/XMP data:
- **GPS position** (latitude, longitude)
- **altitude**
- **direction** the camera faced: EXIF *GPSImgDirection*, or the DJI gimbal yaw
- **time taken**

Photos with GPS appear as **photo pins**: a thumbnail with a camera badge and, when the direction is known, a small cone showing which way the camera faced.

**Photos without GPS** can be placed in three ways:
1. **Match to a GPX/NMEA track by time.**
   - If you import the photos together with a `.GPX`/`.NMEA` file, they are matched automatically.
   - Later, use **Place N photos using a GPX track…** at the bottom of the library and pick the track file.
   - If the camera clock was in local time and the track is in UTC, GeoClip Map suggests a whole-hour **camera clock correction**. You can adjust it in hours and seconds before clicking **Place**.
2. **Drag the photo from the library onto the map**, onto the spot where it was taken.
3. Open the photo and click **Place on map**, then click the map.

You can always **drag a photo pin** to correct its position. Photos have their own **Photo** type filter, and the **Photos** toggle in the Layers menu shows or hides all photo pins.

## 6. Play a video on the map

Click a **route line**, a **start pin** or a video in the library. The **video window** opens on the map beside the route.

![Video window anchored on the map](screenshots/video-window.png)

- **Heading arrow:** the white-ringed arrow on the route shows where the camera was at the current moment and which way it was moving. It follows the video while it plays.
- **Click to seek:**
  - Click anywhere on the route and the video jumps to that moment (map → video).
  - Drag the video's scrub bar and the arrow moves along the route (video → map).
- **Telemetry:** **Speed**, **Altitude**, **Heading** (degrees and compass direction) and **Time** of day at the current moment. Units are set in Settings.
- **Time offset:** if the arrow runs ahead of or behind the picture, drag the **Time offset** slider (±120 s, or type a value).
  - A positive offset shows the track **later**.
  - **Snap** starts the track exactly with the video; **Reset** sets the offset to 0.
  - The offset is saved with the clip and synced to Dropbox.
- **Move and resize** the window (see [Resizing and moving windows](#resizing-and-moving-windows) below). **×** closes it.
- Where the video plays from: the original file on this PC; otherwise a cached copy, if the cache is on; otherwise it is **streamed from Dropbox** through a temporary link. The chip under the video says which.

### Resizing and moving windows

The video window, the photo viewer and the picture-in-picture map can all be resized and moved:

- **Resize:** drag any **edge or corner** of the window (the cursor changes over the border; the bottom-right corner has a small grip). The picture always keeps its **aspect ratio**, so there are no black bars. The edge or corner opposite the one you drag stays put.
- **Move:** drag the **title bar**.
- **Double-click the title bar** to switch between **your size and position** and the **default** size and placement (next to the route or pin). Double-click again to go back.
- GeoClip Map **remembers** the last size and position of each window (video, photo, small map) between sessions.
- Windows have a sensible minimum size (the controls always fit) and can't be dragged or resized outside the map.

![A resized and moved video window](screenshots/video-window-resized.png)

## 7. Swap map and video

Click the **swap** button in the video window's title bar, or press **S**, to switch between the two layouts:

| Layout | What you see |
|---|---|
| **Map large** (default) | The map fills the window and the video is a small window anchored on the map. |
| **Video large** | The video fills the window and the map becomes a **picture-in-picture** panel in the corner. It still shows the route and the moving heading arrow, and **click-to-seek still works** on the small map. |

![Video large with the map as picture-in-picture](screenshots/video-large-pip.png)

- **Ctrl+Shift+S** swaps too, even while you are typing in a box.
- The small map has its own swap button (top-left corner).
- **Resize the small map** by dragging its top edge, left edge or top-left corner (it stays docked in the bottom-right corner and keeps its 4:3 shape). Double-click one of those edges to return to the default size. The size is remembered.

![Enlarged picture-in-picture map](screenshots/pip-resized.png)
- GeoClip Map **remembers your choice** and opens the next video the same way. You can also set it in Settings → Layout.

## 8. Save frame

Click **Save frame** (camera icon) under the video, or press **F**, to capture the current frame as a **JPEG photo**:
- The photo gets the **GPS position, altitude, heading, speed and time** from the telemetry at that exact moment, written into its EXIF data, so other apps can read it too.
- It is **pinned on the map** and added to the library as a Photo, named like `DJI_0042_frame_01m23.4s.jpg`.
- It is **uploaded to Dropbox** under `photos/frames/`, or into the same folder as its video if the video is in a [folder](#11-folders). If Dropbox isn't connected yet, it uploads once you connect.
- In the photo viewer, **Open source video at this moment** jumps back to the video at that frame.

## 9. Photo viewer

Click a photo pin, or a photo in the library, to open the **photo viewer** anchored on the map. It shows:
- the picture
- the time taken
- the position and how it was placed (EXIF, GPX match, by hand, or video frame)
- altitude, facing direction and camera model

![Photo viewer](screenshots/photo-viewer.png)

Resize it from any edge or corner (the photo keeps its shape), move it by its title bar, and double-click the title bar for the default size, just like the [video window](#resizing-and-moving-windows).

JPEG photos are shown at full quality. **HEIC and DNG** photos are shown through Dropbox's preview once uploaded, because Windows' web view can't display those formats directly.

## 10. Library, search and filters

- **Thumbnails** are made from the video or photo when you import it.
- **Folders:** see [Folders](#11-folders).
- **Date** filter: all dates, last 7 days, last 30 days, last 12 months, or a specific month.
- **Type** filter: All, Drone, GoPro, Dashcam, Phone, Photo.
- **Search** (in the header): matches titles, file names, type, GPS source, camera make/model and date.
- Each card shows the date, length or distance, and upload status:
  - **Dropbox** means the file is stored in Dropbox.
  - **queued** or a percentage means it is uploading.
  - **upload failed · retry** means it failed; click it to try again.
- **×** on a card removes it from the library. **The file stays in your Dropbox app folder.**

Uploads use Dropbox upload sessions in chunks, so files up to **350 GB** work. Progress, size and speed are shown at the bottom of the library. If you close the app or lose the network, the upload **resumes** where it stopped next time.

## 11. Folders

Organise clips and photos in **folders**, shown in the **Folders** tree in the library. Folders are **real folders in your Dropbox app folder** (`Apps/<your app>/folders/…`), so they survive reinstalling GeoClip Map and show up on your other PCs.

![Folder tree: the selected folder filters the library and the map](screenshots/folders.png)

- **All clips** shows everything. **Unfiled** shows items that are not in any folder.
- **Select a folder** to show only its items (including its subfolders) in the library **and on the map**: only those routes and photo pins are drawn.
- **New folder:** **+ New** in the Folders header. For a subfolder, hover a folder and click **+**. Type the name and press **Enter** (Esc cancels). Names can't contain `\ / : * ? " < > |`, can't end with a dot or space, and must be unique within their parent (upper/lower case counts as the same name, as in Dropbox).
- **Rename:** hover a folder and click **✎** (or double-click its name).
- **Nest / move a folder:** drag it onto another folder. Drag it onto **All clips** or **Unfiled** to move it back to the top level.
- **Put clips and photos in a folder:** drag their cards from the library onto the folder. Drag them onto **Unfiled** to take them out again. Each item is in exactly one folder.
- **Import into a folder:** select the folder first, then click **Import**: the new items go into that folder.
- **Delete:** hover a folder and click **🗑**. You are asked to confirm and to choose:
  - **Move the contents up** to the parent folder (or the top level), then delete the empty folder. Nothing is deleted.
  - **Delete the folder and everything in it.** Those items leave the library and their files go to Dropbox's *deleted files*, where Dropbox keeps them for a limited time (restorable at dropbox.com).

![Deleting a folder](screenshots/folders-delete.png)

**How it works in Dropbox.** Moving an item or a folder is a Dropbox *move*, so nothing is re-uploaded and streaming keeps working. Items outside folders stay where version 1.0 put them (`videos/`, `photos/`, `photos/frames/`). Each video and photo gets a small companion file next to it, `<name>.geoclip.json`, which holds its library id and details; it moves together with the file. GPS tracks stay in `tracks/<id>.json`, keyed by that id, so moving a video never breaks the link to its telemetry. Don't delete the `.geoclip.json` files.

- Changing folders needs Dropbox to be connected. Offline, you can still create folders and drop items that aren't uploaded yet into them; everything is created in Dropbox when you connect.
- **⟳ Rescan** re-reads the app folder: the folder tree is taken from Dropbox, items you moved yourself in Dropbox (together with their `.geoclip.json` file) are found in their new place, and items missing from the library are added back. This also happens automatically each time GeoClip Map connects to Dropbox, so after a reinstall your folders and items come back even if `library.json` was lost.

## 12. Map styles and the Layers menu

- **Street** and **Satellite** switch the base map. **3D** tilts the map and raises the terrain.
- **Satellite** uses the sharpest free imagery available for where you are looking:
  - **Inside the United States** (lower 48, Alaska, Hawaii, Puerto Rico, Guam): **USGS National Map orthoimagery** (USDA NAIP and other sources), public domain, about **1 m or better**. It fades in from about zoom 9. Beyond zoom 16 the 1 m tiles are enlarged.
  - **Everywhere else**, and wherever USGS has no picture: **Sentinel-2 cloudless 2025** by EOX (about 10 m). The switch is automatic and seamless; there are no blank areas.
- **High-res (Esri World Imagery)** in the Layers menu is an optional extra satellite style with very detailed imagery worldwide (often 30–50 cm). It is **not open source**: it is a commercial Esri service used under Esri's terms of use, and it is credited "Powered by Esri" with its imagery sources at the bottom of the map. Choose it only if those terms suit your use.

![USGS imagery over Prescott, Arizona (zoom 17)](screenshots/satellite-usgs-prescott.jpg)

![Esri World Imagery over the Rhine at the Loreley (zoom 17)](screenshots/esri-rhine.jpg)

- **Layers** opens the full menu, with your choices **saved between sessions**:

![Layers menu with satellite imagery](screenshots/layers-satellite.png)

| Section | Options |
|---|---|
| **Base style** | Dark, Liberty, Bright, Positron, Fiord (OpenFreeMap), Satellite (USGS in the US, Sentinel-2 elsewhere) and High-res (Esri World Imagery, not open source) |
| **Overlays** | Roads, Road names, Buildings, 3D buildings, House numbers, Water, Land cover / land use, Parks, Boundaries, Place labels, Points of interest, Mountain peaks, Airports |
| **Terrain** | 3D terrain, Hillshade, Contour lines |
| **GeoClip** | My routes, Start pins, Labels, **Photos** |

House numbers appear from about zoom 16, and 3D buildings from zoom 14. Outside the US, the Sentinel-2 satellite imagery has about 10 m detail, so it looks soft when zoomed in very close; use High-res (Esri) for more detail there.

## 13. Settings

- **Dropbox:** App key, Connect / Disconnect, setup steps.
- **Units:** miles/feet/mph or kilometres/metres/km/h.
- **Layout:** map large or video large (same as the swap button).
- **Local cache:** keeps a copy of videos streamed from Dropbox on this PC, for faster replays and offline viewing. **Clear cache** deletes only these copies, never your originals or your Dropbox files. In the portable version the cache is kept in `data\cache` beside the exe.
- **About:** the app version and map credits.

## 14. Using a second PC

Install GeoClip Map on the other PC and connect the **same Dropbox app** (same App key). The library is in `library.json` and the tracks are in `tracks/` in the app folder, so it downloads automatically: routes, photos, folders, time offsets and photo positions. Videos are then streamed from Dropbox, or cached if you turn the cache on.

## 15. Keyboard shortcuts

| Key | Action |
|---|---|
| **S** / **Ctrl+Shift+S** | Swap map and video |
| **Space** | Play / pause |
| **←** / **→** | Back / forward 5 seconds |
| **F** | Save frame |
| **Esc** | Close the photo viewer, the video, or cancel placing a photo |

## 16. Troubleshooting

| Problem | What to do |
|---|---|
| "No GPS found" | GoPro: the camera had no GPS lock. Dashcam: some models encrypt or use an unusual GPS format. Add a GPX/NMEA file from a phone app recorded at the same time. |
| The arrow is ahead of or behind the picture | Use the **Time offset** slider, or **Snap**. |
| A video doesn't play | It is probably HEVC/H.265: install *HEVC Video Extensions* from the Microsoft Store. |
| **Save frame** says the source doesn't allow capture | Play the local original or a cached copy and try again. |
| Dropbox: "Port 53682 is busy" | Another program uses that port. Close it and click Connect again. |
| Dropbox: "missing_scope" | Tick all five permissions in the Dropbox app console, then Disconnect and Connect again. |
| Upload failed | Click **upload failed · retry** on the card. Uploads resume from the last confirmed chunk. |
| The original moved or was deleted | The clip still streams from Dropbox if it was uploaded. |
| I moved files in Dropbox myself | Move the `.geoclip.json` file along with each video/photo, then click **⟳ Rescan** in the Folders header. |
| "Connect Dropbox to change folders…" | Folder changes are Dropbox moves; connect first. |
| A window is too small/large or off to the side | Double-click its title bar for the default size and position. |

## 17. Privacy and credits

- Your videos, photos and library go only to **your** Dropbox. The sign-in token is stored only on this PC.
- Map tiles are loaded from the providers below while you use the map.
- **Street maps:** © [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://openmaptiles.org), data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- **Satellite (US):** [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map) orthoimagery (USDA, USGS), **public domain**.
- **Satellite (elsewhere):** [Sentinel-2 cloudless 2025](https://cloudless.eox.at) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2025), licensed **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): non-commercial use only**.
- **High-res (Esri World Imagery), optional:** Powered by [Esri](https://www.esri.com). Imagery: Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community. Proprietary, **not open source**; subject to [Esri's terms of use](https://goto.arcgisonline.com/maps/World_Imagery).
- **Terrain:** [Mapzen terrain tiles on AWS](https://registry.opendata.aws/terrain-tiles/) (SRTM, GMTED and others).
- GeoClip Map is open source under the MIT License: <https://github.com/cdrjohnson/geoclip-map>.
