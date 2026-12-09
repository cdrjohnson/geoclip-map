import { describe, expect, it } from 'vitest'
import { clampRect, clampWidth, heightFor, loadWinPrefs, moveRect, resizeRect, resolveRect, saveWinPrefs, sized, toggleDefault, WIN_KEY, type Spec } from '../src/windowGeom'
import { attributionFor, classifyLayer, imageryLayers, isImagery, satelliteStyle, usgsInView, USGS_BOUNDS, USGS_MAXZOOM, ESRI_TILES, USGS_TILES } from '../src/map/layers'
import { loadPrefs, PREFS_KEY } from '../src/prefs'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
const spec: Spec = { ratio: 9 / 16, chrome: 100, minW: 340, maxW: 1600 }
const stage = { w: 1400, h: 900 }
const r0 = { left: 400, top: 200, w: 480, h: heightFor(480, spec) }
const ratioOk = (r: { w: number; h: number }) => expect(Math.abs((r.h - spec.chrome) / r.w - spec.ratio)).toBeLessThan(0.01)

describe('window geometry', () => {
  it('resizes from the east edge keeping the aspect ratio and the west edge fixed', () => {
    const r = resizeRect(r0, 'e', 160, 0, spec, stage)
    expect(r.w).toBe(640); ratioOk(r); expect(r.left).toBe(400)
  })
  it('resizes from the west edge keeping the east edge fixed', () => {
    const r = resizeRect(r0, 'w', -100, 0, spec, stage)
    expect(r.w).toBe(580); expect(r.left + r.w).toBe(r0.left + r0.w); ratioOk(r)
  })
  it('north/south edges drive the media height; north keeps the bottom fixed', () => {
    const s = resizeRect(r0, 's', 0, 90, spec, stage)
    expect(s.w).toBe(640); ratioOk(s); expect(s.top).toBe(200)
    const n = resizeRect(r0, 'n', 0, -90, spec, stage)
    expect(n.w).toBe(640); expect(n.top + n.h).toBeCloseTo(r0.top + r0.h, -1)
  })
  it('corners follow the larger movement and keep the opposite corner', () => {
    const se = resizeRect(r0, 'se', 200, 10, spec, stage)
    expect(se.w).toBe(680); expect([se.left, se.top]).toEqual([400, 200]); ratioOk(se)
    const nw = resizeRect(r0, 'nw', -40, -200, spec, stage)
    expect(nw.left + nw.w).toBe(r0.left + r0.w); expect(nw.top + nw.h).toBeCloseTo(r0.top + r0.h, -1); ratioOk(nw)
  })
  it('respects min and max sizes and the map bounds', () => {
    expect(resizeRect(r0, 'e', -1000, 0, spec, stage).w).toBe(340)
    const big = resizeRect(r0, 'se', 5000, 5000, spec, stage)
    expect(big.w).toBeLessThanOrEqual(1400 - 16); expect(big.top + big.h).toBeLessThanOrEqual(900 - 8); expect(big.left).toBeGreaterThanOrEqual(8)
    expect(clampWidth(5000, spec, { w: 800, h: 2000 })).toBe(784)
    expect(clampWidth(100, spec, { w: 300, h: 300 })).toBeLessThan(340) // smaller than min when the map is tiny
  })
  it('moves within the map and clamps positions', () => {
    expect(moveRect(r0, -9999, 9999, stage)).toMatchObject({ left: 8, top: 900 - r0.h - 8 })
    expect(clampRect({ left: 2000, top: -50, w: 400, h: 300 }, stage)).toMatchObject({ left: 1400 - 408, top: 8 })
    expect(sized({ left: 0, top: 0 }, 9999, spec, stage).w).toBeLessThanOrEqual(1384)
  })
  it('remembers size/position per window and toggles to the default size', () => {
    const s = mem()
    saveWinPrefs({ video: { user: { w: 700, left: 30, top: 40 } }, pip: { user: { w: 300 } } }, s)
    const p = loadWinPrefs(s)
    expect(p.video).toEqual({ useDefault: false, user: { w: 700, left: 30, top: 40 } })
    const auto = () => ({ left: 500, top: 60 })
    expect(resolveRect(p.video, 470, auto, spec, stage)).toMatchObject({ left: 30, top: 40, w: 700 })
    const t = toggleDefault(p.video!)
    expect(t.useDefault).toBe(true)
    expect(resolveRect(t, 470, auto, spec, stage)).toMatchObject({ left: 500, top: 60, w: 470 })
    expect(toggleDefault(t).useDefault).toBe(false)
    expect(toggleDefault({}).useDefault).toBe(false) // nothing to toggle to
    s.setItem(WIN_KEY, '{bad'); expect(loadWinPrefs(s)).toEqual({})
    s.setItem(WIN_KEY, JSON.stringify({ photo: { user: { w: 'x' } } })); expect(loadWinPrefs(s).photo?.user).toBeUndefined()
  })
})

describe('satellite imagery', () => {
  it('stacks USGS (US only, z9+) over Sentinel-2 so areas without USGS fall back instead of going blank', () => {
    const { sources, layers } = imageryLayers('satellite')
    expect(layers[0].id).toBe('s2')
    const usgs = layers.filter((l) => l.id.startsWith('usgs'))
    expect(usgs.length).toBe(Object.keys(USGS_BOUNDS).length)
    expect(sources['usgs-conus']).toMatchObject({ tiles: [USGS_TILES], maxzoom: USGS_MAXZOOM, minzoom: 9, bounds: USGS_BOUNDS.conus })
    expect(USGS_TILES).toMatch(/^https:\/\/basemap\.nationalmap\.gov\/arcgis\/rest\/services\/USGSImageryOnly\/MapServer\/tile\/\{z\}\/\{y\}\/\{x\}$/)
  })
  it('Esri is a separate opt-in style', () => {
    const st = satelliteStyle('esri')
    expect(st.layers.map((l: any) => l.id)).toEqual(['esri'])
    expect(st.sources.esri.tiles).toEqual([ESRI_TILES])
    expect(isImagery('esri') && isImagery('satellite') && !isImagery('dark')).toBe(true)
    expect(classifyLayer({ id: 'esri' })).toBeNull(); expect(classifyLayer({ id: 'usgs-conus' })).toBeNull()
  })
  it('credits only the imagery on screen', () => {
    const prescott = { bounds: [-112.5, 34.5, -112.4, 34.6] as [number, number, number, number], zoom: 17 }
    const rhine = { bounds: [7.5, 50.3, 7.7, 50.4] as [number, number, number, number], zoom: 15 }
    expect(usgsInView(prescott)).toBe(true); expect(usgsInView(rhine)).toBe(false)
    expect(usgsInView({ ...prescott, zoom: 6 })).toBe(false)
    const lp = { terrain3d: false, hillshade: false, contours: false }
    expect(attributionFor('satellite', lp, prescott)).toMatch(/USGS The National Map.*Sentinel-2 cloudless/)
    expect(attributionFor('satellite', lp, rhine)).not.toMatch(/USGS/)
    expect(attributionFor('satellite', lp, rhine)).toMatch(/EOX.*CC BY-NC-SA 4\.0/)
    const esri = attributionFor('esri', lp, rhine)
    expect(esri).toMatch(/Powered by .*Esri/); expect(esri).toMatch(/Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community/)
    expect(esri).toContain('https://goto.arcgisonline.com/maps/World_Imagery'); expect(esri).not.toMatch(/Sentinel|USGS/)
    expect(attributionFor('dark', { ...lp, hillshade: true })).toMatch(/OpenStreetMap.*Terrain/)
  })
  it('keeps esri as a saved base style but never as the street style to return to', () => {
    const s = mem(); s.setItem(PREFS_KEY, JSON.stringify({ base: 'esri', lastVectorBase: 'esri' }))
    const p = loadPrefs(s)
    expect(p.base).toBe('esri'); expect(p.lastVectorBase).toBe('dark')
  })
})
