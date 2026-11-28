import type { TrackPoint } from '../types'

const R = 6371008.8
const rad = (d: number) => (d * Math.PI) / 180

/** Great-circle distance in metres. */
export function haversine(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat)
  const dLon = rad(bLon - aLon)
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Initial bearing a → b in degrees 0..360 (clockwise from north). */
export function bearing(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const y = Math.sin(rad(bLon - aLon)) * Math.cos(rad(bLat))
  const x = Math.cos(rad(aLat)) * Math.sin(rad(bLat)) - Math.sin(rad(aLat)) * Math.cos(rad(bLat)) * Math.cos(rad(bLon - aLon))
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export const validFix = (lat: number, lon: number) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)

/**
 * Clean a raw track: drop invalid fixes, sort by time, remove duplicate timestamps,
 * and fill in speed / heading where the source did not provide them.
 */
export function finalizeTrack(raw: TrackPoint[]): TrackPoint[] {
  const pts = raw.filter((p) => validFix(p.lat, p.lon) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t)
  const out: TrackPoint[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (last && Math.abs(p.t - last.t) < 1e-6) continue
    out.push({ ...p })
  }
  for (let i = 0; i < out.length; i++) {
    const p = out[i]
    const a = out[Math.max(0, i - 1)]
    const b = out[Math.min(out.length - 1, i + 1)]
    if (p.speed == null || !Number.isFinite(p.speed)) {
      const dt = b.t - a.t
      p.speed = dt > 0 ? haversine(a.lat, a.lon, b.lat, b.lon) / dt : 0
    }
    if (p.heading == null || !Number.isFinite(p.heading)) {
      // look ahead for a point far enough away to give a stable bearing
      let j = i + 1
      while (j < out.length && haversine(p.lat, p.lon, out[j].lat, out[j].lon) < 1.5) j++
      if (j < out.length) p.heading = bearing(p.lat, p.lon, out[j].lat, out[j].lon)
      else if (i > 0) p.heading = out[i - 1].heading ?? bearing(out[i - 1].lat, out[i - 1].lon, p.lat, p.lon)
      else p.heading = 0
    }
  }
  return out
}

export function trackDistance(pts: TrackPoint[]): number {
  let d = 0
  for (let i = 1; i < pts.length; i++) d += haversine(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon)
  return d
}

export function trackBbox(pts: TrackPoint[]): [number, number, number, number] | undefined {
  if (!pts.length) return undefined
  let w = 180, s = 90, e = -180, n = -90
  for (const p of pts) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat) }
  return [w, s, e, n]
}

/** Keep long tracks light for the map line while preserving shape (time-sorted input). */
export function decimate(pts: TrackPoint[], max = 4000): TrackPoint[] {
  if (pts.length <= max) return pts
  const step = pts.length / max
  const out: TrackPoint[] = []
  for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * step)])
  out.push(pts[pts.length - 1])
  return out
}

/** NMEA ddmm.mmmm (or dddmm.mmmm) to signed decimal degrees. */
export function nmeaToDeg(v: number, hemi: string): number {
  const deg = Math.floor(v / 100)
  const min = v - deg * 100
  const d = deg + min / 60
  return hemi === 'S' || hemi === 'W' ? -d : d
}

export const KNOT = 0.514444
