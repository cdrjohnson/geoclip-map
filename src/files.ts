// File access on desktop (Tauri: paths + Rust commands) and in the browser (File objects, used by dev mode and tests).
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { type ByteSource, fileSource } from './telemetry/bytes'
import { isDesktop } from './platform'

export interface PickedFile {
  name: string
  size: number
  modified?: number
  /** desktop */
  path?: string
  /** browser */
  file?: File
}

export function pathSource(path: string, size: number, name = path.replace(/^.*[\\/]/, '')): ByteSource {
  return {
    size, name,
    async read(offset, length) {
      const len = Math.max(0, Math.min(length, size - offset))
      if (len <= 0) return new Uint8Array(0)
      const buf = await invoke<ArrayBuffer>('read_file_chunk', { path, offset, len })
      return new Uint8Array(buf)
    },
  }
}
export function sourceOf(p: PickedFile): ByteSource {
  if (p.file) return fileSource(p.file)
  if (p.path) return pathSource(p.path, p.size, p.name)
  throw new Error('no file')
}

export const MEDIA_FILTER = ['mp4', 'mov', 'm4v', 'lrv', 'avi', 'mkv', 'ts', 'jpg', 'jpeg', 'heic', 'heif', 'dng', 'tif', 'tiff', 'srt', 'gpx', 'nmea', 'nma', 'log', 'txt']

/** Desktop file picker; also adds same-name sidecars (.SRT/.GPX/.NMEA) that sit next to picked videos. */
export async function pickDesktopFiles(): Promise<PickedFile[]> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const sel = await open({ multiple: true, title: 'Import videos, photos and GPS tracks', filters: [{ name: 'Videos, photos, GPS tracks', extensions: [...MEDIA_FILTER, ...MEDIA_FILTER.map((e) => e.toUpperCase())] }, { name: 'All files', extensions: ['*'] }] })
  const paths = Array.isArray(sel) ? sel : sel ? [sel] : []
  const out: PickedFile[] = []
  const seen = new Set<string>()
  for (const p of paths) {
    const info = await invoke<{ name: string; size: number; modified: number }>('file_info', { path: p })
    out.push({ path: p, name: info.name, size: info.size, modified: info.modified }); seen.add(p.toLowerCase())
    if (/\.(mp4|mov|m4v|avi|mkv|ts|lrv)$/i.test(p)) {
      const sc = await invoke<Array<{ path: string; name: string; size: number }>>('find_sidecars', { path: p }).catch(() => [])
      for (const s of sc) if (!seen.has(s.path.toLowerCase())) { out.push({ path: s.path, name: s.name, size: s.size }); seen.add(s.path.toLowerCase()) }
    }
  }
  return out
}
export function fromBrowserFiles(list: FileList | File[]): PickedFile[] {
  return Array.from(list).map((f) => ({ name: f.name, size: f.size, modified: f.lastModified, file: f }))
}

/** URL the <video>/<img> element can load for a local original. */
export function localUrl(p: { path?: string; file?: File }): string | null {
  if (p.file) return URL.createObjectURL(p.file)
  if (p.path && isDesktop()) return convertFileSrc(p.path)
  return null
}
