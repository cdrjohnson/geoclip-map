// Chunked, resumable Dropbox upload sessions (files up to 350 GB; each append ≤ 150 MB).
import type { DropboxClient } from './client'

export const DEFAULT_CHUNK = 16 * 1024 * 1024
export const MAX_SESSION_BYTES = 350 * 1024 ** 3

/** Persist this between runs to resume an interrupted upload. Dropbox keeps sessions for 7 days. */
export interface UploadState {
  sessionId?: string
  /** bytes Dropbox has confirmed */
  offset: number
  size: number
  path: string
  startedAt: number
}

export interface UploadOptions {
  chunkSize?: number
  state?: UploadState | null
  onState?: (s: UploadState) => void | Promise<void>
  onProgress?: (sent: number, total: number) => void
  signal?: AbortSignal
  /** commit mode; 'add' + autorename never overwrites an existing file */
  mode?: 'add' | 'overwrite'
}

export type ChunkReader = (offset: number, length: number) => Promise<Uint8Array>

/** correct_offset from an incorrect_offset 409, if that is what this error is. */
export function correctOffsetFrom(e: any): number | null {
  const b = e?.body
  const lf = b?.error?.lookup_failed ?? b?.error
  const v = lf?.correct_offset
  if ((lf?.['.tag'] === 'incorrect_offset' || /incorrect_offset/.test(String(b?.error_summary ?? e?.message ?? ''))) && Number.isFinite(Number(v))) return Number(v)
  return null
}
/** The session is gone (expired, closed, finished): restart from zero. */
export const sessionLost = (e: any) => e?.status === 409 && /lookup_failed\/(not_found|closed)/.test(String(e?.message ?? "")) && correctOffsetFrom(e) == null

/**
 * Upload `size` bytes read by `read` to `path` using an upload session. Resumes from `state` when given.
 * Returns the Dropbox metadata of the committed file.
 */
export async function uploadLarge(client: DropboxClient, read: ChunkReader, size: number, path: string, opts: UploadOptions = {}): Promise<{ path_display: string; size: number; id: string }> {
  if (size > MAX_SESSION_BYTES) throw new Error('Dropbox upload sessions are limited to 350 GB per file.')
  const chunk = Math.max(1, Math.min(opts.chunkSize ?? DEFAULT_CHUNK, 150 * 1024 * 1024))
  let st: UploadState = opts.state && opts.state.size === size && opts.state.path === path && opts.state.sessionId
    ? { ...opts.state }
    : { offset: 0, size, path, startedAt: Date.now() }
  const save = async () => { await opts.onState?.({ ...st }) }
  const progress = () => opts.onProgress?.(st.offset, size)
  const commit = { path, mode: opts.mode ?? 'add', autorename: (opts.mode ?? 'add') === 'add', mute: true }
  let restarts = 0
  progress()
  for (;;) {
    opts.signal?.throwIfAborted()
    try {
      if (!st.sessionId) {
        const first = size <= chunk ? await read(0, size) : await read(0, chunk)
        if (size <= chunk) {
          // whole file fits in one request
          const r = await client.contentUpload('files/upload', commit, first, opts.signal)
          st.offset = size; progress()
          return r
        }
        const r = await client.contentUpload<{ session_id: string }>('files/upload_session/start', { close: false }, first, opts.signal)
        st = { ...st, sessionId: r.session_id, offset: first.length }
        await save(); progress()
        continue
      }
      const remaining = size - st.offset
      const len = Math.min(chunk, remaining)
      const data = len > 0 ? await read(st.offset, len) : new Uint8Array(0)
      const cursor = { session_id: st.sessionId, offset: st.offset }
      if (st.offset + len >= size) {
        const r = await client.contentUpload('files/upload_session/finish', { cursor, commit }, data, opts.signal)
        st.offset = size; progress()
        return r
      }
      await client.contentUpload('files/upload_session/append_v2', { cursor, close: false }, data, opts.signal)
      st.offset += len
      await save(); progress()
    } catch (e: any) {
      const fix = correctOffsetFrom(e)
      if (fix != null) { st.offset = fix; await save(); progress(); continue }
      if (sessionLost(e) && restarts < 2) { restarts++; st = { offset: 0, size, path, startedAt: Date.now() }; await save(); progress(); continue }
      throw e
    }
  }
}
