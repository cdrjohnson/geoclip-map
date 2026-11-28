import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { TopBar } from './components/TopBar'
import { Library, type UploadProgress } from './components/Library'
import { LayersPanel } from './components/LayersPanel'
import { VideoWindow, type VideoHandle } from './components/VideoWindow'
import { PhotoWindow } from './components/PhotoWindow'
import { ImportDialog } from './components/ImportDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { MatchDialog } from './components/MatchDialog'
import { LayersIcon, SwapIcon } from './icons'
import { MapEngine, hasContours } from './map/engine'
import { attributionFor, BASE_LABEL } from './map/layers'
import { isSwapShortcut, loadPrefs, savePrefs, toggleLayout, type Prefs } from './prefs'
import { APP_VERSION, isDesktop } from './platform'
import { DEFAULT_FILTERS, filterClips, type Filters } from './filter'
import { TYPE_COLOR, type Clip, type ClipType, type TrackPoint } from './types'
import * as lib from './library'
import { completeWebRedirect, ENV_DROPBOX_KEY, loadSession, saveSession, startDropboxAuth, type DropboxSession } from './dropbox/auth'
import { DropboxClient } from './dropbox/client'
import { uploadLarge } from './dropbox/upload'
import { dropboxPathFor, mergeLibraries, pullLibrary, pullTrack, pushLibrary, pushTrack, trackPath } from './librarySync'
import { fromBrowserFiles, localUrl, pathSource, pickDesktopFiles, sourceOf, type PickedFile } from './files'
import { fileSource, type ByteSource } from './telemetry/bytes'
import { analyzeFiles, buildPhotoClip, buildVideoClip, photoThumb, readTrackFile, videoThumb, type ImportItem } from './importer'
import { detectTelemetry } from './telemetry/detect'
import { decimate } from './telemetry/geo'
import { seekTimeForClick, type Position } from './sync'
import { captureFrameJpeg } from './frame'
import { frameFileName } from './photos'
import { cacheName, cachedUrl, downloadToCache } from './cache'

const DELETED_KEY = 'gc.deleted'
const loadDeleted = () => new Set<string>(JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]'))
const blobToDataUrl = (b: Blob) => new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(b) })
const isTyping = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) }

type VideoSrc = { url: string; from: 'local' | 'cache' | 'dropbox' }

export function App() {
  const [prefs, setPrefsRaw] = useState<Prefs>(loadPrefs)
  const setPrefs = useCallback((patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => {
    setPrefsRaw((p) => { const n = { ...p, ...(typeof patch === 'function' ? patch(p) : patch) }; savePrefs(n); return n })
  }, [])
  const [clips, setClips] = useState<Clip[]>([])
  const clipsRef = useRef(clips); clipsRef.current = clips
  const [tracks, setTracks] = useState<Record<string, TrackPoint[]>>({})
  const tracksRef = useRef(tracks); tracksRef.current = tracks
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [openAt, setOpenAt] = useState<{ t?: number; anchor: { lat: number; lon: number } | null }>({ anchor: null })
  const [videoSrc, setVideoSrc] = useState<VideoSrc | null>(null)
  const [videoErr, setVideoErr] = useState<string | undefined>()
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [photoUrl, setPhotoUrl] = useState<{ url: string | null; note?: string }>({ url: null })
  const [session, setSession] = useState<DropboxSession | null>(loadSession)
  const [account, setAccount] = useState('')
  const [dbxBusy, setDbxBusy] = useState('')
  const [dbxError, setDbxError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [uploads, setUploads] = useState<Record<string, UploadProgress>>({})
  const [importing, setImporting] = useState<{ items: ImportItem[]; status: string } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [layersOpen, setLayersOpen] = useState(false)
  const [matchOpen, setMatchOpen] = useState<{ track: { name: string; points: TrackPoint[] } | null } | null>(null)
  const [placing, setPlacing] = useState<string | null>(null)
  const [toast, setToast] = useState('')
  const [savingFrame, setSavingFrame] = useState(false)
  const [engine, setEngine] = useState<MapEngine | null>(null)
  const [stage, setStage] = useState({ w: 1000, h: 700 })
  const sessionFiles = useRef(new Map<string, File>())
  const videoRef = useRef<VideoHandle>(null)
  const mapEl = useRef<HTMLDivElement>(null)
  const stageEl = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const filePurpose = useRef<{ kind: 'import' } | { kind: 'sidecar'; key: string } | { kind: 'track' }>({ kind: 'import' })
  const appKey = prefs.appKey || ENV_DROPBOX_KEY

  const flash = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? '' : t)), 5000) }, [])

  // ---------- Dropbox client ----------
  const client = useMemo(() => (session && appKey ? new DropboxClient({ appKey, session, onSession: (s) => saveSession(s) }) : null), [session, appKey])
  const clientRef = useRef(client); clientRef.current = client

  // ---------- library state helpers ----------
  const updateClip = useCallback((id: string, patch: Partial<Clip>) => {
    setClips((prev) => prev.map((c) => {
      if (c.id !== id) return c
      const n = { ...c, ...patch }
      void lib.putClip(n)
      return n
    }))
  }, [])
  const pushTimer = useRef<number | undefined>(undefined)
  const schedulePush = useCallback(() => {
    window.clearTimeout(pushTimer.current)
    pushTimer.current = window.setTimeout(() => {
      const c = clientRef.current
      if (c) void pushLibrary(c, clipsRef.current).catch((e) => console.warn('library sync', e))
    }, 1500)
  }, [])

  // ---------- startup ----------
  useEffect(() => {
    void (async () => {
      const all = await lib.allClips()
      const tr: Record<string, TrackPoint[]> = {}
      for (const c of all) { if (c.type !== 'photo') { const t = await lib.getTrack(c.id); if (t) tr[c.id] = t } }
      // uploads interrupted by closing the app resume from where they stopped
      setClips(all.map((c) => (c.uploadState === 'uploading' ? { ...c, uploadState: 'pending' as const } : c)).sort((a, b) => b.recordedAt - a.recordedAt))
      setTracks(tr)
      try {
        const s = await completeWebRedirect()
        if (s) { saveSession(s); setSession(s) }
      } catch (e: any) { setDbxError(String(e?.message ?? e)) }
    })()
  }, [])

  // ---------- connect: account + library sync ----------
  useEffect(() => {
    if (!client) { setAccount(''); return }
    let stop = false
    void (async () => {
      setSyncing(true)
      try {
        const a = await client.account()
        if (stop) return
        setAccount(a.name?.display_name ?? a.email ?? '')
        const remote = await pullLibrary(client)
        const merged = mergeLibraries(clipsRef.current, remote, loadDeleted())
        for (const id of merged.added) {
          const c = merged.clips.find((x) => x.id === id)!
          if (c.type !== 'photo') {
            const pts = await pullTrack(client, id).catch(() => null)
            if (pts) { await lib.putTrack(id, pts); setTracks((t) => ({ ...t, [id]: pts })) }
          }
        }
        for (const c of merged.clips) if (merged.added.includes(c.id) || merged.updated.includes(c.id)) await lib.putClip(c)
        if (!stop) setClips(merged.clips)
        if (merged.added.length) flash(`Synced ${merged.added.length} item(s) from Dropbox.`)
      } catch (e: any) {
        if (!stop) setDbxError(String(e?.message ?? e))
      } finally { if (!stop) setSyncing(false) }
    })()
    return () => { stop = true }
  }, [client, flash])

  // ---------- upload queue ----------
  const uploading = useRef(false)
  const failed = useRef(new Set<string>())
  const uploadSource = useCallback(async (c: Clip): Promise<ByteSource | null> => {
    if (c.localPath && isDesktop()) {
      const ok = await invoke<boolean>('allow_path', { path: c.localPath }).catch(() => false)
      if (ok) return pathSource(c.localPath, c.size, c.fileName)
    }
    const f = sessionFiles.current.get(c.id)
    if (f) return fileSource(f)
    const b = await lib.getBlob(c.id)
    if (b) return fileSource(Object.assign(b, { name: c.fileName }))
    return null
  }, [])

  useEffect(() => {
    if (!client || uploading.current || syncing) return
    const next = clips.find((c) => (c.uploadState === 'pending' || c.uploadState === 'uploading') && !failed.current.has(c.id))
    if (!next) return
    uploading.current = true
    void (async () => {
      const c = next
      try {
        const src = await uploadSource(c)
        if (!src) { updateClip(c.id, { uploadState: 'error', uploadError: 'The original file is not available on this computer. Import it again to upload.' }); return }
        updateClip(c.id, { uploadState: 'uploading', uploadError: undefined })
        const state = await lib.getUploadState(c.id)
        let last = { t: performance.now(), sent: state?.offset ?? 0 }, rate = 0
        const r = await uploadLarge(client, (o, l) => src.read(o, l), src.size, c.dropboxPath ?? dropboxPathFor(c), {
          state,
          onState: (s) => lib.putUploadState(c.id, s),
          onProgress: (sent, total) => {
            const now = performance.now()
            if (now - last.t > 800) { rate = ((sent - last.sent) / (now - last.t)) * 1000; last = { t: now, sent } }
            setUploads((u) => ({ ...u, [c.id]: { sent, total, rate, name: c.fileName } }))
          },
        })
        await lib.putUploadState(c.id, null)
        const patch: Partial<Clip> = { dropboxPath: r.path_display, uploadState: 'done', uploadError: undefined, updatedAt: Date.now() }
        const pts = tracksRef.current[c.id]
        if (c.type !== 'photo' && pts?.length) { await pushTrack(client, c.id, pts); patch.dropboxTrackPath = trackPath(c.id) }
        if (c.type === 'photo' && !c.thumb) {
          try { patch.thumb = await blobToDataUrl(await client.thumbnail(r.path_display, 'w256h256')) } catch { /* no thumbnail */ }
        }
        updateClip(c.id, patch)
        schedulePush()
      } catch (e: any) {
        failed.current.add(c.id)
        updateClip(c.id, { uploadState: 'error', uploadError: String(e?.message ?? e) })
      } finally {
        setUploads((u) => { const { [c.id]: _, ...rest } = u; return rest })
        uploading.current = false
        setClips((x) => [...x]) // re-run the queue
      }
    })()
  }, [client, clips, syncing, uploadSource, updateClip, schedulePush])

  // ---------- map ----------
  useEffect(() => {
    if (!mapEl.current) return
    const e = new MapEngine(mapEl.current, prefs.base, prefs.layers, {})
    setEngine(e)
    ;(window as any).__gc = { engine: e }
    return () => { e.destroy(); setEngine(null) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { engine?.setBase(prefs.base) }, [engine, prefs.base])
  useEffect(() => { engine?.setPrefs(prefs.layers) }, [engine, prefs.layers])

  const shown = useMemo(() => filterClips(clips, filters), [clips, filters])
  const mapClips = useMemo(() => shown.filter((c) => c.type !== 'photo' && (tracks[c.id]?.length ?? 0) > 1).map((c) => ({ id: c.id, title: c.title, color: TYPE_COLOR[c.type], points: decimate(tracks[c.id], 4000) })), [shown, tracks])
  const mapPhotos = useMemo(() => shown.filter((c) => c.type === 'photo' && c.photo?.lat != null && c.photo?.lon != null).map((c) => ({ id: c.id, title: c.title, lat: c.photo!.lat!, lon: c.photo!.lon!, thumb: c.thumb, heading: c.photo!.heading, color: TYPE_COLOR.photo })), [shown])
  useEffect(() => { engine?.setClips(mapClips, activeId) }, [engine, mapClips, activeId])
  useEffect(() => { engine?.setPhotos(mapPhotos) }, [engine, mapPhotos])

  // fit to the library the first time it loads
  const fitted = useRef(false)
  useEffect(() => {
    if (!engine || fitted.current || !clips.length) return
    const pts: Array<[number, number]> = []
    for (const c of clips) { if (c.bbox) { pts.push([c.bbox[0], c.bbox[1]], [c.bbox[2], c.bbox[3]]) } if (c.photo?.lat != null) pts.push([c.photo.lon!, c.photo.lat]) }
    if (!pts.length) return
    fitted.current = true
    engine.fit([Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))], { animate: false, maxZoom: 14 })
  }, [engine, clips])

  // stage size for floating windows; map resize on layout change
  useEffect(() => {
    if (!stageEl.current) return
    const ro = new ResizeObserver(([e]) => setStage({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(stageEl.current)
    return () => ro.disconnect()
  }, [])
  const active = clips.find((c) => c.id === activeId) ?? null
  const layout = active ? prefs.layout : 'map'
  useEffect(() => {
    if (!engine) return
    const t = window.setTimeout(() => {
      engine.resize()
      if (layout === 'video' && active?.bbox) engine.fit(active.bbox, { padding: 24, animate: false })
    }, 30)
    return () => window.clearTimeout(t)
  }, [engine, layout, activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- opening clips & photos ----------
  const openClip = useCallback((c: Clip, at?: { lat: number; lng: number }) => {
    if (c.type === 'photo') {
      setPhotoId(c.id)
      if (c.photo?.lat != null) engine?.flyTo([c.photo.lon!, c.photo.lat], undefined)
      return
    }
    const pts = tracksRef.current[c.id] ?? []
    const t = at && pts.length ? seekTimeForClick(pts, at.lat, at.lng, c.offsetSec, c.duration || Infinity) ?? undefined : undefined
    const anchorPt = at ? { lat: at.lat, lon: at.lng } : pts.length ? { lat: pts[0].lat, lon: pts[0].lon } : null
    if (c.id === activeId) {
      if (t != null) videoRef.current?.seek(t)
      return
    }
    setActiveId(c.id)
    setOpenAt({ t, anchor: anchorPt })
    if (!at && c.bbox && engine && prefs.layout === 'map') {
      // leave room on the right for the video window
      const w = Math.min(470, Math.max(400, stage.w * 0.36))
      engine.fit(c.bbox, { padding: { top: 70, bottom: 50, left: 60, right: Math.min(stage.w * 0.6, w + 80) }, maxZoom: 16 })
    }
  }, [activeId, engine, prefs.layout, stage.w])

  // route / pin clicks: on the open clip = seek, elsewhere = open that clip at that point
  useEffect(() => {
    if (!engine) return
    ;(engine as any).cb.onRouteClick = (id: string, ll: { lat: number; lng: number }) => { const c = clipsRef.current.find((x) => x.id === id); if (c) openClip(c, ll) }
    ;(engine as any).cb.onPhotoClick = (id: string) => setPhotoId(id)
    ;(engine as any).cb.onPhotoMoved = (id: string, lat: number, lon: number) => {
      const c = clipsRef.current.find((x) => x.id === id)
      if (c?.photo) { updateClip(id, { photo: { ...c.photo, lat, lon, placement: 'manual' }, updatedAt: Date.now() }); schedulePush() }
    }
  }, [engine, openClip, updateClip, schedulePush])

  // resolve where to play the active clip from
  useEffect(() => {
    setVideoSrc(null); setVideoErr(undefined)
    if (!active) return
    let stop = false
    void (async () => {
      try {
        let src: VideoSrc | null = null
        if (active.localPath && isDesktop() && await invoke<boolean>('allow_path', { path: active.localPath }).catch(() => false)) src = { url: convertFileSrc(active.localPath), from: 'local' }
        if (!src) { const f = sessionFiles.current.get(active.id); if (f) src = { url: localUrl({ file: f })!, from: 'local' } }
        if (!src) { const u = await cachedUrl(cacheName(active.id, active.fileName)); if (u) src = { url: u, from: 'cache' } }
        if (!src && active.dropboxPath && client) {
          const link = await client.temporaryLink(active.dropboxPath)
          src = { url: link, from: 'dropbox' }
          if (prefs.cacheEnabled && isDesktop()) void downloadToCache(link, cacheName(active.id, active.fileName), active.size).catch((e) => console.warn('cache', e))
        }
        if (stop) return
        if (src) setVideoSrc(src)
        else setVideoErr(active.dropboxPath ? 'Connect Dropbox (Settings) to stream this clip.' : 'The original file is not on this computer and the clip has not been uploaded.')
      } catch (e: any) { if (!stop) setVideoErr(String(e?.message ?? e)) }
    })()
    return () => { stop = true }
  }, [active?.id, active?.dropboxPath, client]) // eslint-disable-line react-hooks/exhaustive-deps

  // resolve the photo viewer image
  const openPhoto = clips.find((c) => c.id === photoId && c.type === 'photo') ?? null
  useEffect(() => {
    setPhotoUrl({ url: null })
    if (!openPhoto) return
    let stop = false, made: string | null = null
    void (async () => {
      const fmt = openPhoto.photo?.format
      let url: string | null = null, note: string | undefined
      if (fmt === 'jpeg') {
        if (openPhoto.localPath && isDesktop() && await invoke<boolean>('allow_path', { path: openPhoto.localPath }).catch(() => false)) url = convertFileSrc(openPhoto.localPath)
        if (!url) { const f = sessionFiles.current.get(openPhoto.id) ?? await lib.getBlob(openPhoto.id); if (f) url = made = URL.createObjectURL(f) }
        if (!url && openPhoto.dropboxPath && client) url = await client.temporaryLink(openPhoto.dropboxPath).catch(() => null)
      } else if (openPhoto.dropboxPath && client) {
        try { url = made = URL.createObjectURL(await client.thumbnail(openPhoto.dropboxPath, 'w2048h1536')) } catch { note = 'Preview not available yet.' }
      } else note = `${(fmt ?? 'this').toUpperCase()} photos are previewed through Dropbox once uploaded.`
      if (!stop) setPhotoUrl({ url, note: url ? undefined : note ?? 'The photo is not available on this computer.' })
    })()
    return () => { stop = true; if (made) URL.revokeObjectURL(made) }
  }, [openPhoto?.id, openPhoto?.dropboxPath, client]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- heading arrow ----------
  const onPosition = useCallback((p: Position | null) => {
    if (!engine || !active) return
    engine.setHeading(p ? { lat: p.lat, lon: p.lon, heading: p.heading, color: TYPE_COLOR[active.type] } : null)
    if (p && layout === 'video') {
      // keep the arrow inside the picture-in-picture map
      const b = engine.map.getBounds()
      if (!b.contains([p.lon, p.lat])) engine.map.panTo([p.lon, p.lat], { duration: 300 })
    }
  }, [engine, active, layout])
  useEffect(() => { if (!active) engine?.setHeading(null) }, [active, engine])

  // ---------- swap & keyboard ----------
  const swap = useCallback(() => setPrefs((p) => ({ layout: toggleLayout(p.layout) })), [setPrefs])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = isTyping(e)
      if (isSwapShortcut(e, typing)) { if (activeId) { e.preventDefault(); swap() } return }
      if (typing) return
      if (e.key === 'Escape') { if (placing) setPlacing(null); else if (photoId) setPhotoId(null); else if (activeId) setActiveId(null); else setLayersOpen(false) }
      if (!activeId) return
      const v = videoRef.current?.video
      if (e.key === ' ' && v) { e.preventDefault(); if (v.paused) void v.play(); else v.pause() }
      if (e.key === 'ArrowLeft' && v) v.currentTime = Math.max(0, v.currentTime - 5)
      if (e.key === 'ArrowRight' && v) v.currentTime = Math.min(v.duration || 0, v.currentTime + 5)
      if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) document.querySelector<HTMLButtonElement>('[data-testid="btn-save-frame"]')?.click()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeId, photoId, placing, swap])

  // links in attributions open in the system browser on desktop
  const openLink = useCallback((url: string) => { if (isDesktop()) void invoke('open_external', { url }); else window.open(url, '_blank', 'noopener') }, [])
  useEffect(() => {
    if (!isDesktop()) return
    const h = (e: MouseEvent) => { const a = (e.target as HTMLElement).closest('a[href^="http"]') as HTMLAnchorElement | null; if (a) { e.preventDefault(); openLink(a.href) } }
    document.addEventListener('click', h)
    return () => document.removeEventListener('click', h)
  }, [openLink])

  // ---------- placing photos ----------
  useEffect(() => {
    if (!engine || !placing) return
    const h = (e: any) => {
      const c = clipsRef.current.find((x) => x.id === placing)
      if (c?.photo) { updateClip(c.id, { photo: { ...c.photo, lat: e.lngLat.lat, lon: e.lngLat.lng, placement: 'manual' }, updatedAt: Date.now() }); schedulePush() }
      setPlacing(null)
    }
    engine.map.getCanvas().style.cursor = 'crosshair'
    engine.map.once('click', h)
    return () => { engine.map.off('click', h); engine.map.getCanvas().style.cursor = '' }
  }, [engine, placing, updateClip, schedulePush])
  const onDropOnMap = (e: React.DragEvent) => {
    const id = e.dataTransfer.getData('application/x-geoclip-photo')
    if (id && engine && mapEl.current) {
      e.preventDefault()
      const r = mapEl.current.getBoundingClientRect()
      const ll = engine.unproject(e.clientX - r.left, e.clientY - r.top)
      const c = clipsRef.current.find((x) => x.id === id)
      if (c?.photo) { updateClip(id, { photo: { ...c.photo, lat: ll.lat, lon: ll.lng, placement: 'manual' }, updatedAt: Date.now() }); schedulePush(); flash(`Placed ${c.title} on the map.`) }
      return
    }
    if (e.dataTransfer.files?.length) { e.preventDefault(); void startImport(fromBrowserFiles(e.dataTransfer.files)) }
  }

  // ---------- import ----------
  const startImport = async (files: PickedFile[]) => {
    if (!files.length) return
    setImporting({ items: [], status: 'Reading files…' })
    try {
      const { items } = await analyzeFiles(files, (s) => setImporting((x) => (x ? { ...x, status: s } : x)))
      setImporting({ items, status: '' })
    } catch (e: any) { setImporting(null); flash(`Import failed: ${e?.message ?? e}`) }
  }
  const pickFiles = async (purpose: typeof filePurpose.current) => {
    filePurpose.current = purpose
    if (isDesktop()) {
      try {
        if (purpose.kind === 'import') return startImport(await pickDesktopFiles())
        const { open } = await import('@tauri-apps/plugin-dialog')
        const sel = await open({ multiple: false, filters: [{ name: 'GPS track', extensions: ['srt', 'gpx', 'nmea', 'nma', 'log', 'txt', 'SRT', 'GPX', 'NMEA'] }] })
        if (!sel || Array.isArray(sel)) return
        const info = await invoke<{ name: string; size: number; modified: number }>('file_info', { path: sel })
        return onPickedSecondary([{ path: sel, name: info.name, size: info.size, modified: info.modified }])
      } catch (e: any) { flash(String(e?.message ?? e)) }
      return
    }
    if (fileInput.current) {
      fileInput.current.accept = purpose.kind === 'import' ? '' : '.srt,.gpx,.nmea,.nma,.log,.txt'
      fileInput.current.multiple = purpose.kind === 'import'
      fileInput.current.value = ''
      fileInput.current.click()
    }
  }
  const onPickedSecondary = async (files: PickedFile[]) => {
    const purpose = filePurpose.current
    const f = files[0]
    if (!f) return
    if (purpose.kind === 'sidecar' && importing) {
      const it = importing.items.find((i) => i.key === purpose.key)
      if (!it || it.kind !== 'video') return
      setImporting({ ...importing, status: `Reading ${f.name}…` })
      const result = await detectTelemetry({ video: sourceOf(it.file), sidecars: [sourceOf(f)], fileModified: it.file.modified })
      setImporting((x) => x && { status: '', items: x.items.map((i) => (i.key === it.key ? { ...it, sidecars: [f], result, type: i.kind === 'video' && result.track.source !== 'none' && result.suggestedType ? (result.track.source === 'dji-srt' ? 'drone' : (i as any).type) : (i as any).type } : i)) })
    }
    if (purpose.kind === 'track') {
      const pts = await readTrackFile(f).catch(() => [])
      if (!pts.length) { flash(`${f.name}: no timed track points found.`); return }
      setMatchOpen({ track: { name: f.name, points: pts } })
    }
  }
  const confirmImport = async () => {
    if (!importing) return
    const added: Clip[] = []
    const newTracks: Record<string, TrackPoint[]> = {}
    for (const it of importing.items) {
      if (it.kind === 'video') {
        const { clip, points } = buildVideoClip(it)
        await lib.putTrack(clip.id, points); newTracks[clip.id] = points
        if (it.file.file) sessionFiles.current.set(clip.id, it.file.file)
        await lib.putClip(clip); added.push(clip)
        const url = localUrl(it.file)
        if (url) void videoThumb(url).then((thumb) => thumb && updateClip(clip.id, { thumb }))
      } else {
        const clip = buildPhotoClip(it)
        if (it.file.file) { sessionFiles.current.set(clip.id, it.file.file); if (it.file.size < 64 * 1024 * 1024) await lib.putBlob(clip.id, it.file.file) }
        await lib.putClip(clip); added.push(clip)
        void (async () => {
          let blob: Blob | null = it.file.file ?? null
          if (!blob && it.file.path && it.meta.format === 'jpeg' && it.file.size < 48 * 1024 * 1024) {
            const bytes = await pathSource(it.file.path, it.file.size).read(0, it.file.size)
            blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' })
          }
          const thumb = await photoThumb(blob, it.meta)
          if (thumb) updateClip(clip.id, { thumb })
        })()
      }
    }
    setTracks((t) => ({ ...t, ...newTracks }))
    setClips((prev) => [...added, ...prev].sort((a, b) => b.recordedAt - a.recordedAt))
    setImporting(null)
    const pts: Array<[number, number]> = []
    for (const c of added) { if (c.bbox) pts.push([c.bbox[0], c.bbox[1]], [c.bbox[2], c.bbox[3]]); if (c.photo?.lat != null) pts.push([c.photo.lon!, c.photo.lat]) }
    if (pts.length && engine) engine.fit([Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))], { maxZoom: 15 })
    flash(`Added ${added.length} item(s).${client ? ' Uploading to Dropbox…' : ' Connect Dropbox in Settings to upload.'}`)
  }

  // ---------- save frame ----------
  const onSaveFrame = async (video: HTMLVideoElement, pos: Position | null, vt: number, abs: number | undefined) => {
    if (!active) return
    setSavingFrame(true)
    try {
      const desc = `${active.fileName} @ ${vt.toFixed(1)} s`
      const shot = await captureFrameJpeg(video, { pos, time: abs, description: desc })
      const now = Date.now()
      const clip: Clip = {
        id: lib.newId(), title: `${active.title} · frame ${vt.toFixed(1)} s`, type: 'photo', fileName: frameFileName(active.fileName, vt), size: shot.blob.size,
        duration: 0, recordedAt: abs ?? now, addedAt: now, updatedAt: now, offsetSec: 0, source: 'none', distanceM: 0, thumb: shot.thumb, uploadState: 'pending',
        photo: { lat: pos?.lat, lon: pos?.lon, alt: pos?.alt, heading: pos?.heading, placement: pos ? 'frame' : 'none', width: shot.width, height: shot.height, make: 'GeoClip Map', model: 'Video frame', format: 'jpeg', fromClipId: active.id, fromVideoTime: vt },
      }
      await lib.putBlob(clip.id, shot.blob)
      await lib.putClip(clip)
      setClips((prev) => [clip, ...prev].sort((a, b) => b.recordedAt - a.recordedAt))
      flash(pos ? `Frame saved and pinned on the map${client ? ' — uploading to Dropbox' : ' (uploads when Dropbox is connected)'}.` : 'Frame saved (no GPS at this moment, so it is not pinned).')
    } catch (e: any) { flash(String(e?.message ?? e)) } finally { setSavingFrame(false) }
  }

  // ---------- Dropbox connect ----------
  const connect = async () => {
    setDbxError('')
    const key = (document.querySelector<HTMLInputElement>('[data-testid="app-key"]')?.value ?? appKey).trim()
    if (!key) { setDbxError('Enter the App key first.'); return }
    setDbxBusy('Waiting for Dropbox…')
    try {
      const s = await startDropboxAuth(key)
      if (s) { saveSession(s); setSession(s); failed.current.clear() }
    } catch (e: any) { setDbxError(String(e?.message ?? e)) } finally { setDbxBusy('') }
  }
  const disconnect = async () => {
    try { await client?.rpc('auth/token/revoke') } catch { /* already invalid */ }
    saveSession(null); setSession(null)
  }

  const removeClip = async (c: Clip) => {
    if (!window.confirm(`Remove "${c.title}" from the library?${c.dropboxPath ? '\n\nThe file stays in your Dropbox app folder.' : ''}`)) return
    await lib.deleteClip(c.id)
    const del = loadDeleted(); del.add(c.id); localStorage.setItem(DELETED_KEY, JSON.stringify([...del]))
    setClips((prev) => prev.filter((x) => x.id !== c.id))
    if (activeId === c.id) setActiveId(null)
    if (photoId === c.id) setPhotoId(null)
    schedulePush()
  }

  const unplaced = clips.filter((c) => c.type === 'photo' && c.photo?.lat == null)
  const queued = clips.filter((c) => c.uploadState === 'pending' || c.uploadState === 'uploading').length
  const viewLabel = [BASE_LABEL[prefs.base], prefs.layers.terrain3d && '3D terrain', prefs.layers.hillshade && 'Hillshade', prefs.layers.contours && 'Contours'].filter(Boolean).join(' · ')

  return (
    <div className="app" data-layout={layout}>
      <div className="app-body">
        <Library all={clips} shown={shown} filters={filters} onFilters={setFilters} activeId={activeId ?? photoId} units={prefs.units} uploads={uploads} queued={queued} connected={!!client}
          onOpen={(c) => openClip(c)} onRemove={removeClip} onImport={() => void pickFiles({ kind: 'import' })} onMatch={() => setMatchOpen({ track: null })}
          onRetry={(c) => { failed.current.delete(c.id); updateClip(c.id, { uploadState: 'pending', uploadError: undefined }) }} />
        <div className="map-pane">
          <TopBar version={APP_VERSION} search={filters.search} onSearch={(s) => setFilters({ ...filters, search: s })}
            satellite={prefs.base === 'satellite'}
            onStreet={() => setPrefs((p) => ({ base: p.base === 'satellite' ? p.lastVectorBase : p.base }))}
            onSatellite={() => setPrefs((p) => ({ base: 'satellite', lastVectorBase: p.base === 'satellite' ? p.lastVectorBase : p.base }))}
            tilt={prefs.layers.terrain3d} onTilt={() => setPrefs((p) => ({ layers: { ...p.layers, terrain3d: !p.layers.terrain3d } }))}
            dropbox={{ connected: !!client, label: client ? (syncing ? 'Syncing…' : 'Dropbox connected') : 'Connect Dropbox' }}
            onDropbox={() => setSettingsOpen(true)} onSettings={() => setSettingsOpen(true)} />
          <div className="stage" ref={stageEl}>
            <div className={`map-wrap${layout === 'video' ? ' pip' : ''}`} onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-geoclip-photo') || e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={onDropOnMap} data-testid="map-wrap">
              <div id="map" ref={mapEl} data-testid="map" />
              {layout === 'video' && <button className="pip-swap" onClick={swap} title="Make the map large (S)" aria-label="Make the map large" data-testid="pip-swap"><SwapIcon /></button>}
              {layout === 'map' && (
                <div className="map-hud tr">
                  <button className={`layers-btn${layersOpen ? ' on' : ''}`} aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)} data-testid="layers-btn"><LayersIcon /> Layers</button>
                  <div className="zoom-box">
                    <button aria-label="Zoom in" onClick={() => engine?.map.zoomIn()}>+</button>
                    <button aria-label="Zoom out" onClick={() => engine?.map.zoomOut()}>−</button>
                  </div>
                </div>
              )}
              {layout === 'map' && layersOpen && (
                <LayersPanel base={prefs.base} prefs={prefs.layers} contours={hasContours()}
                  onBase={(b) => setPrefs((p) => ({ base: b, lastVectorBase: b === 'satellite' ? p.lastVectorBase : b }))}
                  onToggle={(k, v) => setPrefs((p) => ({ layers: { ...p.layers, [k]: v } }))} onClose={() => setLayersOpen(false)} />
              )}
              {placing && <div className="map-hud bl"><div className="hint"><strong>Click the map</strong> where the photo was taken. Esc cancels.</div></div>}
              {!placing && layout === 'map' && !clips.length && <div className="map-hud bl"><div className="hint"><strong>Import</strong> videos and photos to see their routes and pins. Click a route to play it in sync.</div></div>}
              <div className="map-attrib" data-testid="attribution" dangerouslySetInnerHTML={{ __html: attributionFor(prefs.base, prefs.layers) }} />
            </div>
            {active && (
              <VideoWindow ref={videoRef} key={active.id} clip={active} points={tracks[active.id] ?? []} src={videoSrc} srcError={videoErr} layout={layout} units={prefs.units}
                engine={engine} anchor={openAt.anchor} stageSize={stage} initialTime={openAt.t}
                onClose={() => setActiveId(null)} onSwap={swap} onPosition={onPosition}
                onOffset={(s) => { updateClip(active.id, { offsetSec: Math.round(s * 10) / 10, updatedAt: Date.now() }); schedulePush() }}
                onSaveFrame={onSaveFrame} savingFrame={savingFrame} />
            )}
            {openPhoto && layout === 'map' && (
              <PhotoWindow photo={openPhoto} url={photoUrl.url} note={photoUrl.note} units={prefs.units} engine={engine} stageSize={stage}
                onClose={() => setPhotoId(null)} onPlace={() => { setPlacing(openPhoto.id); flash('Click the map where the photo was taken.') }}
                onOpenSource={openPhoto.photo?.fromClipId && clips.some((c) => c.id === openPhoto.photo!.fromClipId) ? () => {
                  const src = clips.find((c) => c.id === openPhoto.photo!.fromClipId)!
                  setPhotoId(null); setActiveId(src.id); setOpenAt({ t: openPhoto.photo!.fromVideoTime, anchor: openPhoto.photo!.lat != null ? { lat: openPhoto.photo!.lat, lon: openPhoto.photo!.lon! } : null })
                } : undefined} />
            )}
            {toast && <div className="toast" data-testid="toast">{toast}</div>}
          </div>
        </div>
      </div>
      <div className="statusbar">
        <span data-testid="sb-count">{clips.length} item(s)</span>
        <span>{viewLabel}</span>
        {queued > 0 && <span>{queued} upload(s) {client ? 'in progress' : 'waiting for Dropbox'}</span>}
        <div className="sb-spacer" />
        <span>{client ? `Dropbox${account ? ` · ${account}` : ''}` : 'Dropbox not connected'}</span>
        <span>Swap map/video: S</span>
      </div>

      <input ref={fileInput} type="file" hidden data-testid="file-input" onChange={(e) => {
        const files = fromBrowserFiles(e.target.files ?? [])
        if (filePurpose.current.kind === 'import') void startImport(files); else void onPickedSecondary(files)
      }} />
      {importing && (
        <ImportDialog items={importing.items} status={importing.status} connected={!!client}
          onType={(key, t: ClipType) => setImporting((x) => x && { ...x, items: x.items.map((i) => (i.key === key && i.kind === 'video' ? { ...i, type: t } : i)) })}
          onAddSidecar={(key) => void pickFiles({ kind: 'sidecar', key })} onCancel={() => setImporting(null)} onConfirm={() => void confirmImport()} />
      )}
      {settingsOpen && (
        <SettingsDialog prefs={prefs} version={APP_VERSION} connected={!!client} account={account} busy={dbxBusy} error={dbxError}
          onPrefs={(p) => setPrefs(p)} onConnect={() => void connect()} onDisconnect={() => void disconnect()} onClose={() => setSettingsOpen(false)} onLink={openLink} />
      )}
      {matchOpen && (
        <MatchDialog photos={unplaced} track={matchOpen.track} onPickTrack={() => void pickFiles({ kind: 'track' })} onCancel={() => setMatchOpen(null)}
          onApply={(fixes) => {
            for (const f of fixes) { const c = clipsRef.current.find((x) => x.id === f.id); if (c?.photo) updateClip(f.id, { photo: { ...c.photo, lat: f.lat, lon: f.lon, alt: c.photo.alt ?? f.alt, heading: c.photo.heading ?? f.heading, placement: 'gpx-match' }, updatedAt: Date.now() }) }
            setMatchOpen(null); schedulePush(); flash(`Placed ${fixes.length} photo(s) from the GPS track.`)
          }} />
      )}
    </div>
  )
}
