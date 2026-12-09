// Small persisted preferences (localStorage). Pure helpers take a Storage so tests can pass a fake.
export type BaseStyle = 'dark' | 'liberty' | 'bright' | 'positron' | 'fiord' | 'satellite' | 'esri'
export const BASE_STYLES: BaseStyle[] = ['dark', 'liberty', 'bright', 'positron', 'fiord', 'satellite', 'esri']
const IMAGERY = ['satellite', 'esri']

export interface LayerPrefs {
  roads: boolean; roadNames: boolean; buildings: boolean; buildings3d: boolean; housenumbers: boolean
  water: boolean; landcover: boolean; parks: boolean; boundaries: boolean; places: boolean; pois: boolean
  peaks: boolean; airports: boolean
  terrain3d: boolean; hillshade: boolean; contours: boolean
  routes: boolean; pins: boolean; routeLabels: boolean; photos: boolean
}
export const DEFAULT_LAYER_PREFS: LayerPrefs = {
  roads: true, roadNames: true, buildings: true, buildings3d: false, housenumbers: false, water: true,
  landcover: true, parks: true, boundaries: true, places: true, pois: true, peaks: false, airports: true,
  terrain3d: false, hillshade: false, contours: false,
  routes: true, pins: true, routeLabels: true, photos: true,
}

/** "map": map large + video window anchored on it (default). "video": video large, map as picture-in-picture. */
export type LayoutMode = 'map' | 'video'
export type Units = 'imperial' | 'metric'

export interface Prefs {
  base: BaseStyle
  lastVectorBase: Exclude<BaseStyle, 'satellite' | 'esri'>
  layers: LayerPrefs
  layout: LayoutMode
  units: Units
  cacheEnabled: boolean
  appKey: string
}
export const DEFAULT_PREFS: Prefs = { base: 'dark', lastVectorBase: 'dark', layers: DEFAULT_LAYER_PREFS, layout: 'map', units: 'imperial', cacheEnabled: false, appKey: '' }
export const PREFS_KEY = 'gc.prefs.v1'

type Store = Pick<Storage, 'getItem' | 'setItem'>
export function loadPrefs(store: Store | undefined = globalThis.localStorage): Prefs {
  let raw: any = null
  try { raw = JSON.parse(store?.getItem(PREFS_KEY) ?? 'null') } catch { raw = null }
  if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_PREFS)
  const layers = { ...DEFAULT_LAYER_PREFS }
  for (const k of Object.keys(layers) as Array<keyof LayerPrefs>) if (typeof raw.layers?.[k] === 'boolean') layers[k] = raw.layers[k]
  return {
    base: BASE_STYLES.includes(raw.base) ? raw.base : DEFAULT_PREFS.base,
    lastVectorBase: BASE_STYLES.includes(raw.lastVectorBase) && !IMAGERY.includes(raw.lastVectorBase) ? raw.lastVectorBase : 'dark',
    layers,
    layout: raw.layout === 'video' ? 'video' : 'map',
    units: raw.units === 'metric' ? 'metric' : 'imperial',
    cacheEnabled: !!raw.cacheEnabled,
    appKey: typeof raw.appKey === 'string' ? raw.appKey.trim() : '',
  }
}
export function savePrefs(p: Prefs, store: Store | undefined = globalThis.localStorage) {
  try { store?.setItem(PREFS_KEY, JSON.stringify(p)) } catch { /* storage full or disabled */ }
}
export const toggleLayout = (m: LayoutMode): LayoutMode => (m === 'map' ? 'video' : 'map')

/** Keyboard shortcut for swapping map/video: plain "S" (not while typing) or Ctrl/⌘+Shift+S anywhere. */
export function isSwapShortcut(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>, typing: boolean): boolean {
  if (e.key.toLowerCase() !== 's' || e.altKey) return false
  if ((e.ctrlKey || e.metaKey) && e.shiftKey) return true
  return !typing && !e.ctrlKey && !e.metaKey && !e.shiftKey
}

// ---------- formatting ----------
export function fmtSpeed(ms: number | undefined, u: Units) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  return u === 'imperial' ? `${(ms * 2.236936).toFixed(1)} mph` : `${(ms * 3.6).toFixed(1)} km/h`
}
export function fmtAlt(m: number | undefined, u: Units) {
  if (m == null || !Number.isFinite(m)) return '—'
  return u === 'imperial' ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`
}
export function fmtDist(m: number, u: Units) {
  if (u === 'imperial') { const mi = m / 1609.344; return mi < 0.1 ? `${Math.round(m * 3.28084)} ft` : `${mi.toFixed(mi < 10 ? 1 : 0)} mi` }
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`
}
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
export function fmtHeading(h: number | undefined) {
  if (h == null || !Number.isFinite(h)) return '—'
  const d = ((Math.round(h) % 360) + 360) % 360
  return `${d}° ${DIRS[Math.round(d / 45) % 8]}`
}
export function fmtDuration(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60)
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`
  const u = ['KB', 'MB', 'GB', 'TB']; let i = -1
  do { n /= 1024; i++ } while (n >= 1024 && i < u.length - 1)
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`
}
