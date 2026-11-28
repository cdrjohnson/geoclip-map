import { fmtBytes, fmtDuration } from '../prefs'
import { CLIP_TYPES, PLACEMENT_LABEL, SOURCE_LABEL, TYPE_LABEL, type ClipType } from '../types'
import type { ImportItem } from '../importer'

interface Props {
  items: ImportItem[]
  status: string
  connected: boolean
  onType: (key: string, t: ClipType) => void
  onAddSidecar: (key: string) => void
  onCancel: () => void
  onConfirm: () => void
}
export function ImportDialog({ items, status, connected, onType, onAddSidecar, onCancel, onConfirm }: Props) {
  const videos = items.filter((i) => i.kind === 'video')
  const photos = items.filter((i) => i.kind === 'photo')
  return (
    <div className="modal-back" role="dialog" aria-label="Import" data-testid="import-dialog">
      <div className="modal wide">
        <div className="modal-head"><h2>Import</h2><button className="lp-close" onClick={onCancel} aria-label="Close">×</button></div>
        <div className="modal-body">
          {status && <div className="lp-note">{status}</div>}
          {!items.length && !status && <p>No videos or photos in the selected files.</p>}
          {videos.length > 0 && <h3>Videos ({videos.length})</h3>}
          {videos.map((it) => it.kind === 'video' && (
            <div className="imp-row" key={it.key} data-testid="import-row" data-kind="video">
              <div className="imp-main">
                <div className="imp-name">{it.file.name} <span className="muted">· {fmtBytes(it.file.size)} · {fmtDuration(it.result.duration)}</span></div>
                <div className={`imp-src${it.result.track.source === 'none' ? ' bad' : ''}`} data-testid="import-source">
                  {SOURCE_LABEL[it.result.track.source]}{it.result.track.points.length ? ` · ${it.result.track.points.length} GPS points` : ''}
                  {it.sidecars.length > 0 && <span className="muted"> · using {it.sidecars.map((s) => s.name).join(', ')}</span>}
                </div>
                {it.result.notes.map((n, i) => <div className="imp-note" key={i}>{n}</div>)}
              </div>
              <select className="field" value={it.type} onChange={(e) => onType(it.key, e.target.value as ClipType)} aria-label="Type">
                {CLIP_TYPES.filter((t) => t !== 'photo').map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
              </select>
              <button className="btn tiny" onClick={() => onAddSidecar(it.key)} title="Add a .SRT, .GPX or .NMEA file for this video">Add GPS file…</button>
            </div>
          ))}
          {photos.length > 0 && <h3>Photos ({photos.length})</h3>}
          {photos.map((it) => it.kind === 'photo' && (
            <div className="imp-row" key={it.key} data-testid="import-row" data-kind="photo">
              <div className="imp-main">
                <div className="imp-name">{it.file.name} <span className="muted">· {fmtBytes(it.file.size)} · {it.meta.format.toUpperCase()}</span></div>
                <div className={`imp-src${it.placement === 'none' ? ' bad' : ''}`} data-testid="import-source">
                  {PLACEMENT_LABEL[it.placement]}{it.lat != null ? ` · ${it.lat.toFixed(5)}, ${it.lon!.toFixed(5)}` : ''}{it.heading != null ? ` · facing ${Math.round(it.heading)}°` : ''}
                </div>
                {it.note && <div className="imp-note">{it.note}</div>}
              </div>
            </div>
          ))}
        </div>
        <div className="modal-foot">
          <span className="muted">{connected ? 'Files will upload to your Dropbox app folder in the background.' : 'Dropbox is not connected: items are added locally and upload once you connect.'}</span>
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn primary" onClick={onConfirm} disabled={!items.length || !!status} data-testid="import-confirm">Add {items.length} item{items.length === 1 ? '' : 's'}</button>
        </div>
      </div>
    </div>
  )
}
