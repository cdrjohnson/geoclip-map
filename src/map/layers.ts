// Map sources, styles and the layer-group classification (ported from the approved v3 mockup).
import type { BaseStyle, LayerPrefs } from '../prefs'

export const STYLE_URLS: Record<Exclude<BaseStyle, 'satellite'>, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
  bright: 'https://tiles.openfreemap.org/styles/bright',
  positron: 'https://tiles.openfreemap.org/styles/positron',
  fiord: 'https://tiles.openfreemap.org/styles/fiord',
}
export const BASE_LABEL: Record<BaseStyle, string> = { dark: 'Dark', liberty: 'Liberty', bright: 'Bright', positron: 'Positron', fiord: 'Fiord', satellite: 'Satellite' }
export const OMTILES = 'https://tiles.openfreemap.org/backup_planet'
export const OFM_SPRITE = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm'
export const OFM_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'
export const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
export const S2_TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg'

export const ATTRIBUTION = {
  street: '© <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> · © <a href="https://openmaptiles.org" target="_blank" rel="noreferrer">OpenMapTiles</a> · Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
  sat: '<a href="https://cloudless.eox.at" target="_blank" rel="noreferrer">EOxCloudless 2025</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025) · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>',
  terrain: 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer">Mapzen / AWS</a> (SRTM, GMTED)',
}
/** Satellite imagery is shown with the OpenFreeMap labels/roads on top, so both attributions apply. */
export function attributionFor(base: BaseStyle, prefs: Pick<LayerPrefs, 'terrain3d' | 'hillshade' | 'contours'>): string {
  const parts = base === 'satellite' ? [ATTRIBUTION.sat, ATTRIBUTION.street] : [ATTRIBUTION.street]
  if (prefs.terrain3d || prefs.hillshade || prefs.contours) parts.push(ATTRIBUTION.terrain)
  return parts.join(' · ')
}

export type LayerGroup = keyof Pick<LayerPrefs, 'roads' | 'roadNames' | 'buildings' | 'buildings3d' | 'housenumbers' | 'water' | 'landcover' | 'parks' | 'boundaries' | 'places' | 'pois' | 'peaks' | 'airports'>

/** Which overlay toggle controls a style layer, by its OpenMapTiles source-layer. */
export function classifyLayer(l: { id?: string; type?: string; source?: string; 'source-layer'?: string }): LayerGroup | null {
  if (!l || l.id === 'background' || l.id === 's2' || l.id === 'natural_earth') return null
  if (l.source && l.source !== 'openmaptiles') return null
  const sl = l['source-layer'] || ''
  const id = l.id || ''
  if (sl === 'transportation') return 'roads'
  if (sl === 'transportation_name') return 'roadNames'
  if (sl === 'building') return l.type === 'fill-extrusion' ? 'buildings3d' : 'buildings'
  if (sl === 'housenumber') return 'housenumbers'
  if (sl === 'water' || sl === 'waterway' || sl === 'water_name') return 'water'
  if (sl === 'park' || /park/i.test(id)) return 'parks'
  if (sl === 'landcover' || sl === 'landuse') return 'landcover'
  if (sl === 'boundary') return 'boundaries'
  if (sl === 'place') return 'places'
  if (sl === 'poi') return 'pois'
  if (sl === 'mountain_peak') return 'peaks'
  if (sl === 'aeroway' || sl === 'aerodrome_label') return 'airports'
  return null
}
/** Visibility of a style layer of a given group under the current prefs (3D buildings need Buildings on). */
export function groupVisible(group: LayerGroup, p: LayerPrefs): boolean {
  if (group === 'buildings3d') return p.buildings && p.buildings3d
  return !!p[group]
}

export function satelliteStyle(): any {
  return {
    version: 8,
    sources: {
      s2: { type: 'raster', tiles: [S2_TILES], tileSize: 256, maxzoom: 14, attribution: 'EOxCloudless 2025 by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)' },
      openmaptiles: { type: 'vector', url: OMTILES },
    },
    sprite: OFM_SPRITE,
    glyphs: OFM_GLYPHS,
    layers: [{ id: 's2', type: 'raster', source: 's2' }],
  }
}

export const CONTOUR_THRESHOLDS = { 10: [200, 1000], 11: [100, 500], 12: [50, 200], 13: [20, 100], 14: [10, 50], 15: [10, 50] } as Record<number, number[]>

export function extraLayers(base: BaseStyle): any[] {
  const dark = base === 'dark' || base === 'fiord' || base === 'satellite'
  const textColor = dark ? '#e8eaf1' : '#444'
  const halo = dark ? '#0b0d12' : '#ffffff'
  return [
    { id: 'geoclip-building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14, filter: ['!', ['has', 'hide_3d']],
      paint: { 'fill-extrusion-color': dark ? '#3a3f4d' : 'hsl(35,8%,85%)', 'fill-extrusion-height': ['to-number', ['coalesce', ['get', 'render_height'], ['get', 'height'], 6]], 'fill-extrusion-base': ['to-number', ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0]], 'fill-extrusion-opacity': 0.75 } },
    { id: 'geoclip-housenumbers', type: 'symbol', source: 'openmaptiles', 'source-layer': 'housenumber', minzoom: 16,
      layout: { 'text-field': ['to-string', ['get', 'housenumber']], 'text-font': ['Noto Sans Regular'], 'text-size': 9, 'text-padding': 1 },
      paint: { 'text-color': textColor, 'text-halo-color': halo, 'text-halo-width': 1 } },
    { id: 'geoclip-peaks', type: 'symbol', source: 'openmaptiles', 'source-layer': 'mountain_peak', minzoom: 9,
      layout: { 'text-field': ['concat', '▲ ', ['coalesce', ['get', 'name_en'], ['get', 'name'], ''], ['case', ['>', ['to-number', ['coalesce', ['get', 'ele'], 0]], 0], ['concat', '\n', ['to-string', ['get', 'ele']], ' m'], '']],
        'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-anchor': 'top', 'text-line-height': 1.1, 'symbol-sort-key': ['-', ['to-number', ['coalesce', ['get', 'ele'], 0]]] },
      paint: { 'text-color': textColor, 'text-halo-color': halo, 'text-halo-width': 1.3 } },
    { id: 'geoclip-poi-dots', type: 'circle', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 12,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.4, 15, 4], 'circle-color': '#c7cbfc', 'circle-stroke-color': '#0b0d12', 'circle-stroke-width': 1, 'circle-opacity': 0.9 } },
    { id: 'geoclip-poi-major', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 12,
      filter: ['all', ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false], ['any', ['<=', ['to-number', ['coalesce', ['get', 'rank'], 99]], 15],
        ['match', ['get', 'class'], ['park', 'cemetery', 'hospital', 'school', 'college', 'university', 'stadium', 'attraction', 'museum', 'theatre', 'library', 'townhall', 'zoo', 'golf', 'supermarket', 'mall', 'place_of_worship', 'campsite'], true, false]]],
      layout: { 'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name'], ['get', 'class']], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.2], 'text-max-width': 9, 'text-optional': true, 'icon-optional': true },
      paint: { 'text-color': dark ? '#d7dbe6' : '#444', 'text-halo-color': halo, 'text-halo-width': 1.2 } },
  ]
}
