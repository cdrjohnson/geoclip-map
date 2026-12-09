// Map sources, styles and the layer-group classification (ported from the approved v3 mockup).
import type { BaseStyle, LayerPrefs } from '../prefs'

export type VectorBase = Exclude<BaseStyle, 'satellite' | 'esri'>
export const isImagery = (b: BaseStyle) => b === 'satellite' || b === 'esri'
export const STYLE_URLS: Record<VectorBase, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
  bright: 'https://tiles.openfreemap.org/styles/bright',
  positron: 'https://tiles.openfreemap.org/styles/positron',
  fiord: 'https://tiles.openfreemap.org/styles/fiord',
}
export const BASE_LABEL: Record<BaseStyle, string> = { dark: 'Dark', liberty: 'Liberty', bright: 'Bright', positron: 'Positron', fiord: 'Fiord', satellite: 'Satellite', esri: 'High-res (Esri World Imagery)' }
export const OMTILES = 'https://tiles.openfreemap.org/backup_planet'
export const OFM_SPRITE = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm'
export const OFM_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'
export const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
export const S2_TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg'
/** USGS The National Map orthoimagery (NAIP etc., public domain). Cached to zoom 16; 404 outside its coverage. */
export const USGS_TILES = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'
export const USGS_MAXZOOM = 16
/** USGS imagery replaces Sentinel-2 from this zoom (faded in over ~1.5 zoom levels). */
export const USGS_MINZOOM = 9
/** Esri World Imagery: proprietary (not open source); Esri terms of use apply. */
export const ESRI_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
export const ESRI_MAXZOOM = 19

/**
 * Areas where USGS National Map imagery is used instead of Sentinel-2: the 50 states and territories, as
 * [west, south, east, north]. Inside these boxes, tiles USGS does not have (404, e.g. across the Canadian or
 * Mexican border) simply leave the Sentinel-2 layer underneath visible, so there are never blank areas.
 */
export const USGS_BOUNDS: Record<string, [number, number, number, number]> = {
  conus: [-125.0, 24.4, -66.8, 49.5],
  alaska: [-179.9, 51.0, -129.9, 71.5],
  hawaii: [-160.4, 18.8, -154.7, 22.4],
  puertoRico: [-67.4, 17.6, -64.5, 18.6],
  guam: [144.5, 13.2, 145.0, 13.7],
}
export function intersects(a: [number, number, number, number], b: [number, number, number, number]) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
}
/** True when USGS imagery is (partly) on screen: zoomed in enough and the view overlaps US coverage. */
export function usgsInView(view: { bounds: [number, number, number, number]; zoom: number } | undefined): boolean {
  if (!view) return true
  if (view.zoom < USGS_MINZOOM) return false
  return Object.values(USGS_BOUNDS).some((b) => intersects(view.bounds, b))
}

const a = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noreferrer">${text}</a>`
export const ATTRIBUTION = {
  street: `© ${a('https://openfreemap.org', 'OpenFreeMap')} · © ${a('https://openmaptiles.org', 'OpenMapTiles')} · Data from ${a('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}`,
  sat: `${a('https://cloudless.eox.at', 'Sentinel-2 cloudless 2025')} by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025) · ${a('https://creativecommons.org/licenses/by-nc-sa/4.0/', 'CC BY-NC-SA 4.0')}`,
  usgs: `Imagery: ${a('https://www.usgs.gov/programs/national-geospatial-program/national-map', 'USGS The National Map')}: Orthoimagery (USDA, USGS; public domain)`,
  esri: `Powered by ${a('https://www.esri.com', 'Esri')} · Imagery: Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community · ${a('https://goto.arcgisonline.com/maps/World_Imagery', 'Terms of use')}`,
  terrain: `Terrain: ${a('https://registry.opendata.aws/terrain-tiles/', 'Mapzen / AWS')} (SRTM, GMTED)`,
}
export interface MapView { bounds: [number, number, number, number]; zoom: number }
/**
 * Credits for what is on screen. Imagery is shown with the OpenFreeMap labels/roads on top, so both apply.
 * Satellite: Sentinel-2 (always: low zooms and outside the US) plus USGS when US imagery is in view.
 */
export function attributionFor(base: BaseStyle, prefs: Pick<LayerPrefs, 'terrain3d' | 'hillshade' | 'contours'>, view?: MapView): string {
  const parts: string[] = []
  if (base === 'esri') parts.push(ATTRIBUTION.esri)
  if (base === 'satellite') { if (usgsInView(view)) parts.push(ATTRIBUTION.usgs); parts.push(ATTRIBUTION.sat) }
  parts.push(ATTRIBUTION.street)
  if (prefs.terrain3d || prefs.hillshade || prefs.contours) parts.push(ATTRIBUTION.terrain)
  return parts.join(' · ')
}

export type LayerGroup = keyof Pick<LayerPrefs, 'roads' | 'roadNames' | 'buildings' | 'buildings3d' | 'housenumbers' | 'water' | 'landcover' | 'parks' | 'boundaries' | 'places' | 'pois' | 'peaks' | 'airports'>

/** Which overlay toggle controls a style layer, by its OpenMapTiles source-layer. */
export function classifyLayer(l: { id?: string; type?: string; source?: string; 'source-layer'?: string }): LayerGroup | null {
  if (!l || l.id === 'background' || l.id === 's2' || l.id === 'esri' || (l.id ?? '').startsWith('usgs') || l.id === 'natural_earth') return null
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

/** Raster layers of an imagery base: Sentinel-2 everywhere, USGS on top inside the US (default), or Esri World Imagery. */
export function imageryLayers(base: 'satellite' | 'esri'): { sources: Record<string, any>; layers: any[] } {
  if (base === 'esri') {
    return {
      sources: { esri: { type: 'raster', tiles: [ESRI_TILES], tileSize: 256, maxzoom: ESRI_MAXZOOM, attribution: 'Powered by Esri' } },
      layers: [{ id: 'esri', type: 'raster', source: 'esri' }],
    }
  }
  const sources: Record<string, any> = { s2: { type: 'raster', tiles: [S2_TILES], tileSize: 256, maxzoom: 14 } }
  const layers: any[] = [{ id: 's2', type: 'raster', source: 's2' }]
  for (const [k, b] of Object.entries(USGS_BOUNDS)) {
    sources[`usgs-${k}`] = { type: 'raster', tiles: [USGS_TILES], tileSize: 256, minzoom: USGS_MINZOOM, maxzoom: USGS_MAXZOOM, bounds: b }
    layers.push({ id: `usgs-${k}`, type: 'raster', source: `usgs-${k}`, minzoom: USGS_MINZOOM,
      paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], USGS_MINZOOM, 0, USGS_MINZOOM + 1.5, 1], 'raster-fade-duration': 0 } })
  }
  return { sources, layers }
}
export function satelliteStyle(base: 'satellite' | 'esri' = 'satellite'): any {
  const im = imageryLayers(base)
  return {
    version: 8,
    sources: { ...im.sources, openmaptiles: { type: 'vector', url: OMTILES } },
    sprite: OFM_SPRITE,
    glyphs: OFM_GLYPHS,
    layers: im.layers,
  }
}

export const CONTOUR_THRESHOLDS = { 10: [200, 1000], 11: [100, 500], 12: [50, 200], 13: [20, 100], 14: [10, 50], 15: [10, 50] } as Record<number, number[]>

export function extraLayers(base: BaseStyle): any[] {
  const dark = base === 'dark' || base === 'fiord' || isImagery(base)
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
