import { useMemo, useState } from 'react'
import { matchPhotosToTrack, suggestClockOffset } from '../photos'
import type { Clip, TrackPoint } from '../types'

interface Props {
  photos: Clip[]
  track: { name: string; points: TrackPoint[] } | null
  onPickTrack: () => void
  onApply: (fixes: Array<{ id: string; lat: number; lon: number; alt?: number; heading?: number }>) => void
  onCancel: () => void
}
/** Place photos that have no GPS by matching their capture time to a GPX/NMEA track. */
export function MatchDialog({ photos, track, onPickTrack, onApply, onCancel }: Props) {
  const suggested = useMemo(() => (track ? suggestClockOffset(photos.map((p) => p.recordedAt), track.points) : 0), [photos, track])
  const [hours, setHours] = useState<number | null>(null)
  const [secs, setSecs] = useState(0)
  const h = hours ?? suggested / 3_600_000
  const r = useMemo(() => (track ? matchPhotosToTrack(photos.map((p) => ({ id: p.id, takenAt: p.recordedAt })), track.points, h * 3_600_000 + secs * 1000) : null), [photos, track, h, secs])
  return (
    <div className="modal-back" role="dialog" aria-label="Place photos from a GPX track" data-testid="match-dialog">
      <div className="modal">
        <div className="modal-head"><h2>Place photos using a GPS track</h2><button className="lp-close" onClick={onCancel} aria-label="Close">×</button></div>
        <div className="modal-body">
          <p>{photos.length} photo{photos.length === 1 ? ' has' : 's have'} no position. Pick a GPX or NMEA file recorded at the same time (phone app or GPS logger) and each photo is placed where you were when it was taken.</p>
          <button className="btn" onClick={onPickTrack} data-testid="match-pick">{track ? `Track: ${track.name} (${track.points.length} points)` : 'Choose GPX / NMEA file…'}</button>
          {track && (
            <>
              <div className="offset-row">
                <label>Camera clock correction</label>
                <input className="offset-num" type="number" step={1} value={h} onChange={(e) => setHours(Number(e.target.value) || 0)} aria-label="hours" /> <span className="muted">h</span>
                <input className="offset-num" type="number" step={1} value={secs} onChange={(e) => setSecs(Number(e.target.value) || 0)} aria-label="seconds" /> <span className="muted">s</span>
              </div>
              {suggested !== 0 && hours == null && <div className="lp-note">The camera clock looks {Math.abs(suggested / 3_600_000)} h {suggested > 0 ? 'behind' : 'ahead of'} the GPS track (time zone), so that correction is filled in.</div>}
              <p data-testid="match-result"><b>{r!.matched.length}</b> of {photos.length} photos match the track.{r!.unmatched.length ? ` ${r!.unmatched.length} were taken outside the track's time and stay unplaced (drag them onto the map).` : ''}</p>
            </>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary" disabled={!r?.matched.length} data-testid="match-apply"
            onClick={() => onApply(r!.matched.map((m) => ({ id: m.photo.id, lat: m.fix.lat, lon: m.fix.lon, alt: m.fix.alt, heading: m.fix.heading })))}>Place {r?.matched.length ?? 0} photos</button>
        </div>
      </div>
    </div>
  )
}
