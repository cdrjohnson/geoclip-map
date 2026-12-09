// Library folders. A folder is a real Dropbox folder under /folders in the app folder; its path relative to /folders
// ("Trips/Prescott") is the folder id. '' is the top level ("Unfiled"): those items keep the v1.0 layout
// (/videos, /photos, /photos/frames). Each media file has a small "<file>.geoclip.json" sidecar beside it (clip id,
// type, offset, photo metadata) that moves with it, so a rescan of Dropbox can rebuild the library; GPS tracks stay in
// /tracks/<clip id>.json, keyed by id, so moving a file never breaks the link to its telemetry.
import type { Clip } from './types'

export const FOLDERS_ROOT = '/folders'
/** Library view: every item, the top level only (''), or a folder (including its subfolders). */
export type FolderSel = 'all' | string

const BAD = /[\\/:*?"<>|\u0000-\u001f]/
/** Why a folder name is not acceptable among its siblings, or null when it is fine. Dropbox names are case-insensitive. */
export function validateName(name: string, siblings: string[], self?: string): string | null {
  const n = name.trim()
  if (!n) return 'Enter a folder name.'
  if (n.length > 100) return 'Folder names can be at most 100 characters.'
  if (BAD.test(n)) return 'Folder names cannot contain \\ / : * ? " < > |'
  if (n === '.' || n === '..' || /[. ]$/.test(n)) return 'Folder names cannot end with a dot or a space.'
  if (siblings.some((s) => s.toLowerCase() === n.toLowerCase() && s !== self)) return `A folder named "${n}" already exists here.`
  return null
}
export const joinPath = (parent: string, name: string) => (parent ? `${parent}/${name}` : name)
export const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
export const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** p is the folder f or inside it. */
export const isWithin = (p: string, f: string) => samePath(p, f) || p.toLowerCase().startsWith(f.toLowerCase() + '/')
export const dropboxFolder = (f: string) => (f ? `${FOLDERS_ROOT}/${f}` : FOLDERS_ROOT)

/** Folder of a Dropbox file path ('' when it is not under /folders or directly in it). */
export function folderOfPath(path: string): string {
  if (!path.toLowerCase().startsWith(FOLDERS_ROOT + '/')) return ''
  const rel = path.slice(FOLDERS_ROOT.length + 1)
  return parentOf(rel)
}
/** Folder an item belongs to: where its file is in Dropbox, or (not uploaded yet) where it will go. */
export const itemFolder = (c: Pick<Clip, 'dropboxPath' | 'folder'>) => (c.dropboxPath ? folderOfPath(c.dropboxPath) : (c.folder ?? ''))
export function inFolderView(c: Pick<Clip, 'dropboxPath' | 'folder'>, sel: FolderSel): boolean {
  if (sel === 'all') return true
  const f = itemFolder(c)
  return sel === '' ? f === '' : isWithin(f, sel)
}

export const safeName = (fileName: string) => fileName.replace(/[\\/:*?"<>|]+/g, '_')
/** Top-level (v1.0) location: /videos, /photos or /photos/frames. */
export function rootPathFor(c: Pick<Clip, 'type' | 'fileName' | 'photo'>): string {
  const safe = safeName(c.fileName)
  if (c.type !== 'photo') return `/videos/${safe}`
  return c.photo?.placement === 'frame' ? `/photos/frames/${safe}` : `/photos/${safe}`
}
/** Where a media file goes in Dropbox for a folder. */
export function mediaPathFor(c: Pick<Clip, 'type' | 'fileName' | 'photo'>, folder: string, fileName = c.fileName): string {
  return folder ? `${FOLDERS_ROOT}/${folder}/${safeName(fileName)}` : rootPathFor({ ...c, fileName })
}
export const SIDECAR_EXT = '.geoclip.json'
export const sidecarPath = (mediaPath: string) => mediaPath + SIDECAR_EXT
export const isSidecar = (p: string) => p.toLowerCase().endsWith(SIDECAR_EXT)
export const mediaOfSidecar = (p: string) => p.slice(0, -SIDECAR_EXT.length)
export interface Sidecar { version: 1; app: 'GeoClip Map'; id: string; track?: string; clip: Clip }

/** Unique (case-insensitive), with every ancestor present, sorted the way the tree shows them. */
export function normalizeFolders(list: string[]): string[] {
  const out = new Map<string, string>()
  for (const raw of list) {
    const p = raw.replace(/^\/+|\/+$/g, '')
    if (!p) continue
    const parts = p.split('/')
    for (let i = 1; i <= parts.length; i++) { const q = parts.slice(0, i).join('/'); if (!out.has(q.toLowerCase())) out.set(q.toLowerCase(), q) }
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
}
/** Rename/move: every path inside `from` gets the `to` prefix instead. */
export function renamePath(p: string, from: string, to: string): string {
  return isWithin(p, from) ? to + p.slice(from.length) : p
}
export function renameInList(list: string[], from: string, to: string) { return normalizeFolders(list.map((p) => renamePath(p, from, to))) }
export function removeFromList(list: string[], f: string) { return list.filter((p) => !isWithin(p, f)) }
export const childFolders = (list: string[], parent: string) => list.filter((p) => samePath(parentOf(p), parent) && p !== '')
/** Moving a folder into itself or one of its subfolders is not possible. */
export const canMoveFolder = (from: string, toParent: string) => !isWithin(toParent, from) && !samePath(parentOf(from), toParent)

export interface TreeNode { path: string; name: string; depth: number; children: TreeNode[]; count: number; total: number }
/** Nested folders with item counts (count: directly inside; total: including subfolders). */
export function buildTree(folders: string[], clips: Array<Pick<Clip, 'dropboxPath' | 'folder'>>): TreeNode[] {
  const list = normalizeFolders(folders)
  const direct = new Map<string, number>()
  for (const c of clips) { const f = itemFolder(c).toLowerCase(); direct.set(f, (direct.get(f) ?? 0) + 1) }
  const make = (path: string, depth: number): TreeNode => {
    const children = childFolders(list, path).map((c) => make(c, depth + 1))
    const count = direct.get(path.toLowerCase()) ?? 0
    return { path, name: nameOf(path), depth, children, count, total: count + children.reduce((s, c) => s + c.total, 0) }
  }
  return childFolders(list, '').map((p) => make(p, 0))
}
export const unfiledCount = (clips: Array<Pick<Clip, 'dropboxPath' | 'folder'>>) => clips.filter((c) => itemFolder(c) === '').length
