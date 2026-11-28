import type { ClipType, Track, TrackPoint, TelemetrySource } from '../types'
import { type ByteSource, readText } from './bytes'
import { finalizeTrack } from './geo'
import { extractGpmf } from './gpmf'
import { parseGpx } from './gpx'
import { readMoov } from './mp4'
import { parseNmea } from './nmea'
import { extractNovatekIndexed, scanEmbeddedGps } from './novatek'
import { parseDjiSrt } from './srt'

export const VIDEO_EXT = /\.(mp4|mov|m4v|lrv|insv|avi|mkv|ts)$/i
export const SIDECAR_EXT = /\.(srt|gpx|nmea|nma|log|txt)$/i

export const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').toLowerCase()

/** Sidecars that belong to a video: same file stem (DJI_0001.MP4 ↔ DJI_0001.SRT), any supported extension. */
export function matchSidecars<T extends { name: string }>(videoName: string, candidates: T[]): T[] {
  const s = stem(videoName)
  return candidates.filter((c) => SIDECAR_EXT.test(c.name) && stem(c.name) === s)
}

export interface DetectInput {
  video: ByteSource
  sidecars?: ByteSource[]
  /** file last-modified time (epoch ms), used only as a fallback recording time */
  fileModified?: number
  /** dashcam scan budget (bytes); 0 disables the scan */
  scanBudget?: number
}

export interface DetectResult {
  track: Track
  duration: number
  recordedAt: number
  suggestedType: ClipType
  notes: string[]
}

export function guessTypeFromName(name: string): ClipType | null {
  const n = name.replace(/^.*[\\/]/, '').toUpperCase()
  if (/^DJI_|^DJI\d/.test(n)) return 'drone'
  if (/^(GOPR|GP\d|GH\d|GX\d|GS\d)/.test(n)) return 'gopro'
  if (/^(PXL_|IMG_|VID_|\d{8}_\d{6})/.test(n)) return 'phone'
  return null
}

/** Map absolute-time points (GPX / NMEA) onto the video timeline that starts at `videoStart`. */
export function alignAbsolute(points: TrackPoint[], videoStart: number, duration: number): { points: TrackPoint[]; snapped: boolean } {
  const timed = points.filter((p) => p.time != null)
  if (!timed.length) return { points: points.map((p, i) => ({ ...p, t: i })), snapped: true }
  let mapped = timed.map((p) => ({ ...p, t: (p.time! - videoStart) / 1000 }))
  const first = mapped[0].t, last = mapped[mapped.length - 1].t
  const overlaps = last >= 0 && first <= Math.max(duration, 1)
  if (!overlaps) {
    // clocks disagree (camera clock not set, wrong time zone…): start the track with the video; the user fine-tunes with the offset slider
    mapped = mapped.map((p) => ({ ...p, t: p.t - first }))
    return { points: mapped, snapped: true }
  }
  return { points: mapped, snapped: false }
}

function relativeFromFirst(points: TrackPoint[]): TrackPoint[] {
  const t0 = points.find((p) => p.time != null)?.time
  return points.map((p, i) => ({ ...p, t: p.time != null && t0 != null ? (p.time - t0) / 1000 : i }))
}

export async function detectTelemetry(input: DetectInput): Promise<DetectResult> {
  const { video } = input
  const notes: string[] = []
  const moov = await readMoov(video).catch(() => null)
  const duration = moov?.duration ?? 0
  let recordedAt = moov?.createdAt ?? (input.fileModified ? input.fileModified - duration * 1000 : Date.now())
  const nameType = guessTypeFromName(video.name)
  const done = (source: TelemetrySource, raw: TrackPoint[], type: ClipType, absolute = false): DetectResult => ({
    track: { source, points: finalizeTrack(raw), absolute },
    duration: duration || (raw.length ? raw[raw.length - 1].t : 0),
    recordedAt,
    suggestedType: nameType ?? type,
    notes,
  })

  const sidecars = input.sidecars ?? []
  // 1. DJI .SRT
  for (const sc of sidecars.filter((s) => /\.srt$/i.test(s.name))) {
    const r = parseDjiSrt(await readText(sc))
    if (r.points.length >= 2) {
      if (r.startTime) recordedAt = r.startTime
      return done('dji-srt', r.points, 'drone')
    }
    notes.push(`${sc.name}: no GPS lines found`)
  }
  // 2. GPX / NMEA sidecars (absolute time)
  for (const sc of sidecars.filter((s) => !/\.srt$/i.test(s.name))) {
    const txt = await readText(sc)
    const isGpx = /\.gpx$/i.test(sc.name) || /<gpx[\s>]/i.test(txt.slice(0, 2000))
    const pts = isGpx ? parseGpx(txt) : parseNmea(txt)
    if (pts.length < 2) { notes.push(`${sc.name}: no track points found`); continue }
    const videoStart = moov?.createdAt ?? recordedAt
    const a = alignAbsolute(pts, videoStart, duration)
    if (a.snapped) notes.push('Track and video clocks do not overlap, so the track was started with the video. Use the time offset slider to line them up.')
    return done(isGpx ? 'gpx' : 'nmea', a.points, 'phone', true)
  }
  if (moov) {
    // 3. GoPro GPMF
    const gp = await extractGpmf(video, moov).catch(() => null)
    if (gp && gp.length >= 2) {
      const firstTime = gp.find((p) => p.time != null)?.time
      if (firstTime != null) recordedAt = firstTime - gp.find((p) => p.time != null)!.t * 1000
      return done('gopro-gpmf', gp, 'gopro')
    }
    if (gp && !gp.length) notes.push('GoPro telemetry found but no GPS lock in this clip.')
    // 4. Novatek indexed GPS
    if (moov.novatekIndex.length) {
      const nv = await extractNovatekIndexed(video, moov.novatekIndex)
      if (nv.length >= 2) {
        recordedAt = nv[0].time ?? recordedAt
        return done('novatek', relativeFromFirst(nv), 'dashcam')
      }
    }
  }
  // 5. Full-file scan for embedded dashcam GPS
  const budget = input.scanBudget ?? 8 * 1024 ** 3
  if (budget > 0) {
    const sc = await scanEmbeddedGps(video, budget).catch(() => null)
    if (sc) {
      recordedAt = sc.points[0].time ?? recordedAt
      return done(sc.source, relativeFromFirst(sc.points), 'dashcam')
    }
  }
  notes.push('No GPS found in the video. Add a GPX or NMEA file (from a phone app or GPS logger) recorded at the same time.')
  return { track: { source: 'none', points: [] }, duration, recordedAt, suggestedType: nameType ?? 'phone', notes }
}
