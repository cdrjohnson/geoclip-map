import type { TrackPoint } from '../types'
import type { ByteSource } from './bytes'
import { fourcc, u16, u32 } from './bytes'
import type { MoovInfo } from './mp4'

interface Klv { key: string; type: string; structSize: number; repeat: number; data: Uint8Array; children?: Klv[] }

export function parseKlv(buf: Uint8Array, start = 0, end = buf.length): Klv[] {
  const out: Klv[] = []
  let p = start
  while (p + 8 <= end) {
    const key = fourcc(buf, p)
    if (key === '\0\0\0\0') break
    const type = String.fromCharCode(buf[p + 4])
    const structSize = buf[p + 5]
    const repeat = u16(buf, p + 6)
    const len = structSize * repeat
    const dStart = p + 8, dEnd = Math.min(end, dStart + len)
    const k: Klv = { key, type, structSize, repeat, data: buf.subarray(dStart, dEnd) }
    if (buf[p + 4] === 0) k.children = parseKlv(buf, dStart, dEnd)
    out.push(k)
    p = dStart + ((len + 3) & ~3)
  }
  return out
}

const TYPE_SIZE: Record<string, number> = { b: 1, B: 1, c: 1, s: 2, S: 2, l: 4, L: 4, f: 4, d: 8, j: 8, J: 8, q: 4, Q: 8 }

function readNum(dv: DataView, o: number, t: string): number {
  switch (t) {
    case 'b': return dv.getInt8(o)
    case 'B': case 'c': return dv.getUint8(o)
    case 's': return dv.getInt16(o)
    case 'S': return dv.getUint16(o)
    case 'l': return dv.getInt32(o)
    case 'L': return dv.getUint32(o)
    case 'f': return dv.getFloat32(o)
    case 'd': return dv.getFloat64(o)
    case 'j': return Number(dv.getBigInt64(o))
    case 'J': return Number(dv.getBigUint64(o))
    case 'q': return dv.getInt32(o) / 65536
    default: return NaN
  }
}

/** Decode a KLV payload into rows of numbers (one row per repeat). `complex` = the TYPE string for type '?'. */
function rows(k: Klv, complex?: string): number[][] {
  const dv = new DataView(k.data.buffer, k.data.byteOffset, k.data.byteLength)
  const out: number[][] = []
  const types = k.type === '?' && complex ? complex.split('') : null
  const elemSize = types ? 0 : TYPE_SIZE[k.type] ?? 0
  for (let r = 0; r < k.repeat; r++) {
    const row: number[] = []
    let o = r * k.structSize
    if (types) { for (const t of types) { row.push(readNum(dv, o, t)); o += TYPE_SIZE[t] ?? 0 } }
    else if (elemSize) { for (let i = 0; i < k.structSize / elemSize; i++) { row.push(readNum(dv, o, k.type)); o += elemSize } }
    out.push(row)
  }
  return out
}

function scalars(k: Klv): number[] { return rows(k).flat() }
const text = (k: Klv) => new TextDecoder('latin1').decode(k.data).replace(/\0+$/, '')

/** GPSU "yymmddhhmmss.sss" (UTC) → epoch ms */
export function gpsuToMs(s: string): number {
  const m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}(?:\.\d+)?)/)
  if (!m) return NaN
  const sec = parseFloat(m[6])
  return Date.UTC(2000 + +m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0) + sec * 1000
}

/** Points from one GPMF payload (one gpmd sample) spanning [t0, t0 + dur). */
export function gpmfSamplePoints(payload: Uint8Array, t0: number, dur: number): TrackPoint[] {
  const out: TrackPoint[] = []
  const walk = (list: Klv[]) => {
    let scal: number[] = [1]
    let typeStr: string | undefined
    let gpsu = NaN
    let fix = -1
    for (const k of list) {
      if (k.children) { walk(k.children); continue }
      if (k.key === 'SCAL') scal = scalars(k)
      else if (k.key === 'TYPE') typeStr = text(k)
      else if (k.key === 'GPSU') gpsu = gpsuToMs(text(k))
      else if (k.key === 'GPSF') fix = scalars(k)[0]
      else if (k.key === 'GPS5' && fix !== 0) {
        const rs = rows(k)
        rs.forEach((r, i) => {
          const s = (j: number) => r[j] / (scal[j] ?? scal[0] ?? 1)
          const t = t0 + (dur * i) / rs.length
          const p: TrackPoint = { t, lat: s(0), lon: s(1), alt: s(2), speed: s(3) }
          if (Number.isFinite(gpsu)) p.time = gpsu + (t - t0) * 1000
          out.push(p)
        })
      } else if (k.key === 'GPS9') {
        const rs = rows(k, typeStr || 'lllllllSS')
        rs.forEach((r, i) => {
          const s = (j: number) => r[j] / (scal[j] ?? 1)
          if (r.length >= 9 && s(8) === 0) return // no fix for this point
          const t = t0 + (dur * i) / rs.length
          const p: TrackPoint = { t, lat: s(0), lon: s(1), alt: s(2), speed: s(3) }
          const days = s(5), secs = s(6)
          if (Number.isFinite(days) && days > 0) p.time = Date.UTC(2000, 0, 1) + days * 86400000 + secs * 1000
          out.push(p)
        })
      }
    }
  }
  walk(parseKlv(payload))
  return out
}

export async function extractGpmf(src: ByteSource, moov: MoovInfo): Promise<TrackPoint[] | null> {
  const trak = moov.traks.find((t) => t.format === 'gpmd')
  if (!trak || !trak.samples.length) return null
  const out: TrackPoint[] = []
  for (const s of trak.samples) {
    if (!s.size) continue
    const payload = await src.read(s.offset, s.size)
    if (payload.length < 8 || u32(payload, 0) === 0) continue
    out.push(...gpmfSamplePoints(payload, s.time, s.duration || 1))
  }
  return out
}
