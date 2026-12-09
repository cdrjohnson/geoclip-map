import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { CameraIcon, PauseIcon, PlayIcon, SwapIcon } from '../icons'
import { fmtAlt, fmtDuration, fmtHeading, fmtSpeed, type LayoutMode, type Units } from '../prefs'
import { positionAtVideoTime, snapOffset, trackTimeFor, type Position } from '../sync'
import { SOURCE_LABEL, TYPE_COLOR, TYPE_LABEL, type Clip, type TrackPoint } from '../types'
import { placeBeside, useAnchor, useScreenRect } from '../hooks'
import { ResizeHandles, useFloating } from '../floating'
import type { MapEngine } from '../map/engine'

export interface VideoHandle { seek: (t: number) => void; video: HTMLVideoElement | null; time: () => number }
interface Props {
  clip: Clip
  points: TrackPoint[]
  src: { url: string; from: 'local' | 'cache' | 'dropbox' } | null
  srcError?: string
  layout: LayoutMode
  units: Units
  engine: MapEngine | null
  anchor: { lat: number; lon: number } | null
  stageSize: { w: number; h: number }
  initialTime?: number
  onClose: () => void
  onSwap: () => void
  onPosition: (p: Position | null, videoTime: number) => void
  onOffset: (sec: number) => void
  onSaveFrame: (video: HTMLVideoElement, pos: Position | null, videoTime: number, absTime: number | undefined) => void
  savingFrame?: boolean
}

/** Absolute time of the moment shown, from the fix times when the source has them, else recording start + video time. */
export function clockAt(clip: Clip, points: TrackPoint[], videoTime: number): number | undefined {
  const tt = trackTimeFor(videoTime, clip.offsetSec)
  const withTime = points.filter((p) => p.time != null)
  if (withTime.length >= 2) {
    const a = withTime[0], b = withTime[withTime.length - 1]
    const rate = (b.time! - a.time!) / Math.max(1e-6, b.t - a.t)
    return a.time! + (tt - a.t) * rate
  }
  return clip.recordedAt ? clip.recordedAt + videoTime * 1000 : undefined
}

/** Default (and double-click) width of the video window for a map area of width w. */
export const defaultVideoWidth = (w: number) => Math.min(470, Math.max(400, w * 0.36))

export const VideoWindow = forwardRef<VideoHandle, Props>(function VideoWindow(p, ref) {
  const v = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [t, setT] = useState(0)
  const [dur, setDur] = useState(p.clip.duration || 0)
  const [pos, setPos] = useState<Position | null>(null)
  const [cors, setCors] = useState(true)
  const [err, setErr] = useState('')
  const pendingSeek = useRef<number | null>(p.initialTime ?? null)
  const anchorPt = useAnchor(p.layout === 'map' ? p.engine : null, p.anchor?.lat, p.anchor?.lon)
  const routeRect = useScreenRect(p.layout === 'map' ? p.engine : null, p.clip.bbox)
  const color = TYPE_COLOR[p.clip.type]
  const live = useRef({ points: p.points, offset: p.clip.offsetSec, onPosition: p.onPosition })
  live.current = { points: p.points, offset: p.clip.offsetSec, onPosition: p.onPosition }

  const report = useCallback((time: number) => {
    const { points, offset, onPosition } = live.current
    const ps = positionAtVideoTime(points, time, offset)
    setT(time); setPos(ps); onPosition(ps, time)
  }, [])

  useImperativeHandle(ref, () => ({
    seek: (time: number) => {
      const el = v.current
      if (!el) return
      if (el.readyState >= 1) { el.currentTime = Math.max(0, Math.min(time, el.duration || time)); report(el.currentTime) } else { pendingSeek.current = time; report(time) }
    },
    get video() { return v.current },
    time: () => v.current?.currentTime ?? 0,
  }), [report])

  // smooth arrow while playing
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => { if (v.current) report(v.current.currentTime); raf = requestAnimationFrame(tick) }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, report])
  // offset changed: move the arrow
  useEffect(() => { report(v.current?.currentTime ?? t) }, [p.clip.offsetSec, p.points]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCors(true); setErr('') }, [p.src?.url])
  useEffect(() => { if (p.initialTime != null) pendingSeek.current = p.initialTime }, [p.clip.id, p.initialTime])

  const toggle = () => { const el = v.current; if (!el) return; if (el.paused) void el.play().catch((e) => setErr(String(e?.message ?? e))); else el.pause() }

  const large = p.layout === 'video'
  // aspect-locked floating window: media area follows the video's own aspect ratio; chrome = title bar + controls
  const [ratio, setRatio] = useState(9 / 16)
  const ctl = useRef<HTMLDivElement>(null)
  const [ctlH, setCtlH] = useState(144)
  useEffect(() => {
    if (!ctl.current) return
    const ro = new ResizeObserver(([e]) => setCtlH(Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height)))
    ro.observe(ctl.current)
    return () => ro.disconnect()
  }, [])
  const win = useFloating({
    kind: 'video', stage: p.stageSize, spec: { ratio, chrome: 34 + ctlH + 2, minW: 400, maxW: 1600 },
    defaultW: defaultVideoWidth(p.stageSize.w),
    auto: (w, h) => placeBeside(routeRect, anchorPt, w, h, p.stageSize.w, p.stageSize.h, { x: 0, y: 0 }),
  })
  const style = large ? undefined : { left: win.rect.left, top: win.rect.top, width: win.rect.w }
  const clock = clockAt(p.clip, p.points, t)
  const noTrack = !p.points.length

  return (
    <div className={`video-win open${large ? ' large' : ''}${win.dragging ? ' dragging' : ''}`} style={style} data-testid="video-window" data-layout={p.layout} data-user-size={win.isUser ? '1' : '0'}>
      {!large && <ResizeHandles begin={win.begin} testid="video" />}
      <div className="vw-title" {...(large ? {} : win.titleProps)} title={large ? undefined : 'Drag to move · double-click: default size'} data-testid="video-title">
        <span className="vw-dot" style={{ background: color }} />
        <span className="vw-name" title={p.clip.fileName}>{p.clip.title}</span>
        <span className="badge" style={{ ['--cc' as any]: color }}>{TYPE_LABEL[p.clip.type]}</span>
        <button className="vw-btn" onClick={p.onSwap} title={large ? 'Make the map large (S)' : 'Make the video large (S)'} aria-label="Swap map and video" data-testid="btn-swap"><SwapIcon /></button>
        <button className="vw-close" onClick={p.onClose} aria-label="Close" data-testid="video-close">×</button>
      </div>
      <div className={`vw-stage${large ? '' : ' sized'}`} style={large ? undefined : { height: Math.round(win.rect.w * ratio) }}>
        {p.src ? (
          <video
            ref={v}
            key={p.src.url + (cors ? '#c' : '')}
            src={p.src.url}
            crossOrigin={cors ? 'anonymous' : undefined}
            playsInline
            preload="auto"
            data-testid="video"
            onLoadedMetadata={(e) => {
              const el = e.currentTarget
              setDur(el.duration || p.clip.duration)
              if (el.videoWidth && el.videoHeight) setRatio(Math.max(0.4, Math.min(1.8, el.videoHeight / el.videoWidth)))
              if (pendingSeek.current != null) { el.currentTime = Math.min(pendingSeek.current, el.duration || pendingSeek.current); pendingSeek.current = null }
              report(el.currentTime)
            }}
            onTimeUpdate={(e) => { if (!playing) report(e.currentTarget.currentTime) }}
            onSeeked={(e) => report(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => { if (cors) setCors(false); else setErr('This video could not be played here. Windows may need a codec (e.g. HEVC Video Extensions) for this file.') }}
            onClick={toggle}
          />
        ) : (
          <div className="vw-empty">{p.srcError ?? 'Loading video…'}</div>
        )}
        <div className="vw-hud">
          <span className="hud-chip">{SOURCE_LABEL[p.clip.source]}</span>
          {pos && <span className="hud-chip" data-testid="hud-gps">{pos.lat.toFixed(5)}, {pos.lon.toFixed(5)}</span>}
          {p.src && <span className="hud-chip">{p.src.from === 'dropbox' ? 'Streaming from Dropbox' : p.src.from === 'cache' ? 'Cached copy' : 'Local file'}</span>}
        </div>
        {err && <div className="vw-err">{err}</div>}
      </div>
      <div className="vw-controls" ref={ctl}>
        <div className="transport">
          <button className="play-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} data-testid="play">{playing ? <PauseIcon /> : <PlayIcon />}</button>
          <input className="scrub" type="range" min={0} max={Math.max(0.1, dur)} step={0.05} value={Math.min(t, dur || t)} data-testid="scrub"
            onChange={(e) => { const x = Number(e.target.value); if (v.current) v.current.currentTime = x; report(x) }} />
          <div className="time-read" data-testid="time-read">{fmtDuration(t)} / {fmtDuration(dur)}</div>
          <button className="vw-btn save-frame" onClick={() => v.current && p.onSaveFrame(v.current, pos, t, clock)} disabled={!p.src || p.savingFrame} title="Save this frame as a geotagged photo (F)" data-testid="btn-save-frame">
            <CameraIcon /> {p.savingFrame ? 'Saving…' : 'Save frame'}
          </button>
        </div>
        <div className="telemetry">
          <div className="tel"><div className="k">Speed</div><div className="v" data-testid="tel-speed">{fmtSpeed(pos?.speed, p.units)}</div></div>
          <div className="tel"><div className="k">Altitude</div><div className="v" data-testid="tel-alt">{fmtAlt(pos?.alt, p.units)}</div></div>
          <div className="tel"><div className="k">Heading</div><div className="v" data-testid="tel-heading">{fmtHeading(pos?.heading)}</div></div>
          <div className="tel"><div className="k">Time</div><div className="v" data-testid="tel-time">{clock ? new Date(clock).toLocaleTimeString() : '—'}</div></div>
        </div>
        {noTrack ? (
          <div className="offset-row muted">No GPS track for this clip. Re-import it with a GPX/NMEA file to put it on the map.</div>
        ) : (
          <div className="offset-row">
            <label htmlFor="offset">Time offset</label>
            <input id="offset" type="range" min={-120} max={120} step={0.1} value={Math.max(-120, Math.min(120, p.clip.offsetSec))} onChange={(e) => p.onOffset(Number(e.target.value))} data-testid="offset" />
            <input className="offset-num" type="number" step={0.1} value={Number(p.clip.offsetSec.toFixed(1))} onChange={(e) => p.onOffset(Number(e.target.value) || 0)} aria-label="Offset in seconds" data-testid="offset-num" />
            <span className="muted">s</span>
            <button className="btn tiny" onClick={() => p.onOffset(snapOffset(p.points))} title="Start the track with the video">Snap</button>
            <button className="btn tiny" onClick={() => p.onOffset(0)}>Reset</button>
          </div>
        )}
      </div>
    </div>
  )
})
