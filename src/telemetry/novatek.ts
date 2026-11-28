import type { TrackPoint } from '../types'
import type { ByteSource } from './bytes'
import { fourcc, u32 } from './bytes'
import { KNOT, nmeaToDeg } from './geo'
import { parseNmea } from './nmea'

/**
 * Novatek-chipset dashcams (Viofo, many Azdome/Kingslim/Rexing and others) store one GPS
 * record per second in `free` atoms tagged "GPS ", indexed by a `gps ` atom inside `moov`.
 * Record layout (little-endian): hour, minute, second, year, month, day (u32 each),
 * then status 'A', lat hemisphere, lon hemisphere, pad, then lat, lon (NMEA ddmm.mmmm floats),
 * speed (knots), bearing (floats). The data offset differs between firmwares, so we probe for it.
 */
export function parseNovatekBlock(block: Uint8Array): TrackPoint | null {
  if (block.length < 24 || fourcc(block, 4) !== 'free' || fourcc(block, 8) !== 'GPS ') return null
  const dv = new DataView(block.buffer, block.byteOffset, block.byteLength)
  for (const off of [16, 12, 20, 24, 32, 36, 48]) {
    if (off + 44 > block.length) continue
    const h = dv.getUint32(off, true), mi = dv.getUint32(off + 4, true), s = dv.getUint32(off + 8, true)
    let y = dv.getUint32(off + 12, true)
    const mo = dv.getUint32(off + 16, true), d = dv.getUint32(off + 20, true)
    if (h > 23 || mi > 59 || s > 60 || mo < 1 || mo > 12 || d < 1 || d > 31) continue
    if (y < 100) y += 2000
    if (y < 2000 || y > 2100) continue
    const active = String.fromCharCode(block[off + 24])
    const ns = String.fromCharCode(block[off + 25])
    const ew = String.fromCharCode(block[off + 26])
    if (!/[NS]/.test(ns) || !/[EW]/.test(ew)) continue
    if (active !== 'A') return null
    const lat = nmeaToDeg(dv.getFloat32(off + 28, true), ns)
    const lon = nmeaToDeg(dv.getFloat32(off + 32, true), ew)
    const kn = dv.getFloat32(off + 36, true)
    const brg = dv.getFloat32(off + 40, true)
    const time = Date.UTC(y, mo - 1, d, h, mi, s)
    const p: TrackPoint = { t: 0, lat, lon, time }
    if (Number.isFinite(kn) && kn >= 0 && kn < 1000) p.speed = kn * KNOT
    if (Number.isFinite(brg) && brg >= 0 && brg <= 360) p.heading = brg
    return p
  }
  return null
}

export async function extractNovatekIndexed(src: ByteSource, index: Array<[number, number]>): Promise<TrackPoint[]> {
  const out: TrackPoint[] = []
  for (const [off, size] of index) {
    if (off + size > src.size || size > 64 * 1024) continue
    const p = parseNovatekBlock(await src.read(off, size))
    if (p) out.push(p)
  }
  return out
}

const enc = new TextEncoder()
const FREE_GPS = enc.encode('freeGPS ')
const RMC = [enc.encode('$GPRMC'), enc.encode('$GNRMC')]

function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    if (hay[i] !== needle[0]) continue
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

/**
 * Fallback scan of the whole file (dashcams without a `gps ` index, or cameras that embed NMEA text).
 * Bounded so it never reads more than `maxBytes`.
 */
export async function scanEmbeddedGps(src: ByteSource, maxBytes = 8 * 1024 ** 3): Promise<{ source: 'novatek' | 'nmea-embedded'; points: TrackPoint[] } | null> {
  const CHUNK = 16 * 1024 * 1024
  const limit = Math.min(src.size, maxBytes)
  const novatek: TrackPoint[] = []
  let nmeaText = ''
  for (let pos = 0; pos < limit; pos += CHUNK - 4096) {
    const buf = await src.read(pos, Math.min(CHUNK, limit - pos))
    let i = 0
    while ((i = indexOf(buf, FREE_GPS, i)) >= 0) {
      const start = i - 4
      if (start >= 0) {
        const size = u32(buf, start)
        if (size > 24 && size < 64 * 1024) {
          const blk = start + size <= buf.length ? buf.subarray(start, start + size) : await src.read(pos + start, size)
          const p = parseNovatekBlock(blk)
          if (p && !novatek.some((q) => q.time === p.time)) novatek.push(p)
        }
      }
      i += 8
    }
    for (const needle of RMC) {
      let j = 0
      while ((j = indexOf(buf, needle, j)) >= 0) {
        let e = j
        while (e < buf.length && e - j < 120 && buf[e] !== 0x0a && buf[e] !== 0x0d && buf[e] !== 0) e++
        nmeaText += new TextDecoder('latin1').decode(buf.subarray(j, e)) + '\n'
        j = e
      }
    }
    if (pos + CHUNK >= limit) break
  }
  if (novatek.length >= 2) return { source: 'novatek', points: novatek }
  if (nmeaText) {
    const pts = parseNmea(nmeaText)
    // dedupe by time (overlapping chunk reads)
    const seen = new Set<number>()
    const uniq = pts.filter((p) => (p.time != null && !seen.has(p.time) ? (seen.add(p.time), true) : false))
    if (uniq.length >= 2) return { source: 'nmea-embedded', points: uniq }
  }
  return null
}
