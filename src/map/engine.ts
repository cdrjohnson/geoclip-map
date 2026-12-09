// MapLibre wrapper: base styles, overlay/terrain toggles, routes, start pins, photo pins and the moving heading arrow.
import maplibregl, { type GeoJSONSource, type LngLatLike, type Map as MLMap, type Marker } from 'maplibre-gl'
import mlcontour from 'maplibre-contour'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { BaseStyle, LayerPrefs } from '../prefs'
import { CONTOUR_THRESHOLDS, OMTILES, STYLE_URLS, TERRAIN_TILES, classifyLayer, extraLayers, groupVisible, isImagery, satelliteStyle, type MapView } from './layers'
import type { TrackPoint } from '../types'

export interface MapClip { id: string; title: string; color: string; points: TrackPoint[] }
export interface MapPhoto { id: string; title: string; lat: number; lon: number; thumb?: string; heading?: number; color: string }
export interface EngineCallbacks {
  onRouteClick?: (clipId: string, lngLat: { lat: number; lng: number }) => void
  onPhotoClick?: (photoId: string) => void
  onPhotoMoved?: (photoId: string, lat: number, lon: number) => void
  onMove?: () => void
  onMoveEnd?: () => void
  onStyleReady?: () => void
}

let demSource: any = null
let contoursSupported = false
try {
  demSource = new (mlcontour as any).DemSource({ url: TERRAIN_TILES, encoding: 'terrarium', maxzoom: 15, worker: true })
  demSource.setupMaplibre(maplibregl)
  contoursSupported = true
} catch (e) { console.warn('maplibre-contour unavailable', e) }
export const hasContours = () => contoursSupported

const styleCache: Record<string, any> = {}
async function fetchStyle(name: string) {
  if (styleCache[name]) return styleCache[name]
  const url = (STYLE_URLS as any)[name]
  if (!url) return null
  const j = await (await fetch(url)).json()
  styleCache[name] = j
  return j
}

function headingEl(color: string): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = 'heading-wrap'
  wrap.dataset.testid = 'heading-marker'
  wrap.style.setProperty('--cc', color)
  wrap.innerHTML = `<span class="heading-ring"></span><span class="heading-badge"></span>
    <svg class="heading-arrow" viewBox="0 0 24 24"><path d="M12 2.0 L20.8 21.4 L12 16.4 L3.2 21.4 Z" fill="${color}" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/></svg>`
  return wrap
}
function startEl(color: string): HTMLElement {
  const d = document.createElement('div'); d.className = 'start-pin'; d.style.setProperty('--cc', color); return d
}
const CAMERA_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M9 4l-1.6 2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.4L15 4H9zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>'
function photoEl(p: MapPhoto): HTMLElement {
  const d = document.createElement('div')
  d.className = 'photo-pin'
  d.dataset.testid = 'photo-pin'
  d.dataset.id = p.id
  d.title = p.title
  d.style.setProperty('--cc', p.color)
  d.innerHTML = `${p.heading != null ? `<span class="photo-cone" style="transform:rotate(${p.heading}deg)"></span>` : ''}<span class="photo-thumb">${p.thumb ? `<img alt="" src="${p.thumb}">` : ''}</span><span class="photo-cam">${CAMERA_SVG}</span>`
  return d
}

export class MapEngine {
  map: MLMap
  private base: BaseStyle
  private prefs: LayerPrefs
  private clips: MapClip[] = []
  private activeId: string | null = null
  private photos: MapPhoto[] = []
  private startMarkers = new Map<string, Marker>()
  private photoMarkers = new Map<string, { m: Marker; key: string }>()
  private heading: Marker | null = null
  private headingState: { lat: number; lon: number; heading: number; color: string } | null = null
  private ready = false
  private styleSeq = 0

  constructor(container: HTMLElement, base: BaseStyle, prefs: LayerPrefs, private cb: EngineCallbacks = {}) {
    this.base = base
    this.prefs = { ...prefs }
    this.map = new maplibregl.Map({
      container,
      style: isImagery(base) ? satelliteStyle(base as 'satellite' | 'esri') : STYLE_URLS[base as keyof typeof STYLE_URLS],
      center: [-98.5, 39.5], zoom: 3.2, maxPitch: 75, attributionControl: false, fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: false },
    } as any)
    this.map.on('style.load', () => { void this.onStyleLoad() })
    this.map.on('click', 'route-hit', (e) => {
      const f = e.features?.[0]
      if (f) this.cb.onRouteClick?.(String(f.properties?.id), e.lngLat)
    })
    this.map.on('mouseenter', 'route-hit', () => { this.map.getCanvas().style.cursor = 'pointer' })
    this.map.on('mouseleave', 'route-hit', () => { this.map.getCanvas().style.cursor = '' })
    this.map.on('rotate', () => this.drawHeading())
    this.map.on('move', () => this.cb.onMove?.())
    this.map.on('moveend', () => this.cb.onMoveEnd?.())
    Object.keys(STYLE_URLS).forEach((n) => { fetchStyle(n).catch(() => {}) })
  }

  isReady() { return this.ready }
  destroy() { this.map.remove() }
  resize() { this.map.resize() }

  private async onStyleLoad() {
    const seq = ++this.styleSeq
    this.ready = false
    if (isImagery(this.base)) {
      if (!this.map.getSource('openmaptiles')) this.map.addSource('openmaptiles', { type: 'vector', url: OMTILES })
      const lib = await fetchStyle('liberty').catch(() => null)
      if (seq !== this.styleSeq) return
      for (const l of lib?.layers ?? []) {
        // on top of imagery only lines and labels make sense: area fills (land use, water, parks…) would hide the photo
        if (l.type === 'background' || l.type === 'fill' || (l.source && l.source !== 'openmaptiles') || this.map.getLayer(l.id)) continue
        try { this.map.addLayer(l) } catch { /* layer incompatible */ }
      }
    }
    this.addExtras()
    this.addRoutes()
    this.applyAll(true)
    this.ready = true
    this.cb.onStyleReady?.()
  }

  private addExtras() {
    if (!this.map.getSource('openmaptiles')) this.map.addSource('openmaptiles', { type: 'vector', url: OMTILES })
    for (const l of extraLayers(this.base)) if (!this.map.getLayer(l.id)) { try { this.map.addLayer(l) } catch (e) { console.warn('extra layer', l.id, e) } }
    const hasPoi = (this.map.getStyle().layers || []).some((l: any) => l['source-layer'] === 'poi' && l.id.startsWith('poi_'))
    if (!hasPoi && styleCache.liberty) {
      for (const l of styleCache.liberty.layers.filter((l: any) => l['source-layer'] === 'poi' && l.id.startsWith('poi_'))) {
        if (!this.map.getLayer(l.id)) { try { this.map.addLayer(l) } catch { /* sprite missing */ } }
      }
    }
  }

  private routesData(): any {
    return { type: 'FeatureCollection', features: this.clips.filter((c) => c.points.length > 1).map((c) => ({
      type: 'Feature', properties: { id: c.id, color: c.color, title: c.title },
      geometry: { type: 'LineString', coordinates: c.points.map((p) => [p.lon, p.lat]) },
    })) }
  }
  private labelData(): any {
    return { type: 'FeatureCollection', features: this.clips.filter((c) => c.points.length > 1).map((c) => {
      const mid = c.points[Math.floor(c.points.length / 2)]
      return { type: 'Feature', properties: { id: c.id, color: c.color, title: c.title }, geometry: { type: 'Point', coordinates: [mid.lon, mid.lat] } }
    }) }
  }
  private addRoutes() {
    const m = this.map
    if (!m.getSource('routes')) m.addSource('routes', { type: 'geojson', data: this.routesData() })
    if (!m.getSource('route-labels')) m.addSource('route-labels', { type: 'geojson', data: this.labelData() })
    if (!m.getLayer('route-glow')) {
      m.addLayer({ id: 'route-glow', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 10, 'line-opacity': 0.22 } })
      m.addLayer({ id: 'route-lines', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': 0.95 } })
      m.addLayer({ id: 'route-hit', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#000', 'line-width': 18, 'line-opacity': 0 } })
      m.addLayer({ id: 'route-labels', type: 'symbol', source: 'route-labels',
        layout: { 'text-field': ['get', 'title'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.05], 'text-anchor': 'top', 'text-optional': true, 'text-padding': 2 },
        paint: { 'text-color': ['get', 'color'], 'text-halo-color': '#0b0d12', 'text-halo-width': 1.3 } })
    }
    this.paintActive()
  }
  private paintActive() {
    if (!this.map.getLayer('route-lines')) return
    const a = this.activeId ?? ''
    this.map.setPaintProperty('route-lines', 'line-width', ['case', ['==', ['get', 'id'], a], 6, 4])
    this.map.setPaintProperty('route-lines', 'line-opacity', ['case', ['==', ['get', 'id'], a], 0.98, a ? 0.45 : 0.95])
  }

  private applyAll(instant = false) {
    this.applyStyleVisibility()
    this.applyTerrain(instant)
    this.applyGeoClip()
    this.syncStartMarkers()
    this.syncPhotoMarkers()
    this.drawHeading()
  }

  private applyStyleVisibility() {
    const layers = this.map.getStyle()?.layers ?? []
    for (const l of layers as any[]) {
      const g = classifyLayer(l)
      if (!g) continue
      try { this.map.setLayoutProperty(l.id, 'visibility', groupVisible(g, this.prefs) ? 'visible' : 'none') } catch { /* ignore */ }
      if (g === 'buildings') {
        // with 3D buildings off, keep 2D footprints past the style's maxzoom
        try { this.map.setLayerZoomRange(l.id, l.minzoom || 0, this.prefs.buildings3d ? (l.maxzoom ?? 24) : 24) } catch { /* ignore */ }
      }
    }
  }

  private ensureDem() {
    if (this.map.getSource('terrain')) return
    this.map.addSource('terrain', { type: 'raster-dem', tiles: [demSource?.sharedDemProtocolUrl ?? TERRAIN_TILES], tileSize: 256, encoding: 'terrarium', maxzoom: 15 })
  }
  private beforeRoutes() { return this.map.getLayer('route-glow') ? 'route-glow' : undefined }
  private applyTerrain(instant: boolean) {
    const m = this.map, p = this.prefs
    try { this.ensureDem() } catch (e) { console.warn('dem', e) }
    if (p.hillshade && !m.getLayer('hillshade')) {
      m.addLayer({ id: 'hillshade', type: 'hillshade', source: 'terrain', paint: { 'hillshade-exaggeration': 0.65, 'hillshade-shadow-color': '#0b0d12', 'hillshade-highlight-color': '#f3f4f6', 'hillshade-illumination-direction': 315 } } as any, m.getLayer('contour-lines') ? 'contour-lines' : this.beforeRoutes())
    }
    if (m.getLayer('hillshade')) m.setLayoutProperty('hillshade', 'visibility', p.hillshade ? 'visible' : 'none')
    if (p.contours && contoursSupported) this.ensureContours()
    for (const id of ['contour-lines', 'contour-labels']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', p.contours ? 'visible' : 'none')
    try { m.setTerrain(p.terrain3d ? { source: 'terrain', exaggeration: 2.0 } : null) } catch (e) { console.warn('terrain', e) }
    if (p.terrain3d) {
      try {
        (m as any).setSky?.(isImagery(this.base)
          ? { 'sky-color': '#7ea4c9', 'horizon-color': '#e7d3b0', 'fog-color': '#c9b89a', 'sky-horizon-blend': 0.25 }
          : { 'sky-color': '#1a2230', 'horizon-color': '#6b7c92', 'fog-color': '#1b212c', 'sky-horizon-blend': 0.2 })
      } catch { /* optional */ }
    }
    const pitch = p.terrain3d ? 60 : 0
    if (Math.abs(m.getPitch() - pitch) > 1) {
      const bearing = p.terrain3d ? (m.getBearing() || 28) : 0
      if (instant) m.jumpTo({ pitch, bearing }); else m.easeTo({ pitch, bearing, duration: 600 })
    }
  }
  private ensureContours() {
    const m = this.map
    if (!m.getSource('contours')) {
      m.addSource('contours', { type: 'vector', tiles: [demSource.contourProtocolUrl({ multiplier: 1, thresholds: CONTOUR_THRESHOLDS })], maxzoom: 15 })
    }
    const dark = this.base === 'dark' || this.base === 'fiord', sat = isImagery(this.base)
    const minor = sat ? 'rgba(255,255,230,0.45)' : dark ? 'rgba(237,210,150,0.42)' : 'rgba(90,70,40,0.45)'
    const major = sat ? 'rgba(255,245,200,0.85)' : dark ? 'rgba(247,224,170,0.8)' : 'rgba(80,60,30,0.75)'
    if (!m.getLayer('contour-lines')) {
      m.addLayer({ id: 'contour-lines', type: 'line', source: 'contours', 'source-layer': 'contours', layout: { 'line-cap': 'round' },
        paint: { 'line-color': ['match', ['get', 'level'], 1, major, minor], 'line-width': ['match', ['get', 'level'], 1, 1.15, 0.5] } } as any, this.beforeRoutes())
      m.addLayer({ id: 'contour-labels', type: 'symbol', source: 'contours', 'source-layer': 'contours', filter: ['==', ['get', 'level'], 1], minzoom: 11,
        layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'], 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-padding': 2 },
        paint: { 'text-color': sat || dark ? '#f3e6c4' : '#5a4a2a', 'text-halo-color': sat || dark ? '#0b0d12' : '#ffffff', 'text-halo-width': 1.1 } } as any, this.beforeRoutes())
    }
  }
  private applyGeoClip() {
    for (const id of ['route-glow', 'route-lines', 'route-hit']) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', this.prefs.routes ? 'visible' : 'none')
    if (this.map.getLayer('route-labels')) this.map.setLayoutProperty('route-labels', 'visibility', this.prefs.routes && this.prefs.routeLabels ? 'visible' : 'none')
  }

  private syncStartMarkers() {
    const want = new Set(this.prefs.pins && this.prefs.routes ? this.clips.filter((c) => c.points.length && c.id !== this.activeId).map((c) => c.id) : [])
    for (const [id, m] of this.startMarkers) if (!want.has(id)) { m.remove(); this.startMarkers.delete(id) }
    for (const c of this.clips) {
      if (!want.has(c.id)) continue
      const p = c.points[0]
      const existing = this.startMarkers.get(c.id)
      if (existing) { existing.setLngLat([p.lon, p.lat]); continue }
      const el = startEl(c.color)
      el.addEventListener('click', (e) => { e.stopPropagation(); this.cb.onRouteClick?.(c.id, { lat: p.lat, lng: p.lon }) })
      this.startMarkers.set(c.id, new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([p.lon, p.lat]).addTo(this.map))
    }
  }

  private syncPhotoMarkers() {
    const want = new Map(this.prefs.photos ? this.photos.map((p) => [p.id, p]) : [])
    for (const [id, v] of this.photoMarkers) if (!want.has(id)) { v.m.remove(); this.photoMarkers.delete(id) }
    for (const p of want.values()) {
      const key = `${p.thumb?.length ?? 0}|${p.heading ?? ''}|${p.color}|${p.title}`
      const ex = this.photoMarkers.get(p.id)
      if (ex && ex.key === key) { ex.m.setLngLat([p.lon, p.lat]); continue }
      ex?.m.remove()
      const el = photoEl(p)
      el.addEventListener('click', (e) => { e.stopPropagation(); this.cb.onPhotoClick?.(p.id) })
      const m = new maplibregl.Marker({ element: el, anchor: 'bottom', draggable: true }).setLngLat([p.lon, p.lat]).addTo(this.map)
      m.on('dragend', () => { const ll = m.getLngLat(); this.cb.onPhotoMoved?.(p.id, ll.lat, ll.lng) })
      this.photoMarkers.set(p.id, { m, key })
    }
  }

  private drawHeading() {
    const h = this.headingState
    if (!h) { this.heading?.remove(); this.heading = null; return }
    const deg = h.heading - this.map.getBearing()
    if (!this.heading) {
      this.heading = new maplibregl.Marker({ element: headingEl(h.color), anchor: 'center', pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
        .setLngLat([h.lon, h.lat]).addTo(this.map)
    }
    this.heading.setLngLat([h.lon, h.lat])
    const el = this.heading.getElement()
    el.style.setProperty('--cc', h.color)
    el.dataset.heading = String(Math.round(h.heading))
    const svg = el.querySelector<SVGElement>('.heading-arrow')
    if (svg) svg.style.transform = `rotate(${deg}deg)`
    el.querySelector('.heading-arrow path')?.setAttribute('fill', h.color)
  }

  // ---------- public API ----------
  setBase(base: BaseStyle) {
    if (base === this.base) return
    this.base = base
    this.ready = false
    this.map.setStyle(isImagery(base) ? satelliteStyle(base as 'satellite' | 'esri') : STYLE_URLS[base as keyof typeof STYLE_URLS], { diff: false })
  }
  setPrefs(p: LayerPrefs) {
    this.prefs = { ...p }
    if (this.map.isStyleLoaded() || this.ready) { try { this.applyAll(false) } catch (e) { console.warn('prefs', e) } }
  }
  setClips(clips: MapClip[], activeId: string | null) {
    this.clips = clips
    this.activeId = activeId
    ;(this.map.getSource('routes') as GeoJSONSource | undefined)?.setData(this.routesData())
    ;(this.map.getSource('route-labels') as GeoJSONSource | undefined)?.setData(this.labelData())
    this.paintActive()
    this.syncStartMarkers()
  }
  setPhotos(photos: MapPhoto[]) { this.photos = photos; this.syncPhotoMarkers() }
  setHeading(h: { lat: number; lon: number; heading: number; color: string } | null) { this.headingState = h; this.drawHeading() }
  fit(bbox: [number, number, number, number], opts: { padding?: number | { top: number; bottom: number; left: number; right: number }; maxZoom?: number; animate?: boolean } = {}) {
    const [w, s, e, n] = bbox
    if (![w, s, e, n].every(Number.isFinite)) return
    this.map.fitBounds([[w, s], [e, n]], { padding: opts.padding ?? 80, maxZoom: opts.maxZoom ?? 16, animate: opts.animate ?? true, duration: 700 })
  }
  flyTo(center: LngLatLike, zoom?: number) { this.map.flyTo({ center, zoom: zoom ?? Math.max(this.map.getZoom(), 15), duration: 700 }) }
  /** Current view for attribution: bounds [w,s,e,n] and zoom. */
  view(): MapView { const b = this.map.getBounds(); return { bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: this.map.getZoom() } }
  project(lon: number, lat: number) { return this.map.project([lon, lat]) }
  unproject(x: number, y: number) { return this.map.unproject([x, y]) }
}
