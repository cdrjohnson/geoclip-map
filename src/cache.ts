// Optional local cache (desktop): copies of Dropbox videos for offline / faster playback, in the app's cache folder.
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { isDesktop } from './platform'

export const cacheSupported = () => isDesktop()
export const cacheName = (id: string, fileName: string) => `${id}${(fileName.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] ?? '.bin').toLowerCase()}`

export async function cachedUrl(name: string): Promise<string | null> {
  if (!isDesktop()) return null
  const info = await invoke<{ path: string; size: number } | null>('cache_file_info', { name }).catch(() => null)
  return info ? convertFileSrc(info.path) : null
}
export async function cacheInfo(): Promise<{ dir: string; bytes: number; files: number }> {
  if (!isDesktop()) return { dir: '', bytes: 0, files: 0 }
  return invoke('cache_stats')
}
export async function clearCache(): Promise<number> { return isDesktop() ? invoke<number>('cache_clear') : 0 }
export async function deleteCached(name: string) { if (isDesktop()) await invoke('cache_delete', { name }).catch(() => {}) }

/** Download a temporary-link URL into the cache in 8 MB range requests. Returns the cached file URL. */
export async function downloadToCache(url: string, name: string, size: number, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<string | null> {
  if (!isDesktop()) return null
  const CH = 8 * 1024 * 1024
  for (let off = 0; off < size; off += CH) {
    signal?.throwIfAborted()
    const end = Math.min(size, off + CH) - 1
    const r = await fetch(url, { headers: { Range: `bytes=${off}-${end}` }, signal })
    if (!r.ok) throw new Error(`cache download failed (${r.status})`)
    const body = new Uint8Array(await r.arrayBuffer())
    await invoke('cache_write_chunk', body, { headers: { 'x-name': encodeURIComponent(name), 'x-offset': String(off), 'x-final': String(end + 1 >= size) } })
    onProgress?.(end + 1)
  }
  return cachedUrl(name)
}
