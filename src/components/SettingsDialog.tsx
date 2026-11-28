import { useEffect, useState } from 'react'
import type { Prefs } from '../prefs'
import { fmtBytes } from '../prefs'
import { versionLabel, isDesktop } from '../platform'
import { DESKTOP_REDIRECT_URI } from '../dropbox/auth'
import { ATTRIBUTION } from '../map/layers'
import { cacheInfo, clearCache, cacheSupported } from '../cache'

interface Props {
  prefs: Prefs
  version: string
  connected: boolean
  account: string
  busy: string
  error: string
  onPrefs: (p: Partial<Prefs>) => void
  onConnect: () => void
  onDisconnect: () => void
  onClose: () => void
  onLink: (url: string) => void
}
export function SettingsDialog(p: Props) {
  const [key, setKey] = useState(p.prefs.appKey)
  const [cache, setCache] = useState<{ dir: string; bytes: number; files: number } | null>(null)
  useEffect(() => { if (cacheSupported()) void cacheInfo().then(setCache).catch(() => {}) }, [])
  return (
    <div className="modal-back" role="dialog" aria-label="Settings" data-testid="settings-dialog">
      <div className="modal">
        <div className="modal-head"><h2>Settings</h2><button className="lp-close" onClick={p.onClose} aria-label="Close">×</button></div>
        <div className="modal-body">
          <h3>Dropbox</h3>
          {p.connected ? (
            <p>Connected{p.account ? ` as ${p.account}` : ''}. Videos and photos are stored in your Dropbox app folder (<code>Apps/&lt;your app name&gt;</code>).</p>
          ) : (
            <p>GeoClip Map stores videos and photos in a Dropbox app folder using your own Dropbox app. One-time setup:</p>
          )}
          {!p.connected && (
            <ol className="steps">
              <li>Open <a href="https://www.dropbox.com/developers/apps" onClick={(e) => { e.preventDefault(); p.onLink('https://www.dropbox.com/developers/apps') }}>dropbox.com/developers/apps</a> → <b>Create app</b> → <b>Scoped access</b> → <b>App folder</b>.</li>
              <li>Permissions tab: tick <code>account_info.read</code>, <code>files.metadata.read</code>, <code>files.metadata.write</code>, <code>files.content.read</code>, <code>files.content.write</code> → Submit.</li>
              <li>Settings tab → OAuth 2: set <b>Allow public clients (Implicit Grant &amp; PKCE)</b> to Allow, and add redirect URI <code>{DESKTOP_REDIRECT_URI}</code>.</li>
              <li>Copy the <b>App key</b> into the box below and click Connect.</li>
            </ol>
          )}
          <div className="form-row">
            <label htmlFor="appkey">App key</label>
            <input id="appkey" className="field" value={key} onChange={(e) => setKey(e.target.value)} onBlur={() => p.onPrefs({ appKey: key.trim() })} placeholder="e.g. abc123xyz0" spellCheck={false} data-testid="app-key" />
            {p.connected
              ? <button className="btn" onClick={p.onDisconnect} data-testid="dbx-disconnect">Disconnect</button>
              : <button className="btn primary" disabled={!key.trim() || !!p.busy} onClick={() => { p.onPrefs({ appKey: key.trim() }); p.onConnect() }} data-testid="dbx-connect">{p.busy || 'Connect'}</button>}
          </div>
          {p.error && <div className="err-note">{p.error}</div>}

          <h3>Display</h3>
          <div className="form-row">
            <label>Units</label>
            <select className="field" value={p.prefs.units} onChange={(e) => p.onPrefs({ units: e.target.value as Prefs['units'] })} data-testid="units">
              <option value="imperial">Miles, feet, mph</option>
              <option value="metric">Kilometres, metres, km/h</option>
            </select>
          </div>
          <div className="form-row">
            <label>Layout</label>
            <select className="field" value={p.prefs.layout} onChange={(e) => p.onPrefs({ layout: e.target.value as Prefs['layout'] })}>
              <option value="map">Map large, video window on the map</option>
              <option value="video">Video large, map picture-in-picture</option>
            </select>
          </div>

          <h3>Local cache</h3>
          {cacheSupported() ? (
            <>
              <label className="lp-row"><input type="checkbox" checked={p.prefs.cacheEnabled} onChange={(e) => p.onPrefs({ cacheEnabled: e.target.checked })} data-testid="cache-toggle" /> Keep a local copy of videos streamed from Dropbox (faster replays, works offline)</label>
              {cache && <p className="muted">{cache.files} file(s), {fmtBytes(cache.bytes)} in {cache.dir}</p>}
              <button className="btn tiny" onClick={async () => { await clearCache(); setCache(await cacheInfo()) }}>Clear cache</button>
            </>
          ) : <p className="muted">Available in the Windows app.</p>}

          <h3>About</h3>
          <p>GeoClip Map <b data-testid="settings-version">{versionLabel(p.version)}</b>{isDesktop() ? '' : ' (browser preview)'} · MIT License · <a href="https://github.com/cdrjohnson/geoclip-map" onClick={(e) => { e.preventDefault(); p.onLink('https://github.com/cdrjohnson/geoclip-map') }}>github.com/cdrjohnson/geoclip-map</a></p>
          <p className="muted attrib-list">Map data and imagery: <span dangerouslySetInnerHTML={{ __html: ATTRIBUTION.street }} /> · <span dangerouslySetInnerHTML={{ __html: ATTRIBUTION.sat }} /> · <span dangerouslySetInnerHTML={{ __html: ATTRIBUTION.terrain }} /></p>
        </div>
      </div>
    </div>
  )
}
