// Generates e2e fixtures into e2e/fixtures (ignored by git): a 20 s H.264 test video with a DJI-style .SRT,
// a geotagged JPEG, a JPEG with only a timestamp plus a GPX track that covers it, and a JPEG with no metadata.
// Run: npx vite-node scripts/make-fixtures.ts   (needs ffmpeg on PATH)
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { writeJpegExif } from '../src/telemetry/exif'

const out = new URL('../e2e/fixtures/', import.meta.url).pathname
mkdirSync(out, { recursive: true })
const ff = (...a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a])

ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=20', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'baseline', '-g', '30', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', `${out}DJI_0001.MP4`)

// route: 20 fixes, heading north-east then east, Sabino Canyon area (Tucson, AZ)
export const ROUTE = Array.from({ length: 21 }, (_, i) => {
  const a = i / 20
  return { t: i, lat: 32.3100 + a * 0.003 - (a > 0.5 ? (a - 0.5) * 0.0025 : 0), lon: -110.8230 + a * 0.004, alt: 820 + i * 2 }
})
const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const srt = ROUTE.slice(0, 20).map((p, i) => `${i + 1}
00:00:${pad(i)},000 --> 00:00:${pad(i)},999
<font size="28">FrameCnt: ${i * 30 + 1}, DiffTime: 33ms
2026-11-15 14:06:${pad(i)}.000
[iso: 100] [shutter: 1/500.0] [fnum: 2.8] [ev: 0] [latitude: ${p.lat.toFixed(6)}] [longitude: ${p.lon.toFixed(6)}] [rel_alt: ${(p.alt - 800).toFixed(3)} abs_alt: ${p.alt.toFixed(3)}] </font>
`).join('\n')
writeFileSync(`${out}DJI_0001.SRT`, srt)

ff('-f', 'lavfi', '-i', 'testsrc2=size=800x600:duration=1', '-frames:v', '1', '-q:v', '4', `${out}base.jpg`)
const base = new Uint8Array(readFileSync(`${out}base.jpg`))
// geotagged photo near the middle of the route, facing 45°
writeFileSync(`${out}IMG_0101.JPG`, writeJpegExif(base, { lat: 32.3121, lon: -110.8196, alt: 830, heading: 45, time: Date.UTC(2026, 10, 15, 21, 7, 0) }))
// photo with only a time: placed by matching the GPX below
const t0 = Date.UTC(2026, 10, 15, 22, 0, 0)
writeFileSync(`${out}IMG_0102.JPG`, writeJpegExif(base, { time: t0 + 65_000 }))
const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="e2e" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>walk</name><trkseg>
${Array.from({ length: 13 }, (_, i) => `<trkpt lat="${(32.3060 + i * 0.0004).toFixed(6)}" lon="${(-110.8300 + i * 0.0006).toFixed(6)}"><ele>${810 + i}</ele><time>${new Date(t0 + i * 10_000).toISOString()}</time></trkpt>`).join('\n')}
</trkseg></trk></gpx>`
writeFileSync(`${out}walk.gpx`, gpx)
// photo with no metadata at all: placed by dragging onto the map
writeFileSync(`${out}IMG_0103.JPG`, base)
console.log('fixtures written to', out)
