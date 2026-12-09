// /library.json + /tracks/<id>.json in the Dropbox app folder, so the library follows you to another PC.
import type { Clip, TrackPoint } from './types'
import type { DropboxClient } from './dropbox/client'
import { mediaPathFor } from './folders'

export const LIBRARY_PATH = '/library.json'
export const trackPath = (id: string) => `/tracks/${id}.json`
/**
 * Top level: videos go to /videos, photos to /photos, saved frames to /photos/frames; items in a library folder go to
 * /folders/<folder>/. Names are never overwritten (Dropbox autorename).
 */
export function dropboxPathFor(c: Pick<Clip, 'type' | 'fileName' | 'photo' | 'folder'>): string {
  return mediaPathFor(c, c.folder ?? '')
}

export interface LibraryFile { version: 1; app: 'GeoClip Map'; savedAt: number; clips: Clip[]; folders?: string[] }

/** What we store remotely: no machine-specific paths or upload errors. */
export function toRemote(c: Clip): Clip {
  const { localPath: _l, cachePath: _c, uploadError: _e, ...rest } = c
  return rest
}

/**
 * Merge local and remote libraries. Newest updatedAt wins per clip, but this computer's local paths are kept.
 * Remote-only clips are added. `deletedIds` (removed on this computer) are dropped from the result.
 */
export function mergeLibraries(local: Clip[], remote: Clip[], deletedIds: Set<string> = new Set()): { clips: Clip[]; added: string[]; updated: string[] } {
  const byId = new Map(local.map((c) => [c.id, c]))
  const added: string[] = [], updated: string[] = []
  for (const r of remote) {
    if (deletedIds.has(r.id)) continue
    const l = byId.get(r.id)
    if (!l) { byId.set(r.id, { ...r }); added.push(r.id); continue }
    if ((r.updatedAt ?? r.addedAt) > (l.updatedAt ?? l.addedAt)) {
      byId.set(r.id, { ...r, localPath: l.localPath, cachePath: l.cachePath, thumb: r.thumb ?? l.thumb })
      updated.push(r.id)
    }
  }
  for (const id of deletedIds) byId.delete(id)
  return { clips: [...byId.values()].sort((a, b) => b.recordedAt - a.recordedAt), added, updated }
}

export async function pullLibrary(client: DropboxClient): Promise<Clip[]> {
  return (await pullLibraryFile(client)).clips
}
export async function pullLibraryFile(client: DropboxClient): Promise<{ clips: Clip[]; folders: string[] }> {
  const f = await client.downloadJson<LibraryFile>(LIBRARY_PATH)
  return { clips: f?.clips ?? [], folders: f?.folders ?? [] }
}
export async function pushLibrary(client: DropboxClient, clips: Clip[], folders?: string[]) {
  const f: LibraryFile = { version: 1, app: 'GeoClip Map', savedAt: Date.now(), clips: clips.filter((c) => c.dropboxPath).map(toRemote), ...(folders ? { folders } : {}) }
  await client.uploadJson(LIBRARY_PATH, f)
}
export async function pushTrack(client: DropboxClient, id: string, points: TrackPoint[]) {
  await client.uploadJson(trackPath(id), { version: 1, points })
}
export async function pullTrack(client: DropboxClient, id: string): Promise<TrackPoint[] | null> {
  const j = await client.downloadJson<{ points: TrackPoint[] }>(trackPath(id))
  return j?.points ?? null
}
