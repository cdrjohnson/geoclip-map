// A STUB of the Dropbox HTTP API for automated tests. It is NOT Dropbox: files live in memory, auth accepts any token
// starting with "stub-". Implements only the routes GeoClip Map uses, plus fault injection to exercise retry/resume logic.
import http from 'node:http'

export function createDropboxStub() {
  const files = new Map() // path_lower -> { path, data: Buffer, id }
  const folders = new Map() // path_lower -> display path (explicitly created; parents of files exist implicitly)
  const sessions = new Map() // id -> { chunks: Buffer[], offset, closed }
  const calls = []
  const faults = [] // { route, status, body, times }
  let seq = 0
  let tokenSeq = 0
  const appFolder = '/Apps/GeoClip Map (stub)'

  const json = (res, status, obj, extra = {}) => {
    const b = Buffer.from(JSON.stringify(obj))
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': b.length, ...cors, ...extra })
    res.end(b)
  }
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Dropbox-API-Arg, Range',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Expose-Headers': 'Dropbox-API-Result, Content-Range, Accept-Ranges, Content-Length',
  }
  const err409 = (res, summary, error) => json(res, 409, { error_summary: summary, error })
  const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c))) })
  const meta = (f) => ({ '.tag': 'file', name: f.path.split('/').pop(), path_display: f.path, path_lower: f.path.toLowerCase(), id: f.id, size: f.data.length })
  const fmeta = (p) => ({ '.tag': 'folder', name: p.split('/').pop(), path_display: p, path_lower: p.toLowerCase(), id: `id:folder:${p.toLowerCase()}` })
  const parentDir = (p) => p.slice(0, p.lastIndexOf('/'))
  /** every folder: explicit ones plus the parents of every file and folder (display case of first seen) */
  function allFolders() {
    const out = new Map()
    const add = (p) => { while (p) { if (!out.has(p.toLowerCase())) out.set(p.toLowerCase(), p); p = parentDir(p) } }
    for (const d of folders.values()) add(d)
    for (const f of files.values()) add(parentDir(f.path))
    return out
  }
  const isUnder = (p, dir) => p.toLowerCase().startsWith(dir.toLowerCase() + '/')
  const listCursors = new Map()
  function uniquePath(path, exists) {
    const m = path.match(/^(.*?)(\.[^./]*)?$/)
    let n = 1
    while (exists(`${m[1]} (${n})${m[2] ?? ''}`)) n++
    return `${m[1]} (${n})${m[2] ?? ''}`
  }
  function commit(c, data) {
    let path = c.path
    const lower = () => path.toLowerCase()
    if (files.has(lower()) && c.mode !== 'overwrite' && !(c.mode && c.mode['.tag'] === 'overwrite')) {
      if (!c.autorename) return { conflict: true }
      const m = path.match(/^(.*?)(\.[^./]*)?$/)
      let n = 1
      while (files.has(`${m[1]} (${n})${m[2] ?? ''}`.toLowerCase())) n++
      path = `${m[1]} (${n})${m[2] ?? ''}`
    }
    const f = { path, data, id: `id:stub${++seq}` }
    files.set(lower(), f)
    return { meta: meta(f) }
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
    const url = new URL(req.url, 'http://x')
    const route = url.pathname
    // ---- test control ----
    if (route === '/__stub/state') return json(res, 200, { files: [...files.values()].map((f) => ({ path: f.path, size: f.data.length })), folders: [...allFolders().values()], calls, sessions: sessions.size })
    if (route === '/__stub/delete' && req.method === 'POST') { const { path } = JSON.parse((await readBody(req)).toString()); files.delete(path.toLowerCase()); return json(res, 200, { ok: true }) }
    if (route === '/__stub/fault' && req.method === 'POST') { faults.push(JSON.parse((await readBody(req)).toString())); return json(res, 200, { ok: true }) }
    if (route === '/__stub/reset') { files.clear(); folders.clear(); sessions.clear(); calls.length = 0; faults.length = 0; return json(res, 200, { ok: true }) }
    // ---- temporary links (no auth, range support) ----
    if (route.startsWith('/temp/')) {
      const f = files.get(decodeURIComponent(route.slice(5)).toLowerCase())
      if (!f) { res.writeHead(404, cors); return res.end() }
      const type = /\.jpe?g$/i.test(f.path) ? 'image/jpeg' : 'video/mp4'
      const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/)
      if (range) {
        const start = range[1] ? +range[1] : 0
        const end = range[2] ? Math.min(+range[2], f.data.length - 1) : f.data.length - 1
        res.writeHead(206, { ...cors, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${f.data.length}`, 'Content-Length': end - start + 1 })
        return res.end(f.data.subarray(start, end + 1))
      }
      res.writeHead(200, { ...cors, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': f.data.length })
      return res.end(f.data)
    }
    if (route === '/oauth2/token') {
      const p = new URLSearchParams((await readBody(req)).toString())
      calls.push({ route, grant: p.get('grant_type') })
      return json(res, 200, { access_token: `stub-access-${++tokenSeq}`, refresh_token: 'stub-refresh', expires_in: 14400, token_type: 'bearer', account_id: 'dbid:stub' })
    }
    if (!route.startsWith('/2/')) { res.writeHead(404, cors); return res.end() }
    const api = route.slice(3)
    const auth = req.headers.authorization ?? ''
    const body = await readBody(req)
    const argHeader = req.headers['dropbox-api-arg']
    const arg = argHeader ? JSON.parse(argHeader) : body.length && /json/.test(req.headers['content-type'] ?? '') ? JSON.parse(body.toString()) : null
    calls.push({ route: api, arg, bytes: argHeader ? body.length : 0 })
    const fault = faults.find((f) => f.route === api && f.times > 0)
    if (fault) {
      fault.times--
      if (fault.status === 'drop') { req.socket.destroy(); return }
      return json(res, fault.status, fault.body ?? { error_summary: 'stub_fault/' }, fault.retryAfter ? { 'Retry-After': String(fault.retryAfter) } : {})
    }
    if (!auth.startsWith('Bearer stub-')) return json(res, 401, { error_summary: 'invalid_access_token/', error: { '.tag': 'invalid_access_token' } })
    switch (api) {
      case 'users/get_current_account':
        return json(res, 200, { account_id: 'dbid:stub', name: { display_name: 'Stub User' }, email: 'stub@example.invalid' })
      case 'files/upload': {
        const r = commit(arg, body)
        if (r.conflict) return err409(res, 'path/conflict/file/', { '.tag': 'path', reason: { '.tag': 'conflict' } })
        return json(res, 200, r.meta)
      }
      case 'files/upload_session/start': {
        const id = `sess-${++seq}`
        sessions.set(id, { chunks: [body], offset: body.length, closed: !!arg?.close })
        return json(res, 200, { session_id: id })
      }
      case 'files/upload_session/append_v2':
      case 'files/upload_session/finish': {
        const s = sessions.get(arg.cursor.session_id)
        if (!s) return err409(res, 'lookup_failed/not_found/', { '.tag': 'lookup_failed', lookup_failed: { '.tag': 'not_found' } })
        if (arg.cursor.offset !== s.offset) return err409(res, 'lookup_failed/incorrect_offset/', { '.tag': 'lookup_failed', lookup_failed: { '.tag': 'incorrect_offset', correct_offset: s.offset } })
        s.chunks.push(body); s.offset += body.length
        if (api.endsWith('append_v2')) return json(res, 200, null)
        sessions.delete(arg.cursor.session_id)
        const r = commit(arg.commit, Buffer.concat(s.chunks))
        if (r.conflict) return err409(res, 'path/conflict/file/', {})
        return json(res, 200, r.meta)
      }
      case 'files/download': {
        const f = files.get(arg.path.toLowerCase())
        if (!f) return err409(res, 'path/not_found/', { '.tag': 'path', path: { '.tag': 'not_found' } })
        res.writeHead(200, { ...cors, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Result': JSON.stringify(meta(f)) })
        return res.end(f.data)
      }
      case 'files/get_temporary_link': {
        const f = files.get(arg.path.toLowerCase())
        if (!f) return err409(res, 'path/not_found/', {})
        const host = req.headers.host
        return json(res, 200, { metadata: meta(f), link: `http://${host}/temp${encodeURI(f.path)}` })
      }
      case 'files/get_thumbnail_v2': {
        const f = files.get(arg.resource.path.toLowerCase())
        if (!f) return err409(res, 'path/not_found/', {})
        if (!/\.(jpe?g|heic|dng)$/i.test(f.path)) return err409(res, 'unsupported_extension/', {})
        res.writeHead(200, { ...cors, 'Content-Type': 'image/jpeg' })
        return res.end(/\.jpe?g$/i.test(f.path) ? f.data : TINY_JPEG)
      }
      case 'files/delete_v2': {
        const f = files.get(arg.path.toLowerCase())
        if (f) { files.delete(arg.path.toLowerCase()); return json(res, 200, { metadata: meta(f) }) }
        const d = allFolders().get(arg.path.toLowerCase())
        if (!d) return err409(res, 'path_lookup/not_found/', {})
        for (const [k, v] of [...files]) if (isUnder(v.path, d)) files.delete(k)
        for (const [k, v] of [...folders]) if (k === d.toLowerCase() || isUnder(v, d)) folders.delete(k)
        return json(res, 200, { metadata: fmeta(d) })
      }
      case 'files/create_folder_v2': {
        const p = arg.path
        if (files.has(p.toLowerCase())) return err409(res, 'path/conflict/file/', { '.tag': 'path', path: { '.tag': 'conflict', conflict: { '.tag': 'file' } } })
        const ex = allFolders().get(p.toLowerCase())
        if (ex) return err409(res, 'path/conflict/folder/', { '.tag': 'path', path: { '.tag': 'conflict', conflict: { '.tag': 'folder' } } })
        folders.set(p.toLowerCase(), p)
        return json(res, 200, { metadata: fmeta(p) })
      }
      case 'files/list_folder':
      case 'files/list_folder/continue': {
        let st
        if (api.endsWith('continue')) { st = listCursors.get(arg.cursor); if (!st) return err409(res, 'reset/', {}) }
        else {
          const base = arg.path ?? ''
          if (base && !allFolders().has(base.toLowerCase())) return err409(res, 'path/not_found/', { '.tag': 'path', path: { '.tag': 'not_found' } })
          const inScope = (p) => (base ? isUnder(p, base) : true) && (arg.recursive || parentDir(p).toLowerCase() === base.toLowerCase())
          const entries = [...[...allFolders().values()].filter(inScope).map(fmeta), ...[...files.values()].filter((f) => inScope(f.path)).map(meta)]
            .sort((a, b) => a.path_lower.localeCompare(b.path_lower))
          st = { entries, pos: 0, limit: Math.max(1, Math.min(arg.limit ?? 2000, 2000)) }
        }
        const page = st.entries.slice(st.pos, st.pos + st.limit)
        st.pos += page.length
        const cursor = `cur-${++seq}`
        listCursors.set(cursor, st)
        return json(res, 200, { entries: page, cursor, has_more: st.pos < st.entries.length })
      }
      case 'files/move_v2': {
        const from = arg.from_path, to = arg.to_path
        const f = files.get(from.toLowerCase())
        const dirs = allFolders()
        const caseOnly = from.toLowerCase() === to.toLowerCase()
        const taken = (p) => !(caseOnly && p.toLowerCase() === from.toLowerCase()) && (files.has(p.toLowerCase()) || dirs.has(p.toLowerCase()))
        let dest = to
        if (taken(dest)) { if (!arg.autorename) return err409(res, `to/conflict/${f ? 'file' : 'folder'}/`, { '.tag': 'to', to: { '.tag': 'conflict' } }); dest = uniquePath(dest, taken) }
        if (f) {
          files.delete(from.toLowerCase()); f.path = dest; files.set(dest.toLowerCase(), f)
          return json(res, 200, { metadata: meta(f) })
        }
        const d = dirs.get(from.toLowerCase())
        if (!d) return err409(res, 'from_lookup/not_found/', { '.tag': 'from_lookup', from_lookup: { '.tag': 'not_found' } })
        if (isUnder(dest, d)) return err409(res, 'cant_move_folder_into_itself/', { '.tag': 'cant_move_folder_into_itself' })
        const re = (p) => dest + p.slice(d.length)
        for (const [k, v] of [...files]) if (isUnder(v.path, d)) { files.delete(k); v.path = re(v.path); files.set(v.path.toLowerCase(), v) }
        for (const [k, v] of [...folders]) if (k === d.toLowerCase() || isUnder(v, d)) { folders.delete(k); const n = re(v); folders.set(n.toLowerCase(), n) }
        folders.set(dest.toLowerCase(), dest)
        return json(res, 200, { metadata: fmeta(dest) })
      }
      default:
        return json(res, 400, { error_summary: `stub does not implement ${api}` })
    }
  })
  return {
    server, files, calls, faults, appFolder,
    listen(port = 0) { return new Promise((r) => server.listen(port, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`))) },
    close() { return new Promise((r) => server.close(() => r())) },
  }
}

// 1x1 grey JPEG
const TINY_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')

if (import.meta.url === `file://${process.argv[1]}`) {
  const s = createDropboxStub()
  s.listen(Number(process.env.PORT ?? 0)).then((u) => console.log(`Dropbox STUB listening on ${u}`))
}
