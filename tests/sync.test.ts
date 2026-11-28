import { describe, expect, it } from 'vitest'
import { indexAt, nearestTrackTime, positionAtTrackTime, positionAtVideoTime, seekTimeForClick, snapOffset, trackTimeFor, videoTimeFor } from '../src/sync'
import type { TrackPoint } from '../src/types'

const pts: TrackPoint[] = [
  { t: 0, lat: 32.0, lon: -110.0, alt: 100, speed: 10, heading: 350 },
  { t: 10, lat: 32.001, lon: -110.0, alt: 110, speed: 20, heading: 10 },
  { t: 20, lat: 32.001, lon: -109.999, alt: 120, speed: 30, heading: 90 },
]

describe('sync', () => {
  it('binary-searches the segment', () => {
    expect(indexAt(pts, -5)).toBe(0)
    expect(indexAt(pts, 0)).toBe(0)
    expect(indexAt(pts, 9.99)).toBe(0)
    expect(indexAt(pts, 10)).toBe(1)
    expect(indexAt(pts, 99)).toBe(2)
    expect(indexAt([], 1)).toBe(-1)
  })
  it('interpolates position, altitude, speed and heading (shortest way round)', () => {
    const p = positionAtTrackTime(pts, 5)!
    expect(p.lat).toBeCloseTo(32.0005, 6)
    expect(p.alt).toBe(105)
    expect(p.speed).toBe(15)
    expect(p.heading).toBeCloseTo(0, 6)
  })
  it('clamps before and after the track', () => {
    expect(positionAtTrackTime(pts, -3)!.lat).toBe(32)
    expect(positionAtTrackTime(pts, 50)!.lon).toBe(-109.999)
    expect(positionAtTrackTime([], 1)).toBeNull()
  })
  it('applies the user offset both ways', () => {
    expect(trackTimeFor(12, 2)).toBe(10)
    expect(videoTimeFor(10, 2)).toBe(12)
    expect(positionAtVideoTime(pts, 12, 2)!.lat).toBeCloseTo(32.001, 6)
    expect(positionAtVideoTime(pts, 12, -2)!.lat).toBeCloseTo(32.001, 6) // at track 14 lat is still 32.001
  })
  it('finds the nearest point on the route by projecting onto segments', () => {
    const n = nearestTrackTime(pts, 32.0005, -110.00002)!
    expect(n.trackTime).toBeCloseTo(5, 1)
    expect(n.distanceM).toBeLessThan(3)
  })
  it('converts a route click into a clamped video seek time', () => {
    expect(seekTimeForClick(pts, 32.001, -109.9995, 0, 60)).toBeCloseTo(15, 1)
    expect(seekTimeForClick(pts, 32.001, -109.9995, 3, 60)).toBeCloseTo(18, 1)
    expect(seekTimeForClick(pts, 32.0, -110.0, -5, 60)).toBe(0)
    expect(seekTimeForClick(pts, 32.001, -109.999, 0, 12)).toBe(12)
  })
  it('snap offset lines the first fix up with the video start', () => {
    expect(snapOffset([{ t: -7, lat: 1, lon: 1 }])).toBe(7)
    expect(snapOffset([])).toBe(0)
  })
})
