import type { BaseStyle, LayerPrefs } from '../prefs'
import { BASE_STYLES } from '../prefs'
import { BASE_LABEL } from '../map/layers'

type K = keyof LayerPrefs
const OVERLAYS: Array<[K, string, boolean?]> = [
  ['roads', 'Roads'], ['roadNames', 'Road names'], ['buildings', 'Buildings'], ['buildings3d', '3D buildings', true], ['housenumbers', 'House numbers'],
  ['water', 'Water'], ['landcover', 'Land cover / land use'], ['parks', 'Parks'], ['boundaries', 'Boundaries'], ['places', 'Place labels'],
  ['pois', 'Points of interest'], ['peaks', 'Mountain peaks'], ['airports', 'Airports'],
]
const TERRAIN: Array<[K, string]> = [['terrain3d', '3D terrain'], ['hillshade', 'Hillshade'], ['contours', 'Contour lines']]
const GEOCLIP: Array<[K, string]> = [['routes', 'My routes'], ['pins', 'Start pins'], ['routeLabels', 'Labels'], ['photos', 'Photos']]

interface Props { base: BaseStyle; prefs: LayerPrefs; contours: boolean; onBase: (b: BaseStyle) => void; onToggle: (k: K, v: boolean) => void; onClose: () => void }
export function LayersPanel({ base, prefs, contours, onBase, onToggle, onClose }: Props) {
  const row = ([k, label, sub]: [K, string, boolean?]) => (
    <label key={k} className={`lp-row${sub ? ' sub' : ''}${k === 'buildings3d' && !prefs.buildings ? ' disabled' : ''}`}>
      <input type="checkbox" data-pref={k} checked={!!prefs[k]} disabled={k === 'buildings3d' && !prefs.buildings} onChange={(e) => onToggle(k, e.target.checked)} /> {label}
    </label>
  )
  return (
    <div className="layers-panel open" role="dialog" aria-label="Map layers" data-testid="layers-panel">
      <div className="lp-head"><h2>Layers</h2><button className="lp-close" onClick={onClose} aria-label="Close">×</button></div>
      <div className="lp-body">
        <div className="lp-sec">Base style</div>
        {BASE_STYLES.map((b) => (
          <label key={b} className="lp-row"><input type="radio" name="base-style" value={b} checked={base === b} onChange={() => onBase(b)} /> {BASE_LABEL[b]}{b === 'esri' && <span className="lp-tag" title="Proprietary imagery; Esri terms of use apply">not open source</span>}</label>
        ))}
        {base === 'satellite' && <div className="lp-note" data-testid="sat-note">Satellite: USGS National Map orthoimagery (public domain, about 1 m) inside the US; Sentinel-2 cloudless 2025 by EOX (CC BY-NC-SA 4.0, non-commercial use only) elsewhere and when zoomed out.</div>}
        {base === 'esri' && <div className="lp-note warn" data-testid="esri-note">Esri World Imagery is proprietary, <b>not open source</b>. Esri's terms of use apply. Powered by Esri; imagery: Esri, Vantor, Earthstar Geographics, and the GIS User Community.</div>}
        <div className="lp-sec">Overlays</div>
        {OVERLAYS.map(row)}
        <div className="lp-sec">Terrain</div>
        {TERRAIN.map(row)}
        {!contours && <div className="lp-note">Contour plugin unavailable in this session.</div>}
        <div className="lp-sec">GeoClip</div>
        {GEOCLIP.map(row)}
      </div>
    </div>
  )
}
