// Dropbox sign-in: OAuth 2 PKCE (public client, no app secret). Desktop: system browser + 127.0.0.1:53682 loopback
// (Rust command dropbox_oauth_loopback). Tokens are stored only on this computer (localStorage of the app webview).
import { invoke } from '@tauri-apps/api/core'
import { isDesktop } from '../platform'

export const ENV_DROPBOX_KEY: string = (import.meta.env?.VITE_DROPBOX_APP_KEY as string | undefined) ?? ''
/** App-folder app: the app only sees /Apps/GeoClip Map/ (or whatever the app is named) in the user's Dropbox. */
export const DROPBOX_SCOPES = ['account_info.read', 'files.metadata.read', 'files.metadata.write', 'files.content.read', 'files.content.write'] as const
export const DESKTOP_REDIRECT_PORT = 53682
export const DESKTOP_REDIRECT_URI = `http://127.0.0.1:${DESKTOP_REDIRECT_PORT}/`
const SESSION_KEY = 'gc.dropbox.session'
const PENDING_KEY = 'gc.dropbox.pkce'

export interface DropboxSession {
  accessToken: string
  refreshToken: string
  /** epoch ms */
  expiresAt: number
  accountId?: string
  name?: string
  email?: string
}

export interface Endpoints { auth: string; token: string; api: string; content: string }
const LIVE: Endpoints = {
  auth: 'https://www.dropbox.com/oauth2/authorize',
  token: 'https://api.dropboxapi.com/oauth2/token',
  api: 'https://api.dropboxapi.com/2',
  content: 'https://content.dropboxapi.com/2',
}
/**
 * The test harness can point the BROWSER build at a local stub server by setting window.__GC_DROPBOX_STUB__ = 'http://127.0.0.1:PORT'.
 * The desktop app ignores this and always talks to Dropbox.
 */
export function endpoints(): Endpoints {
  const stub = (globalThis as any).__GC_DROPBOX_STUB__
  if (stub && typeof stub === 'string' && !isDesktop()) {
    const b = stub.replace(/\/$/, '')
    return { auth: `${b}/oauth2/authorize`, token: `${b}/oauth2/token`, api: `${b}/2`, content: `${b}/2` }
  }
  return LIVE
}

export function loadSession(): DropboxSession | null {
  try { const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null'); return s?.accessToken ? s : null } catch { return null }
}
export function saveSession(s: DropboxSession | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY)
}

export function redirectUri(): string {
  if (isDesktop()) return DESKTOP_REDIRECT_URI
  const path = location.pathname.replace(/index\.html$/, '')
  return `${location.origin}${path.endsWith('/') ? path : path + '/'}`
}

// ---------- PKCE ----------
export function b64url(bytes: Uint8Array) {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function randomString(n = 64) {
  const a = new Uint8Array(n)
  crypto.getRandomValues(a)
  return b64url(a).slice(0, n)
}
export async function challengeFor(verifier: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return b64url(new Uint8Array(d))
}
export async function authorizeUrl(appKey: string, state: string, verifier: string, redirect: string, ep = endpoints()) {
  const q = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    code_challenge: await challengeFor(verifier),
    code_challenge_method: 'S256',
    redirect_uri: redirect,
    token_access_type: 'offline',
    scope: DROPBOX_SCOPES.join(' '),
    state,
  })
  return `${ep.auth}?${q}`
}

export class DropboxError extends Error {
  constructor(message: string, public status: number, public body?: any) { super(message) }
}

export async function tokenRequest(body: Record<string, string>, f: typeof fetch = fetch): Promise<any> {
  const r = await f(endpoints().token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new DropboxError(`Dropbox sign-in failed: ${j.error_description || j.error || r.status}`, r.status === 400 ? 401 : r.status, j)
  return j
}

export async function exchangeCode(appKey: string, code: string, verifier: string, redirect: string): Promise<DropboxSession> {
  const j = await tokenRequest({ grant_type: 'authorization_code', code, client_id: appKey, code_verifier: verifier, redirect_uri: redirect })
  return { accessToken: j.access_token, refreshToken: j.refresh_token ?? '', expiresAt: Date.now() + (Number(j.expires_in) || 14_400) * 1000, accountId: j.account_id }
}

/** Desktop: opens the browser and waits for the loopback; returns the session. Browser: navigates away (finish with completeWebRedirect). */
export async function startDropboxAuth(appKey: string): Promise<DropboxSession | null> {
  if (!appKey) throw new Error('Enter your Dropbox App key in Settings first.')
  const verifier = randomString(64)
  const state = randomString(24)
  const redirect = redirectUri()
  const url = await authorizeUrl(appKey, state, verifier, redirect)
  if (isDesktop()) {
    const query = await invoke<string>('dropbox_oauth_loopback', { authUrl: url, port: DESKTOP_REDIRECT_PORT })
    const p = new URLSearchParams(query)
    if (p.get('error')) throw new Error(`Dropbox sign-in cancelled: ${p.get('error_description') || p.get('error')}`)
    if (p.get('state') !== state || !p.get('code')) throw new Error('Dropbox sign-in did not complete (state mismatch).')
    return exchangeCode(appKey, p.get('code')!, verifier, redirect)
  }
  localStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, redirect, appKey }))
  location.assign(url)
  return null
}

export async function completeWebRedirect(): Promise<DropboxSession | null> {
  if (isDesktop()) return null
  const u = new URL(location.href)
  const code = u.searchParams.get('code'), state = u.searchParams.get('state')
  if (!state || !code) return null
  const raw = localStorage.getItem(PENDING_KEY)
  const pending = raw ? (JSON.parse(raw) as { verifier: string; state: string; redirect: string; appKey: string }) : null
  for (const k of ['code', 'state', 'error', 'error_description']) u.searchParams.delete(k)
  history.replaceState(null, '', u.pathname + (u.search || '') + u.hash)
  localStorage.removeItem(PENDING_KEY)
  if (!pending || pending.state !== state) return null
  return exchangeCode(pending.appKey, code, pending.verifier, pending.redirect)
}
