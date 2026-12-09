// Folder logic + folder operations against the local STUB Dropbox (never the real Dropbox).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS test helper
import { createDropboxStub } from './stub/dropbox-stub.mjs'
import { DropboxClient } from '../src/dropbox/client'
import type { Clip } from '../src/types'
import { buildTree, canMoveFolder, folderOfPath, inFolderView, itemFolder, mediaPathFor, normalizeFolders, renameInList, removeFromList, validateName, sidecarPath } from '../src/folders'
import { createFolder, deleteFolder, moveFolder, moveItem, renameDropboxPath, scanDropbox, writeSidecar } from '../src/folderSync'
import { pullTrack, pushTrack } from '../src/librarySync'

const clip = (id: string, over: Partial<Clip> = {}): Clip => ({ id, title: id, type: 'drone', fileName: `${id}.mp4`, size: 10, duration: 5, recordedAt: 0, addedAt: 0, offsetSec: 0, source: 'dji-srt', distanceM: 0, ...over })
const photo = (id: string, over: Partial<Clip> = {}): Clip => clip(id, { type: 'photo', fileName: `${id}.jpg`, source: 'none', photo: { placement: 'exif', lat: 34.5, lon: -112.4, format: 'jpeg' }, ...over })

describe('folder paths', () => {
  it('validates names (Dropbox rules, case-insensitive siblings)', () => {
    expect(validateName('Trips', [])).toBeNull()
    expect(validateName('  ', [])).toMatch(/Enter/)
    expect(validateName('a/b', [])).toMatch(/cannot contain/)
    expect(validateName('x.', [])).toMatch(/dot or a space/)
    expect(validateName('trips', ['Trips'])).toMatch(/already exists/)
    expect(validateName('TRIPS', ['Trips'], 'Trips')).toBeNull() // case-only rename of itself
    expect(validateName('x'.repeat(101), [])).toMatch(/100/)
  })
  it('maps items to folders and Dropbox paths, keeping the v1.0 layout at the top level', () => {
    expect(mediaPathFor(clip('a'), '')).toBe('/videos/a.mp4')
    expect(mediaPathFor(photo('p'), '')).toBe('/photos/p.jpg')
    expect(mediaPathFor(photo('f', { photo: { placement: 'frame', format: 'jpeg' } }), '')).toBe('/photos/frames/f.jpg')
    expect(mediaPathFor(clip('a'), 'Trips/AZ')).toBe('/folders/Trips/AZ/a.mp4')
    expect(folderOfPath('/folders/Trips/AZ/a.mp4')).toBe('Trips/AZ')
    expect(folderOfPath('/videos/a.mp4')).toBe('')
    expect(itemFolder({ dropboxPath: '/folders/T/a.mp4', folder: 'X' })).toBe('T')
    expect(itemFolder({ folder: 'X' })).toBe('X')
  })
  it('filters views: all, unfiled, a folder with its subfolders', () => {
    const a = { dropboxPath: '/videos/a.mp4' }, b = { dropboxPath: '/folders/Trips/b.mp4' }, c = { dropboxPath: '/folders/Trips/AZ/c.mp4' }, d = { dropboxPath: '/folders/Work/d.mp4' }
    const ids = (sel: string) => [a, b, c, d].filter((x) => inFolderView(x, sel)).map((x) => x.dropboxPath.split('/').pop())
    expect(ids('all')).toEqual(['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4'])
    expect(ids('')).toEqual(['a.mp4'])
    expect(ids('Trips')).toEqual(['b.mp4', 'c.mp4'])
    expect(ids('trips/az')).toEqual(['c.mp4'])
  })
  it('normalizes, renames, removes and builds the tree with counts', () => {
    expect(normalizeFolders(['B/c', 'a', 'b'])).toEqual(['a', 'B', 'B/c'])
    expect(renameInList(['Trips', 'Trips/AZ', 'Work'], 'Trips', 'Travel')).toEqual(['Travel', 'Travel/AZ', 'Work'])
    expect(removeFromList(['Trips', 'Trips/AZ', 'Work'], 'Trips')).toEqual(['Work'])
    expect(canMoveFolder('Trips', 'Trips/AZ')).toBe(false)
    expect(canMoveFolder('Trips/AZ', '')).toBe(true)
    expect(canMoveFolder('Trips/AZ', 'Trips')).toBe(false) // already there
    const t = buildTree(['Trips/AZ', 'Work'], [{ dropboxPath: '/folders/Trips/x.mp4' }, { dropboxPath: '/folders/Trips/AZ/y.mp4' }, { folder: 'Trips/AZ' }])
    expect(t.map((n) => [n.name, n.count, n.total])).toEqual([['Trips', 1, 3], ['Work', 0, 0]])
    expect(t[0].children[0]).toMatchObject({ path: 'Trips/AZ', depth: 1, count: 2, total: 2 })
  })
  it('rewrites Dropbox paths when a folder is renamed', () => {
    expect(renameDropboxPath('/folders/Trips/AZ/a.mp4', 'Trips', 'Travel')).toBe('/folders/Travel/AZ/a.mp4')
    expect(renameDropboxPath('/folders/Tripsy/a.mp4', 'Trips', 'Travel')).toBe('/folders/Tripsy/a.mp4')
    expect(renameDropboxPath('/videos/a.mp4', 'Trips', 'Travel')).toBe('/videos/a.mp4')
  })
})

let stub: any, base: string
beforeAll(async () => { stub = createDropboxStub(); base = await stub.listen(); (globalThis as any).__GC_DROPBOX_STUB__ = base })
afterAll(async () => { delete (globalThis as any).__GC_DROPBOX_STUB__; await stub.close() })
beforeEach(async () => { await fetch(`${base}/__stub/reset`) })
const client = () => new DropboxClient({ appKey: 'k', session: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 }, backoffBase: 1 })
const paths = () => [...stub.files.values()].map((f: any) => f.path).sort()
const folderList = async () => (await (await fetch(`${base}/__stub/state`)).json()).folders as string[]
async function put(c: DropboxClient, item: Clip, folder = ''): Promise<Clip> {
  const p = mediaPathFor(item, folder)
  await c.uploadJson(p, { media: item.id })
  const up = { ...item, dropboxPath: p, uploadState: 'done' as const }
  await writeSidecar(c, up, p)
  return up
}

describe('Dropbox folders (stub)', () => {
  it('lists recursively across pages and creates folders idempotently', async () => {
    const c = client()
    await createFolder(c, 'Trips')
    await createFolder(c, 'Trips') // exists: fine
    await createFolder(c, 'Trips/AZ')
    for (let i = 0; i < 5; i++) await c.uploadJson(`/folders/Trips/f${i}.json`, {})
    const all = await c.listFolder('', true, 2)
    expect(all.filter((e) => e['.tag'] === 'folder').map((e) => e.path_display)).toEqual(['/folders', '/folders/Trips', '/folders/Trips/AZ'])
    expect(all.filter((e) => e['.tag'] === 'file')).toHaveLength(5)
    expect(stub.calls.filter((x: any) => x.route === 'files/list_folder/continue').length).toBeGreaterThanOrEqual(3)
    expect(await c.listFolder('/nope')).toEqual([])
  })
  it('moves an item and its sidecar; the track link (by id) is untouched', async () => {
    const c = client()
    const a = await put(c, clip('a'))
    await pushTrack(c, 'a', [{ t: 0, lat: 1, lon: 2 }])
    await createFolder(c, 'Trips')
    const to = await moveItem(c, a, 'Trips')
    expect(to).toBe('/folders/Trips/a.mp4')
    expect(paths()).toEqual(['/folders/Trips/a.mp4', '/folders/Trips/a.mp4.geoclip.json', '/tracks/a.json'])
    expect(await c.downloadJson<any>(sidecarPath(to))).toMatchObject({ id: 'a', track: '/tracks/a.json' })
    expect(await pullTrack(c, 'a')).toEqual([{ t: 0, lat: 1, lon: 2 }])
    // back to the top level: v1.0 location
    expect(await moveItem(c, { ...a, dropboxPath: to }, '')).toBe('/videos/a.mp4')
    expect(await moveItem(c, { ...a, dropboxPath: '/videos/a.mp4' }, '')).toBe('/videos/a.mp4') // no-op
  })
  it('renames on a name clash and writes a sidecar for v1.0 items that had none', async () => {
    const c = client()
    await c.uploadJson('/folders/T/a.mp4', { other: true })
    await c.uploadJson('/videos/a.mp4', { v10: true })
    const to = await moveItem(c, clip('a', { dropboxPath: '/videos/a.mp4' }), 'T')
    expect(to).toBe('/folders/T/a (1).mp4')
    expect(await c.downloadJson<any>(sidecarPath(to))).toMatchObject({ id: 'a', clip: { dropboxPath: to } })
  })
  it('renames and nests folders with their contents; refuses to move a folder into itself', async () => {
    const c = client()
    await put(c, photo('p'), 'Trips/AZ')
    expect(await moveFolder(c, 'Trips', 'Travel')).toBe('Travel')
    expect(paths()).toEqual(['/folders/Travel/AZ/p.jpg', '/folders/Travel/AZ/p.jpg.geoclip.json'])
    await createFolder(c, 'Archive')
    expect(await moveFolder(c, 'Travel', 'Archive/Travel')).toBe('Archive/Travel')
    expect(await folderList()).toEqual(expect.arrayContaining(['/folders/Archive/Travel/AZ']))
    await expect(moveFolder(c, 'Archive', 'Archive/Travel/Archive')).rejects.toThrow(/into_itself/)
    expect(await moveFolder(c, 'Archive', 'ARCHIVE')).toBe('ARCHIVE') // case-only rename
  })
  it('deletes a folder moving its contents up (sidecars follow, clashes renamed)', async () => {
    const c = client()
    const a = await put(c, clip('a'), 'Trips')
    const b = await put(c, photo('b'), 'Trips/AZ')
    await c.uploadJson('/videos/a.mp4', { clash: true })
    const r = await deleteFolder(c, 'Trips', 'moveUp', [a, b])
    expect(r.moved).toEqual({ a: '/videos/a (1).mp4' })
    expect(r.folderMoves).toEqual([{ from: 'Trips/AZ', to: 'AZ' }])
    expect(paths()).toEqual(['/folders/AZ/b.jpg', '/folders/AZ/b.jpg.geoclip.json', '/videos/a (1).mp4', '/videos/a (1).mp4.geoclip.json', '/videos/a.mp4'])
    expect(await folderList()).not.toContain('/folders/Trips')
  })
  it('moves contents up into the parent folder for nested folders', async () => {
    const c = client()
    const a = await put(c, clip('a'), 'Trips/AZ')
    const r = await deleteFolder(c, 'Trips/AZ', 'moveUp', [a])
    expect(r.moved).toEqual({ a: '/folders/Trips/a.mp4' })
    expect(paths()).toEqual(['/folders/Trips/a.mp4', '/folders/Trips/a.mp4.geoclip.json'])
  })
  it('deletes a folder with everything in it (and the items\' tracks)', async () => {
    const c = client()
    const a = await put(c, clip('a'), 'Trips/AZ'), k = await put(c, clip('k'))
    await pushTrack(c, 'a', [{ t: 0, lat: 0, lon: 0 }])
    const r = await deleteFolder(c, 'Trips', 'delete', [a, k])
    expect(r.removedIds).toEqual(['a'])
    expect(paths()).toEqual(['/videos/k.mp4', '/videos/k.mp4.geoclip.json'])
  })
  it('rescans: folders from Dropbox, relinks moved items by sidecar id, restores unknown items, flags missing ones', async () => {
    const c = client()
    const a = await put(c, clip('a'), 'Trips')
    const b = await put(c, photo('b', { title: 'Sunset' }), 'Trips/AZ')
    const gone = clip('gone', { dropboxPath: '/videos/gone.mp4', uploadState: 'done' })
    await createFolder(c, 'Empty')
    // moved by hand in Dropbox (outside the app)
    await c.move('/folders/Trips/a.mp4', '/folders/Empty/a.mp4'); await c.move('/folders/Trips/a.mp4.geoclip.json', '/folders/Empty/a.mp4.geoclip.json')
    const r = await scanDropbox(c, [a, gone])
    expect(r.folders.sort()).toEqual(['Empty', 'Trips', 'Trips/AZ'])
    expect(r.relocated).toEqual({ a: '/folders/Empty/a.mp4' })
    expect(r.added.map((x) => [x.id, x.title, x.dropboxPath, x.photo?.lat])).toEqual([['b', 'Sunset', b.dropboxPath, 34.5]])
    expect(r.missing).toEqual(['gone'])
    // a fully known library needs no sidecar downloads
    stub.calls.length = 0
    await scanDropbox(c, [{ ...a, dropboxPath: '/folders/Empty/a.mp4' }, b])
    expect(stub.calls.filter((x: any) => x.route === 'files/download')).toHaveLength(0)
  })
})
