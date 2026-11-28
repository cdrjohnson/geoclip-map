// EXIF / XMP reader for geotagged photos (JPEG, DJI JPG, HEIC/HEIF, DNG/TIFF) and a small EXIF writer
// used by "Save frame" to stamp GPS + heading into captured JPEGs. No dependencies.
import type { ByteSource } from './bytes'
import { children, listBoxes } from './mp4'

export interface PhotoMeta {
  lat?: number
  lon?: number
  /** metres above sea level (GPSAltitude, or DJI AbsoluteAltitude) */
  alt?: number
  /** degrees from north: GPSImgDirection, else DJI gimbal / flight yaw */
  heading?: number
  /** epoch ms */
  takenAt?: number
  /** true when takenAt came from a clock with no time-zone info (interpreted as box-local) */
  takenAtLocal?: boolean
  make?: string
  model?: string
  orientation?: number
  width?: number
  height?: number
  /** embedded JPEG preview (IFD1 thumbnail) */
  thumbnail?: Uint8Array
  format: 'jpeg' | 'heic' | 'tiff' | 'unknown'
}

export const PHOTO_EXT = /\.(jpe?g|heic|heif|dng|tiff?)$/i

// ---------- TIFF / IFD ----------
interface Tiff { b: Uint8Array; le: boolean }
const rd16 = (t: Tiff, o: number) => (t.le ? t.b[o] | (t.b[o + 1] << 8) : (t.b[o] << 8) | t.b[o + 1])
const rd32 = (t: Tiff, o: number) =>
  (t.le ? (t.b[o] | (t.b[o + 1] << 8) | (t.b[o + 2] << 16) | (t.b[o + 3] << 24)) : ((t.b[o] << 24) | (t.b[o + 1] << 16) | (t.b[o + 2] << 8) | t.b[o + 3])) >>> 0
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }

type Val = number | number[] | string | Uint8Array
function readIfd(t: Tiff, off: number): { tags: Map<number, Val>; next: number } {
  const tags = new Map<number, Val>()
  if (off <= 0 || off + 2 > t.b.length) return { tags, next: 0 }
  const n = rd16(t, off)
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12
    if (e + 12 > t.b.length) break
    const tag = rd16(t, e), type = rd16(t, e + 2), count = rd32(t, e + 4)
    const size = (TYPE_SIZE[type] ?? 0) * count
    if (!size || size > 1 << 24) continue
    const at = size <= 4 ? e + 8 : rd32(t, e + 8)
    if (at + size > t.b.length) continue
    tags.set(tag, readVal(t, type, count, at))
  }
  const nextAt = off + 2 + n * 12
  return { tags, next: nextAt + 4 <= t.b.length ? rd32(t, nextAt) : 0 }
}
function readVal(t: Tiff, type: number, count: number, at: number): Val {
  if (type === 2) return new TextDecoder('latin1').decode(t.b.subarray(at, at + count)).replace(/\0+$/, '').trim()
  if (type === 7 || type === 1 && count > 4) return t.b.subarray(at, at + count)
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    const o = at + i * (TYPE_SIZE[type] ?? 1)
    switch (type) {
      case 1: out.push(t.b[o]); break
      case 6: out.push((t.b[o] << 24) >> 24); break
      case 3: out.push(rd16(t, o)); break
      case 8: out.push((rd16(t, o) << 16) >> 16); break
      case 4: out.push(rd32(t, o)); break
      case 9: out.push(rd32(t, o) | 0); break
      case 5: { const d = rd32(t, o + 4); out.push(d ? rd32(t, o) / d : NaN); break }
      case 10: { const d = rd32(t, o + 4) | 0; out.push(d ? (rd32(t, o) | 0) / d : NaN); break }
      case 11: out.push(new DataView(t.b.buffer, t.b.byteOffset + o, 4).getFloat32(0, t.le)); break
      case 12: out.push(new DataView(t.b.buffer, t.b.byteOffset + o, 8).getFloat64(0, t.le)); break
    }
  }
  return count === 1 ? out[0] : out
}
const num = (v: Val | undefined): number | undefined => (typeof v === 'number' ? v : Array.isArray(v) ? v[0] : undefined)
const arr = (v: Val | undefined): number[] | undefined => (Array.isArray(v) ? v : typeof v === 'number' ? [v] : undefined)
const str = (v: Val | undefined): string | undefined => (typeof v === 'string' ? v : undefined)

function dms(v: Val | undefined, ref: string | undefined, neg: string): number | undefined {
  const a = arr(v)
  if (!a || !a.length || a.some((x) => !Number.isFinite(x))) return undefined
  const deg = (a[0] ?? 0) + (a[1] ?? 0) / 60 + (a[2] ?? 0) / 3600
  return (ref ?? '').toUpperCase().startsWith(neg) ? -deg : deg
}

/** "2026:11:26 17:42:05" (+ optional "+01:00", sub-seconds) → epoch ms. Without an offset, interpreted as local time. */
export function exifDate(s: string | undefined, offset?: string, subsec?: string): { ms: number; local: boolean } | undefined {
  const m = s?.match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!m || m[1] === '0000') return undefined
  const ms = subsec ? Math.round(Number('0.' + subsec.replace(/\D/g, '')) * 1000) || 0 : 0
  const o = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
  if (o) {
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms)
    const off = (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]) * 60_000
    return { ms: utc - off, local: false }
  }
  return { ms: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms).getTime(), local: true }
}

/** Parse a TIFF structure (EXIF payload, or a whole DNG/TIFF file). */
export function parseTiff(b: Uint8Array, meta: PhotoMeta): PhotoMeta {
  if (b.length < 8) return meta
  const le = b[0] === 0x49 && b[1] === 0x49
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return meta
  const t: Tiff = { b, le }
  if (rd16(t, 2) !== 42) return meta
  const ifd0 = readIfd(t, rd32(t, 4))
  meta.make ??= str(ifd0.tags.get(0x010f))
  meta.model ??= str(ifd0.tags.get(0x0110))
  meta.orientation ??= num(ifd0.tags.get(0x0112))
  const exifOff = num(ifd0.tags.get(0x8769))
  const gpsOff = num(ifd0.tags.get(0x8825))
  if (exifOff) {
    const ex = readIfd(t, exifOff).tags
    const d = exifDate(str(ex.get(0x9003)) ?? str(ex.get(0x9004)), str(ex.get(0x9011)) ?? str(ex.get(0x9010)), str(ex.get(0x9291)))
    if (d && meta.takenAt == null) { meta.takenAt = d.ms; meta.takenAtLocal = d.local }
    meta.width ??= num(ex.get(0xa002))
    meta.height ??= num(ex.get(0xa003))
  }
  if (meta.takenAt == null) {
    const d = exifDate(str(ifd0.tags.get(0x0132)))
    if (d) { meta.takenAt = d.ms; meta.takenAtLocal = d.local }
  }
  if (gpsOff) {
    const g = readIfd(t, gpsOff).tags
    const lat = dms(g.get(2), str(g.get(1)), 'S')
    const lon = dms(g.get(4), str(g.get(3)), 'W')
    if (lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)) {
      meta.lat = lat; meta.lon = lon
    }
    const alt = num(g.get(6))
    if (alt != null && Number.isFinite(alt)) meta.alt = num(g.get(5)) === 1 ? -alt : alt
    const dir = num(g.get(0x11))
    if (dir != null && Number.isFinite(dir)) meta.heading = ((dir % 360) + 360) % 360
    // GPS date + time are UTC: the best clock for matching against GPX tracks
    const ds = str(g.get(0x1d)), ts = arr(g.get(7))
    const dm = ds?.match(/^(\d{4}):(\d{2}):(\d{2})/)
    if (dm && ts && ts.length === 3 && ts.every(Number.isFinite)) {
      const utc = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], ts[0], ts[1], 0) + Math.round(ts[2] * 1000)
      if (meta.takenAt == null || meta.takenAtLocal) { meta.takenAt = utc; meta.takenAtLocal = false }
    }
  }
  if (ifd0.next) {
    const ifd1 = readIfd(t, ifd0.next).tags
    const off = num(ifd1.get(0x0201)), len = num(ifd1.get(0x0202))
    if (off && len && off + len <= b.length && b[off] === 0xff && b[off + 1] === 0xd8) meta.thumbnail = b.slice(off, off + len)
  }
  return meta
}

/** DJI / Adobe XMP: gimbal yaw, flight yaw, altitudes, and GPano-style lat/lon fallbacks. */
export function parseXmp(xml: string, meta: PhotoMeta): PhotoMeta {
  const get = (name: string) => {
    const m = xml.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`)) ?? xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))
    return m ? m[1] : undefined
  }
  const f = (name: string) => { const v = get(name); const n = v != null ? parseFloat(v) : NaN; return Number.isFinite(n) ? n : undefined }
  if (meta.heading == null) {
    const yaw = f('drone-dji:GimbalYawDegree') ?? f('drone-dji:FlightYawDegree') ?? f('Camera:Yaw')
    if (yaw != null) meta.heading = ((yaw % 360) + 360) % 360
  }
  if (meta.alt == null) meta.alt = f('drone-dji:AbsoluteAltitude')
  if (meta.lat == null || meta.lon == null) {
    const lat = f('drone-dji:GpsLatitude') ?? f('drone-dji:Latitude'), lon = f('drone-dji:GpsLongitude') ?? f('drone-dji:Longitude') ?? f('drone-dji:GpsLongtitude')
    if (lat != null && lon != null && !(lat === 0 && lon === 0)) { meta.lat = lat; meta.lon = lon }
  }
  return meta
}

const XMP_SIG = 'http://ns.adobe.com/xap/1.0/\0'
async function parseJpeg(src: ByteSource, meta: PhotoMeta) {
  let pos = 2
  const limit = Math.min(src.size, 16 * 1024 * 1024)
  while (pos + 4 <= limit) {
    const h = await src.read(pos, 4)
    if (h[0] !== 0xff) break
    const marker = h[1]
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { pos += 2; continue }
    if (marker === 0xff) { pos += 1; continue }
    if (marker === 0xda || marker === 0xd9) break // start of scan: no more metadata
    const len = (h[2] << 8) | h[3]
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const sof = await src.read(pos + 4, 5)
      meta.height ??= (sof[1] << 8) | sof[2]
      meta.width ??= (sof[3] << 8) | sof[4]
    }
    if (marker === 0xe1) {
      const seg = await src.read(pos + 4, len - 2)
      const head = new TextDecoder('latin1').decode(seg.subarray(0, 32))
      if (head.startsWith('Exif\0')) parseTiff(seg.subarray(6), meta)
      else if (head.startsWith(XMP_SIG.slice(0, 28))) parseXmp(new TextDecoder().decode(seg.subarray(XMP_SIG.length)), meta)
    }
    pos += 2 + len
  }
}

async function parseHeif(src: ByteSource, meta: PhotoMeta) {
  const top = await listBoxes(src, 0, Math.min(src.size, 64 * 1024 * 1024))
  const mb = top.find((b) => b.type === 'meta')
  if (!mb || mb.size > 16 * 1024 * 1024) return
  const buf = await src.read(mb.start, mb.size)
  const kids = children(buf, mb.headerSize + 4, buf.length)
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const items = new Map<number, string>()
  const iinf = kids.find((k) => k.type === 'iinf')
  if (iinf) {
    const v = buf[iinf.start + iinf.headerSize]
    const first = iinf.start + iinf.headerSize + 4 + (v === 0 ? 2 : 4)
    for (const e of children(buf, first, iinf.start + iinf.size)) {
      if (e.type !== 'infe') continue
      const ev = buf[e.start + e.headerSize]
      if (ev < 2) continue
      const p = e.start + e.headerSize + 4
      const id = ev === 2 ? dv.getUint16(p) : dv.getUint32(p)
      const tp = p + (ev === 2 ? 2 : 4) + 2
      const type = String.fromCharCode(buf[tp], buf[tp + 1], buf[tp + 2], buf[tp + 3])
      let label = type
      if (type === 'mime') {
        const rest = new TextDecoder().decode(buf.subarray(tp + 4, e.start + e.size))
        if (/rdf\+xml|xmp/i.test(rest)) label = 'xmp'
      }
      items.set(id, label)
    }
  }
  const iloc = kids.find((k) => k.type === 'iloc')
  if (!iloc) return
  let p = iloc.start + iloc.headerSize
  const v = buf[p]; p += 4
  const offSize = buf[p] >> 4, lenSize = buf[p] & 15, baseSize = buf[p + 1] >> 4, idxSize = v >= 1 ? buf[p + 1] & 15 : 0
  p += 2
  const rdN = (n: number) => { let x = 0; for (let i = 0; i < n; i++) x = x * 256 + buf[p + i]; p += n; return x }
  const count = v < 2 ? rdN(2) : rdN(4)
  for (let i = 0; i < count; i++) {
    const id = v < 2 ? rdN(2) : rdN(4)
    const method = v >= 1 ? rdN(2) & 15 : 0
    rdN(2)
    const base = rdN(baseSize)
    const extents = rdN(2)
    const ex: Array<[number, number]> = []
    for (let k = 0; k < extents; k++) { rdN(idxSize); const o = rdN(offSize); const l = rdN(lenSize); ex.push([base + o, l]) }
    const kind = items.get(id)
    if (method !== 0 || (kind !== 'Exif' && kind !== 'xmp') || !ex.length) continue
    const [o, l] = ex[0]
    if (l > 16 * 1024 * 1024) continue
    const data = await src.read(o, l)
    if (kind === 'Exif') {
      const hdr = ((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0
      parseTiff(data.subarray(4 + hdr), meta)
    } else parseXmp(new TextDecoder().decode(data), meta)
  }
}

/** Read photo metadata from a JPEG, HEIC/HEIF, DNG or TIFF file. */
export async function parsePhoto(src: ByteSource): Promise<PhotoMeta> {
  const head = await src.read(0, 16)
  const meta: PhotoMeta = { format: 'unknown' }
  if (head[0] === 0xff && head[1] === 0xd8) { meta.format = 'jpeg'; await parseJpeg(src, meta) }
  else if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) {
    meta.format = 'tiff'
    parseTiff(await src.read(0, Math.min(src.size, 32 * 1024 * 1024)), meta)
  } else if (String.fromCharCode(head[4], head[5], head[6], head[7]) === 'ftyp') { meta.format = 'heic'; await parseHeif(src, meta) }
  return meta
}

// ---------- writer ----------
export interface ExifWrite {
  /** GPS is written only when both lat and lon are given */
  lat?: number
  lon?: number
  alt?: number
  heading?: number
  /** epoch ms (written as UTC with OffsetTime +00:00, plus GPS date/time) */
  time?: number
  /** m/s */
  speed?: number
  software?: string
  description?: string
}

/** Build a big-endian EXIF APP1 segment (marker included). */
export function buildExifApp1(w: ExifWrite): Uint8Array {
  type Entry = { tag: number; type: number; count: number; data: Uint8Array }
  const be16 = (n: number) => new Uint8Array([(n >> 8) & 255, n & 255])
  const be32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
  const ascii = (tag: number, s: string): Entry => { const d = new TextEncoder().encode(s + '\0'); return { tag, type: 2, count: d.length, data: d } }
  const rationals = (tag: number, vals: Array<[number, number]>): Entry => {
    const d = new Uint8Array(vals.length * 8)
    vals.forEach(([n, den], i) => { d.set(be32(n), i * 8); d.set(be32(den), i * 8 + 4) })
    return { tag, type: 5, count: vals.length, data: d }
  }
  const long = (tag: number, v: number): Entry => ({ tag, type: 4, count: 1, data: be32(v) })
  const byte = (tag: number, v: number[]): Entry => ({ tag, type: 1, count: v.length, data: new Uint8Array(v) })
  const toDms = (v: number): Array<[number, number]> => {
    const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = Math.round((mf - m) * 60 * 10000)
    return [[d, 1], [m, 1], [s, 10000]]
  }
  const t = w.time != null ? new Date(w.time) : null
  const pad = (n: number, l = 2) => String(n).padStart(l, '0')
  const exifDateStr = t ? `${t.getUTCFullYear()}:${pad(t.getUTCMonth() + 1)}:${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}` : ''

  const ifd0: Entry[] = [ascii(0x010f, 'GeoClip Map'), ascii(0x0110, 'Video frame')]
  if (w.description) ifd0.push(ascii(0x010e, w.description))
  ifd0.push(ascii(0x0131, w.software ?? 'GeoClip Map'))
  if (t) ifd0.push(ascii(0x0132, exifDateStr))
  const exif: Entry[] = t ? [ascii(0x9003, exifDateStr), ascii(0x9011, '+00:00'), ascii(0x9291, pad(t.getUTCMilliseconds(), 3))] : []
  const hasPos = w.lat != null && w.lon != null && Number.isFinite(w.lat) && Number.isFinite(w.lon)
  const gps: Entry[] = hasPos ? [
    byte(0x0000, [2, 3, 0, 0]),
    ascii(0x0001, w.lat! < 0 ? 'S' : 'N'), rationals(0x0002, toDms(w.lat!)),
    ascii(0x0003, w.lon! < 0 ? 'W' : 'E'), rationals(0x0004, toDms(w.lon!)),
  ] : []
  if (hasPos && w.alt != null && Number.isFinite(w.alt)) gps.push(byte(0x0005, [w.alt < 0 ? 1 : 0]), rationals(0x0006, [[Math.round(Math.abs(w.alt) * 100), 100]]))
  if (hasPos && t) gps.push(rationals(0x0007, [[t.getUTCHours(), 1], [t.getUTCMinutes(), 1], [t.getUTCSeconds() * 1000 + t.getUTCMilliseconds(), 1000]]))
  if (hasPos && w.speed != null && Number.isFinite(w.speed)) gps.push(ascii(0x000c, 'K'), rationals(0x000d, [[Math.round(w.speed * 3.6 * 100), 100]]))
  if (hasPos && w.heading != null && Number.isFinite(w.heading)) gps.push(ascii(0x0010, 'T'), rationals(0x0011, [[Math.round((((w.heading % 360) + 360) % 360) * 100), 100]]))
  if (hasPos && t) gps.push(ascii(0x001d, `${t.getUTCFullYear()}:${pad(t.getUTCMonth() + 1)}:${pad(t.getUTCDate())}`))

  // layout: TIFF header(8) | IFD0 | Exif IFD | GPS IFD | data
  const ifdSize = (n: number) => 2 + n * 12 + 4
  const hasExif = exif.length > 0
  const off0 = 8
  const hasGps = gps.length > 0
  const n0b = ifd0.length + (hasExif ? 1 : 0) + (hasGps ? 1 : 0)
  const offExif2 = off0 + ifdSize(n0b)
  const offGps = offExif2 + (hasExif ? ifdSize(exif.length) : 0)
  let dataOff = offGps + (hasGps ? ifdSize(gps.length) : 0)
  if (hasExif) ifd0.push(long(0x8769, offExif2))
  if (hasGps) ifd0.push(long(0x8825, offGps))
  ifd0.sort((a, b) => a.tag - b.tag)
  const chunks: Uint8Array[] = [new Uint8Array([0x4d, 0x4d, 0, 42]), be32(off0)]
  const extra: Uint8Array[] = []
  const writeIfd = (entries: Entry[]) => {
    chunks.push(be16(entries.length))
    for (const e of entries) {
      chunks.push(be16(e.tag), be16(e.type), be32(e.count))
      if (e.data.length <= 4) { const v = new Uint8Array(4); v.set(e.data); chunks.push(v) }
      else {
        chunks.push(be32(dataOff))
        const d = e.data.length % 2 ? new Uint8Array([...e.data, 0]) : e.data
        extra.push(d); dataOff += d.length
      }
    }
    chunks.push(be32(0))
  }
  writeIfd(ifd0)
  if (hasExif) writeIfd(exif)
  if (hasGps) writeIfd(gps)
  const tiff = concat([...chunks, ...extra])
  const payload = concat([new TextEncoder().encode('Exif\0\0'), tiff])
  return concat([new Uint8Array([0xff, 0xe1]), be16(payload.length + 2), payload])
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/** Insert (or replace) the EXIF block of a JPEG. Keeps a leading JFIF APP0 first. */
export function writeJpegExif(jpeg: Uint8Array, w: ExifWrite): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG')
  const segs: Uint8Array[] = []
  let pos = 2
  let insertAt = 0
  while (pos + 4 <= jpeg.length && jpeg[pos] === 0xff) {
    const m = jpeg[pos + 1]
    if (m === 0xda) break
    const len = (jpeg[pos + 2] << 8) | jpeg[pos + 3]
    const seg = jpeg.subarray(pos, pos + 2 + len)
    const isExif = m === 0xe1 && String.fromCharCode(...seg.subarray(4, 8)) === 'Exif'
    if (!isExif) { segs.push(seg); if (m === 0xe0 && segs.length === 1) insertAt = 1 }
    pos += 2 + len
  }
  segs.splice(insertAt, 0, buildExifApp1(w))
  return concat([jpeg.subarray(0, 2), ...segs, jpeg.subarray(pos)])
}
