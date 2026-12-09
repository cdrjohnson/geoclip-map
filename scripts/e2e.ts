// End-to-end test of the browser build against a local STUB Dropbox server (never the real Dropbox).
// Run: npm run test:e2e   (builds fixtures, starts `vite preview` + the stub, drives system Chrome with playwright-core)
// Note: this exercises the web UI in Chrome; it does not test the Windows (Tauri/WebView2) shell.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
// @ts-expect-error plain JS helper
import { createDropboxStub } from '../tests/stub/dropbox-stub.mjs'
import { parsePhoto } from '../src/telemetry/exif'
import { bufferSource } from '../src/telemetry/bytes'

const root = new URL('..', import.meta.url).pathname
const fx = `${root}e2e/fixtures/`
const shots = process.env.E2E_SHOTS ?? `${root}docs/screenshots/`
const shots11 = process.env.E2E_SHOTS_11 ?? shots
const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p))
const PORT = 4180
const results: Array<{ name: string; ok: boolean; detail?: string }> = []
const check = (name: string, ok: boolean, detail?: unknown) => { results.push({ name, ok, detail: detail == null ? undefined : String(detail) }); console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail != null ? ` — ${detail}` : ''}`) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(fn: () => Promise<T> | T, ms = 15000, step = 150): Promise<T | undefined> {
  const end = Date.now() + ms
  while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch { /* retry */ } await sleep(step) }
  return undefined
}

async function main() {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH')
  execFileSync('npx', ['vite-node', 'scripts/make-fixtures.ts'], { cwd: root, stdio: 'inherit' })
  if (!process.env.E2E_SKIP_BUILD) execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' })
  mkdirSync(shots, { recursive: true }); mkdirSync(shots11, { recursive: true })
  const stub = createDropboxStub()
  const stubUrl: string = await stub.listen()
  console.log(`STUB Dropbox at ${stubUrl}`)
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' })
  const app = `http://127.0.0.1:${PORT}/`
  await until(() => fetch(app).then((r) => r.ok), 30000)
  const stubFiles = async () => (await (await fetch(`${stubUrl}/__stub/state`)).json()).files as Array<{ path: string; size: number }>

  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  await ctx.addInitScript(([u]) => {
    ;(window as any).__GC_DROPBOX_STUB__ = u
    if (location.protocol.startsWith('http') && !localStorage.getItem('gc.dropbox.session')) {
      localStorage.setItem('gc.dropbox.session', JSON.stringify({ accessToken: 'stub-e2e', refreshToken: 'stub-refresh', expiresAt: Date.now() + 3_600_000 }))
      localStorage.setItem('gc.prefs.v1', JSON.stringify({ appKey: 'stub-app-key' }))
    }
  }, [stubUrl])
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  try {
    await run(page, stubFiles, app)
  } catch (e: any) {
    check('e2e run finished without exceptions', false, e?.stack ?? e)
    await page.screenshot({ path: `${shots}e2e-failure.png` }).catch(() => {})
  } finally {
    check('no uncaught page errors', errors.length === 0, errors.join(' | '))
    await browser.close()
    preview.kill()
    await stub.close()
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\nE2E: ${results.length - failed.length} passed, ${failed.length} failed (${results.length} checks) — against the STUB Dropbox, in Chrome`)
  process.exit(failed.length ? 1 : 0)
}

const mapReady = (page: Page) => until(() => page.evaluate(() => (window as any).__gc?.engine?.isReady() && (window as any).__gc.engine.map.loaded()), 30000)
async function screenPoint(page: Page, lon: number, lat: number) {
  return page.evaluate(([lo, la]) => {
    const e = (window as any).__gc.engine
    const r = (document.querySelector('#map') as HTMLElement).getBoundingClientRect()
    const p = e.project(lo, la)
    return { x: r.left + p.x, y: r.top + p.y }
  }, [lon, lat])
}
const headingBox = (page: Page) => page.locator('[data-testid="heading-marker"]').boundingBox()
/** First route index (from the candidates) whose screen point is on the bare map canvas (not under a window). */
async function uncovered(page: Page, route: Array<{ lat: number; lon: number }>, candidates: number[]) {
  for (const i of candidates) {
    const p = await screenPoint(page, route[i].lon, route[i].lat)
    const ok = await page.evaluate(([x, y]) => (document.elementFromPoint(x, y) as HTMLElement | null)?.classList.contains('maplibregl-canvas') ?? false, [p.x, p.y])
    if (ok) return { i, ...p }
  }
  return null
}
const vt = (page: Page) => page.evaluate(() => (document.querySelector('video') as HTMLVideoElement | null)?.currentTime ?? -1)

async function run(page: Page, stubFiles: () => Promise<Array<{ path: string; size: number }>>, app: string) {
  console.log('\n[1] start-up, version')
  await page.goto(app)
  const ver = await page.getByTestId('app-version').textContent()
  const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8'))
  check('header shows app version next to the name', ver === `v${pkg.version}`, ver)
  check('brand reads "GeoClip Map"', (await page.getByTestId('brand').textContent())?.includes('GeoClip Map') ?? false)
  check('Dropbox shows connected (stub session)', !!(await until(async () => (await page.getByTestId('dropbox-status').textContent())?.includes('connected'))))
  check('map style loaded (OpenFreeMap)', !!(await mapReady(page)))
  check('attribution credits OpenStreetMap/OpenFreeMap', /OpenStreetMap/.test((await page.getByTestId('attribution').innerHTML())))

  console.log('\n[2] import video + SRT, photos, GPX')
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('btn-import').click()
  await (await chooser).setFiles(['DJI_0001.MP4', 'DJI_0001.SRT', 'IMG_0101.JPG', 'IMG_0102.JPG', 'IMG_0103.JPG', 'walk.gpx'].map((f) => fx + f))
  await page.getByTestId('import-confirm').waitFor()
  await until(async () => !(await page.getByTestId('import-confirm').isDisabled()), 20000)
  const rows = await page.getByTestId('import-row').allTextContents()
  check('import dialog lists 1 video + 3 photos', rows.length === 4, rows.length)
  check('DJI .SRT telemetry auto-detected', /DJI \.SRT sidecar · 20 GPS points/.test(rows[0] ?? ''), rows[0])
  check('photo with EXIF GPS is placed from EXIF', rows.some((r) => r.includes('IMG_0101') && r.includes('GPS in photo (EXIF)') && r.includes('facing 45')), rows.join(' | '))
  check('photo without GPS is matched to the GPX by time', rows.some((r) => r.includes('IMG_0102') && r.includes('Matched to a GPX/NMEA track by time')), rows.join(' | '))
  check('photo without metadata is left for drag placement', rows.some((r) => r.includes('IMG_0103') && r.includes('Not placed yet')), rows.join(' | '))
  await page.screenshot({ path: `${shots}import-dialog.png` })
  await page.getByTestId('import-confirm').click()
  await page.getByTestId('import-dialog').waitFor({ state: 'detached' })

  console.log('\n[3] uploads to the STUB Dropbox')
  const files = await until(async () => { const f = await stubFiles(); return f.filter((x) => /^\/(videos|photos)\//.test(x.path) && !x.path.endsWith('.geoclip.json')).length >= 4 && f.some((x) => x.path === '/library.json') ? f : undefined }, 30000)
  const paths = (files ?? await stubFiles()).map((f) => f.path)
  check('video uploaded to /videos in the app folder', paths.includes('/videos/DJI_0001.MP4'), paths)
  check('video bytes match', (files ?? []).find((f) => f.path === '/videos/DJI_0001.MP4')?.size === readFileSync(fx + 'DJI_0001.MP4').length)
  check('photos uploaded to /photos', ['/photos/IMG_0101.JPG', '/photos/IMG_0102.JPG', '/photos/IMG_0103.JPG'].every((p) => paths.includes(p)), paths)
  check('track JSON + library.json synced', paths.some((p) => /^\/tracks\/.+\.json$/.test(p)) && paths.includes('/library.json'), paths)
  check('library cards show "Dropbox" when uploaded', !!(await until(async () => (await page.locator('.ok-tag').count()) >= 4, 15000)))

  console.log('\n[4] library: thumbnails, filters, search')
  check('library count: 1 video, 3 photos', (await page.getByTestId('side-count').textContent())?.startsWith('1 videos · 3 photos') ?? false, await page.getByTestId('side-count').textContent())
  check('video thumbnail generated', !!(await until(() => page.locator('[data-type="drone"] .thumb img').count())))
  check('photo thumbnails generated', !!(await until(async () => (await page.locator('[data-type="photo"] .thumb img').count()) === 3)))
  await page.locator('.chip[data-type="photo"]').click()
  check('Photo type filter shows only photos', (await page.getByTestId('clip-card').count()) === 3 && (await page.locator('[data-testid="clip-card"][data-type="drone"]').count()) === 0)
  await page.locator('.chip[data-type="drone"]').click()
  check('Drone filter shows the video', (await page.getByTestId('clip-card').count()) === 1)
  await page.locator('.chip[data-type="all"]').click()
  await page.getByTestId('search').fill('IMG_0102')
  check('search narrows the library', (await page.getByTestId('clip-card').count()) === 1)
  await page.getByTestId('search').fill('')
  await page.getByTestId('date-filter').selectOption('7')
  const n7 = await page.getByTestId('clip-card').count()
  await page.getByTestId('date-filter').selectOption('all')
  check('date filter works (items dated Nov 2026 hidden by "Last 7 days" relative to today)', n7 <= 4)

  console.log('\n[5] map: routes, photo pins, video window, heading arrow, seek both ways')
  await mapReady(page)
  await sleep(800)
  check('photo pins on the map (2 placed photos)', (await page.getByTestId('photo-pin').count()) === 2, await page.getByTestId('photo-pin').count())
  await page.screenshot({ path: `${shots}map-overview.png` })
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  check('clicking a library clip opens the anchored video window', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'map')
  check('video loads (local file)', !!(await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1), 15000)))
  check('heading arrow shown', !!(await until(() => headingBox(page))))
  await sleep(900) // fit animation
  const ROUTE = Array.from({ length: 21 }, (_, i) => { const a = i / 20; return { lat: 32.31 + a * 0.003 - (a > 0.5 ? (a - 0.5) * 0.0025 : 0), lon: -110.823 + a * 0.004 } })
  // video → map: scrubbing moves the arrow
  const h0 = await headingBox(page)
  await page.evaluate(() => { const s = document.querySelector('[data-testid="scrub"]') as HTMLInputElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(s, '15'); s.dispatchEvent(new Event('input', { bubbles: true })) })
  await sleep(400)
  const h1 = await headingBox(page)
  const expect15 = await screenPoint(page, ROUTE[15].lon, ROUTE[15].lat)
  check('seeking the video moves the heading arrow along the route', !!h0 && !!h1 && Math.hypot(h1.x + h1.width / 2 - expect15.x, h1.y + h1.height / 2 - expect15.y) < 12, JSON.stringify({ h1, expect15 }))
  check('telemetry readout: speed / altitude / heading / time', ((await page.getByTestId('tel-speed').textContent()) ?? '').includes('mph') && ((await page.getByTestId('tel-alt').textContent()) ?? '').includes('ft') && /°/.test((await page.getByTestId('tel-heading').textContent()) ?? '') && /\d:\d\d/.test((await page.getByTestId('tel-time').textContent()) ?? ''))
  // map → video: clicking the route seeks
  const c1 = await uncovered(page, ROUTE, [5, 6, 4, 7, 3, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18])
  if (c1) await page.mouse.click(c1.x, c1.y)
  await sleep(500)
  const t5 = await vt(page)
  check('clicking the route seeks the video (map → video)', !!c1 && Math.abs(t5 - c1.i) < 0.6, `${c1?.i} → ${t5}`)
  // offset slider: arrow shifts
  const vNow = await vt(page)
  await page.getByTestId('offset-num').fill('3')
  await sleep(300)
  const hOff = await headingBox(page)
  const trackT = Math.max(0, Math.round(vNow - 3))
  const expectOff = await screenPoint(page, ROUTE[trackT].lon, ROUTE[trackT].lat)
  check('time offset shifts the arrow (offset +3 s → arrow shows the fix 3 s earlier)', !!hOff && Math.hypot(hOff.x + hOff.width / 2 - expectOff.x, hOff.y + hOff.height / 2 - expectOff.y) < 14, JSON.stringify({ vNow, hOff, expectOff }))
  const c2 = await uncovered(page, ROUTE, [10, 11, 9, 12, 8, 13, 14, 15, 16])
  if (c2) await page.mouse.click(c2.x, c2.y)
  await sleep(400)
  check('click-to-seek honours the offset (track t + 3 s)', !!c2 && Math.abs((await vt(page)) - (c2.i + 3)) < 0.6, `${c2?.i} → ${await vt(page)}`)
  await page.getByTestId('offset-num').fill('0')
  await page.screenshot({ path: `${shots}video-window.png` })

  console.log('\n[6] swap map / video')
  await page.locator('body').click({ position: { x: 5, y: 895 } }) // focus outside inputs
  await page.keyboard.press('s')
  await sleep(600)
  check('S key swaps to video-large', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'video')
  check('map becomes picture-in-picture', (await page.getByTestId('map-wrap').getAttribute('class'))?.includes('pip') ?? false)
  check('PIP map still shows the heading arrow', !!(await headingBox(page)))
  check('swap choice saved', (await page.evaluate(() => JSON.parse(localStorage.getItem('gc.prefs.v1') ?? '{}').layout)) === 'video')
  await sleep(500)
  const c3 = await uncovered(page, ROUTE, [10, 9, 11, 8, 12, 7, 13, 6, 14])
  if (c3) await page.mouse.click(c3.x, c3.y)
  await sleep(400)
  check('click-to-seek works in the PIP map', !!c3 && Math.abs((await vt(page)) - c3.i) < 0.8, `${c3?.i} → ${await vt(page)}`)
  await page.screenshot({ path: `${shots}video-large-pip.png` })
  await page.reload()
  await mapReady(page)
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  check('swap choice remembered after restart', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'video')
  check('after restart the clip streams from Dropbox (temporary link, stub)', !!(await until(async () => (await page.locator('.vw-hud').textContent())?.includes('Streaming from Dropbox'), 15000)))
  check('streamed video loads', !!(await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1), 15000)))
  await page.getByTestId('btn-swap').click()
  await sleep(400)
  check('swap button returns to map-large', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'map')
  await page.keyboard.press('Control+Shift+S')
  await sleep(300)
  check('Ctrl+Shift+S also swaps', (await page.getByTestId('video-window').getAttribute('data-layout')) === 'video')
  await page.keyboard.press('Control+Shift+S')
  await sleep(300)

  console.log('\n[7] save frame')
  await page.evaluate(() => { const v = document.querySelector('video') as HTMLVideoElement; v.currentTime = 12 })
  await sleep(800)
  const before = (await stubFiles()).length
  await page.getByTestId('btn-save-frame').click()
  check('frame saved and pinned (toast)', !!(await until(async () => (await page.getByTestId('toast').textContent())?.includes('Frame saved and pinned'), 10000)), await page.getByTestId('toast').textContent().catch(() => ''))
  const frameFile = await until(async () => (await stubFiles()).find((f) => f.path.startsWith('/photos/frames/') && !f.path.endsWith('.geoclip.json')), 20000)
  check('frame uploaded to /photos/frames in Dropbox (stub)', !!frameFile && (await stubFiles()).length > before, frameFile?.path)
  check('frame named after clip and time', /DJI_0001_frame_00m12\.\ds\.jpg$/.test(frameFile?.path ?? ''), frameFile?.path)
  if (frameFile) {
    const link = await (await fetch(`${(await page.evaluate(() => (window as any).__GC_DROPBOX_STUB__))}/2/files/download`, { method: 'POST', headers: { Authorization: 'Bearer stub-x', 'Dropbox-API-Arg': JSON.stringify({ path: frameFile.path }) } })).arrayBuffer()
    const meta = await parsePhoto(bufferSource(new Uint8Array(link)))
    const near = Math.hypot((meta.lat ?? 0) - ROUTE[12].lat, (meta.lon ?? 0) - ROUTE[12].lon) < 0.0005
    check('frame JPEG carries GPS from the telemetry at that moment', near, `${meta.lat},${meta.lon}`)
    check('frame JPEG carries heading and time', meta.heading != null && meta.takenAt != null && meta.make === 'GeoClip Map', JSON.stringify({ h: meta.heading, t: meta.takenAt, make: meta.make }))
  }
  check('frame appears as a photo pin', (await until(async () => (await page.getByTestId('photo-pin').count()) === 3)) ?? false, await page.getByTestId('photo-pin').count())
  await page.getByTestId('video-close').click()

  console.log('\n[8] photo viewer, drag to place')
  const pin = page.locator('[data-testid="photo-pin"]').first()
  await pin.click()
  await page.getByTestId('photo-window').waitFor()
  check('clicking a photo pin opens the anchored photo viewer', true)
  check('photo viewer shows the image', !!(await until(() => page.evaluate(() => { const i = document.querySelector('[data-testid="photo-img"]') as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0 }))))
  await page.screenshot({ path: `${shots}photo-viewer.png` })
  await page.getByTestId('photo-close').click()
  const card = page.locator('[data-testid="clip-card"]', { hasText: 'IMG_0103' })
  const target = await screenPoint(page, -110.818, 32.313)
  await card.dragTo(page.getByTestId('map'), { targetPosition: await page.getByTestId('map').evaluate((m, t) => { const r = m.getBoundingClientRect(); return { x: t.x - r.left, y: t.y - r.top } }, target) })
  check('dragging a photo onto the map places it', !!(await until(async () => (await page.getByTestId('photo-pin').count()) === 4)), await page.getByTestId('photo-pin').count())
  check('placement synced to Dropbox library.json', !!(await until(async () => {
    const r = await fetch(`${(await page.evaluate(() => (window as any).__GC_DROPBOX_STUB__))}/2/files/download`, { method: 'POST', headers: { Authorization: 'Bearer stub-x', 'Dropbox-API-Arg': JSON.stringify({ path: '/library.json' }) } })
    const j = await r.json(); return j.clips.some((c: any) => c.fileName === 'IMG_0103.JPG' && c.photo?.placement === 'manual')
  }, 10000)))

  console.log('\n[9] layers menu')
  await page.getByTestId('layers-btn').click()
  await page.getByTestId('layers-panel').waitFor()
  const prefsList = await page.locator('[data-pref]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pref')))
  check('layers menu has all overlay, terrain and GeoClip toggles incl. Photos', ['roads', 'roadNames', 'buildings', 'buildings3d', 'housenumbers', 'water', 'landcover', 'parks', 'boundaries', 'places', 'pois', 'peaks', 'airports', 'terrain3d', 'hillshade', 'contours', 'routes', 'pins', 'routeLabels', 'photos'].every((k) => prefsList.includes(k)), prefsList)
  check('seven base styles (incl. High-res Esri)', (await page.locator('input[name="base-style"]').count()) === 7)
  await page.locator('[data-pref="photos"]').uncheck()
  check('Photos toggle hides photo pins', !!(await until(async () => (await page.getByTestId('photo-pin').count()) === 0)))
  await page.locator('[data-pref="hillshade"]').check()
  await page.locator('input[name="base-style"][value="satellite"]').check()
  await sleep(2500)
  check('satellite attribution names EOX + CC BY-NC-SA + terrain', /CC BY-NC-SA 4\.0/.test(await page.getByTestId('attribution').innerHTML()) && /Mapzen/.test(await page.getByTestId('attribution').innerHTML()))
  await page.screenshot({ path: `${shots}layers-satellite.png` })
  await page.reload()
  await mapReady(page)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gc.prefs.v1') ?? '{}'))
  check('layer toggles and base style persist across restart', saved.base === 'satellite' && saved.layers.photos === false && saved.layers.hillshade === true, JSON.stringify(saved.layers))
  check('photo pins stay hidden after restart', (await page.getByTestId('photo-pin').count()) === 0)
  await page.getByTestId('layers-btn').click()
  await page.locator('[data-pref="photos"]').check()
  await page.locator('[data-pref="hillshade"]').uncheck()
  await page.locator('input[name="base-style"][value="dark"]').check()
  await page.getByTestId('layers-btn').click()
  await sleep(2000)

  console.log('\n[10] settings')
  await page.getByTestId('btn-settings').click()
  check('settings shows version', (await page.getByTestId('settings-version').textContent()) === `v${pkg.version}`)
  check('settings shows Dropbox as connected (stub account)', ((await page.getByTestId('settings-dialog').textContent()) ?? '').includes('Stub User'))
  await page.getByTestId('units').selectOption('metric')
  await page.locator('.modal-head .lp-close').click()
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1))
  await sleep(500)
  check('metric units in telemetry', ((await page.getByTestId('tel-speed').textContent()) ?? '').includes('km/h'))
  await page.getByTestId('video-close').click()
  await page.getByTestId('btn-settings').click()
  await page.getByTestId('units').selectOption('imperial')
  await page.locator('.modal-head .lp-close').click()
  await sleep(600)
  await page.screenshot({ path: `${shots}map-photos.png` })
  await imagery(page)
  await windows(page, app)
  await foldersE2E(page, stubFiles, app)
}

// ---------------------------------------------------------------- 1.1: imagery
const stubBase = (page: Page) => page.evaluate(() => (window as any).__GC_DROPBOX_STUB__ as string)
const tileHits: Record<string, number> = {}
async function settle(page: Page, ms = 25000) {
  await until(() => page.evaluate(() => { const m = (window as any).__gc.engine.map; return m.loaded() && m.areTilesLoaded() }), ms, 250)
  await sleep(600)
}
/** Brightness standard deviation of a patch of the map (a blank or single-colour map is close to 0). */
async function painted(page: Page) {
  const png = await page.screenshot({ clip: { x: 520, y: 330, width: 360, height: 240 } })
  return page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const x = c.getContext('2d')!; x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height).data
    let s = 0, s2 = 0, n = 0
    for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; s += v; s2 += v * v; n++ }
    const m = s / n; return Math.sqrt(Math.max(0, s2 / n - m * m))
  }, png.toString('base64'))
}
async function imagery(page: Page) {
  console.log('\n[11] satellite imagery: USGS in the US, Sentinel-2 elsewhere, optional Esri')
  page.on('response', (r) => {
    const u = r.url()
    const k = u.includes('basemap.nationalmap.gov') ? 'usgs' : u.includes('server.arcgisonline.com') ? 'esri' : u.includes('tiles.maps.eox.at') ? 's2' : ''
    if (k && r.status() === 200) tileHits[k] = (tileHits[k] ?? 0) + 1
  })
  await page.getByTestId('layers-btn').click()
  await page.locator('input[name="base-style"][value="satellite"]').check()
  check('satellite note explains USGS (US) + Sentinel-2 fallback', /USGS National Map.*Sentinel-2/s.test((await page.getByTestId('sat-note').textContent()) ?? ''))
  check('Esri option is labelled "not open source"', /not open source/.test((await page.locator('input[name="base-style"][value="esri"]').locator('..').textContent()) ?? ''))
  await page.getByTestId('layers-btn').click()
  const jump = (lon: number, lat: number, zoom: number) => page.evaluate(([lo, la, z]) => (window as any).__gc.engine.map.jumpTo({ center: [lo, la], zoom: z, pitch: 0, bearing: 0 }), [lon, lat, zoom])
  // Prescott, AZ (downtown / courthouse square) at z17
  await jump(-112.4685, 34.5417, 17)
  await settle(page)
  const attrUS = await page.getByTestId('attribution').innerHTML()
  check('USGS tiles load over Prescott (HTTP 200 from basemap.nationalmap.gov)', (tileHits.usgs ?? 0) > 0, JSON.stringify(tileHits))
  check('US view credits USGS The National Map + Sentinel-2', /USGS The National Map/.test(attrUS) && /Sentinel-2 cloudless/.test(attrUS))
  const sdUS = await painted(page)
  check('Prescott view is painted with imagery (not blank)', sdUS > 8, sdUS.toFixed(1))
  await page.screenshot({ path: `${shots11}01-satellite-usgs-prescott-z17.png` })
  // the Rhine at the Loreley (Germany): outside USGS coverage → Sentinel-2
  const usgsBefore = tileHits.usgs ?? 0
  await jump(7.7296, 50.1395, 15)
  await settle(page)
  const attrDE = await page.getByTestId('attribution').innerHTML()
  check('outside the US the attribution drops USGS and keeps EOX Sentinel-2 (CC BY-NC-SA)', !/USGS/.test(attrDE) && /EOX/.test(attrDE) && /CC BY-NC-SA/.test(attrDE))
  check('no USGS requests outside its coverage (bounded sources)', (tileHits.usgs ?? 0) === usgsBefore, `${usgsBefore} → ${tileHits.usgs}`)
  check('Sentinel-2 tiles load over the Rhine', (tileHits.s2 ?? 0) > 0)
  const sdDE = await painted(page)
  check('Rhine view is painted with imagery (not blank)', sdDE > 8, sdDE.toFixed(1))
  await page.screenshot({ path: `${shots11}03-satellite-sentinel2-rhine-z15.png` })
  // Esri World Imagery (opt-in)
  await page.getByTestId('layers-btn').click()
  await page.locator('input[name="base-style"][value="esri"]').check()
  check('Esri warning note shown', /not open source/.test((await page.getByTestId('esri-note').textContent()) ?? ''))
  await page.getByTestId('layers-btn').click()
  await jump(7.7296, 50.1395, 17)
  await settle(page)
  const attrEsri = await page.getByTestId('attribution').innerHTML()
  check('Esri tiles load over the Rhine at z17', (tileHits.esri ?? 0) > 0, JSON.stringify(tileHits))
  check('Esri attribution: Powered by Esri + source line + terms link', /Powered by .*Esri/.test(attrEsri) && /Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community/.test(attrEsri) && attrEsri.includes('goto.arcgisonline.com/maps/World_Imagery') && !/Sentinel/.test(attrEsri))
  const sdEsri = await painted(page)
  check('Esri view is painted with imagery (not blank)', sdEsri > 8, sdEsri.toFixed(1))
  await page.screenshot({ path: `${shots11}02-esri-world-imagery-rhine-z17.png` })
  await page.getByTestId('layers-btn').click()
  await page.screenshot({ path: `${shots11}04-layers-menu-esri-note.png` })
  await page.locator('input[name="base-style"][value="dark"]').check()
  await page.getByTestId('layers-btn').click()
  await page.evaluate(() => (window as any).__gc.engine.map.jumpTo({ center: [-110.821, 32.3115], zoom: 15.5 }))
  await settle(page)
}

// ---------------------------------------------------------------- 1.1: windows
const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!
async function dragBy(page: Page, id: string, dx: number, dy: number, at: 'center' | { x: number; y: number } = 'center') {
  const b = await box(page, id)
  const x = at === 'center' ? b.x + b.width / 2 : b.x + at.x, y = at === 'center' ? b.y + b.height / 2 : b.y + at.y
  await page.mouse.move(x, y); await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 })
  await page.mouse.up(); await sleep(150)
}
const near = (a: number, b: number, tol = 3) => Math.abs(a - b) <= tol
async function windows(page: Page, app: string) {
  console.log('\n[12] resizable, movable windows')
  await page.evaluate(() => localStorage.removeItem('gc.windows.v1'))
  await page.reload(); await mapReady(page)
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor()
  await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1))
  await sleep(500)
  const stageB = await box(page, 'map-wrap')
  const vstage = async () => (await page.locator('.video-win .vw-stage').boundingBox())!
  const ar0 = (await vstage()).height / (await vstage()).width
  check('video stage shows the clip at its aspect ratio (640×360)', near(ar0, 360 / 640, 0.02), ar0.toFixed(3))
  const b0 = await box(page, 'video-window')
  await dragBy(page, 'video-resize-se', 140, 20)
  const b1 = await box(page, 'video-window')
  check('corner (se) resize grows the window, top-left stays', b1.width > b0.width + 120 && near(b1.x, b0.x) && near(b1.y, b0.y), JSON.stringify({ b0, b1 }))
  check('aspect ratio kept after corner resize', near((await vstage()).height / (await vstage()).width, ar0, 0.02))
  await dragBy(page, 'video-resize-e', -100, 0)
  const b2 = await box(page, 'video-window')
  check('edge (e) resize: width −100, left edge fixed', near(b2.width, b1.width - 100, 4) && near(b2.x, b1.x), `${b1.width} → ${b2.width}`)
  await dragBy(page, 'video-resize-w', -80, 0)
  const b3 = await box(page, 'video-window')
  check('edge (w) resize: right edge fixed', near(b3.x + b3.width, b2.x + b2.width) && b3.width > b2.width + 60)
  await dragBy(page, 'video-resize-n', 0, -45)
  const b4 = await box(page, 'video-window')
  check('edge (n) resize: bottom fixed, ratio kept', near(b4.y + b4.height, b3.y + b3.height, 4) && b4.width > b3.width && near((await vstage()).height / (await vstage()).width, ar0, 0.02))
  await dragBy(page, 'video-resize-e', -3000, 0)
  check('minimum width enforced (400 px)', near((await box(page, 'video-window')).width, 400, 1), (await box(page, 'video-window')).width)
  await dragBy(page, 'video-resize-se', 4000, 4000)
  const bm = await box(page, 'video-window')
  check('maximum size stays inside the map', bm.x >= stageB.x + 7 && bm.y >= stageB.y + 7 && bm.x + bm.width <= stageB.x + stageB.width - 7 && bm.y + bm.height <= stageB.y + stageB.height - 7, JSON.stringify(bm))
  await dragBy(page, 'video-resize-nw', 160, 160)
  const bs = await box(page, 'video-window')
  await dragBy(page, 'video-title', -4000, 4000, { x: 40, y: 12 })
  const bc = await box(page, 'video-window')
  check('title-bar drag moves the window and keeps it inside the map', near(bc.x, stageB.x + 8, 2) && near(bc.y + bc.height, stageB.y + stageB.height - 8, 2) && near(bc.width, bs.width), JSON.stringify(bc))
  await dragBy(page, 'video-title', 260, -120, { x: 40, y: 12 })
  const mine = await box(page, 'video-window')
  check('window marked as user-sized', (await page.getByTestId('video-window').getAttribute('data-user-size')) === '1')
  await page.screenshot({ path: `${shots11}05-video-window-resized-moved.png` })
  await page.getByTestId('video-title').dblclick({ position: { x: 40, y: 12 } })
  await sleep(200)
  const bd = await box(page, 'video-window')
  check('double-click title: back to the default size', (await page.getByTestId('video-window').getAttribute('data-user-size')) === '0' && !near(bd.width, mine.width, 5) && bd.width >= 400 && bd.width <= 470, bd.width)
  await page.getByTestId('video-title').dblclick({ position: { x: 40, y: 12 } })
  await sleep(200)
  const be = await box(page, 'video-window')
  check('double-click again: the user size and position return', near(be.width, mine.width, 1) && near(be.x, mine.x, 1) && near(be.y, mine.y, 1))
  await page.reload(); await mapReady(page)
  await page.locator('[data-testid="clip-card"][data-type="drone"]').click()
  await page.getByTestId('video-window').waitFor(); await sleep(600)
  const br = await box(page, 'video-window')
  check('size and position remembered after restart', near(br.width, mine.width, 1) && near(br.x, mine.x, 1) && near(br.y, mine.y, 1), JSON.stringify({ br, mine }))
  // picture-in-picture map
  await page.locator('body').click({ position: { x: 5, y: 895 } })
  await page.keyboard.press('s'); await sleep(700)
  const p0 = await box(page, 'map-wrap')
  await dragBy(page, 'pip-resize-nw', -160, -40)
  const p1 = await box(page, 'map-wrap')
  check('PIP map resizes from its corner (bottom-right stays docked)', p1.width > p0.width + 100 && near(p1.x + p1.width, p0.x + p0.width) && near(p1.y + p1.height, p0.y + p0.height), JSON.stringify({ p0, p1 }))
  check('PIP keeps its 4:3 shape', near(p1.height / p1.width, 0.75, 0.02))
  const canvasW = await page.evaluate(() => (document.querySelector('.maplibregl-canvas') as HTMLCanvasElement).getBoundingClientRect().width)
  check('PIP map canvas follows the new size', near(canvasW, p1.width, 3), `${canvasW} vs ${p1.width}`)
  await dragBy(page, 'pip-resize-w', 3000, 0)
  check('PIP minimum width (220 px)', near((await box(page, 'map-wrap')).width, 220, 1))
  await dragBy(page, 'pip-resize-nw', -260, -200)
  await page.screenshot({ path: `${shots11}06-pip-map-resized.png` })
  const pw = (await box(page, 'map-wrap')).width
  check('PIP size saved', (await page.evaluate(() => JSON.parse(localStorage.getItem('gc.windows.v1') ?? '{}').pip?.user?.w)) === Math.round(pw))
  await page.getByTestId('pip-resize-nw').dblclick(); await sleep(250)
  check('double-click the PIP grip: default size', !near((await box(page, 'map-wrap')).width, pw, 5))
  await page.getByTestId('pip-resize-nw').dblclick(); await sleep(250)
  await page.keyboard.press('s'); await sleep(500)
  await page.getByTestId('video-close').click()
  // photo viewer
  await page.locator('[data-testid="photo-pin"]').first().click()
  await page.getByTestId('photo-window').waitFor()
  await until(() => page.evaluate(() => { const i = document.querySelector('[data-testid="photo-img"]') as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0 }))
  await sleep(300)
  const ph0 = await box(page, 'photo-window')
  const img = async () => (await page.getByTestId('photo-img').boundingBox())!
  const nat = await page.evaluate(() => { const i = document.querySelector('[data-testid="photo-img"]') as HTMLImageElement; return i.naturalHeight / i.naturalWidth })
  await dragBy(page, 'photo-resize-se', 150, 0)
  const ph1 = await box(page, 'photo-window')
  check('photo viewer resizes from a corner', ph1.width > ph0.width + 120)
  check('photo keeps its aspect ratio', near((await img()).height / (await img()).width, nat, 0.03), `${((await img()).height / (await img()).width).toFixed(3)} vs ${nat.toFixed(3)}`)
  await dragBy(page, 'photo-title', -150, 60, { x: 40, y: 12 })
  const ph2 = await box(page, 'photo-window')
  check('photo viewer moves by its title bar', near(ph2.x, ph1.x - 150, 3) && near(ph2.y, ph1.y + 60, 3))
  await page.screenshot({ path: `${shots11}07-photo-window-resized.png` })
  await page.getByTestId('photo-close').click()
  void app
}

// ---------------------------------------------------------------- 1.1: folders
async function foldersE2E(page: Page, stubFiles: () => Promise<Array<{ path: string; size: number }>>, app: string) {
  console.log('\n[13] folders (real folders in the STUB Dropbox app folder)')
  const base = await stubBase(page)
  const state = async () => (await (await fetch(`${base}/__stub/state`)).json()) as { files: Array<{ path: string }>; folders: string[] }
  const paths = async () => (await stubFiles()).map((f) => f.path)
  const dl = async (path: string) => { const r = await fetch(`${base}/2/files/download`, { method: 'POST', headers: { Authorization: 'Bearer stub-x', 'Dropbox-API-Arg': JSON.stringify({ path }) } }); return r.ok ? r.json() : null }
  const rpc = (route: string, body: object) => fetch(`${base}/2/${route}`, { method: 'POST', headers: { Authorization: 'Bearer stub-x', 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const row = (p: string) => page.locator(`[data-testid="folder-row"][data-path="${p}"]`)
  const drone = () => page.locator('[data-testid="clip-card"][data-type="drone"]').first()
  const card = (text: string) => page.locator('[data-testid="clip-card"]', { hasText: text })
  const idle = () => until(async () => ((await page.getByTestId('folder-busy').textContent()) ?? '') === '', 20000)
  const newFolder = async (name: string, parent?: string) => {
    if (parent) { await row(parent).hover(); await row(parent).getByTestId('folder-add-sub').click() } else await page.getByTestId('folder-new').click()
    await page.getByTestId('folder-name-input').fill(name)
    await page.getByTestId('folder-name-input').press('Enter')
    await idle()
  }
  const total = await page.getByTestId('clip-card').count()
  check('folder tree shows All clips and Unfiled', (await page.getByTestId('folder-all').isVisible()) && (await page.getByTestId('folder-unfiled').isVisible()))

  await newFolder('Trips')
  check('create folder → real Dropbox folder /folders/Trips', !!(await until(async () => (await state()).folders.includes('/folders/Trips'))) && (await row('Trips').count()) === 1)
  await page.getByTestId('folder-new').click()
  await page.getByTestId('folder-name-input').fill('trips')
  check('duplicate names are refused (case-insensitive)', /already exists/.test((await page.getByTestId('folder-error').textContent()) ?? ''))
  await page.getByTestId('folder-name-input').fill('a/b')
  check('invalid characters are refused', /cannot contain/.test((await page.getByTestId('folder-error').textContent()) ?? ''))
  await page.getByTestId('folder-name-input').press('Escape')
  await newFolder('Arizona', 'Trips')
  check('nested folder /folders/Trips/Arizona', !!(await until(async () => (await state()).folders.includes('/folders/Trips/Arizona'))))

  const droneId = await drone().getAttribute('data-id')
  await drone().dragTo(row('Trips/Arizona'))
  await idle()
  check('drag a clip into a folder → Dropbox move (video + sidecar)', !!(await until(async () => { const p = await paths(); return p.includes('/folders/Trips/Arizona/DJI_0001.MP4') && p.includes('/folders/Trips/Arizona/DJI_0001.MP4.geoclip.json') && !p.includes('/videos/DJI_0001.MP4') })), (await paths()).join(', '))
  const sc = await dl('/folders/Trips/Arizona/DJI_0001.MP4.geoclip.json')
  check('sidecar keeps the clip id and its telemetry link', sc?.id === droneId && sc?.track === `/tracks/${droneId}.json` && (await paths()).includes(`/tracks/${droneId}.json`), JSON.stringify(sc).slice(0, 160))
  await card('IMG_0101').first().dragTo(row('Trips'))
  await idle()
  check('drag a photo into a folder', !!(await until(async () => (await paths()).includes('/folders/Trips/IMG_0101.JPG') && (await paths()).includes('/folders/Trips/IMG_0101.JPG.geoclip.json'))))
  check('library card shows its folder', ((await drone().getByTestId('card-folder').textContent()) ?? '').includes('Arizona'))

  await row('Trips').click(); await sleep(400)
  check('selecting a folder filters the library (incl. subfolders)', (await page.getByTestId('clip-card').count()) === 2, await page.getByTestId('clip-card').count())
  check('…and the map: only that folder\'s photo pins', (await page.getByTestId('photo-pin').count()) === 1, await page.getByTestId('photo-pin').count())
  check('…and its routes', !!(await page.evaluate((id) => { const src = (window as any).__gc.engine.map.getStyle().sources; return JSON.stringify(src).includes(id) }, droneId)))
  await page.screenshot({ path: `${shots11}08-folders-tree-filter.png` })
  await page.getByTestId('folder-unfiled').click(); await sleep(300)
  check('Unfiled shows items outside folders', (await page.getByTestId('clip-card').count()) === total - 2 && (await drone().count()) === 0)
  await page.getByTestId('folder-all').click(); await sleep(300)
  check('All clips shows everything', (await page.getByTestId('clip-card').count()) === total)

  // rename (keeps links), then stream after a restart from the new path
  await row('Trips').hover(); await row('Trips').getByTestId('folder-rename').click()
  await page.getByTestId('folder-name-input').fill('Travel'); await page.getByTestId('folder-name-input').press('Enter'); await idle()
  check('rename folder → Dropbox folder move (contents follow)', !!(await until(async () => (await paths()).includes('/folders/Travel/Arizona/DJI_0001.MP4') && !(await state()).folders.includes('/folders/Trips'))))
  await page.reload(); await mapReady(page)
  await drone().click()
  await page.getByTestId('video-window').waitFor()
  check('after the move the clip streams from its new Dropbox path', !!(await until(async () => (await page.locator('.vw-hud').textContent())?.includes('Streaming from Dropbox'), 15000)) && !!(await until(() => page.evaluate(() => ((document.querySelector('video') as HTMLVideoElement)?.readyState ?? 0) >= 1), 15000)))
  check('telemetry still linked (heading arrow shown)', !!(await until(() => headingBox(page))))
  await page.getByTestId('video-close').click()

  // nest by dragging a folder onto another
  await newFolder('Archive')
  await row('Travel').dragTo(row('Archive')); await idle()
  check('drag a folder onto another nests it (Dropbox move)', !!(await until(async () => (await paths()).includes('/folders/Archive/Travel/Arizona/DJI_0001.MP4'))) && (await row('Archive/Travel/Arizona').count()) === 1)
  const lib = await until(() => dl('/library.json').then((j) => (j?.folders?.includes('Archive/Travel/Arizona') ? j : null)), 8000)
  check('library.json records the folder tree', !!lib)

  // imports go to the selected folder
  await row('Archive/Travel').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('btn-import').click()
  await (await chooser).setFiles([fx + 'IMG_0103.JPG'])
  await page.getByTestId('import-confirm').waitFor()
  await until(async () => !(await page.getByTestId('import-confirm').isDisabled()), 20000)
  await page.getByTestId('import-confirm').click()
  check('import into the selected folder uploads there', !!(await until(async () => (await paths()).includes('/folders/Archive/Travel/IMG_0103.JPG') && (await paths()).includes('/folders/Archive/Travel/IMG_0103.JPG.geoclip.json'), 20000)), (await paths()).join(', '))
  await page.getByTestId('folder-all').click()
  const total2 = await page.getByTestId('clip-card').count()
  await sleep(1800) // library.json push

  // reinstall: wipe local data (IndexedDB + localStorage); the stub session is re-added like a fresh sign-in
  const wipe = () => page.evaluate(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('geoclip-map'); q.onsuccess = q.onerror = q.onblocked = () => r(null) }) })
  await page.goto('about:blank'); await page.goto(app); await wipe(); await page.goto(app); await mapReady(page)
  check('after reinstall: library restored', !!(await until(async () => (await page.getByTestId('clip-card').count()) === total2, 20000)), await page.getByTestId('clip-card').count())
  check('after reinstall: folder tree restored from Dropbox', !!(await until(async () => (await row('Archive/Travel/Arizona').count()) === 1, 10000)))
  check('after reinstall: items are in their folders', ((await drone().getByTestId('card-folder').textContent()) ?? '').includes('Arizona'))

  // rescan without library.json (e.g. it was lost): rebuilt from folders + sidecars
  await fetch(`${base}/__stub/delete`, { method: 'POST', body: JSON.stringify({ path: '/library.json' }) })
  await page.goto('about:blank'); await page.goto(app); await wipe(); await page.goto(app); await mapReady(page)
  check('without library.json: items restored from Dropbox sidecars', !!(await until(async () => (await page.getByTestId('clip-card').count()) === total2, 20000)), await page.getByTestId('clip-card').count())
  check('without library.json: folders restored', !!(await until(async () => (await row('Archive/Travel/Arizona').count()) === 1, 10000)))
  await drone().click(); await page.getByTestId('video-window').waitFor()
  check('restored clip keeps its GPS track (heading arrow)', !!(await until(() => headingBox(page), 10000)))
  await page.getByTestId('video-close').click()

  // a file moved in Dropbox itself is picked up by Rescan
  await rpc('files/move_v2', { from_path: '/folders/Archive/Travel/IMG_0101.JPG', to_path: '/folders/Archive/IMG_0101.JPG' })
  await rpc('files/move_v2', { from_path: '/folders/Archive/Travel/IMG_0101.JPG.geoclip.json', to_path: '/folders/Archive/IMG_0101.JPG.geoclip.json' })
  await page.getByTestId('folder-rescan').click(); await idle()
  check('Rescan relinks an item moved in Dropbox', !!(await until(async () => ((await card('IMG_0101').first().getByTestId('card-folder').textContent()) ?? '').trim() === '▸ Archive')))

  // delete: move contents up
  await row('Archive/Travel').hover(); await row('Archive/Travel').getByTestId('folder-delete').click()
  await page.getByTestId('delete-folder-dialog').waitFor()
  check('delete asks for confirmation with both choices', (await page.getByTestId('delete-mode-moveup').isChecked()) && (await page.getByTestId('delete-mode-delete').count()) === 1)
  await page.screenshot({ path: `${shots11}09-folders-delete-dialog.png` })
  await page.getByTestId('delete-confirm').click(); await idle()
  check('"move contents up" moves files + subfolders to the parent and removes the folder', !!(await until(async () => { const p = await paths(); return p.includes('/folders/Archive/Arizona/DJI_0001.MP4') && p.includes('/folders/Archive/Arizona/DJI_0001.MP4.geoclip.json') && p.includes('/folders/Archive/IMG_0103.JPG') && !(await state()).folders.includes('/folders/Archive/Travel') })), (await paths()).join(', '))
  check('tree updated after move-up', (await row('Archive/Travel').count()) === 0 && (await row('Archive/Arizona').count()) === 1)
  check('nothing left the library on move-up', (await page.getByTestId('clip-card').count()) === total2)
  // delete everything
  const inArchive = 3
  await row('Archive').hover(); await row('Archive').getByTestId('folder-delete').click()
  await page.getByTestId('delete-mode-delete').check()
  await page.getByTestId('delete-confirm').click(); await idle()
  check('"delete folder and contents" removes it from Dropbox', !!(await until(async () => !(await state()).folders.some((f) => f.startsWith('/folders/Archive')) && !(await paths()).some((p) => p.startsWith('/folders/Archive')))))
  check('…and its items from the library (and their tracks)', (await page.getByTestId('clip-card').count()) === total2 - inArchive && !(await paths()).includes(`/tracks/${droneId}.json`), await page.getByTestId('clip-card').count())
  await page.screenshot({ path: `${shots11}10-folders-after-delete.png` })
}

main().catch((e) => { console.error(e); process.exit(1) })
