// Placing photos on the map: from EXIF GPS, by matching their timestamp against a GPX/NMEA track, or by hand.
import type { TrackPoint } from './types'

export interface TimedFix { time: number; lat: number; lon: number; alt?: number; heading?: number }

/** Interpolated position on an absolute-time track at `time` (epoch ms). Returns null when `time` is more than `toleranceMs` outside the track. */
export function positionAtAbsoluteTime(points: Array<Pick<TrackPoint, 'lat' | 'lon' | 'alt' | 'heading' | 'time'>>, time: number, toleranceMs = 60_000): TimedFix | null {
  const timed = points.filter((p) => p.time != null).sort((a, b) => a.time! - b.time!)
  if (!timed.length) return null
  if (time < timed[0].time! - toleranceMs || time > timed[timed.length - 1].time! + toleranceMs) return null
  if (time <= timed[0].time!) return { ...timed[0], time } as TimedFix
  const last = timed[timed.length - 1]
  if (time >= last.time!) return { ...last, time } as TimedFix
  let lo = 0, hi = timed.length - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (timed[mid].time! <= time) lo = mid; else hi = mid }
  const a = timed[lo], b = timed[hi]
  const span = b.time! - a.time!
  const u = span > 0 ? (time - a.time!) / span : 0
  // a gap longer than tolerance between fixes: don't guess
  if (span > toleranceMs * 10) return null
  const l = (x: number, y: number) => x + (y - x) * u
  return {
    time,
    lat: l(a.lat, b.lat),
    lon: l(a.lon, b.lon),
    alt: a.alt != null && b.alt != null ? l(a.alt, b.alt) : a.alt ?? b.alt,
    heading: a.heading ?? b.heading,
  }
}

export interface PhotoToMatch { id: string; takenAt?: number }
/**
 * Match a batch of photos against a GPX/NMEA track by timestamp.
 * `clockOffsetMs` is added to each photo time first (camera clock correction or time-zone fix).
 */
export function matchPhotosToTrack<T extends PhotoToMatch>(photos: T[], points: TrackPoint[], clockOffsetMs = 0, toleranceMs = 60_000) {
  const matched: Array<{ photo: T; fix: TimedFix }> = []
  const unmatched: T[] = []
  for (const p of photos) {
    const fix = p.takenAt != null ? positionAtAbsoluteTime(points, p.takenAt + clockOffsetMs, toleranceMs) : null
    if (fix) matched.push({ photo: p, fix }); else unmatched.push(p)
  }
  return { matched, unmatched }
}

/** Suggest a clock offset when photo times are in local time but the track is UTC: the whole-hour shift (−14…+14 h) that matches the most photos. */
export function suggestClockOffset(photoTimes: number[], points: TrackPoint[]): number {
  let best = 0, bestCount = -1
  for (let h = 0; h <= 28; h++) {
    const off = (h <= 14 ? h : 14 - h) * 3_600_000
    const c = photoTimes.filter((t) => positionAtAbsoluteTime(points, t + off) != null).length
    if (c > bestCount) { best = off; bestCount = c }
  }
  return bestCount > 0 ? best : 0
}

/** File name for a captured frame: <clip stem>_frame_<mm>m<ss.s>s.jpg */
export function frameFileName(clipFile: string, videoTime: number): string {
  const stem = clipFile.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
  const m = Math.floor(videoTime / 60), s = videoTime - m * 60
  return `${stem}_frame_${String(m).padStart(2, '0')}m${s.toFixed(1).padStart(4, '0')}s.jpg`
}
