import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { bufferSource } from '../src/telemetry/bytes'
import { buildExifApp1, exifDate, parsePhoto, parseXmp, writeJpegExif } from '../src/telemetry/exif'
import { frameFileName, matchPhotosToTrack, positionAtAbsoluteTime, suggestClockOffset } from '../src/photos'
import type { TrackPoint } from '../src/types'
import { box, bytes, str, u32be } from './helpers/mp4'

const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)))

describe('EXIF reader', () => {
  it('reads GPS, altitude, direction and a zoned timestamp from a JPEG written by another tool (Pillow)', async () => {
    const m = await parsePhoto(bufferSource(fx('pillow-gps.jpg'), 'DJI_0001.JPG'))
    expect(m.format).toBe('jpeg')
    expect(m.lat).toBeCloseTo(32 + 18 / 60 + 30.96 / 3600, 6)
    expect(m.lon).toBeCloseTo(-(110 + 49 / 60 + 0.84 / 3600), 6)
    expect(m.alt).toBeCloseTo(812.4, 3)
    expect(m.heading).toBeCloseTo(123.5, 3)
    expect(m.make).toBe('DJI')
    expect(m.takenAt).toBe(Date.UTC(2026, 10, 26, 17, 42, 5))
    expect(m.takenAtLocal).toBe(false)
    expect([m.width, m.height]).toEqual([64, 48])
  })
  it('returns no position for a photo without GPS', async () => {
    const m = await parsePhoto(bufferSource(fx('pillow-nogps.jpg')))
    expect(m.lat).toBeUndefined()
    expect(m.format).toBe('jpeg')
  })
  it('falls back to DJI XMP gimbal yaw and absolute altitude', () => {
    const m = parseXmp('<rdf:Description drone-dji:AbsoluteAltitude="+905.12" drone-dji:GimbalYawDegree="-45.3" drone-dji:FlightYawDegree="10"/>', { format: 'jpeg' })
    expect(m.heading).toBeCloseTo(314.7, 3)
    expect(m.alt).toBeCloseTo(905.12, 3)
  })
  it('reads DJI XMP embedded in a JPEG APP1', async () => {
    const xmp = str('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:Description drone-dji:GimbalYawDegree="88.5" drone-dji:AbsoluteAltitude="700.0"/></x:xmpmeta>')
    const app1 = bytes(new Uint8Array([0xff, 0xe1, (xmp.length + 2) >> 8, (xmp.length + 2) & 255]), xmp)
    const jpeg = writeJpegExif(bytes(new Uint8Array([0xff, 0xd8]), app1, new Uint8Array([0xff, 0xd9])), { lat: 32.1, lon: -110.9 })
    const m = await parsePhoto(bufferSource(jpeg))
    expect(m.lat).toBeCloseTo(32.1, 5)
    expect(m.heading).toBeCloseTo(88.5, 3)
    expect(m.alt).toBe(700)
  })
  it('reads a little-endian TIFF / DNG with GPS in IFD0', async () => {
    // II*\0, IFD0 at 8 with one entry: GPS IFD pointer → GPS IFD with LatRef, Lat, LonRef, Lon
    const b = new Uint8Array(200); const dv = new DataView(b.buffer)
    b.set([0x49, 0x49, 42, 0]); dv.setUint32(4, 8, true)
    dv.setUint16(8, 1, true); dv.setUint16(10, 0x8825, true); dv.setUint16(12, 4, true); dv.setUint32(14, 1, true); dv.setUint32(18, 26, true); dv.setUint32(22, 0, true)
    let p = 26; dv.setUint16(p, 4, true); p += 2
    const ent = (tag: number, type: number, count: number, val: number) => { dv.setUint16(p, tag, true); dv.setUint16(p + 2, type, true); dv.setUint32(p + 4, count, true); dv.setUint32(p + 8, val, true); p += 12 }
    ent(1, 2, 2, 'S'.charCodeAt(0)); ent(2, 5, 3, 100); ent(3, 2, 2, 'E'.charCodeAt(0)); ent(4, 5, 3, 124)
    const rat = (o: number, vals: number[]) => vals.forEach((v, i) => { dv.setUint32(o + i * 8, v, true); dv.setUint32(o + i * 8 + 4, 1, true) })
    rat(100, [33, 52, 0]); rat(124, [151, 12, 36])
    const m = await parsePhoto(bufferSource(b, 'IMG_0001.DNG'))
    expect(m.format).toBe('tiff')
    expect(m.lat).toBeCloseTo(-33.866667, 5)
    expect(m.lon).toBeCloseTo(151.21, 5)
  })
  it('reads the Exif item from a HEIC (iinf + iloc)', async () => {
    const tiff = buildExifApp1({ lat: 47.6, lon: -122.3, alt: 50, heading: 270, time: Date.UTC(2026, 10, 1, 12, 0, 0) }).subarray(10) // strip FFE1 len "Exif\0\0"
    const exifItem = bytes(u32be(0), tiff)
    const ftyp = box('ftyp', str('heic'), u32be(0), str('mif1heic'))
    const infe = (id: number, type: string) => box('infe', new Uint8Array([2, 0, 0, 0]), new Uint8Array([id >> 8, id & 255, 0, 0]), str(type), str('\0'))
    const iinf = box('iinf', new Uint8Array([0, 0, 0, 0]), new Uint8Array([0, 2]), infe(1, 'hvc1'), infe(2, 'Exif'))
    const ilocFor = (dataOff: number) => box('iloc', new Uint8Array([1, 0, 0, 0]), new Uint8Array([0x44, 0x00]), new Uint8Array([0, 1]),
      new Uint8Array([0, 2, 0, 0, 0, 0, 0, 1]), u32be(dataOff, exifItem.length))
    const meta = (off: number) => box('meta', new Uint8Array([0, 0, 0, 0]), box('hdlr', new Uint8Array(4), u32be(0), str('pict'), new Uint8Array(12), str('\0')), iinf, ilocFor(off))
    const metaLen = meta(0).length
    const dataOff = ftyp.length + metaLen + 8
    const file = bytes(ftyp, meta(dataOff), box('mdat', exifItem))
    const m = await parsePhoto(bufferSource(file, 'IMG_1234.HEIC'))
    expect(m.format).toBe('heic')
    expect(m.lat).toBeCloseTo(47.6, 5)
    expect(m.lon).toBeCloseTo(-122.3, 5)
    expect(m.heading).toBe(270)
    expect(m.takenAt).toBe(Date.UTC(2026, 10, 1, 12, 0, 0))
  })
  it('parses EXIF dates with and without an offset', () => {
    expect(exifDate('2026:11:26 10:42:05', '-07:00')).toEqual({ ms: Date.UTC(2026, 10, 26, 17, 42, 5), local: false })
    expect(exifDate('2026:11:26 10:42:05')!.local).toBe(true)
    expect(exifDate('0000:00:00 00:00:00')).toBeUndefined()
  })
})

describe('Save frame EXIF writer', () => {
  it('round-trips GPS, altitude, heading, speed and UTC time', async () => {
    const t = Date.UTC(2026, 10, 22, 9, 14, 3, 250)
    const jpeg = writeJpegExif(fx('pillow-nogps.jpg'), { lat: 32.308612, lon: -110.816901, alt: 851.25, heading: 359.5, speed: 12.5, time: t, description: 'GX010042.MP4 @ 0:03.2' })
    const m = await parsePhoto(bufferSource(jpeg))
    expect(m.lat).toBeCloseTo(32.308612, 6)
    expect(m.lon).toBeCloseTo(-110.816901, 6)
    expect(m.alt).toBeCloseTo(851.25, 2)
    expect(m.heading).toBeCloseTo(359.5, 2)
    expect(m.takenAt).toBe(t)
    expect(m.make).toBe('GeoClip Map')
    expect([m.width, m.height]).toEqual([64, 48])
  })
  it('replaces an existing EXIF block instead of stacking two', async () => {
    const once = writeJpegExif(fx('pillow-gps.jpg'), { lat: 1.5, lon: 2.5 })
    const s = new TextDecoder('latin1').decode(once)
    expect(s.split('Exif\0\0').length - 1).toBe(1)
    expect((await parsePhoto(bufferSource(once))).lat).toBeCloseTo(1.5, 6)
    expect(once[2]).toBe(0xff); expect(once[3]).toBe(0xe0) // JFIF stays first
  })
  it('names frame files after the clip and time', () => {
    expect(frameFileName('C:\\v\\GX010042.MP4', 63.21)).toBe('GX010042_frame_01m03.2s.jpg')
  })
})

describe('placing photos by GPX time', () => {
  const t0 = Date.UTC(2026, 10, 26, 17, 0, 0)
  const track: TrackPoint[] = [0, 10, 20].map((s, i) => ({ t: s, lat: 32 + i * 0.001, lon: -110, alt: 100 + i * 10, heading: 0, time: t0 + s * 1000 }))
  it('interpolates the position at the photo time', () => {
    const f = positionAtAbsoluteTime(track, t0 + 5000)!
    expect(f.lat).toBeCloseTo(32.0005, 6)
    expect(f.alt).toBe(105)
  })
  it('rejects photos far outside the track', () => {
    expect(positionAtAbsoluteTime(track, t0 + 3_600_000)).toBeNull()
    expect(positionAtAbsoluteTime(track, t0 + 20_000 + 30_000)).not.toBeNull()
  })
  it('matches a batch and reports the unmatched ones', () => {
    const r = matchPhotosToTrack([{ id: 'a', takenAt: t0 + 15_000 }, { id: 'b' }, { id: 'c', takenAt: t0 - 7_200_000 }], track)
    expect(r.matched.map((m) => m.photo.id)).toEqual(['a'])
    expect(r.unmatched.map((p) => p.id)).toEqual(['b', 'c'])
    expect(matchPhotosToTrack([{ id: 'c', takenAt: t0 - 7_200_000 + 5000 }], track, 7_200_000).matched).toHaveLength(1)
  })
  it('suggests a whole-hour clock correction for local-time cameras', () => {
    expect(suggestClockOffset([t0 - 7 * 3_600_000 + 5000, t0 - 7 * 3_600_000 + 12_000], track)).toBe(7 * 3_600_000)
    expect(suggestClockOffset([t0 + 1000], track)).toBe(0)
  })
})

describe('EXIF writer without GPS', () => {
  it('writes only the time when no position is given (photo stays unplaced)', async () => {
    const t = Date.UTC(2026, 10, 26, 17, 0, 12)
    const m = await parsePhoto(bufferSource(writeJpegExif(fx('pillow-nogps.jpg'), { time: t })))
    expect(m.lat).toBeUndefined()
    expect(m.takenAt).toBe(t)
  })
})
