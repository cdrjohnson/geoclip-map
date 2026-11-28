import type { TrackPoint } from '../types'

/**
 * DJI flight-telemetry subtitles (.SRT sidecar next to DJI_0001.MP4).
 * Handles the bracket format (Mini / Air 2S / Air 3 / Mavic 3 / Avata:
 *   [latitude: 32.31] [longitude: -110.81] [rel_alt: 12.3 abs_alt: 812.4])
 * and the older Phantom / Mavic Pro formats (GPS(lon,lat,alt) or "GPS (lon, lat, alt)").
 */
export interface SrtResult {
  points: TrackPoint[]
  /** epoch ms of the first block's wall-clock time, when present (DJI writes local time) */
  startTime?: number
}

const TIMING = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->/
const num = (s: string | undefined) => (s == null ? NaN : parseFloat(s))

function pick(text: string, re: RegExp): number {
  const m = text.match(re)
  return m ? num(m[1]) : NaN
}

export function parseDjiSrt(raw: string): SrtResult {
  const text = raw.replace(/\r/g, '').replace(/^\uFEFF/, '')
  const blocks = text.split(/\n\s*\n/)
  const points: TrackPoint[] = []
  let startTime: number | undefined
  for (const block of blocks) {
    const tm = block.match(TIMING)
    if (!tm) continue
    const t = +tm[1] * 3600 + +tm[2] * 60 + +tm[3] + +tm[4].padEnd(3, '0') / 1000
    const body = block.slice(block.indexOf(tm[0]) + tm[0].length).replace(/<[^>]+>/g, ' ')

    let lat = pick(body, /\[\s*latitude\s*:\s*(-?[\d.]+)/i)
    let lon = pick(body, /\[\s*longitude\s*:\s*(-?[\d.]+)/i)
    let alt = pick(body, /abs_alt\s*:\s*(-?[\d.]+)/i)
    if (!Number.isFinite(alt)) alt = pick(body, /\[\s*altitude\s*:\s*(-?[\d.]+)/i)
    if (!Number.isFinite(alt)) alt = pick(body, /rel_alt\s*:\s*(-?[\d.]+)/i)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      // older: GPS(lon,lat,alt) — DJI wrote longitude first
      const g = body.match(/GPS\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,\s*(-?[\d.]+))?/i)
      if (g) {
        lon = num(g[1]); lat = num(g[2])
        if (!Number.isFinite(alt)) alt = num(g[3])
      }
    }
    // older formats sometimes carry barometric height separately
    if (!Number.isFinite(alt)) alt = pick(body, /BAROMETER\s*:\s*(-?[\d.]+)/i)
    if (!Number.isFinite(alt)) alt = pick(body, /\bH\s+(-?[\d.]+)\s*m/)
    const hs = pick(body, /H\.S\s+(-?[\d.]+)\s*m\/s/i)

    const dm = body.match(/(\d{4})[-.](\d{2})[-.](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,3}))?/)
    let time: number | undefined
    if (dm) {
      const d = new Date(+dm[1], +dm[2] - 1, +dm[3], +dm[4], +dm[5], +dm[6], dm[7] ? +dm[7].padEnd(3, '0') : 0)
      time = d.getTime()
      if (startTime == null) startTime = time - t * 1000
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const p: TrackPoint = { t, lat, lon }
    if (Number.isFinite(alt)) p.alt = alt
    if (Number.isFinite(hs)) p.speed = hs
    if (time != null) p.time = time
    points.push(p)
  }
  return { points, startTime }
}
