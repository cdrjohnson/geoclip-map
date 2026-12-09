import { CameraIcon } from '../icons'
import { fmtAlt, fmtHeading, type Units } from '../prefs'
import { PLACEMENT_LABEL, type Clip } from '../types'
import { useEffect, useRef, useState } from 'react'
import { placeNear, useAnchor } from '../hooks'
import { ResizeHandles, useFloating } from '../floating'
import type { MapEngine } from '../map/engine'

interface Props {
  photo: Clip
  url: string | null
  note?: string
  units: Units
  engine: MapEngine | null
  stageSize: { w: number; h: number }
  onClose: () => void
  onPlace: () => void
  onOpenSource?: () => void
}
export function PhotoWindow({ photo, url, note, units, engine, stageSize, onClose, onPlace, onOpenSource }: Props) {
  const info = photo.photo!
  const anchor = useAnchor(engine, info.lat, info.lon)
  const ratio = Math.max(0.3, Math.min(2.5, info.width && info.height ? info.height / info.width : 0.66))
  const meta = useRef<HTMLDivElement>(null)
  const [metaH, setMetaH] = useState(116)
  useEffect(() => {
    if (!meta.current) return
    const ro = new ResizeObserver(([e]) => setMetaH(Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height)))
    ro.observe(meta.current)
    return () => ro.disconnect()
  }, [])
  const win = useFloating({
    kind: 'photo', stage: stageSize, spec: { ratio, chrome: 34 + metaH + 2, minW: 260, maxW: 1600 },
    defaultW: Math.min(460, Math.max(300, stageSize.w * 0.34)),
    auto: (w, h) => placeNear(anchor, w, h, stageSize.w, stageSize.h, { x: 0, y: 0 }),
  })
  const imgH = Math.round(win.rect.w * ratio)
  return (
    <div className={`video-win open photo-win${win.dragging ? ' dragging' : ''}`} style={{ left: win.rect.left, top: win.rect.top, width: win.rect.w, maxHeight: stageSize.h - 16 }} data-testid="photo-window" data-user-size={win.isUser ? '1' : '0'}>
      <ResizeHandles begin={win.begin} testid="photo" />
      <div className="vw-title" {...win.titleProps} title="Drag to move · double-click: default size" data-testid="photo-title">
        <span className="vw-dot" style={{ background: 'var(--photo)' }} />
        <CameraIcon />
        <span className="vw-name" title={photo.fileName}>{photo.title}</span>
        <button className="vw-close" onClick={onClose} aria-label="Close" data-testid="photo-close">×</button>
      </div>
      <div className="pw-stage" style={{ height: imgH }}>
        {url ? <img src={url} alt={photo.title} data-testid="photo-img" /> : photo.thumb ? <img src={photo.thumb} alt={photo.title} className="blurry" /> : <div className="vw-empty">No preview</div>}
        {note && <div className="pw-note">{note}</div>}
      </div>
      <div className="pw-meta" ref={meta}>
        <div><span className="k">Taken</span> {new Date(photo.recordedAt).toLocaleString()}</div>
        <div><span className="k">Position</span> {info.lat != null ? `${info.lat.toFixed(5)}, ${info.lon!.toFixed(5)}` : 'not placed'} · <span className="muted">{PLACEMENT_LABEL[info.placement]}</span></div>
        <div><span className="k">Altitude</span> {fmtAlt(info.alt, units)} · <span className="k">Facing</span> {fmtHeading(info.heading)}</div>
        {(info.make || info.model) && <div><span className="k">Camera</span> {[info.make, info.model].filter(Boolean).join(' ')}</div>}
        <div className="pw-actions">
          <button className="btn tiny" onClick={onPlace} data-testid="btn-place">{info.lat != null ? 'Move on map' : 'Place on map'}</button>
          {onOpenSource && <button className="btn tiny" onClick={onOpenSource}>Open source video at this moment</button>}
          <span className="muted">{photo.dropboxPath ? `Dropbox: ${photo.dropboxPath}` : photo.uploadState === 'error' ? `Upload failed: ${photo.uploadError}` : 'Not uploaded yet'}</span>
        </div>
      </div>
    </div>
  )
}
