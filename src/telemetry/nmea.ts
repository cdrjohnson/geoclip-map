import type { TrackPoint } from '../types'
import { KNOT, nmeaToDeg } from './geo'

function checksumOk(line: string): boolean {
  const star = line.lastIndexOf('*')
  if (star < 0) return true // no checksum given: accept
  const want = parseInt(line.slice(star + 1, star + 3), 16)
  if (!Number.isFinite(want)) return true
  let c = 0
  for (let i = 1; i < star; i++) c ^= line.charCodeAt(i)
  return c === want
}

/**
 * NMEA 0183 sentences (RMC for date/time/position/speed/course, GGA for altitude).
 * Works for Android "GPS Logger"-style .nmea/.log/.txt files and for NMEA text embedded in dashcam MP4s.
 */
export function parseNmea(text: string): TrackPoint[] {
  const points: TrackPoint[] = []
  let date: { y: number; m: number; d: number } | null = null
  const altByTod = new Map<string, number>()
  const lines = text.split(/[\r\n]+|(?=\$G[PNLA])/)
  // pass 1: altitudes from GGA keyed by time of day
  for (const raw of lines) {
    const line = raw.trim()
    if (!/^\$G[PNLAB]GGA,/.test(line) || !checksumOk(line)) continue
    const f = line.split('*')[0].split(',')
    const alt = parseFloat(f[9])
    if (f[1] && Number.isFinite(alt)) altByTod.set(f[1].slice(0, 6), alt)
  }
  let dayOffset = 0
  let lastTod = -1
  for (const raw of lines) {
    const line = raw.trim()
    if (!/^\$G[PNLAB]RMC,/.test(line) || !checksumOk(line)) continue
    const f = line.split('*')[0].split(',')
    if (f[2] !== 'A') continue
    const tod = f[1]
    if (f[9] && f[9].length >= 6) {
      date = { d: +f[9].slice(0, 2), m: +f[9].slice(2, 4), y: 2000 + +f[9].slice(4, 6) }
      dayOffset = 0
    }
    if (!date || !tod || tod.length < 6) continue
    const hh = +tod.slice(0, 2), mm = +tod.slice(2, 4), ss = parseFloat(tod.slice(4))
    const todSec = hh * 3600 + mm * 60 + ss
    if (lastTod >= 0 && todSec < lastTod - 43200) dayOffset++ // passed midnight without a new date
    lastTod = todSec
    const time = Date.UTC(date.y, date.m - 1, date.d + dayOffset, hh, mm, 0) + ss * 1000
    const lat = nmeaToDeg(parseFloat(f[3]), f[4])
    const lon = nmeaToDeg(parseFloat(f[5]), f[6])
    const p: TrackPoint = { t: 0, lat, lon, time }
    const kn = parseFloat(f[7])
    if (Number.isFinite(kn)) p.speed = kn * KNOT
    const course = parseFloat(f[8])
    if (Number.isFinite(course)) p.heading = course
    const alt = altByTod.get(tod.slice(0, 6))
    if (alt != null) p.alt = alt
    points.push(p)
  }
  return points
}
