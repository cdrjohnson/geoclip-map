import type { TrackPoint } from '../types'

/** GPX 1.0/1.1 track (or route) points with absolute times. `t` is filled later when mapped onto a video. */
export function parseGpx(xml: string): TrackPoint[] {
  const out: TrackPoint[] = []
  const re = /<(?:\w+:)?(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/(?:\w+:)?\1>)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const attrs = m[2]
    const inner = m[4] ?? ''
    const lat = parseFloat(attrs.match(/\blat\s*=\s*["']([^"']+)["']/)?.[1] ?? 'NaN')
    const lon = parseFloat(attrs.match(/\blon\s*=\s*["']([^"']+)["']/)?.[1] ?? 'NaN')
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    const tag = (name: string) => inner.match(new RegExp(`<(?:\\w+:)?${name}>\\s*([^<]+?)\\s*</(?:\\w+:)?${name}>`))?.[1]
    const time = tag('time') ? Date.parse(tag('time')!) : NaN
    const p: TrackPoint = { t: 0, lat, lon }
    const ele = parseFloat(tag('ele') ?? 'NaN')
    if (Number.isFinite(ele)) p.alt = ele
    if (Number.isFinite(time)) p.time = time
    const speed = parseFloat(tag('speed') ?? 'NaN')
    if (Number.isFinite(speed)) p.speed = speed
    const course = parseFloat(tag('course') ?? 'NaN')
    if (Number.isFinite(course)) p.heading = course
    out.push(p)
  }
  return out
}
