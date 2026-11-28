// Import pipeline: sort picked files into videos, photos and GPS tracks, read telemetry/EXIF, build library items.
import { type PickedFile, sourceOf } from './files'
import { detectTelemetry, matchSidecars, VIDEO_EXT, type DetectResult } from './telemetry/detect'
import { PHOTO_EXT, parsePhoto, type PhotoMeta } from './telemetry/exif'
import { parseGpx } from './telemetry/gpx'
import { parseNmea } from './telemetry/nmea'
import { readText } from './telemetry/bytes'
import { finalizeTrack, trackBbox, trackDistance } from './telemetry/geo'
import { matchPhotosToTrack, suggestClockOffset } from './photos'
import { newId } from './library'
import type { Clip, ClipType, PhotoPlacement, TrackPoint } from './types'

export interface VideoItem { kind: 'video'; key: string; file: PickedFile; sidecars: PickedFile[]; result: DetectResult; type: ClipType; title: string }
export interface PhotoItem {
  kind: 'photo'; key: string; file: PickedFile; meta: PhotoMeta; title: string
  placement: PhotoPlacement; lat?: number; lon?: number; alt?: number; heading?: number; note?: string
}
export type ImportItem = VideoItem | PhotoItem

export const TRACK_EXT = /\.(gpx|nmea|nma|log|txt)$/i
export const isVideoName = (n: string) => VIDEO_EXT.test(n)
export const isPhotoName = (n: string) => PHOTO_EXT.test(n)

const title = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')

/** Read a GPX/NMEA file into absolute-time points. */
export async function readTrackFile(f: PickedFile): Promise<TrackPoint[]> {
  const txt = await readText(sourceOf(f))
  const pts = /\.gpx$/i.test(f.name) || /<gpx[\s>]/i.test(txt.slice(0, 2000)) ? parseGpx(txt) : parseNmea(txt)
  return pts.filter((p) => p.time != null)
}

export async function analyzeFiles(files: PickedFile[], onStatus?: (s: string) => void): Promise<{ items: ImportItem[]; looseTracks: PickedFile[] }> {
  const videos = files.filter((f) => isVideoName(f.name))
  const photos = files.filter((f) => isPhotoName(f.name))
  const sidecars = files.filter((f) => !isVideoName(f.name) && !isPhotoName(f.name))
  const used = new Set<PickedFile>()
  const items: ImportItem[] = []
  for (const v of videos) {
    onStatus?.(`Reading GPS from ${v.name}…`)
    const sc = matchSidecars(v.name, sidecars)
    sc.forEach((s) => used.add(s))
    const result = await detectTelemetry({ video: sourceOf(v), sidecars: sc.map(sourceOf), fileModified: v.modified })
    items.push({ kind: 'video', key: newId(), file: v, sidecars: sc, result, type: result.suggestedType, title: title(v.name) })
  }
  const looseTracks = sidecars.filter((s) => !used.has(s) && TRACK_EXT.test(s.name))
  const photoItems: PhotoItem[] = []
  for (const p of photos) {
    onStatus?.(`Reading EXIF from ${p.name}…`)
    const meta: PhotoMeta = await parsePhoto(sourceOf(p)).catch((): PhotoMeta => ({ format: 'unknown' }))
    const has = meta.lat != null && meta.lon != null
    photoItems.push({ kind: 'photo', key: newId(), file: p, meta, title: title(p.name), placement: has ? 'exif' : 'none', lat: meta.lat, lon: meta.lon, alt: meta.alt, heading: meta.heading,
      note: has ? undefined : meta.takenAt != null ? 'No GPS in this photo.' : 'No GPS or time in this photo: drag it onto the map to place it.' })
  }
  // photos without GPS: match against GPX/NMEA tracks imported at the same time
  if (looseTracks.length && photoItems.some((p) => p.placement === 'none')) {
    const pts: TrackPoint[] = []
    for (const t of looseTracks) pts.push(...(await readTrackFile(t).catch(() => [])))
    applyTrackMatch(photoItems, pts)
  }
  items.push(...photoItems)
  return { items, looseTracks }
}

/** Place unplaced photos on a GPX/NMEA track by time (auto-detecting a whole-hour camera clock offset). Returns the offset used (ms). */
export function applyTrackMatch(photoItems: PhotoItem[], track: TrackPoint[], clockOffsetMs?: number): number {
  const todo = photoItems.filter((p) => p.placement === 'none' || p.placement === 'gpx-match')
  if (!todo.length || !track.length) return 0
  const local = todo.filter((p) => p.meta.takenAtLocal).map((p) => p.meta.takenAt!).filter((t) => t != null)
  const off = clockOffsetMs ?? (local.length ? suggestClockOffset(local, track) : 0)
  const { matched, unmatched } = matchPhotosToTrack(todo.map((p) => ({ id: p.key, takenAt: p.meta.takenAt, p })), track, off)
  for (const m of matched) {
    Object.assign(m.photo.p, { placement: 'gpx-match', lat: m.fix.lat, lon: m.fix.lon, alt: m.photo.p.alt ?? m.fix.alt, heading: m.photo.p.heading ?? m.fix.heading,
      note: off ? `Matched to the GPS track by time (camera clock shifted ${off > 0 ? '+' : ''}${off / 3_600_000} h).` : 'Matched to the GPS track by time.' })
  }
  for (const u of unmatched) if (u.p.placement === 'none') u.p.note = u.p.meta.takenAt != null ? 'Taken outside the GPS track times: drag it onto the map to place it.' : u.p.note
  return off
}

export function buildVideoClip(it: VideoItem): { clip: Clip; points: TrackPoint[] } {
  const pts = finalizeTrack(it.result.track.points)
  const now = Date.now()
  return {
    points: pts,
    clip: {
      id: newId(), title: it.title, type: it.type, fileName: it.file.name, size: it.file.size,
      duration: it.result.duration, recordedAt: it.result.recordedAt, addedAt: now, updatedAt: now, offsetSec: 0,
      source: it.result.track.source, distanceM: trackDistance(pts), bbox: pts.length ? trackBbox(pts) : undefined,
      localPath: it.file.path, uploadState: 'pending',
    },
  }
}
export function buildPhotoClip(it: PhotoItem): Clip {
  const now = Date.now()
  return {
    id: newId(), title: it.title, type: 'photo', fileName: it.file.name, size: it.file.size, duration: 0,
    recordedAt: it.meta.takenAt ?? it.file.modified ?? now, addedAt: now, updatedAt: now, offsetSec: 0,
    source: 'none', distanceM: 0, localPath: it.file.path, uploadState: 'pending',
    photo: { lat: it.lat, lon: it.lon, alt: it.alt, heading: it.heading, placement: it.placement, width: it.meta.width, height: it.meta.height, make: it.meta.make, model: it.meta.model, format: it.meta.format },
  }
}

// ---------- thumbnails ----------
function canvasThumb(src: CanvasImageSource, w: number, h: number, max = 192): string | undefined {
  const s = Math.min(1, max / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s))
  const g = c.getContext('2d')!
  g.drawImage(src, 0, 0, c.width, c.height)
  try { return c.toDataURL('image/jpeg', 0.72) } catch { return undefined /* tainted canvas */ }
}
export async function photoThumb(blob: Blob | null, meta?: PhotoMeta): Promise<string | undefined> {
  const tryBlob = async (b: Blob) => {
    const bmp = await createImageBitmap(b)
    try { return canvasThumb(bmp, bmp.width, bmp.height) } finally { bmp.close() }
  }
  if (blob && meta?.format === 'jpeg') { try { return await tryBlob(blob) } catch { /* fall through */ } }
  if (meta?.thumbnail) { try { return await tryBlob(new Blob([meta.thumbnail as BlobPart], { type: 'image/jpeg' })) } catch { /* none */ } }
  return undefined
}
export function videoThumb(url: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.crossOrigin = 'anonymous'; v.muted = true; v.preload = 'auto'; v.src = url
    const done = (r: string | undefined) => { clearTimeout(t); v.removeAttribute('src'); v.load(); resolve(r) }
    const t = setTimeout(() => done(undefined), 15_000)
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 3) }
    v.onseeked = () => done(v.videoWidth ? canvasThumb(v, v.videoWidth, v.videoHeight) : undefined)
    v.onerror = () => done(undefined)
  })
}
