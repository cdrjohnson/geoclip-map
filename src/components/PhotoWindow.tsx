import { CameraIcon } from '../icons'
import { fmtAlt, fmtHeading, type Units } from '../prefs'
import { PLACEMENT_LABEL, type Clip } from '../types'
import { placeNear, useAnchor, useDragOffset } from '../hooks'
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
  const drag = useDragOffset(photo.id)
  const W = Math.min(460, Math.max(300, stageSize.w * 0.34))
  const ratio = info.width && info.height ? info.height / info.width : 0.66
  const imgH = Math.min(W * ratio, stageSize.h * 0.45)
  const H = Math.min(imgH + 150, stageSize.h - 16)
  const style = placeNear(anchor, W, H, stageSize.w, stageSize.h, drag.off)
  return (
    <div className="video-win open photo-win" style={{ ...style, width: W, maxHeight: stageSize.h - 16 }} data-testid="photo-window">
      <div className="vw-title" onPointerDown={drag.onPointerDown}>
        <span className="vw-dot" style={{ background: 'var(--photo)' }} />
        <CameraIcon />
        <span className="vw-name" title={photo.fileName}>{photo.title}</span>
        <button className="vw-close" onClick={onClose} aria-label="Close" data-testid="photo-close">×</button>
      </div>
      <div className="pw-stage" style={{ height: imgH }}>
        {url ? <img src={url} alt={photo.title} data-testid="photo-img" /> : photo.thumb ? <img src={photo.thumb} alt={photo.title} className="blurry" /> : <div className="vw-empty">No preview</div>}
        {note && <div className="pw-note">{note}</div>}
      </div>
      <div className="pw-meta">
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
