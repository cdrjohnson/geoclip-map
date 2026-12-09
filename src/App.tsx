import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { TopBar } from './components/TopBar'
import { Library, type UploadProgress } from './components/Library'
import { LayersPanel } from './components/LayersPanel'
import { VideoWindow, defaultVideoWidth, type VideoHandle } from './components/VideoWindow'
import { ResizeHandles, useFloating, useWinState } from './floating'
import { PhotoWindow } from './components/PhotoWindow'
import { ImportDialog } from './components/ImportDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { MatchDialog } from './components/MatchDialog'
import { LayersIcon, SwapIcon } from './icons'
import { MapEngine, hasContours } from './map/engine'
import { attributionFor, BASE_LABEL, isImagery, type MapView } from './map/layers'
import { isSwapShortcut, loadPrefs, savePrefs, toggleLayout, type Prefs } from './prefs'
import { APP_VERSION, isDesktop } from './platform'
import { DEFAULT_FILTERS, filterClips, type Filters } from './filter'
import { TYPE_COLOR, type Clip, type ClipType, type TrackPoint } from './types'
import * as lib from './library'
import { completeWebRedirect, ENV_DROPBOX_KEY, loadSession, saveSession, startDropboxAuth, type DropboxSession } from './dropbox/auth'
import { DropboxClient } from './dropbox/client'
import { uploadLarge } from './dropbox/upload'
import { dropboxPathFor, mergeLibraries, pullLibraryFile, pullTrack, pushLibrary, pushTrack, trackPath } from './librarySync'
import { FolderTree, DeleteFolderDialog } from './components/FolderTree'
import { childFolders, folderOfPath, isWithin, itemFolder, joinPath, nameOf, normalizeFolders, parentOf, removeFromList, renameInList, renamePath, samePath } from './folders'
import { createFolder as dbxCreateFolder, deleteFolder as dbxDeleteFolder, moveFolder as dbxMoveFolder, moveItem as dbxMoveItem, renameDropboxPath, scanDropbox, writeSidecar } from './folderSync'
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
const FOLDERS_KEY = 'gc.folders.v1'
const PENDING_FOLDERS_KEY = 'gc.folders.pending.v1'
const loadList = (k: string): string[] => { try { return JSON.parse(localStorage.getItem(k) ?? '[]') } catch { return [] } }
/** Path of `p` after folder `f` is removed and its contents move up one level. */
const liftPath = (p: string, f: string) => { const parent = parentOf(f); const rest = p.length > f.length ? p.slice(f.length + 1) : ''; return joinPath(parent, rest) || parent }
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
  // ---------- folders ----------
  const [folders, setFoldersRaw] = useState<string[]>(() => normalizeFolders(loadList(FOLDERS_KEY)))
  const foldersRef = useRef(folders); foldersRef.current = folders
  const setFolders = useCallback((f: string[] | ((x: string[]) => string[])) => {
    setFoldersRaw((prev) => { const n = normalizeFolders(typeof f === 'function' ? f(prev) : f); foldersRef.current = n; localStorage.setItem(FOLDERS_KEY, JSON.stringify(n)); return n })
  }, [])
  const pendingFolders = useRef<string[]>(loadList(PENDING_FOLDERS_KEY))
  const setPending = (l: string[]) => { pendingFolders.current = normalizeFolders(l); localStorage.setItem(PENDING_FOLDERS_KEY, JSON.stringify(pendingFolders.current)) }
  const [folderBusy, setFolderBusy] = useState('')
  const folderBusyRef = useRef(''); folderBusyRef.current = folderBusy
  const [deleting, setDeleting] = useState<string | null>(null)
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
      if (c) void pushLibrary(c, clipsRef.current, foldersRef.current).catch((e) => console.warn('library sync', e))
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
        // folders made while offline are created first
        for (const f of pendingFolders.current) await dbxCreateFolder(client, f)
        setPending([])
        const { clips: remote, folders: remoteFolders } = await pullLibraryFile(client)
        if (stop) return
        setFolders((f) => [...f, ...remoteFolders])
        const merged = mergeLibraries(clipsRef.current, remote, loadDeleted())
        for (const id of merged.added) {
          const c = merged.clips.find((x) => x.id === id)!
          if (c.type !== 'photo') {
            const pts = await pullTrack(client, id).catch(() => null)
            if (pts) { await lib.putTrack(id, pts); setTracks((t) => ({ ...t, [id]: pts })) }
          }
        }
        for (const c of merged.clips) if (merged.added.includes(c.id) || merged.updated.includes(c.id)) await lib.putClip(c)
        if (stop) return
        setClips(merged.clips); clipsRef.current = merged.clips
        if (merged.added.length) flash(`Synced ${merged.added.length} item(s) from Dropbox.`)
        // the folder tree and item locations come from Dropbox itself (survives reinstall / moves made in Dropbox)
        await rescanRef.current(client, true)
      } catch (e: any) {
        if (!stop) setDbxError(String(e?.message ?? e))
      } finally { if (!stop) setSyncing(false) }
    })()
    return () => { stop = true }
  }, [client, flash])

  // ---------- rescan Dropbox ----------
  const rescan = useCallback(async (c: DropboxClient, quiet = false) => {
    setFolderBusy('Scanning Dropbox…')
    try {
      const r = await scanDropbox(c, clipsRef.current)
      const notUploaded = clipsRef.current.filter((x) => !x.dropboxPath && x.folder).map((x) => x.folder!)
      setFolders([...r.folders, ...notUploaded, ...pendingFolders.current])
      for (const [id, path] of Object.entries(r.relocated)) updateClip(id, { dropboxPath: path, folder: undefined, uploadState: 'done', updatedAt: Date.now() })
      const deleted = loadDeleted()
      const added = r.added.filter((x) => !deleted.has(x.id))
      for (const x of added) {
        if (x.type === 'photo' && !x.thumb) { try { x.thumb = await blobToDataUrl(await c.thumbnail(x.dropboxPath!, 'w256h256')) } catch { /* none */ } }
        await lib.putClip(x)
        if (x.type !== 'photo') { const pts = await pullTrack(c, x.id).catch(() => null); if (pts) { await lib.putTrack(x.id, pts); setTracks((t) => ({ ...t, [x.id]: pts })) } }
      }
      if (added.length) setClips((prev) => [...prev.filter((p) => !added.some((a) => a.id === p.id)), ...added].sort((a, b) => b.recordedAt - a.recordedAt))
      const moved = Object.keys(r.relocated).length
      if (added.length || moved) schedulePush()
      if (!quiet || added.length || moved) flash(`Dropbox scanned: ${r.folders.length} folder(s)${added.length ? `, ${added.length} item(s) restored` : ''}${moved ? `, ${moved} item(s) found in a new place` : ''}${r.missing.length ? `, ${r.missing.length} item(s) not found in Dropbox` : ''}.`)
    } catch (e: any) { if (!quiet) flash(`Rescan failed: ${e?.message ?? e}`); else console.warn('scan', e) } finally { setFolderBusy('') }
  }, [setFolders, updateClip, schedulePush, flash])
  const rescanRef = useRef(rescan); rescanRef.current = rescan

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
    if (!client || uploading.current || syncing || folderBusy) return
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
        // a resumed upload keeps the path it started with; a folder change made meanwhile is applied afterwards
        const r = await uploadLarge(client, (o, l) => src.read(o, l), src.size, state?.path ?? dropboxPathFor(c), {
          state,
          onState: (s) => lib.putUploadState(c.id, s),
          onProgress: (sent, total) => {
            const now = performance.now()
            if (now - last.t > 800) { rate = ((sent - last.sent) / (now - last.t)) * 1000; last = { t: now, sent } }
            setUploads((u) => ({ ...u, [c.id]: { sent, total, rate, name: c.fileName } }))
          },
        })
        await lib.putUploadState(c.id, null)
        const cur = clipsRef.current.find((x) => x.id === c.id) ?? c
        let finalPath = r.path_display
        const want = cur.folder ?? ''
        if (!samePath(folderOfPath(finalPath), want)) finalPath = await dbxMoveItem(client, { ...cur, dropboxPath: finalPath }, want)
        const patch: Partial<Clip> = { dropboxPath: finalPath, folder: undefined, uploadState: 'done', uploadError: undefined, updatedAt: Date.now() }
        const pts = tracksRef.current[c.id]
        if (c.type !== 'photo' && pts?.length) { await pushTrack(client, c.id, pts); patch.dropboxTrackPath = trackPath(c.id) }
        const now = clipsRef.current.find((x) => x.id === c.id) ?? cur
        if (c.type === 'photo' && !now.thumb) {
          try { patch.thumb = await blobToDataUrl(await client.thumbnail(finalPath, 'w256h256')) } catch { /* no thumbnail */ }
        }
        // sidecar beside the file (clip id, metadata, thumbnail, track link) so a rescan can rebuild the library
        await writeSidecar(client, { ...now, ...patch }, finalPath).catch((e) => console.warn('sidecar', e))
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
  }, [client, clips, syncing, folderBusy, uploadSource, updateClip, schedulePush])

  // ---------- map ----------
  useEffect(() => {
    if (!mapEl.current) return
    const e = new MapEngine(mapEl.current, prefs.base, prefs.layers, {})
    setEngine(e)
    ;(window as any).__gc = { engine: e }
    return () => { e.destroy(); setEngine(null) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { engine?.setBase(prefs.base) }, [engine, prefs.base])
  // attribution follows what is on screen (USGS imagery only credited where it is shown)
  const [mapView, setMapView] = useState<MapView | undefined>()
  useEffect(() => {
    if (!engine) return
    const upd = () => { try { setMapView(engine.view()) } catch { /* not ready */ } }
    ;(engine as any).cb.onMoveEnd = upd
    engine.map.once('load', upd); upd()
  }, [engine])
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
  // picture-in-picture map (video-large layout): docked bottom-right, resizable from its free sides
  const pip = useFloating({
    kind: 'pip', stage, spec: { ratio: 0.75, chrome: 0, minW: 220, maxW: 1100 }, fixedPosition: true,
    defaultW: Math.min(460, Math.max(260, stage.w * 0.3)),
    auto: (w, h) => ({ left: stage.w - w - 16, top: stage.h - h - 16 }),
  })
  useEffect(() => { if (layout === 'video') engine?.resize() }, [engine, layout, pip.rect.w, pip.rect.h])
  const [videoWin] = useWinState('video')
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
      const w = videoWin?.user && !videoWin.useDefault ? videoWin.user.w : defaultVideoWidth(stage.w)
      engine.fit(c.bbox, { padding: { top: 70, bottom: 50, left: 60, right: Math.min(stage.w * 0.6, w + 80) }, maxZoom: 16 })
    }
  }, [activeId, engine, prefs.layout, stage.w, videoWin])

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
  }, [active?.id, !!active?.dropboxPath, client]) // eslint-disable-line react-hooks/exhaustive-deps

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
    const importFolder = filters.folder && filters.folder !== 'all' ? filters.folder : ''
    const newTracks: Record<string, TrackPoint[]> = {}
    for (const it of importing.items) {
      if (it.kind === 'video') {
        const { clip, points } = buildVideoClip(it)
        if (importFolder) clip.folder = importFolder
        await lib.putTrack(clip.id, points); newTracks[clip.id] = points
        if (it.file.file) sessionFiles.current.set(clip.id, it.file.file)
        await lib.putClip(clip); added.push(clip)
        const url = localUrl(it.file)
        if (url) void videoThumb(url).then((thumb) => thumb && updateClip(clip.id, { thumb }))
      } else {
        const clip = buildPhotoClip(it)
        if (importFolder) clip.folder = importFolder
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
    flash(`Added ${added.length} item(s)${importFolder ? ` to “${nameOf(importFolder)}”` : ''}.${client ? ' Uploading to Dropbox…' : ' Connect Dropbox in Settings to upload.'}`)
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
        folder: itemFolder(active) || undefined,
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

  // ---------- folder operations (real Dropbox folders under /folders) ----------
  const folderOp = async (label: string, fn: () => Promise<void>) => {
    if (folderBusyRef.current) { flash('Please wait for the current folder change to finish.'); return }
    setFolderBusy(label); folderBusyRef.current = label
    try { await fn(); schedulePush() } catch (e: any) { flash(`${label.replace(/…$/, '')} failed: ${e?.message ?? e}`) } finally { setFolderBusy(''); folderBusyRef.current = '' }
  }
  const hasUploadedIn = (f: string) => clipsRef.current.some((c) => c.dropboxPath && isWithin(itemFolder(c), f))
  /** a folder made offline that is not in Dropbox yet (nor anything inside it) */
  const isPendingOnly = (f: string) => !hasUploadedIn(f) && pendingFolders.current.some((p) => samePath(p, f))
  const onCreateFolder = (parent: string, name: string) => void folderOp('Creating folder…', async () => {
    const path = joinPath(parent, name)
    if (client) await dbxCreateFolder(client, path); else setPending([...pendingFolders.current, path])
    setFolders((f) => [...f, path])
    flash(client ? `Folder “${name}” created in Dropbox.` : `Folder “${name}” created. It is added to Dropbox when you connect.`)
  })
  /** rename (same parent) or move (new parent) a folder and everything inside it */
  const relocateFolder = (from: string, to: string, label: string) => folderOp(label, async () => {
    if (samePath(from, to) && from === to) return
    let final = to
    if (client) {
      try { final = await dbxMoveFolder(client, from, to) } catch (e: any) {
        if (e?.status === 409 && /from_lookup\/not_found/.test(e.message) && !hasUploadedIn(from)) await dbxCreateFolder(client, to) // only existed locally
        else throw e
      }
    } else if (!isPendingOnly(from)) throw new Error('Connect Dropbox to change folders that are already in Dropbox.')
    setPending(renameInList(pendingFolders.current, from, final))
    setFolders((f) => renameInList(f, from, final))
    setClips((prev) => prev.map((c) => {
      const n = c.dropboxPath ? { ...c, dropboxPath: renameDropboxPath(c.dropboxPath, from, final) } : c.folder && isWithin(c.folder, from) ? { ...c, folder: renamePath(c.folder, from, final) } : c
      if (n !== c && (n.dropboxPath !== c.dropboxPath || n.folder !== c.folder)) { n.updatedAt = Date.now(); void lib.putClip(n); return n }
      return c
    }))
    setFilters((x) => (x.folder && x.folder !== 'all' && isWithin(x.folder, from) ? { ...x, folder: renamePath(x.folder, from, final) } : x))
  })
  const onRenameFolder = (path: string, name: string) => void relocateFolder(path, joinPath(parentOf(path), name), 'Renaming folder…')
  const onMoveFolder = (from: string, toParent: string) => {
    const name = nameOf(from)
    if (childFolders(foldersRef.current, toParent).some((s) => samePath(nameOf(s), name))) { flash(`“${toParent ? nameOf(toParent) : 'Top level'}” already has a folder named “${name}”.`); return }
    void relocateFolder(from, joinPath(toParent, name), 'Moving folder…')
  }
  const onDropItems = (ids: string[], folder: string) => void folderOp('Moving…', async () => {
    let n = 0, needDbx = 0
    for (const id of ids) {
      const c = clipsRef.current.find((x) => x.id === id)
      if (!c || samePath(itemFolder(c), folder)) continue
      if (!c.dropboxPath) { updateClip(id, { folder: folder || undefined, updatedAt: Date.now() }); n++; continue }
      if (!client) { needDbx++; continue }
      const to = await dbxMoveItem(client, c, folder)
      updateClip(id, { dropboxPath: to, folder: undefined, updatedAt: Date.now() }); n++
    }
    if (needDbx) flash('Connect Dropbox to move items that are already uploaded.')
    else if (n) flash(`Moved ${n} item(s) to ${folder ? `“${nameOf(folder)}”` : 'Unfiled'}.`)
  })
  const removeLocal = async (ids: string[]) => {
    const del = loadDeleted()
    for (const id of ids) { await lib.deleteClip(id); del.add(id) }
    localStorage.setItem(DELETED_KEY, JSON.stringify([...del]))
    setClips((prev) => prev.filter((x) => !ids.includes(x.id)))
    if (activeId && ids.includes(activeId)) setActiveId(null)
    if (photoId && ids.includes(photoId)) setPhotoId(null)
  }
  const onDeleteFolder = (folder: string, mode: 'moveUp' | 'delete') => void folderOp('Deleting folder…', async () => {
    setDeleting(null)
    const parent = parentOf(folder)
    const within = clipsRef.current.filter((c) => isWithin(itemFolder(c), folder))
    let folderMoves: Array<{ from: string; to: string }> = [], moved: Record<string, string> = {}
    if (client) {
      const r = await dbxDeleteFolder(client, folder, mode, clipsRef.current)
      folderMoves = r.folderMoves; moved = r.moved
    } else if (!isPendingOnly(folder)) throw new Error('Connect Dropbox to delete folders that are already in Dropbox.')
    const lift = (p: string) => { const fm = folderMoves.find((m) => isWithin(p, m.from)); return fm ? renamePath(p, fm.from, fm.to) : liftPath(p, folder) }
    if (mode === 'delete') {
      await removeLocal(within.map((c) => c.id))
      setFolders((f) => removeFromList(f, folder))
      setPending(removeFromList(pendingFolders.current, folder))
    } else {
      setFolders((f) => [...removeFromList(f, folder), ...f.filter((p) => isWithin(p, folder) && !samePath(p, folder)).map(lift)])
      setPending([...removeFromList(pendingFolders.current, folder), ...pendingFolders.current.filter((p) => isWithin(p, folder) && !samePath(p, folder)).map(lift)])
      for (const c of within) {
        if (moved[c.id]) updateClip(c.id, { dropboxPath: moved[c.id], updatedAt: Date.now() })
        else if (c.dropboxPath) { const fm = folderMoves.find((m) => isWithin(folderOfPath(c.dropboxPath!), m.from)); if (fm) updateClip(c.id, { dropboxPath: renameDropboxPath(c.dropboxPath, fm.from, fm.to), updatedAt: Date.now() }) }
        else if (c.folder) updateClip(c.id, { folder: lift(c.folder) || undefined, updatedAt: Date.now() })
      }
    }
    setFilters((x) => (x.folder && x.folder !== 'all' && isWithin(x.folder, folder) ? { ...x, folder: mode === 'delete' ? parent || 'all' : lift(x.folder) || parent } : x))
    flash(mode === 'delete' ? `Deleted “${nameOf(folder)}” and ${within.length} item(s).` : `Deleted “${nameOf(folder)}”; its contents moved to ${parent ? `“${nameOf(parent)}”` : 'the top level'}.`)
  })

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
    <div className="app" data-layout={layout} style={{ ['--pip-w' as any]: `${pip.rect.w}px` }}>
      <div className="app-body">
        <Library all={clips} shown={shown} filters={filters} onFilters={setFilters} activeId={activeId ?? photoId} units={prefs.units} uploads={uploads} queued={queued} connected={!!client}
          onOpen={(c) => openClip(c)} onRemove={removeClip} onImport={() => void pickFiles({ kind: 'import' })} onMatch={() => setMatchOpen({ track: null })}
          onRetry={(c) => { failed.current.delete(c.id); updateClip(c.id, { uploadState: 'pending', uploadError: undefined }) }}
          folderTree={<FolderTree folders={folders} clips={clips} selected={filters.folder ?? 'all'} busy={folderBusy} connected={!!client}
            onSelect={(f) => setFilters((x) => ({ ...x, folder: f }))} onCreate={onCreateFolder} onRename={onRenameFolder} onMoveFolder={onMoveFolder}
            onDelete={(f) => setDeleting(f)} onDropItems={onDropItems} onRescan={() => { if (client) void rescan(client) }} />} />
        <div className="map-pane">
          <TopBar version={APP_VERSION} search={filters.search} onSearch={(s) => setFilters({ ...filters, search: s })}
            satellite={isImagery(prefs.base)}
            onStreet={() => setPrefs((p) => ({ base: isImagery(p.base) ? p.lastVectorBase : p.base }))}
            onSatellite={() => setPrefs((p) => (isImagery(p.base) ? {} : { base: 'satellite', lastVectorBase: p.base as Prefs['lastVectorBase'] }))}
            tilt={prefs.layers.terrain3d} onTilt={() => setPrefs((p) => ({ layers: { ...p.layers, terrain3d: !p.layers.terrain3d } }))}
            dropbox={{ connected: !!client, label: client ? (syncing ? 'Syncing…' : 'Dropbox connected') : 'Connect Dropbox' }}
            onDropbox={() => setSettingsOpen(true)} onSettings={() => setSettingsOpen(true)} />
          <div className="stage" ref={stageEl}>
            <div className={`map-wrap${layout === 'video' ? ' pip' : ''}${pip.dragging ? ' dragging' : ''}`} style={layout === 'video' ? { left: pip.rect.left, top: pip.rect.top, width: pip.rect.w, height: pip.rect.h, right: 'auto', bottom: 'auto' } : undefined}
              data-user-size={layout === 'video' && pip.isUser ? '1' : '0'} onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-geoclip-photo') || e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={onDropOnMap} data-testid="map-wrap">
              <div id="map" ref={mapEl} data-testid="map" />
              {layout === 'video' && <ResizeHandles begin={pip.begin} dirs={['n', 'w', 'nw']} testid="pip" onDoubleClick={pip.titleProps.onDoubleClick} />}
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
                  onBase={(b) => setPrefs((p) => ({ base: b, lastVectorBase: isImagery(b) ? p.lastVectorBase : (b as Prefs['lastVectorBase']) }))}
                  onToggle={(k, v) => setPrefs((p) => ({ layers: { ...p.layers, [k]: v } }))} onClose={() => setLayersOpen(false)} />
              )}
              {placing && <div className="map-hud bl"><div className="hint"><strong>Click the map</strong> where the photo was taken. Esc cancels.</div></div>}
              {!placing && layout === 'map' && !clips.length && <div className="map-hud bl"><div className="hint"><strong>Import</strong> videos and photos to see their routes and pins. Click a route to play it in sync.</div></div>}
              <div className="map-attrib" data-testid="attribution" dangerouslySetInnerHTML={{ __html: attributionFor(prefs.base, prefs.layers, mapView) }} />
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
      {deleting && (
        <DeleteFolderDialog path={deleting} connected={!!client} items={clips.filter((c) => isWithin(itemFolder(c), deleting)).length}
          subfolders={folders.filter((f) => isWithin(f, deleting) && !samePath(f, deleting)).length}
          onCancel={() => setDeleting(null)} onConfirm={(m) => onDeleteFolder(deleting, m)} />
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
