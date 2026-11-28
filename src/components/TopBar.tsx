import { DropboxGlyph, GearIcon, Logo, SearchIcon } from '../icons'
import { versionLabel } from '../platform'

interface Props {
  version: string
  search: string
  onSearch: (s: string) => void
  satellite: boolean
  onStreet: () => void
  onSatellite: () => void
  tilt: boolean
  onTilt: () => void
  dropbox: { connected: boolean; label: string; syncing?: boolean }
  onDropbox: () => void
  onSettings: () => void
}
export function TopBar(p: Props) {
  return (
    <div className="toolbar">
      <div className="brand-mini" data-testid="brand">
        <Logo />
        <span>GeoClip Map</span>
        <span className="app-version" data-testid="app-version" title="App version">{versionLabel(p.version)}</span>
      </div>
      <div className="search">
        <SearchIcon />
        <input data-testid="search" type="search" placeholder="Search clips and photos…" value={p.search} onChange={(e) => p.onSearch(e.target.value)} />
      </div>
      <div className="toolbar-right">
        <div className="seg" role="group" aria-label="Map style">
          <button className={p.satellite ? '' : 'on'} onClick={p.onStreet} data-testid="btn-street">Street</button>
          <button className={p.satellite ? 'on' : ''} onClick={p.onSatellite} data-testid="btn-sat">Satellite</button>
        </div>
        <button className={`btn-3d${p.tilt ? ' on' : ''}`} aria-pressed={p.tilt} onClick={p.onTilt} title="Tilt the map and show 3D terrain" data-testid="btn-3d">3D</button>
        <button className={`dropbox-status${p.dropbox.connected ? ' ok' : ' off'}`} onClick={p.onDropbox} data-testid="dropbox-status" title={p.dropbox.connected ? 'Dropbox connected' : 'Connect Dropbox in Settings'}>
          <span className="dbx-dot" />
          <DropboxGlyph />
          {p.dropbox.label}
        </button>
        <button className="icon-btn" onClick={p.onSettings} aria-label="Settings" title="Settings" data-testid="btn-settings"><GearIcon /></button>
      </div>
    </div>
  )
}
