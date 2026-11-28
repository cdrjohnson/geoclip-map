import type { TrackPoint } from './types'

export interface Position { lat: number; lon: number; alt?: number; speed?: number; heading: number; index: number; trackTime: number }

/** Index of the last point with t <= time (binary search). */
export function indexAt(points: TrackPoint[], time: number): number {
  let lo = 0, hi = points.length - 1
  if (hi < 0) return -1
  if (time <= points[0].t) return 0
  if (time >= points[hi].t) return hi
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (points[mid].t <= time) lo = mid
    else hi = mid - 1
  }
  return lo
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u
function lerpAngle(a: number, b: number, u: number) {
  const d = ((b - a + 540) % 360) - 180
  return (a + d * u + 360) % 360
}
const lerpOpt = (a: number | undefined, b: number | undefined, u: number) => (a == null ? b : b == null ? a : lerp(a, b, u))

/** Interpolated position on the track at a track time (seconds). */
export function positionAtTrackTime(points: TrackPoint[], time: number): Position | null {
  if (!points.length) return null
  const i = indexAt(points, time)
  const a = points[i]
  const b = points[Math.min(points.length - 1, i + 1)]
  const span = b.t - a.t
  const u = span > 0 ? Math.min(1, Math.max(0, (time - a.t) / span)) : 0
  return {
    lat: lerp(a.lat, b.lat, u),
    lon: lerp(a.lon, b.lon, u),
    alt: lerpOpt(a.alt, b.alt, u),
    speed: lerpOpt(a.speed, b.speed, u),
    heading: lerpAngle(a.heading ?? 0, b.heading ?? a.heading ?? 0, u),
    index: i,
    trackTime: Math.min(Math.max(time, points[0].t), points[points.length - 1].t),
  }
}

/**
 * `offsetSec` shifts the track later relative to the video: the fix recorded at track time T
 * is shown when the video is at T + offset.
 */
export const trackTimeFor = (videoTime: number, offsetSec: number) => videoTime - offsetSec
export const videoTimeFor = (trackTime: number, offsetSec: number) => trackTime + offsetSec

export function positionAtVideoTime(points: TrackPoint[], videoTime: number, offsetSec: number): Position | null {
  return positionAtTrackTime(points, trackTimeFor(videoTime, offsetSec))
}

/** Track time of the point on the route closest to (lat, lon), projecting onto segments. */
export function nearestTrackTime(points: TrackPoint[], lat: number, lon: number): { trackTime: number; distanceM: number } | null {
  if (!points.length) return null
  const kx = Math.cos((lat * Math.PI) / 180) * 111320, ky = 110540
  let best = { trackTime: points[0].t, d2: Infinity }
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[Math.min(points.length - 1, i + 1)]
    const ax = (a.lon - lon) * kx, ay = (a.lat - lat) * ky
    const bx = (b.lon - lon) * kx, by = (b.lat - lat) * ky
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const u = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0
    const px = ax + dx * u, py = ay + dy * u
    const d2 = px * px + py * py
    if (d2 < best.d2) best = { trackTime: a.t + (b.t - a.t) * u, d2 }
  }
  return { trackTime: best.trackTime, distanceM: Math.sqrt(best.d2) }
}

/** Video time to seek to when the user clicks the route at (lat, lon). Clamped to the video. */
export function seekTimeForClick(points: TrackPoint[], lat: number, lon: number, offsetSec: number, duration: number): number | null {
  const n = nearestTrackTime(points, lat, lon)
  if (!n) return null
  const v = videoTimeFor(n.trackTime, offsetSec)
  return Math.min(Math.max(0, v), duration > 0 ? duration : v)
}

/** Offset that makes the first track fix coincide with the start of the video. */
export const snapOffset = (points: TrackPoint[]) => (points.length ? -points[0].t : 0)
