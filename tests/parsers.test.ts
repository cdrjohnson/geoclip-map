import { describe, expect, it } from 'vitest'
import { bufferSource } from '../src/telemetry/bytes'
import { parseDjiSrt } from '../src/telemetry/srt'
import { parseGpx } from '../src/telemetry/gpx'
import { parseNmea } from '../src/telemetry/nmea'
import { gpsuToMs, gpmfSamplePoints } from '../src/telemetry/gpmf'
import { parseNovatekBlock, scanEmbeddedGps } from '../src/telemetry/novatek'
import { readMoov } from '../src/telemetry/mp4'
import { alignAbsolute, detectTelemetry, guessTypeFromName, matchSidecars } from '../src/telemetry/detect'
import { bearing, finalizeTrack, haversine, nmeaToDeg, trackDistance } from '../src/telemetry/geo'
import { buildMp4, bytes, gps5PayloadNested, novatekBlock, str } from './helpers/mp4'

const SRT_NEW = `1
00:00:00,000 --> 00:00:00,033
<font size="28">FrameCnt: 1, DiffTime: 33ms
2026-11-15 14:06:00.000
[iso: 100] [shutter: 1/500.0] [fnum: 2.8] [ev: 0] [latitude: 32.309800] [longitude: -110.822800] [rel_alt: 12.300 abs_alt: 812.400] [ct: 5500] </font>

2
00:00:01,000 --> 00:00:01,033
<font size="28">FrameCnt: 31, DiffTime: 33ms
2026-11-15 14:06:01.000
[iso: 100] [latitude: 32.309900] [longitude: -110.822700] [rel_alt: 13.000 abs_alt: 813.100] </font>

3
00:00:02,000 --> 00:00:02,033
<font size="28">FrameCnt: 61
2026-11-15 14:06:02.000
[latitude: 0.000000] [longitude: 0.000000] [rel_alt: 13.5 abs_alt: 813.6] </font>
`
const SRT_OLD = `1\r\n00:00:00,000 --> 00:00:01,000\r\nHOME(-110.8123,32.3123) 2017.08.05 14:11:51\r\nGPS(-110.8125,32.3125,19) BAROMETER:12.3\r\nISO:100 Shutter:60 EV:0 Fnum:2.2\r\n\r\n2\r\n00:00:01,000 --> 00:00:02,000\r\nHOME(-110.8123,32.3123) 2017.08.05 14:11:52\r\nGPS(-110.8127,32.3127,19) BAROMETER:14.0\r\n`
const SRT_SPARK = `1
00:00:00,000 --> 00:00:01,000
F/2.8, SS 100, ISO 100, EV 0, GPS (-110.8000, 32.3000, 19), D 12.3m, H 10.2m, H.S 2.30m/s, V.S 0.00m/s

2
00:00:01,000 --> 00:00:02,000
F/2.8, SS 100, ISO 100, EV 0, GPS (-110.8001, 32.3001, 19), D 14.0m, H 11.0m, H.S 2.50m/s, V.S 0.00m/s
`

describe('DJI SRT', () => {
  it('parses the bracket format, skips 0,0 fixes and reads wall-clock time', () => {
    const r = parseDjiSrt(SRT_NEW)
    const pts = finalizeTrack(r.points)
    expect(pts).toHaveLength(2)
    expect(pts[0]).toMatchObject({ t: 0, lat: 32.3098, lon: -110.8228, alt: 812.4 })
    expect(pts[1].t).toBe(1)
    expect(r.startTime).toBe(new Date(2026, 10, 15, 14, 6, 0).getTime())
  })
  it('parses the older GPS(lon,lat,alt) format with CRLF line endings', () => {
    const r = parseDjiSrt(SRT_OLD)
    expect(r.points).toHaveLength(2)
    expect(r.points[0]).toMatchObject({ lat: 32.3125, lon: -110.8125, alt: 19 })
  })
  it('parses the Spark / Mavic Air comma format including horizontal speed', () => {
    const r = parseDjiSrt(SRT_SPARK)
    expect(r.points).toHaveLength(2)
    expect(r.points[1]).toMatchObject({ t: 1, lat: 32.3001, lon: -110.8001, speed: 2.5 })
  })
})

describe('GPX', () => {
  const gpx = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
    <trkpt lat="32.2365" lon="-110.9440"><ele>748</ele><time>2026-11-26T17:42:00Z</time></trkpt>
    <trkpt lon="-110.9430" lat="32.2365"><ele>749.5</ele><time>2026-11-26T17:42:05Z</time><extensions><speed>13.4</speed></extensions></trkpt>
    <trkpt lat="32.2366" lon="-110.9420"/>
  </trkseg></trk></gpx>`
  it('reads lat/lon in any attribute order, elevation, time and speed', () => {
    const p = parseGpx(gpx)
    expect(p).toHaveLength(3)
    expect(p[0]).toMatchObject({ lat: 32.2365, lon: -110.944, alt: 748, time: Date.parse('2026-11-26T17:42:00Z') })
    expect(p[1]).toMatchObject({ lon: -110.943, speed: 13.4 })
    expect(p[2].time).toBeUndefined()
  })
})

function nmeaLine(body: string) {
  let c = 0
  for (const ch of body) c ^= ch.charCodeAt(0)
  return `$${body}*${c.toString(16).toUpperCase().padStart(2, '0')}`
}

describe('NMEA', () => {
  const log = [
    nmeaLine('GPGGA,174200.00,3214.190,N,11056.640,W,1,08,0.9,748.0,M,-27.0,M,,'),
    nmeaLine('GPRMC,174200.00,A,3214.190,N,11056.640,W,26.0,90.0,261126,,,A'),
    nmeaLine('GPRMC,174201.00,V,3214.190,N,11056.640,W,0,0,261126,,,N'),
    nmeaLine('GNRMC,174202.00,A,3214.190,N,11056.600,W,27.0,91.0,261126,,,A'),
    '$GPRMC,174203.00,A,3214.190,N,11056.580,W,27.0,91.0,261126,,,A*00', // bad checksum
  ].join('\r\n')
  it('reads RMC fixes with date, speed and course, GGA altitude, and rejects void / bad-checksum lines', () => {
    const p = parseNmea(log)
    expect(p).toHaveLength(2)
    expect(p[0].time).toBe(Date.UTC(2026, 10, 26, 17, 42, 0))
    expect(p[0].lat).toBeCloseTo(32.23650, 5)
    expect(p[0].lon).toBeCloseTo(-110.944, 5)
    expect(p[0].alt).toBe(748)
    expect(p[0].speed).toBeCloseTo(26 * 0.514444, 4)
    expect(p[1].heading).toBe(91)
  })
  it('converts ddmm.mmmm', () => {
    expect(nmeaToDeg(3214.19, 'N')).toBeCloseTo(32.23650, 5)
    expect(nmeaToDeg(11056.64, 'W')).toBeCloseTo(-110.944, 5)
  })
})

describe('GoPro GPMF', () => {
  it('parses GPSU time', () => {
    expect(gpsuToMs('261122091400.500')).toBe(Date.UTC(2026, 10, 22, 9, 14, 0, 500))
  })
  it('decodes GPS5 with SCAL and spreads fixes over the sample', () => {
    const payload = gps5PayloadNested([[32.3086, -110.8169, 850, 10], [32.3087, -110.8168, 851, 11]], '261122091400.000')
    const pts = gpmfSamplePoints(payload, 5, 1)
    expect(pts).toHaveLength(2)
    expect(pts[0]).toMatchObject({ t: 5 })
    expect(pts[0].lat).toBeCloseTo(32.3086, 6)
    expect(pts[0].lon).toBeCloseTo(-110.8169, 6)
    expect(pts[0].alt).toBeCloseTo(850, 3)
    expect(pts[0].speed).toBeCloseTo(10, 3)
    expect(pts[1].t).toBeCloseTo(5.5)
    expect(pts[0].time).toBe(Date.UTC(2026, 10, 22, 9, 14, 0))
  })
  it('skips GPS5 when there is no lock (GPSF = 0)', () => {
    expect(gpmfSamplePoints(gps5PayloadNested([[32.3, -110.8, 800, 1]], '261122091400.000', 0), 0, 1)).toHaveLength(0)
  })
  it('finds the gpmd track in an MP4 and builds a GoPro track', async () => {
    const samples = [0, 1, 2].map((s) => gps5PayloadNested([[32.3086 + s * 0.001, -110.8169, 850 + s, 10], [32.3091 + s * 0.001, -110.8169, 850 + s, 10]], `26112209140${s}.000`))
    const mp4 = buildMp4({ gpmdSamples: samples, timescale: 1000, sampleDuration: 1000, durationSec: 3, createdAtMs: Date.UTC(2026, 10, 22, 9, 14, 0) })
    const moov = await readMoov(bufferSource(mp4))
    expect(moov!.duration).toBe(3)
    expect(moov!.traks[0].format).toBe('gpmd')
    const r = await detectTelemetry({ video: bufferSource(mp4, 'GX010042.MP4'), scanBudget: 0 })
    expect(r.track.source).toBe('gopro-gpmf')
    expect(r.suggestedType).toBe('gopro')
    expect(r.track.points).toHaveLength(6)
    expect(r.track.points[2].t).toBe(1)
    expect(r.recordedAt).toBe(Date.UTC(2026, 10, 22, 9, 14, 0))
  })
})

describe('Novatek dashcam', () => {
  const at = (s: number) => ({ y: 2026, mo: 11, d: 26, h: 17, mi: 42, s })
  it('parses a GPS record', () => {
    const p = parseNovatekBlock(novatekBlock(at(0), 32.2365, -110.944, 26, 90))!
    expect(p.lat).toBeCloseTo(32.2365, 4)
    expect(p.lon).toBeCloseTo(-110.944, 4)
    expect(p.speed).toBeCloseTo(26 * 0.514444, 3)
    expect(p.heading).toBe(90)
    expect(p.time).toBe(Date.UTC(2026, 10, 26, 17, 42, 0))
  })
  it('ignores records without a fix', () => {
    expect(parseNovatekBlock(novatekBlock(at(0), 32.2, -110.9, 0, 0, 'V'))).toBeNull()
  })
  it('uses the moov `gps ` index', async () => {
    const blocks = [0, 1, 2, 3].map((s) => novatekBlock(at(s), 32.2365, -110.944 + s * 0.0002, 26, 90))
    const mp4 = buildMp4({ novatekBlocks: blocks, durationSec: 4 })
    const moov = await readMoov(bufferSource(mp4))
    expect(moov!.novatekIndex).toHaveLength(4)
    const r = await detectTelemetry({ video: bufferSource(mp4, '2026_1126_174200_001.MP4'), scanBudget: 0 })
    expect(r.track.source).toBe('novatek')
    expect(r.suggestedType).toBe('dashcam')
    expect(r.track.points.map((p) => p.t)).toEqual([0, 1, 2, 3])
    expect(r.recordedAt).toBe(Date.UTC(2026, 10, 26, 17, 42, 0))
  })
  it('falls back to scanning the file when there is no index', async () => {
    const blocks = [0, 1, 2].map((s) => novatekBlock(at(s), 32.2365, -110.944 + s * 0.0002, 26, 90))
    const mp4 = buildMp4({ novatekBlocks: blocks, novatekNoIndex: true, durationSec: 3 })
    const r = await scanEmbeddedGps(bufferSource(mp4))
    expect(r!.source).toBe('novatek')
    expect(r!.points).toHaveLength(3)
  })
  it('finds NMEA text embedded in a dashcam file', async () => {
    const nmea = [
      nmeaLine('GPRMC,174200.00,A,3214.190,N,11056.640,W,26.0,90.0,261126,,,A'),
      nmeaLine('GPRMC,174201.00,A,3214.190,N,11056.620,W,26.0,90.0,261126,,,A'),
      nmeaLine('GPRMC,174202.00,A,3214.190,N,11056.600,W,26.0,90.0,261126,,,A'),
    ].join('\n') + '\n'
    const mp4 = buildMp4({ extraMdat: bytes(new Uint8Array(1000), str(nmea), new Uint8Array(1000)), durationSec: 3 })
    const r = await detectTelemetry({ video: bufferSource(mp4, 'NORM0001.MP4') })
    expect(r.track.source).toBe('nmea-embedded')
    expect(r.track.points.map((p) => p.t)).toEqual([0, 1, 2])
  })
})

describe('sidecars and alignment', () => {
  const enc = new TextEncoder()
  it('matches sidecars by file stem', () => {
    const files = [{ name: 'DJI_0001.SRT' }, { name: 'DJI_0002.SRT' }, { name: 'dji_0001.gpx' }, { name: 'notes.txt' }, { name: 'DJI_0001.MP4' }]
    expect(matchSidecars('C:\\Videos\\DJI_0001.MP4', files).map((f) => f.name)).toEqual(['DJI_0001.SRT', 'dji_0001.gpx'])
  })
  it('guesses the camera from the file name', () => {
    expect(guessTypeFromName('DJI_0042.MP4')).toBe('drone')
    expect(guessTypeFromName('GX010001.MP4')).toBe('gopro')
    expect(guessTypeFromName('PXL_20261126_174200.mp4')).toBe('phone')
    expect(guessTypeFromName('NORM0001.MP4')).toBeNull()
  })
  it('DJI SRT sidecar wins and sets type + start time', async () => {
    const mp4 = buildMp4({ durationSec: 3 })
    const r = await detectTelemetry({ video: bufferSource(mp4, 'DJI_0001.MP4'), sidecars: [bufferSource(enc.encode(SRT_NEW), 'DJI_0001.SRT')] })
    expect(r.track.source).toBe('dji-srt')
    expect(r.suggestedType).toBe('drone')
    expect(r.recordedAt).toBe(new Date(2026, 10, 15, 14, 6, 0).getTime())
  })
  it('maps GPX times onto the video using the MP4 creation time', async () => {
    const start = Date.UTC(2026, 10, 26, 17, 42, 0)
    const gpx = `<gpx><trk><trkseg>${[0, 5, 10, 15].map((s, i) => `<trkpt lat="32.2365" lon="${-110.944 + i * 0.001}"><time>${new Date(start + (s - 5) * 1000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`
    const mp4 = buildMp4({ durationSec: 20, createdAtMs: start })
    const r = await detectTelemetry({ video: bufferSource(mp4, 'PXL_1.mp4'), sidecars: [bufferSource(enc.encode(gpx), 'PXL_1.gpx')] })
    expect(r.track.source).toBe('gpx')
    expect(r.track.absolute).toBe(true)
    expect(r.track.points.map((p) => p.t)).toEqual([-5, 0, 5, 10])
    expect(r.notes).toHaveLength(0)
  })
  it('snaps a GPX whose clock does not overlap the video and says so', () => {
    const pts = [{ t: 0, lat: 1, lon: 1, time: 1_000_000 }, { t: 0, lat: 1, lon: 1.001, time: 1_010_000 }]
    const r = alignAbsolute(pts, 9_000_000_000, 60)
    expect(r.snapped).toBe(true)
    expect(r.points.map((p) => p.t)).toEqual([0, 10])
  })
  it('reports no GPS with a helpful note', async () => {
    const r = await detectTelemetry({ video: bufferSource(buildMp4({ durationSec: 2 }), 'clip.mp4') })
    expect(r.track.source).toBe('none')
    expect(r.notes.join(' ')).toMatch(/GPX or NMEA/)
  })
})

describe('geo helpers', () => {
  it('haversine and bearing', () => {
    expect(haversine(32, -110, 32.001, -110)).toBeCloseTo(111.2, 0)
    expect(bearing(32, -110, 32.001, -110)).toBeCloseTo(0, 3)
    expect(bearing(32, -110, 32, -109.999)).toBeCloseTo(90, 1)
  })
  it('finalizeTrack sorts, dedupes and derives speed + heading', () => {
    const pts = finalizeTrack([
      { t: 2, lat: 32.0002, lon: -110 },
      { t: 0, lat: 32, lon: -110 },
      { t: 1, lat: 32.0001, lon: -110 },
      { t: 1, lat: 32.0001, lon: -110 },
      { t: 3, lat: 0, lon: 0 },
    ])
    expect(pts.map((p) => p.t)).toEqual([0, 1, 2])
    expect(pts[1].speed).toBeCloseTo(11.12, 1)
    expect(pts[0].heading).toBeCloseTo(0, 1)
    expect(trackDistance(pts)).toBeCloseTo(22.24, 1)
  })
})
