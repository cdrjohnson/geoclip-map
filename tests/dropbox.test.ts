// Dropbox client + upload sessions against the local STUB server (never the real Dropbox).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createDropboxStub } from './stub/dropbox-stub.mjs'
import { DropboxClient, headerJson } from '../src/dropbox/client'
import { correctOffsetFrom, uploadLarge, type UploadState } from '../src/dropbox/upload'
import { authorizeUrl, challengeFor } from '../src/dropbox/auth'

let stub: any, base: string
beforeAll(async () => { stub = createDropboxStub(); base = await stub.listen(); (globalThis as any).__GC_DROPBOX_STUB__ = base })
afterAll(async () => { delete (globalThis as any).__GC_DROPBOX_STUB__; await stub.close() })
beforeEach(async () => { await fetch(`${base}/__stub/reset`) })

const session = () => ({ accessToken: 'stub-a', refreshToken: 'stub-refresh', expiresAt: Date.now() + 3_600_000 })
const client = (over: Partial<ConstructorParameters<typeof DropboxClient>[0]> = {}) => new DropboxClient({ appKey: 'k', session: session(), backoffBase: 1, ...over })
const data = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 255; return b }
const reader = (b: Uint8Array) => async (o: number, l: number) => b.slice(o, o + l)
const fault = (f: object) => fetch(`${base}/__stub/fault`, { method: 'POST', body: JSON.stringify(f) })
const stored = (p: string) => stub.files.get(p.toLowerCase())?.data as Uint8Array | undefined
const routes = () => stub.calls.map((c: any) => c.route)

describe('PKCE', () => {
  it('builds the S256 challenge (RFC 7636 test vector) and an offline authorize URL with App-folder scopes', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
    const u = new URL(await authorizeUrl('APPKEY', 'st', 'v'.repeat(64), 'http://127.0.0.1:53682/', { auth: 'https://www.dropbox.com/oauth2/authorize', token: '', api: '', content: '' }))
    expect(u.searchParams.get('token_access_type')).toBe('offline')
    expect(u.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:53682/')
    expect(u.searchParams.get('scope')).toContain('files.content.write')
  })
  it('escapes non-ASCII in Dropbox-API-Arg', () => {
    expect(headerJson({ path: '/Zürich.mp4' })).toBe('{"path":"/Z\\u00fcrich.mp4"}')
  })
})

describe('upload sessions (stub Dropbox)', () => {
  it('uploads a small file in one request', async () => {
    const b = data(1000)
    const r = await uploadLarge(client(), reader(b), b.length, '/videos/a.mp4', { chunkSize: 4096 })
    expect(r.path_display).toBe('/videos/a.mp4')
    expect(routes()).toEqual(['files/upload'])
    expect(stored('/videos/a.mp4')).toEqual(Buffer.from(b))
  })
  it('splits a large file into start / append / finish with progress', async () => {
    const b = data(10_000)
    const prog: number[] = []
    await uploadLarge(client(), reader(b), b.length, '/videos/big.mp4', { chunkSize: 3000, onProgress: (s) => prog.push(s) })
    expect(routes()).toEqual(['files/upload_session/start', 'files/upload_session/append_v2', 'files/upload_session/append_v2', 'files/upload_session/finish'])
    expect(prog.at(-1)).toBe(10_000)
    expect(prog).toEqual([...prog].sort((a, b) => a - b))
    expect(stored('/videos/big.mp4')).toEqual(Buffer.from(b))
  })
  it('never overwrites: a second upload with the same name is renamed', async () => {
    const b = data(10)
    await uploadLarge(client(), reader(b), 10, '/videos/x.mp4')
    const r = await uploadLarge(client(), reader(b), 10, '/videos/x.mp4')
    expect(r.path_display).toBe('/videos/x (1).mp4')
  })
  it('retries server errors and 429s with backoff', async () => {
    await fault({ route: 'files/upload_session/append_v2', status: 500, times: 2 })
    await fault({ route: 'files/upload_session/finish', status: 429, times: 1, retryAfter: 0 })
    const b = data(9000)
    await uploadLarge(client(), reader(b), b.length, '/videos/r.mp4', { chunkSize: 3000 })
    expect(stored('/videos/r.mp4')).toEqual(Buffer.from(b))
  })
  it('resumes an interrupted upload from the saved state', async () => {
    const b = data(12_000)
    let saved: UploadState | null = null
    const ac = new AbortController()
    await expect(uploadLarge(client(), reader(b), b.length, '/videos/resume.mp4', {
      chunkSize: 3000, signal: ac.signal,
      onState: (s) => { saved = s; if (s.offset >= 6000) ac.abort() },
    })).rejects.toThrow()
    expect(saved!.offset).toBe(6000)
    stub.calls.length = 0
    await uploadLarge(client(), reader(b), b.length, '/videos/resume.mp4', { chunkSize: 3000, state: saved })
    expect(routes()).toEqual(['files/upload_session/append_v2', 'files/upload_session/finish'])
    expect(stored('/videos/resume.mp4')).toEqual(Buffer.from(b))
  })
  it('recovers from incorrect_offset using the offset Dropbox reports', async () => {
    const b = data(9000)
    let saved: UploadState | null = null
    const ac = new AbortController()
    await expect(uploadLarge(client(), reader(b), b.length, '/videos/off.mp4', { chunkSize: 3000, signal: ac.signal, onState: (s) => { saved = s; if (s.offset >= 6000) ac.abort() } })).rejects.toThrow()
    // pretend our saved offset is stale (state written before the last append landed)
    const stale = { ...saved!, offset: 3000 }
    await uploadLarge(client(), reader(b), b.length, '/videos/off.mp4', { chunkSize: 3000, state: stale })
    expect(stored('/videos/off.mp4')).toEqual(Buffer.from(b))
    expect(correctOffsetFrom({ body: { error_summary: 'lookup_failed/incorrect_offset/', error: { '.tag': 'lookup_failed', lookup_failed: { '.tag': 'incorrect_offset', correct_offset: 42 } } } })).toBe(42)
  })
  it('starts over when the saved session has expired', async () => {
    const b = data(9000)
    await uploadLarge(client(), reader(b), b.length, '/videos/exp.mp4', { chunkSize: 3000, state: { sessionId: 'sess-gone', offset: 3000, size: 9000, path: '/videos/exp.mp4', startedAt: 0 } })
    expect(stored('/videos/exp.mp4')).toEqual(Buffer.from(b))
  })
  it('refuses files over 350 GB', async () => {
    await expect(uploadLarge(client(), reader(data(1)), 351 * 1024 ** 3, '/videos/huge.mp4')).rejects.toThrow(/350 GB/)
  })
})

describe('client', () => {
  it('refreshes an expired access token and retries the call', async () => {
    let saved: any = null
    const c = client({ session: { accessToken: 'bad', refreshToken: 'stub-refresh', expiresAt: Date.now() + 3_600_000 }, onSession: (s) => { saved = s } })
    const a = await c.account()
    expect(a.name.display_name).toBe('Stub User')
    expect(saved.accessToken).toMatch(/^stub-access-/)
    expect(routes()).toContain('/oauth2/token')
  })
  it('gets temporary links that support range requests', async () => {
    const b = data(5000)
    const c = client()
    await c.uploadSmall('/videos/t.mp4', b)
    const link = await c.temporaryLink('/videos/t.mp4')
    const r = await fetch(link, { headers: { Range: 'bytes=100-199' } })
    expect(r.status).toBe(206)
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(b.slice(100, 200))
  })
  it('round-trips JSON and reports missing files as null', async () => {
    const c = client()
    await c.uploadJson('/library.json', { version: 1, clips: [] })
    expect(await c.downloadJson('/library.json')).toEqual({ version: 1, clips: [] })
    expect(await c.downloadJson('/nope.json')).toBeNull()
  })
})
