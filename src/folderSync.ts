// Folder operations against Dropbox: real folders under /folders, moved with files/move_v2 so ids, temporary links and
// the telemetry link (/tracks/<id>.json) are unaffected. Each media file's "<file>.geoclip.json" sidecar moves with it.
import type { DropboxClient, DropboxEntry } from './dropbox/client'
import type { Clip } from './types'
import { toRemote, trackPath } from './librarySync'
import { FOLDERS_ROOT, dropboxFolder, folderOfPath, isSidecar, isWithin, itemFolder, mediaOfSidecar, mediaPathFor, parentOf, samePath, sidecarPath, type Sidecar } from './folders'

const lower = (p: string) => p.toLowerCase()
const relFolder = (dropboxPath: string) => dropboxPath.slice(FOLDERS_ROOT.length + 1)
const is409 = (e: any, re: RegExp) => e?.status === 409 && re.test(String(e?.message ?? ''))

export function sidecarFor(clip: Clip, mediaPath: string): Sidecar {
  return { version: 1, app: 'GeoClip Map', id: clip.id, track: clip.type !== 'photo' ? trackPath(clip.id) : undefined, clip: toRemote({ ...clip, dropboxPath: mediaPath, folder: undefined }) }
}
export async function writeSidecar(client: DropboxClient, clip: Clip, mediaPath: string) {
  await client.uploadJson(sidecarPath(mediaPath), sidecarFor(clip, mediaPath))
}

export async function createFolder(client: DropboxClient, folder: string) { await client.createFolder(dropboxFolder(folder)) }

/** Move an uploaded item (and its sidecar) into `toFolder` ('' = top level). Returns the item's new Dropbox path. */
export async function moveItem(client: DropboxClient, clip: Clip, toFolder: string): Promise<string> {
  const from = clip.dropboxPath
  if (!from) throw new Error(`${clip.title} is not in Dropbox yet.`)
  if (samePath(folderOfPath(from), toFolder)) return from
  const name = from.slice(from.lastIndexOf('/') + 1)
  const meta = await client.move(from, mediaPathFor(clip, toFolder, name), true)
  const to = meta.path_display
  try { await client.move(sidecarPath(from), sidecarPath(to), false) } catch (e: any) {
    // v1.0 items have no sidecar yet (not_found), or a stale one is in the way (conflict): write a fresh one
    if (is409(e, /not_found|conflict/)) await writeSidecar(client, { ...clip, dropboxPath: to }, to).catch((x) => console.warn('sidecar', x))
    else console.warn('sidecar move', e)
  }
  return to
}

/** Rename or move a folder with everything in it (one Dropbox operation). */
export async function moveFolder(client: DropboxClient, from: string, to: string): Promise<string> {
  const meta = await client.move(dropboxFolder(from), dropboxFolder(to), false)
  return relFolder(meta.path_display)
}
/** New Dropbox path of a file after its folder `from` became `to`. */
export function renameDropboxPath(path: string, from: string, to: string): string {
  const f = folderOfPath(path)
  if (!path.toLowerCase().startsWith(FOLDERS_ROOT + '/') || !isWithin(f, from)) return path
  return `${dropboxFolder(to)}${path.slice(dropboxFolder(from).length)}`
}

export interface DeleteResult { removedIds: string[]; moved: Record<string, string>; folderMoves: Array<{ from: string; to: string }> }
/**
 * Delete a folder. 'delete': the folder and everything in it go to Dropbox's deleted files (the items leave the
 * library). 'moveUp': its files and subfolders move to the parent folder first, then the empty folder is removed.
 */
export async function deleteFolder(client: DropboxClient, folder: string, mode: 'delete' | 'moveUp', clips: Clip[]): Promise<DeleteResult> {
  const res: DeleteResult = { removedIds: [], moved: {}, folderMoves: [] }
  if (mode === 'delete') {
    res.removedIds = clips.filter((c) => isWithin(itemFolder(c), folder)).map((c) => c.id)
    await client.deletePath(dropboxFolder(folder))
    for (const id of res.removedIds) await client.deletePath(trackPath(id)).catch(() => {})
    return res
  }
  const parent = parentOf(folder)
  const byPath = new Map(clips.filter((c) => c.dropboxPath).map((c) => [lower(c.dropboxPath!), c]))
  const entries = await client.listFolder(dropboxFolder(folder), false)
  const target = (name: string) => `${dropboxFolder(parent)}/${name}`
  for (const e of entries.filter((x) => x['.tag'] === 'folder')) {
    const m = await client.move(e.path_display, target(e.name), true)
    res.folderMoves.push({ from: relFolder(e.path_display), to: relFolder(m.path_display) })
  }
  const mediaMoves = new Map<string, string>()
  for (const e of entries.filter((x) => x['.tag'] === 'file' && !isSidecar(x.path_display))) {
    const clip = byPath.get(lower(e.path_display))
    const m = await client.move(e.path_display, clip ? mediaPathFor(clip, parent, e.name) : target(e.name), true)
    mediaMoves.set(lower(e.path_display), m.path_display)
    if (clip) res.moved[clip.id] = m.path_display
  }
  for (const e of entries.filter((x) => x['.tag'] === 'file' && isSidecar(x.path_display))) {
    const media = mediaMoves.get(lower(mediaOfSidecar(e.path_display)))
    try { await client.move(e.path_display, media ? sidecarPath(media) : target(e.name), !media) } catch (err) {
      const clip = byPath.get(lower(mediaOfSidecar(e.path_display)))
      if (clip && media) await writeSidecar(client, clip, media); else throw err
    }
  }
  const left = await client.listFolder(dropboxFolder(folder), false)
  if (left.length) throw new Error(`Some files could not be moved out of "${folder}", so the folder was kept.`)
  await client.deletePath(dropboxFolder(folder))
  return res
}

export interface ScanResult { folders: string[]; relocated: Record<string, string>; added: Clip[]; missing: string[]; files: number }
/**
 * Rescan the app folder: the folder tree comes from Dropbox itself, items found at a new place (moved in Dropbox) are
 * relinked through their sidecar's clip id, and items whose sidecar is there but which the library does not know
 * (e.g. after a reinstall without library.json) are added back.
 */
export async function scanDropbox(client: DropboxClient, clips: Clip[]): Promise<ScanResult> {
  const entries: DropboxEntry[] = await client.listFolder('', true)
  const folders = entries.filter((e) => e['.tag'] === 'folder' && lower(e.path_display).startsWith(FOLDERS_ROOT + '/')).map((e) => relFolder(e.path_display))
  const files = new Map(entries.filter((e) => e['.tag'] === 'file').map((e) => [lower(e.path_display), e.path_display]))
  const known = new Set(clips.filter((c) => c.dropboxPath).map((c) => lower(c.dropboxPath!)))
  const byId = new Map(clips.map((c) => [c.id, c]))
  const res: ScanResult = { folders, relocated: {}, added: [], missing: [], files: files.size }
  for (const [lp, display] of files) {
    if (!isSidecar(lp)) continue
    const media = files.get(lower(mediaOfSidecar(display)))
    if (!media || known.has(lower(media))) continue
    const sc = await client.downloadJson<Sidecar>(display).catch(() => null)
    if (!sc?.id || !sc.clip) continue
    const ex = byId.get(sc.id)
    if (ex) { if (!ex.dropboxPath || !files.has(lower(ex.dropboxPath))) res.relocated[sc.id] = media }
    else if (!res.added.some((a) => a.id === sc.id)) res.added.push({ ...sc.clip, id: sc.id, dropboxPath: media, uploadState: 'done', uploadError: undefined, folder: undefined })
  }
  for (const c of clips) if (c.dropboxPath && !files.has(lower(c.dropboxPath)) && !res.relocated[c.id]) res.missing.push(c.id)
  return res
}
