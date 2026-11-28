// Local library: IndexedDB on this computer. Dropbox holds the master copy of videos/photos plus /library.json.
import { openDB, type IDBPDatabase } from 'idb'
import type { Clip, TrackPoint } from './types'
import type { UploadState } from './dropbox/upload'

let dbp: Promise<IDBPDatabase> | null = null
function db() {
  dbp ??= openDB('geoclip-map', 1, {
    upgrade(d) {
      d.createObjectStore('clips', { keyPath: 'id' })
      d.createObjectStore('tracks')
      d.createObjectStore('uploads')
      d.createObjectStore('blobs')
    },
  })
  return dbp
}
export const allClips = async (): Promise<Clip[]> => (await db()).getAll('clips')
export const putClip = async (c: Clip) => { await (await db()).put('clips', c) }
export const getTrack = async (id: string): Promise<TrackPoint[] | undefined> => (await db()).get('tracks', id)
export const putTrack = async (id: string, pts: TrackPoint[]) => { await (await db()).put('tracks', pts, id) }
export const getUploadState = async (id: string): Promise<UploadState | undefined> => (await db()).get('uploads', id)
export const putUploadState = async (id: string, s: UploadState | null) => { const d = await db(); if (s) await d.put('uploads', s, id); else await d.delete('uploads', id) }
/** Photo / frame bytes kept locally until uploaded (and for offline viewing). */
export const getBlob = async (id: string): Promise<Blob | undefined> => (await db()).get('blobs', id)
export const putBlob = async (id: string, b: Blob | null) => { const d = await db(); if (b) await d.put('blobs', b, id); else await d.delete('blobs', id) }
export async function deleteClip(id: string) {
  const d = await db()
  await Promise.all([d.delete('clips', id), d.delete('tracks', id), d.delete('uploads', id), d.delete('blobs', id)])
}
export function newId() {
  const a = new Uint8Array(8); crypto.getRandomValues(a)
  return Date.now().toString(36) + Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('').slice(0, 8)
}
