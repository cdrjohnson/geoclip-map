import { type ByteSource, fourcc, u32, u64 } from './bytes'

export interface Box { type: string; start: number; headerSize: number; size: number }

/** Top-level (or ranged) box scan reading only headers. */
export async function listBoxes(src: ByteSource, start = 0, end = src.size): Promise<Box[]> {
  const out: Box[] = []
  let pos = start
  while (pos + 8 <= end) {
    const h = await src.read(pos, 16)
    if (h.length < 8) break
    let size = u32(h, 0)
    const type = fourcc(h, 4)
    let headerSize = 8
    if (size === 1) { if (h.length < 16) break; size = u64(h, 8); headerSize = 16 }
    else if (size === 0) size = end - pos
    if (size < headerSize || !/^[\x20-\x7e]{4}$/.test(type)) break
    out.push({ type, start: pos, headerSize, size })
    pos += size
  }
  return out
}

/** In-memory child box iteration. */
export function children(buf: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = []
  let pos = start
  while (pos + 8 <= end) {
    let size = u32(buf, pos)
    const type = fourcc(buf, pos + 4)
    let headerSize = 8
    if (size === 1) { size = u64(buf, pos + 8); headerSize = 16 }
    else if (size === 0) size = end - pos
    if (size < headerSize || pos + size > end) break
    out.push({ type, start: pos, headerSize, size })
    pos += size
  }
  return out
}

const child = (buf: Uint8Array, b: Box, type: string) => children(buf, b.start + b.headerSize, b.start + b.size).find((c) => c.type === type)
const path = (buf: Uint8Array, b: Box | undefined, ...types: string[]) => {
  let cur = b
  for (const t of types) { if (!cur) return undefined; cur = child(buf, cur, t) }
  return cur
}

export interface Sample { offset: number; size: number; time: number; duration: number }
export interface TrakInfo { handler: string; format: string; timescale: number; samples: Sample[] }
export interface MoovInfo {
  duration: number
  /** epoch ms (from mvhd creation_time), when set */
  createdAt?: number
  traks: TrakInfo[]
  /** Novatek 'gps ' index entries [offset,size] */
  novatekIndex: Array<[number, number]>
}

const MAC_EPOCH = 2082844800

function sampleTable(buf: Uint8Array, stbl: Box, timescale: number): Sample[] {
  const body = (b?: Box) => (b ? b.start + b.headerSize : -1)
  const stsz = child(buf, stbl, 'stsz'), stco = child(buf, stbl, 'stco'), co64 = child(buf, stbl, 'co64')
  const stsc = child(buf, stbl, 'stsc'), stts = child(buf, stbl, 'stts')
  if (!stsz || !(stco || co64) || !stsc) return []
  let p = body(stsz) + 4
  const fixed = u32(buf, p), count = u32(buf, p + 4)
  p += 8
  const sizes: number[] = []
  for (let i = 0; i < count; i++) sizes.push(fixed || u32(buf, p + i * 4))
  const chunkOffsets: number[] = []
  if (stco) { const q = body(stco) + 4; const n = u32(buf, q); for (let i = 0; i < n; i++) chunkOffsets.push(u32(buf, q + 4 + i * 4)) }
  else { const q = body(co64!) + 4; const n = u32(buf, q); for (let i = 0; i < n; i++) chunkOffsets.push(u64(buf, q + 4 + i * 8)) }
  const sc: Array<{ first: number; per: number }> = []
  { const q = body(stsc) + 4; const n = u32(buf, q); for (let i = 0; i < n; i++) sc.push({ first: u32(buf, q + 4 + i * 12), per: u32(buf, q + 8 + i * 12) }) }
  const durs: number[] = []
  if (stts) {
    const q = body(stts) + 4; const n = u32(buf, q)
    for (let i = 0; i < n && durs.length < count; i++) {
      const c = u32(buf, q + 4 + i * 8), d = u32(buf, q + 8 + i * 8)
      for (let k = 0; k < c && durs.length < count; k++) durs.push(d)
    }
  }
  const samples: Sample[] = []
  let s = 0, time = 0
  for (let ci = 0; ci < chunkOffsets.length && s < count; ci++) {
    const chunkNo = ci + 1
    let per = 0
    for (const e of sc) if (e.first <= chunkNo) per = e.per; else break
    let off = chunkOffsets[ci]
    for (let k = 0; k < per && s < count; k++, s++) {
      const d = (durs[s] ?? durs[durs.length - 1] ?? 0) / (timescale || 1)
      samples.push({ offset: off, size: sizes[s], time, duration: d })
      off += sizes[s]
      time += d
    }
  }
  return samples
}

export async function readMoov(src: ByteSource): Promise<MoovInfo | null> {
  const top = await listBoxes(src)
  const moov = top.find((b) => b.type === 'moov')
  if (!moov || moov.size > 512 * 1024 * 1024) return null
  const buf = await src.read(moov.start, moov.size)
  const root: Box = { type: 'moov', start: 0, headerSize: moov.headerSize, size: moov.size }
  const info: MoovInfo = { duration: 0, traks: [], novatekIndex: [] }
  for (const c of children(buf, root.headerSize, root.size)) {
    if (c.type === 'mvhd') {
      const o = c.start + c.headerSize
      const v = buf[o]
      const created = v === 1 ? u64(buf, o + 4) : u32(buf, o + 4)
      const ts = v === 1 ? u32(buf, o + 20) : u32(buf, o + 12)
      const dur = v === 1 ? u64(buf, o + 24) : u32(buf, o + 16)
      info.duration = ts ? dur / ts : 0
      if (created > MAC_EPOCH) info.createdAt = (created - MAC_EPOCH) * 1000
    } else if (c.type === 'trak') {
      const mdhd = path(buf, c, 'mdia', 'mdhd')
      const hdlr = path(buf, c, 'mdia', 'hdlr')
      const stbl = path(buf, c, 'mdia', 'minf', 'stbl')
      if (!mdhd || !hdlr || !stbl) continue
      const mo = mdhd.start + mdhd.headerSize
      const timescale = buf[mo] === 1 ? u32(buf, mo + 20) : u32(buf, mo + 12)
      const handler = fourcc(buf, hdlr.start + hdlr.headerSize + 8)
      const stsd = child(buf, stbl, 'stsd')
      const format = stsd ? fourcc(buf, stsd.start + stsd.headerSize + 12) : ''
      info.traks.push({ handler, format, timescale, samples: [] })
      if (format === 'gpmd' || handler === 'meta' || format === 'camm') {
        info.traks[info.traks.length - 1].samples = sampleTable(buf, stbl, timescale)
      }
    } else if (c.type === 'gps ') {
      // Novatek: [8-byte header][version u32][count? u32] then (offset u32, size u32) pairs
      for (let p = c.start + c.headerSize + 8; p + 8 <= c.start + c.size; p += 8) {
        const off = u32(buf, p), size = u32(buf, p + 4)
        if (off && size) info.novatekIndex.push([off, size])
      }
    }
  }
  return info
}
