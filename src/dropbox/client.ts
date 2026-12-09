// Dropbox HTTP API client: token refresh, retry with backoff, RPC + content endpoints, temporary links, thumbnails.
import { DropboxError, type DropboxSession, endpoints, tokenRequest } from './auth'

/** Header-safe JSON for Dropbox-API-Arg (non-ASCII must be \u-escaped). */
export const headerJson = (o: unknown) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

export function backoffMs(attempt: number, base = 1000, cap = 60_000) {
  const top = Math.min(cap, base * 2 ** Math.min(attempt, 16))
  return Math.round(top / 2 + Math.random() * (top / 2))
}
export function isTransient(e: any): boolean {
  const st = Number(e?.status ?? 0), msg = String(e?.message ?? '')
  if (/invalid_access_token|expired_access_token|missing_scope|not_found|insufficient_space/i.test(msg)) return false
  if (st === 0 || st === 429 || st >= 500) return true
  return st === 409 && /too_many_write_operations|too_many_requests|internal_error/i.test(msg)
}
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')) }, { once: true })
})

export interface ClientOptions {
  appKey: string
  session: DropboxSession
  onSession?: (s: DropboxSession) => void
  fetch?: typeof fetch
  /** retries for transient errors */
  retries?: number
  backoffBase?: number
}

export class DropboxClient {
  session: DropboxSession
  private f: typeof fetch
  private refreshing: Promise<void> | null = null
  constructor(private o: ClientOptions) {
    this.session = o.session
    this.f = o.fetch ?? ((...a) => fetch(...a))
  }

  private async refresh() {
    if (!this.session.refreshToken) throw new DropboxError('Dropbox session expired. Connect again in Settings.', 401)
    this.refreshing ??= (async () => {
      const j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: this.session.refreshToken, client_id: this.o.appKey }, this.f)
      this.session = { ...this.session, accessToken: j.access_token, expiresAt: Date.now() + (Number(j.expires_in) || 14_400) * 1000 }
      this.o.onSession?.(this.session)
    })().finally(() => { this.refreshing = null })
    return this.refreshing
  }

  /** One HTTP call with auth, refresh-on-401 and retry on transient errors. */
  async call(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const retries = this.o.retries ?? 6
    let refreshed = false
    for (let attempt = 0; ; attempt++) {
      if (this.session.expiresAt && this.session.expiresAt - Date.now() < 60_000 && this.session.refreshToken) await this.refresh()
      let r: Response
      try {
        r = await this.f(url, { ...init, signal, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${this.session.accessToken}` } })
      } catch (e: any) {
        if (e?.name === 'AbortError') throw e
        if (attempt >= retries) throw new DropboxError(`Network error: ${e?.message ?? e}`, 0)
        await sleep(backoffMs(attempt, this.o.backoffBase), signal); continue
      }
      if (r.ok) return r
      const text = await r.text().catch(() => '')
      let body: any = text
      try { body = JSON.parse(text) } catch { /* not JSON */ }
      const summary = typeof body === 'object' && body ? body.error_summary ?? JSON.stringify(body.error ?? body) : String(text).slice(0, 300)
      const err = new DropboxError(`Dropbox ${r.status}: ${summary}`, r.status, body)
      if (r.status === 401 && !refreshed && this.session.refreshToken) { refreshed = true; await this.refresh(); continue }
      if (attempt < retries && isTransient(err)) {
        const ra = Number(r.headers.get('Retry-After'))
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : backoffMs(attempt, this.o.backoffBase), signal)
        continue
      }
      throw err
    }
  }

  async rpc<T = any>(route: string, args: unknown = null, signal?: AbortSignal): Promise<T> {
    const r = await this.call(`${endpoints().api}/${route}`, {
      method: 'POST',
      headers: args === null ? {} : { 'Content-Type': 'application/json' },
      body: args === null ? undefined : JSON.stringify(args),
    }, signal)
    const t = await r.text()
    return (t ? JSON.parse(t) : null) as T
  }

  /** Content-upload style endpoint (upload, upload_session/*). */
  async contentUpload<T = any>(route: string, arg: unknown, body: Uint8Array | Blob, signal?: AbortSignal): Promise<T> {
    const r = await this.call(`${endpoints().content}/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson(arg) },
      body: body as BodyInit,
    }, signal)
    const t = await r.text()
    return (t ? JSON.parse(t) : null) as T
  }

  /** Content-download style endpoint (download, get_thumbnail_v2). */
  async contentDownload(route: string, arg: unknown, signal?: AbortSignal): Promise<Response> {
    return this.call(`${endpoints().content}/${route}`, { method: 'POST', headers: { 'Dropbox-API-Arg': headerJson(arg) } }, signal)
  }

  account() { return this.rpc<{ account_id: string; name: { display_name: string }; email: string }>('users/get_current_account') }

  /** Small file (< 150 MB) in one request. */
  uploadSmall(path: string, data: Uint8Array | Blob, mode: 'add' | 'overwrite' = 'overwrite', signal?: AbortSignal) {
    return this.contentUpload<{ path_display: string; size: number; id: string }>('files/upload', { path, mode, autorename: mode === 'add', mute: true }, data, signal)
  }
  async uploadJson(path: string, value: unknown) {
    return this.uploadSmall(path, new TextEncoder().encode(JSON.stringify(value)), 'overwrite')
  }
  async downloadJson<T>(path: string): Promise<T | null> {
    try {
      const r = await this.contentDownload('files/download', { path })
      return (await r.json()) as T
    } catch (e: any) {
      if (e?.status === 409 && /not_found/.test(e.message)) return null
      throw e
    }
  }
  /** A streaming URL valid for 4 hours; supports HTTP range requests so the video can seek. */
  async temporaryLink(path: string): Promise<string> {
    const r = await this.rpc<{ link: string }>('files/get_temporary_link', { path })
    return r.link
  }
  async thumbnail(path: string, size: 'w256h256' | 'w480h320' | 'w1024h768' | 'w2048h1536' = 'w480h320'): Promise<Blob> {
    const r = await this.contentDownload('files/get_thumbnail_v2', { resource: { '.tag': 'path', path }, format: 'jpeg', size, mode: 'fitone_bestfit' })
    return r.blob()
  }
  /** All entries under `path` ('' = the app folder), following list_folder/continue pages. A missing path lists as empty. */
  async listFolder(path: string, recursive = false, limit = 2000): Promise<DropboxEntry[]> {
    const out: DropboxEntry[] = []
    let r: { entries: DropboxEntry[]; cursor: string; has_more: boolean }
    try { r = await this.rpc('files/list_folder', { path, recursive, include_deleted: false, limit }) } catch (e: any) {
      if (e?.status === 409 && /not_found/.test(e.message)) return out
      throw e
    }
    out.push(...r.entries)
    while (r.has_more) { r = await this.rpc('files/list_folder/continue', { cursor: r.cursor }); out.push(...r.entries) }
    return out
  }
  /** Create a folder; an existing folder at that path is fine. */
  async createFolder(path: string): Promise<void> {
    try { await this.rpc('files/create_folder_v2', { path, autorename: false }) } catch (e: any) {
      if (!(e?.status === 409 && /conflict\/folder/.test(e.message))) throw e
    }
  }
  /** Move or rename a file or folder (with its contents). Returns the new metadata; autorename avoids name clashes. */
  async move(from: string, to: string, autorename = false): Promise<DropboxEntry> {
    const r = await this.rpc<{ metadata: DropboxEntry }>('files/move_v2', { from_path: from, to_path: to, autorename, allow_ownership_transfer: false })
    return r.metadata
  }
  async deletePath(path: string) {
    try { await this.rpc('files/delete_v2', { path }) } catch (e: any) { if (!(e?.status === 409 && /not_found/.test(e.message))) throw e }
  }
}
export interface DropboxEntry { '.tag': 'file' | 'folder' | 'deleted'; name: string; path_display: string; path_lower: string; id?: string; size?: number }
