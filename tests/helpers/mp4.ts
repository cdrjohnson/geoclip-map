// Minimal MP4 writer used only by tests: builds files with a GoPro gpmd track and/or a Novatek `gps ` index.
const enc = new TextEncoder()
export function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const len = 8 + parts.reduce((a, p) => a + p.length, 0)
  const out = new Uint8Array(len)
  new DataView(out.buffer).setUint32(0, len)
  out.set(enc.encode(type), 4)
  let o = 8
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
export const u32be = (...v: number[]) => { const b = new Uint8Array(v.length * 4); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setUint32(i * 4, x >>> 0)); return b }
export const bytes = (...parts: Uint8Array[]) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length } return o }
export const str = (s: string) => enc.encode(s)

/** GPMF KLV. type '\0' for nested. */
export function klv(key: string, type: string, structSize: number, repeat: number, data: Uint8Array): Uint8Array {
  const pad = (4 - (data.length % 4)) % 4
  const h = new Uint8Array(8)
  h.set(enc.encode(key), 0)
  h[4] = type === '\0' ? 0 : type.charCodeAt(0)
  h[5] = structSize
  new DataView(h.buffer).setUint16(6, repeat)
  return bytes(h, data, new Uint8Array(pad))
}
export function i32be(...v: number[]) { const b = new Uint8Array(v.length * 4); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setInt32(i * 4, Math.round(x))); return b }

/** Proper nested KLV (structSize 1, repeat = byte length). */
export function nest(key: string, inner: Uint8Array) { return klv(key, '\0', 1, inner.length, inner) }

export function gps5PayloadNested(fixes: Array<[number, number, number, number]>, gpsu: string, fix = 3): Uint8Array {
  const scal = i32be(10000000, 10000000, 1000, 1000, 100)
  const rows = bytes(...fixes.map(([la, lo, al, sp]) => i32be(la * 1e7, lo * 1e7, al * 1000, sp * 1000, sp * 100)))
  const strm = bytes(
    klv('STNM', 'c', 1, 3, str('GPS')),
    klv('GPSF', 'L', 4, 1, u32be(fix)),
    klv('GPSU', 'U', 16, 1, str(gpsu)),
    klv('SCAL', 'l', 4, 5, scal),
    klv('GPS5', 'l', 20, fixes.length, rows),
  )
  return nest('DEVC', nest('STRM', strm))
}

function fullBox(type: string, version: number, ...parts: Uint8Array[]) { return box(type, new Uint8Array([version, 0, 0, 0]), ...parts) }

export interface BuildOpts {
  gpmdSamples?: Uint8Array[]
  sampleDuration?: number // in timescale units
  timescale?: number
  durationSec?: number
  createdAtMs?: number
  novatekBlocks?: Uint8Array[]
  /** put Novatek blocks in mdat without a `gps ` index (forces the scan path) */
  novatekNoIndex?: boolean
  extraMdat?: Uint8Array
}

/** Layout: ftyp | mdat(samples…) | moov */
export function buildMp4(o: BuildOpts): Uint8Array {
  const ftyp = box('ftyp', str('isom'), u32be(0x200), str('isommp41'))
  const samples = o.gpmdSamples ?? []
  const blocks = o.novatekBlocks ?? []
  const mdatPayload = bytes(...samples, ...blocks, o.extraMdat ?? new Uint8Array(0))
  const mdat = box('mdat', mdatPayload)
  const mdatData = ftyp.length + 8
  const ts = o.timescale ?? 1000
  const durSec = o.durationSec ?? 10
  const created = o.createdAtMs ? Math.round(o.createdAtMs / 1000) + 2082844800 : 0
  const mvhd = fullBox('mvhd', 0, u32be(created, created, ts, Math.round(durSec * ts)), new Uint8Array(80))
  const traks: Uint8Array[] = []
  if (samples.length) {
    let off = mdatData
    const offsets = samples.map((s) => { const r = off; off += s.length; return r })
    const sd = o.sampleDuration ?? ts
    const stbl = box('stbl',
      fullBox('stsd', 0, u32be(1), box('gpmd', new Uint8Array(8))),
      fullBox('stts', 0, u32be(1, samples.length, sd)),
      fullBox('stsc', 0, u32be(1, 1, 1, 1)),
      fullBox('stsz', 0, u32be(0, samples.length, ...samples.map((s) => s.length))),
      fullBox('stco', 0, u32be(samples.length, ...offsets)),
    )
    const mdia = box('mdia',
      fullBox('mdhd', 0, u32be(created, created, ts, samples.length * sd), new Uint8Array(4)),
      fullBox('hdlr', 0, u32be(0), str('meta'), new Uint8Array(12), str('GoPro MET\0')),
      box('minf', stbl),
    )
    traks.push(box('trak', fullBox('tkhd', 0, new Uint8Array(80)), mdia))
  }
  const moovParts = [mvhd, ...traks]
  if (blocks.length && !o.novatekNoIndex) {
    let off = mdatData + samples.reduce((a, s) => a + s.length, 0)
    const idx = blocks.map((b) => { const r = u32be(off, b.length); off += b.length; return r })
    moovParts.push(box('gps ', u32be(0x101, blocks.length), ...idx))
  }
  return bytes(ftyp, mdat, box('moov', ...moovParts))
}

/** Novatek `free`/"GPS " record. lat/lon in NMEA ddmm.mmmm, speed knots. */
export function novatekBlock(t: { y: number; mo: number; d: number; h: number; mi: number; s: number }, lat: number, lon: number, kn: number, brg: number, active = 'A'): Uint8Array {
  const b = new Uint8Array(16 + 44 + 4)
  const dv = new DataView(b.buffer)
  dv.setUint32(0, b.length)
  b.set(str('free'), 4); b.set(str('GPS '), 8)
  const toNmea = (v: number) => { const a = Math.abs(v); const d = Math.floor(a); return d * 100 + (a - d) * 60 }
  const o = 16
  ;[t.h, t.mi, t.s, t.y - 2000, t.mo, t.d].forEach((v, i) => dv.setUint32(o + i * 4, v, true))
  b[o + 24] = active.charCodeAt(0)
  b[o + 25] = (lat >= 0 ? 'N' : 'S').charCodeAt(0)
  b[o + 26] = (lon >= 0 ? 'E' : 'W').charCodeAt(0)
  dv.setFloat32(o + 28, toNmea(lat), true)
  dv.setFloat32(o + 32, toNmea(lon), true)
  dv.setFloat32(o + 36, kn, true)
  dv.setFloat32(o + 40, brg, true)
  return b
}
