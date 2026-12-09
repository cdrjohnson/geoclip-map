import { CameraIcon } from '../icons'
import { fmtBytes, fmtDist, fmtDuration, type Units } from '../prefs'
import { monthOptions, type DateFilter, type Filters, type TypeFilter } from '../filter'
import { TYPE_COLOR, TYPE_LABEL, type Clip } from '../types'
import type { ReactNode } from 'react'
import { itemFolder, nameOf } from '../folders'
import { ITEM_MIME } from './FolderTree'

export interface UploadProgress { sent: number; total: number; rate: number; name: string }
interface Props {
  all: Clip[]
  shown: Clip[]
  filters: Filters
  onFilters: (f: Filters) => void
  activeId: string | null
  units: Units
  uploads: Record<string, UploadProgress>
  queued: number
  connected: boolean
  onOpen: (c: Clip) => void
  onRemove: (c: Clip) => void
  onImport: () => void
  onMatch: () => void
  onRetry: (c: Clip) => void
  folderTree?: ReactNode
}
const TYPES: TypeFilter[] = ['all', 'drone', 'gopro', 'dashcam', 'phone', 'photo']

export function Library(p: Props) {
  const months = monthOptions(p.all)
  const nPhotos = p.all.filter((c) => c.type === 'photo').length
  const unplaced = p.all.filter((c) => c.type === 'photo' && c.photo?.lat == null).length
  const ups = Object.entries(p.uploads)
  return (
    <aside className="sidebar">
      <div className="side-head">
        <h1>Library</h1>
        <div className="side-count" data-testid="side-count">{p.all.length - nPhotos} videos · {nPhotos} photos{p.shown.length !== p.all.length ? ` · ${p.shown.length} shown` : ''}</div>
      </div>
      <div className="filters">
        <div>
          <div className="filter-label">Date</div>
          <select className="field" value={p.filters.date} onChange={(e) => p.onFilters({ ...p.filters, date: e.target.value as DateFilter })} data-testid="date-filter">
            <option value="all">All dates</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="365">Last 12 months</option>
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <div>
          <div className="filter-label">Type</div>
          <div className="chips" data-testid="type-chips">
            {TYPES.map((t) => (
              <button key={t} className={`chip${p.filters.type === t ? ' on' : ''}`} data-type={t} onClick={() => p.onFilters({ ...p.filters, type: t })}>
                {t === 'all' ? 'All' : TYPE_LABEL[t].replace(' / GPS', '')}
              </button>
            ))}
          </div>
        </div>
      </div>
      {p.folderTree}
      <div className="clip-list" data-testid="clip-list">
        {!p.all.length && (
          <div className="empty-lib">
            <p><b>No clips yet.</b></p>
            <p>Import drone, GoPro, dashcam or phone videos (with their .SRT / .GPX / .NMEA files) and geotagged photos. GPS is read automatically.</p>
          </div>
        )}
        {p.all.length > 0 && !p.shown.length && <div className="empty-lib">Nothing matches these filters.</div>}
        {p.shown.map((c) => {
          const color = TYPE_COLOR[c.type]
          const up = p.uploads[c.id]
          const isPhoto = c.type === 'photo'
          return (
            <div key={c.id} className={`clip-card${p.activeId === c.id ? ' on' : ''}`} style={{ ['--cc' as any]: color }} data-testid="clip-card" data-id={c.id} data-type={c.type}
              draggable
              onDragStart={(e) => { e.dataTransfer.setData(ITEM_MIME, c.id); if (isPhoto) e.dataTransfer.setData('application/x-geoclip-photo', c.id); e.dataTransfer.effectAllowed = 'move' }}
              onClick={() => p.onOpen(c)}>
              <div className="thumb">
                {c.thumb ? <img src={c.thumb} alt="" /> : <div className="thumb-ph">{isPhoto ? <CameraIcon size={20} /> : TYPE_LABEL[c.type][0]}</div>}
                {!isPhoto && <span className="dur">{fmtDuration(c.duration)}</span>}
                {isPhoto && <span className="dur"><CameraIcon size={10} /></span>}
              </div>
              <div className="clip-meta">
                <div className="clip-title" title={c.fileName}>{c.title}</div>
                <div className="clip-sub">{new Date(c.recordedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>
                <div className="clip-tags">
                  <span className="badge">{TYPE_LABEL[c.type]}</span>
                  {itemFolder(c) && <span className="folder-tag" data-testid="card-folder" title={`Folder: ${itemFolder(c)}`}>▸ {nameOf(itemFolder(c))}</span>}
                  {!isPhoto && <span className="clip-sub">{c.source === 'none' ? 'no GPS' : fmtDist(c.distanceM, p.units)}</span>}
                  {isPhoto && c.photo?.lat == null && <span className="warn-tag" title="Drag onto the map, or match to a GPX track">not placed</span>}
                  {c.uploadState === 'done' && <span className="ok-tag" title={c.dropboxPath}>Dropbox</span>}
                  {c.uploadState === 'error' && <button className="warn-tag" onClick={(e) => { e.stopPropagation(); p.onRetry(c) }} title={c.uploadError}>upload failed · retry</button>}
                  {c.uploadState === 'pending' && !up && <span className="muted-tag">{p.connected ? 'queued' : 'not uploaded'}</span>}
                  {up && <span className="muted-tag">{Math.floor((up.sent / Math.max(1, up.total)) * 100)}%</span>}
                </div>
              </div>
              <button className="card-x" title="Remove from library (the Dropbox copy is kept)" aria-label="Remove" onClick={(e) => { e.stopPropagation(); p.onRemove(c) }}>×</button>
            </div>
          )
        })}
      </div>
      <div className="side-foot">
        {ups.map(([id, u]) => (
          <div className="upload-card show" key={id} data-testid="upload-card">
            <div className="upload-row"><span className="upload-name" title={u.name}>{u.name}</span><span className="upload-pct">{Math.floor((u.sent / Math.max(1, u.total)) * 100)}%</span></div>
            <div className="bar"><i style={{ width: `${(u.sent / Math.max(1, u.total)) * 100}%` }} /></div>
            <div className="upload-note">Chunked upload session · {fmtBytes(u.sent)} of {fmtBytes(u.total)}{u.rate > 0 ? ` · ${fmtBytes(u.rate)}/s` : ''}{p.queued > 1 ? ` · ${p.queued - 1} more queued` : ''}</div>
          </div>
        ))}
        {unplaced > 0 && <button className="btn" onClick={p.onMatch} data-testid="btn-match">Place {unplaced} photo{unplaced > 1 ? 's' : ''} using a GPX track…</button>}
        <button className="btn primary" onClick={p.onImport} data-testid="btn-import">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          Import videos &amp; photos
        </button>
      </div>
    </aside>
  )
}
