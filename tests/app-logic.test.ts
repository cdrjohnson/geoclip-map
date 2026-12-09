import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DEFAULT_LAYER_PREFS, isSwapShortcut, loadPrefs, PREFS_KEY, savePrefs, toggleLayout, fmtHeading, fmtSpeed, fmtAlt, DEFAULT_PREFS } from '../src/prefs'
import { versionLabel } from '../src/platform'
import { filterClips, monthOptions } from '../src/filter'
import { attributionFor, classifyLayer, groupVisible } from '../src/map/layers'
import { dropboxPathFor, mergeLibraries, toRemote } from '../src/librarySync'
import type { Clip } from '../src/types'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m } }

describe('preferences', () => {
  it('defaults: dark map, map-large layout, all GeoClip layers on (incl. Photos)', () => {
    const p = loadPrefs(mem())
    expect(p.base).toBe('dark')
    expect(p.layout).toBe('map')
    expect(p.layers.photos).toBe(true)
    expect(p.layers.routes && p.layers.pins && p.layers.routeLabels).toBe(true)
  })
  it('persists layer toggles, base style and the map/video swap choice', () => {
    const s = mem()
    savePrefs({ ...DEFAULT_PREFS, base: 'satellite', layout: 'video', layers: { ...DEFAULT_LAYER_PREFS, contours: true, photos: false } }, s)
    const p = loadPrefs(s)
    expect(p.base).toBe('satellite')
    expect(p.layout).toBe('video')
    expect(p.layers.contours).toBe(true)
    expect(p.layers.photos).toBe(false)
  })
  it('ignores junk and unknown keys in stored prefs', () => {
    const s = mem()
    s.setItem(PREFS_KEY, JSON.stringify({ base: 'nope', layout: 'sideways', layers: { roads: 'yes', water: false, bogus: true } }))
    const p = loadPrefs(s)
    expect(p.base).toBe('dark'); expect(p.layout).toBe('map')
    expect(p.layers.roads).toBe(true); expect(p.layers.water).toBe(false)
    expect('bogus' in p.layers).toBe(false)
    s.setItem(PREFS_KEY, '{not json'); expect(loadPrefs(s).base).toBe('dark')
  })
  it('swap toggles between map-large and video-large', () => {
    expect(toggleLayout('map')).toBe('video')
    expect(toggleLayout('video')).toBe('map')
  })
  it('swap shortcut: S (not while typing) or Ctrl/Cmd+Shift+S anywhere', () => {
    const k = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o })
    expect(isSwapShortcut(k('s'), false)).toBe(true)
    expect(isSwapShortcut(k('S'), true)).toBe(false)
    expect(isSwapShortcut(k('S', { ctrlKey: true, shiftKey: true }), true)).toBe(true)
    expect(isSwapShortcut(k('s', { ctrlKey: true }), false)).toBe(false)
    expect(isSwapShortcut(k('x'), false)).toBe(false)
  })
  it('formats telemetry', () => {
    expect(fmtSpeed(10, 'imperial')).toBe('22.4 mph')
    expect(fmtSpeed(10, 'metric')).toBe('36.0 km/h')
    expect(fmtAlt(100, 'metric')).toBe('100 m')
    expect(fmtHeading(359.6)).toBe('0° N')
    expect(fmtHeading(91)).toBe('91° E')
  })
})

describe('app version', () => {
  it('shows the package version (1.1.0) as "v1.1.0" and package.json, tauri.conf.json and Cargo.toml agree', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const tauri = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
    const cargo = readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8').match(/^version\s*=\s*"([^"]+)"/m)![1]
    expect(versionLabel(pkg.version)).toBe(`v${pkg.version}`)
    expect(versionLabel('v1.2.3')).toBe('v1.2.3')
    expect(versionLabel(pkg.version)).toBe('v1.1.0')
    expect(tauri.version).toBe(pkg.version)
    expect(cargo).toBe(pkg.version)
  })
})

const clip = (o: Partial<Clip>): Clip => ({ id: 'x', title: 'Clip', type: 'drone', fileName: 'a.mp4', size: 1, duration: 1, recordedAt: Date.UTC(2026, 10, 20), addedAt: 1, offsetSec: 0, source: 'dji-srt', distanceM: 0, ...o })

describe('library filters', () => {
  const now = Date.UTC(2026, 10, 28)
  const lib = [
    clip({ id: 'd', title: 'Sabino Canyon flight', type: 'drone', recordedAt: Date.UTC(2026, 10, 25) }),
    clip({ id: 'g', title: 'Mt Lemmon ride', type: 'gopro', source: 'gopro-gpmf', recordedAt: Date.UTC(2026, 9, 1) }),
    clip({ id: 'p', title: 'IMG_2001', type: 'photo', source: 'none', recordedAt: Date.UTC(2026, 10, 27), photo: { placement: 'exif', format: 'jpeg', make: 'Apple' } }),
  ]
  it('filters by type including Photo', () => {
    expect(filterClips(lib, { search: '', date: 'all', type: 'photo' }, now).map((c) => c.id)).toEqual(['p'])
    expect(filterClips(lib, { search: '', date: 'all', type: 'all' }, now).map((c) => c.id)).toEqual(['p', 'd', 'g'])
  })
  it('filters by date range and month', () => {
    expect(filterClips(lib, { search: '', date: '7', type: 'all' }, now).map((c) => c.id)).toEqual(['p', 'd'])
    expect(filterClips(lib, { search: '', date: 'month:2026-10', type: 'all' }, now).map((c) => c.id)).toEqual(['g'])
    expect(monthOptions(lib).map((o) => o.value)).toEqual(['month:2026-11', 'month:2026-10'])
  })
  it('searches titles, types, telemetry source and camera make', () => {
    expect(filterClips(lib, { search: 'canyon', date: 'all', type: 'all' }, now).map((c) => c.id)).toEqual(['d'])
    expect(filterClips(lib, { search: 'gpmf', date: 'all', type: 'all' }, now).map((c) => c.id)).toEqual(['g'])
    expect(filterClips(lib, { search: 'apple', date: 'all', type: 'all' }, now).map((c) => c.id)).toEqual(['p'])
  })
})

describe('map layers', () => {
  it('classifies OpenMapTiles layers into overlay groups', () => {
    expect(classifyLayer({ id: 'road_major', source: 'openmaptiles', 'source-layer': 'transportation' })).toBe('roads')
    expect(classifyLayer({ id: 'building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building' })).toBe('buildings3d')
    expect(classifyLayer({ id: 'poi_r1', source: 'openmaptiles', 'source-layer': 'poi' })).toBe('pois')
    expect(classifyLayer({ id: 'route-lines', source: 'routes' })).toBeNull()
    expect(classifyLayer({ id: 's2' })).toBeNull()
  })
  it('3D buildings need Buildings on', () => {
    expect(groupVisible('buildings3d', { ...DEFAULT_LAYER_PREFS, buildings: false, buildings3d: true })).toBe(false)
    expect(groupVisible('buildings3d', { ...DEFAULT_LAYER_PREFS, buildings: true, buildings3d: true })).toBe(true)
  })
  it('attribution: OSM always, EOX CC BY-NC-SA on satellite, terrain credit when terrain layers are on', () => {
    const street = attributionFor('dark', DEFAULT_LAYER_PREFS)
    expect(street).toMatch(/OpenStreetMap/); expect(street).not.toMatch(/EOX/); expect(street).not.toMatch(/Mapzen/)
    const sat = attributionFor('satellite', { ...DEFAULT_LAYER_PREFS, hillshade: true })
    expect(sat).toMatch(/CC BY-NC-SA 4\.0/); expect(sat).toMatch(/Copernicus Sentinel data 2025/); expect(sat).toMatch(/OpenStreetMap/); expect(sat).toMatch(/Mapzen \/ AWS/)
  })
})

describe('library sync', () => {
  it('stores videos, photos and frames in separate app-folder paths', () => {
    expect(dropboxPathFor({ type: 'drone', fileName: 'DJI_0001.MP4' })).toBe('/videos/DJI_0001.MP4')
    expect(dropboxPathFor({ type: 'photo', fileName: 'IMG:1.JPG', photo: { placement: 'exif', format: 'jpeg' } })).toBe('/photos/IMG_1.JPG')
    expect(dropboxPathFor({ type: 'photo', fileName: 'f.jpg', photo: { placement: 'frame', format: 'jpeg' } })).toBe('/photos/frames/f.jpg')
  })
  it('never syncs machine-specific paths', () => {
    expect(toRemote(clip({ localPath: 'C:\\x.mp4', cachePath: 'c', uploadError: 'e' }))).not.toHaveProperty('localPath')
  })
  it('merges: newest edit wins, local paths kept, remote-only added, local deletions respected', () => {
    const local = [clip({ id: 'a', offsetSec: 1, updatedAt: 10, localPath: 'C:\\a.mp4' }), clip({ id: 'b', updatedAt: 50 })]
    const remote = [clip({ id: 'a', offsetSec: 3, updatedAt: 20 }), clip({ id: 'b', title: 'old', updatedAt: 40 }), clip({ id: 'c' }), clip({ id: 'z' })]
    const r = mergeLibraries(local, remote, new Set(['z']))
    const a = r.clips.find((c) => c.id === 'a')!
    expect(a.offsetSec).toBe(3); expect(a.localPath).toBe('C:\\a.mp4')
    expect(r.clips.find((c) => c.id === 'b')!.title).toBe('Clip')
    expect(r.added).toEqual(['c']); expect(r.updated).toEqual(['a'])
    expect(r.clips.some((c) => c.id === 'z')).toBe(false)
  })
})
